"""Step context assembly, non-blocking launch advisories, and chat handoff briefs."""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from typing import Any

from . import dependencies, record_kinds
from .common import AppError
from .discussions import identity_chat
from .dispatch import _active_writers_by_repo
from .repository_links import linked_repositories
from .session_identities import find_agent_slug
from .transcripts import TranscriptReader

MAX_DESCRIPTION_CHARS = 1500
MAX_HANDOFF_MESSAGE_CHARS = 600
# The sections of a repository's article an agent must have before it changes the repository, and
# how much of each a prompt carries; the article holds the rest.
REFERENCE_SECTIONS = (("guardrails", "Guardrails"), ("gotchas", "Gotchas"))
MAX_REFERENCE_CHARS = 3000
HANDOFF_RECENT_TURNS = 6


def cli_attach_command(provider: str, session_id: str | None) -> str | None:
    """Return the provider CLI command a user can copy to attach/resume a session in a terminal."""
    if not session_id:
        return None
    clean = session_id.strip()
    if not clean:
        return None
    if provider == "claude":
        return f"claude --resume {clean}"
    if provider == "codex":
        return f"codex resume {clean}"
    return None


def repository_reference(conn: sqlite3.Connection, repository_id: str) -> dict[str, dict[str, str]]:
    """A repository's standing rules and known traps, as its article holds them: each written
    section's text and the day it was last checked."""
    rows = {row["section"]: row for row in conn.execute(
        "SELECT section,body,verified_at FROM repository_sections WHERE repository_id=?", (repository_id,))}
    return {key: {"body": rows[key]["body"], "verifiedAt": rows[key]["verified_at"]}
            for key, _ in REFERENCE_SECTIONS if key in rows}


def repository_reference_block(conn: sqlite3.Connection, repository_id: str, repository_name: str) -> str:
    """The reference as a block of a launched session's prompt; empty when nothing is written."""
    reference = repository_reference(conn, repository_id)
    if not reference:
        return ""
    lines = [f"Repository reference for {repository_name} (from its Worklog article; follow it):"]
    for key, label in REFERENCE_SECTIONS:
        if key not in reference:
            continue
        body = reference[key]["body"].strip()
        if len(body) > MAX_REFERENCE_CHARS:
            body = (body[:MAX_REFERENCE_CHARS].rstrip()
                    + f"...\n(cut; read it whole: worklog agent --as NAME repositories show {repository_id})")
        lines.extend(["", f"{label} (checked {reference[key]['verifiedAt'][:10]}):", body])
    return "\n".join(lines)


def step_context(conn: sqlite3.Connection, step_id: str, *, require_active: bool = False) -> dict[str, Any]:
    """Load a roadmap step with its roadmap, ancestor breadcrumb, repos, blockers, and prerequisites."""
    step = conn.execute("SELECT * FROM steps WHERE id=?", (step_id,)).fetchone()
    if step is None:
        raise AppError(404, "not_found", "Step not found")
    roadmap = conn.execute(
        "SELECT id,title,overview,archived FROM roadmaps WHERE id=?",
        (step["roadmap_id"],),
    ).fetchone()
    if roadmap is None:
        raise AppError(404, "not_found", "Roadmap not found")
    if require_active and (step["retired"] or roadmap["archived"]):
        raise AppError(409, "conflict", "Cannot launch a session on a retired step or archived roadmap")

    # Walk ancestor path from root down to parent.
    ancestors: list[dict[str, str]] = []
    seen = {step["id"]}
    parent_id = step["parent_id"]
    while parent_id and parent_id not in seen:
        seen.add(parent_id)
        parent = conn.execute("SELECT id,title,parent_id,status FROM steps WHERE id=?", (parent_id,)).fetchone()
        if parent is None:
            break
        ancestors.append({"id": parent["id"], "title": parent["title"], "status": parent["status"]})
        parent_id = parent["parent_id"]
    ancestors.reverse()
    if ancestors:
        ancestor_statuses = record_kinds.derived_step_statuses(conn, [a["id"] for a in ancestors])
        for ancestor in ancestors:
            ancestor["status"] = ancestor_statuses.get(ancestor["id"], ancestor["status"])

    repo_rows = conn.execute(
        "SELECT r.id, r.name, r.wip_cap, r.tier, sr.position, "
        "COALESCE(p.base_checkout_path, '') AS base_checkout_path, "
        "COALESCE(p.default_branch, 'main') AS default_branch, "
        "COALESCE(p.max_active_leases, 2) AS max_active_leases "
        "FROM step_repositories sr "
        "JOIN repositories r ON r.id=sr.repository_id "
        "LEFT JOIN repository_slot_policies p ON p.repository_id=r.id "
        "WHERE sr.step_id=? AND r.archived=0 AND r.merged_into IS NULL "
        "ORDER BY sr.position ASC, r.name ASC",
        (step_id,),
    ).fetchall()
    repos = [
        {
            "id": r["id"],
            "name": r["name"],
            "wipCap": r["wip_cap"],
            "tier": r["tier"],
            "baseCheckoutPath": r["base_checkout_path"],
            "defaultBranch": r["default_branch"],
            "maxActiveLeases": int(r["max_active_leases"]),
        }
        for r in repo_rows
    ]

    blocker_rows = conn.execute(
        "SELECT id, title, details FROM step_blockers "
        "WHERE step_id=? AND resolved_at IS NULL "
        "ORDER BY created_at ASC, id ASC",
        (step_id,),
    ).fetchall()
    open_blockers = [
        {"id": b["id"], "title": b["title"], "details": b["details"] or ""}
        for b in blocker_rows
    ]

    dep_links = dependencies.list_links(conn, ("step", step_id))
    open_prereqs = [
        {
            "id": link["id"],
            "type": link["prerequisite"]["type"],
            "targetId": link["prerequisite"]["id"],
            "title": link["prerequisite"]["title"],
            "state": link["state"],
            "condition": link.get("condition") or "",
        }
        for link in dep_links.get("prerequisites", [])
        if link.get("state") not in {"satisfied", "confirmed"}
    ]

    return {
        "id": step["id"],
        "roadmapId": roadmap["id"],
        "roadmapTitle": roadmap["title"],
        "title": step["title"],
        "description": step["description"] or "",
        "outcome": step["outcome"] or "",
        "status": step["status"],
        "workClass": step["work_class"] or "",
        "retired": bool(step["retired"]),
        "ancestors": ancestors,
        "repositories": repos,
        "repositoryIds": [r["id"] for r in repos],
        "openBlockers": open_blockers,
        "openPrerequisites": open_prereqs,
    }


def build_step_advisories(conn: sqlite3.Connection, ctx: dict[str, Any]) -> list[dict[str, str]]:
    """Build non-blocking warnings to surface before launching a session on a step."""
    advisories: list[dict[str, str]] = []
    if ctx["status"] == "done":
        advisories.append({
            "kind": "step_done",
            "severity": "info",
            "message": "This step is already marked Done.",
        })
    elif ctx["status"] == "parked":
        advisories.append({
            "kind": "step_parked",
            "severity": "info",
            "message": "This step is currently Parked.",
        })
    repo_ids = [repo["id"] for repo in ctx["repositories"]]
    active_writers, _ = _active_writers_by_repo(conn, repo_ids) if repo_ids else ({}, {})
    for repo in ctx["repositories"]:
        repo_id = repo["id"]
        repo_name = repo["name"]
        wip_cap = repo["wipCap"]
        if wip_cap is not None:
            writers = active_writers.get(repo_id, 0)
            if writers >= wip_cap:
                advisories.append({
                    "kind": "wip_cap",
                    "severity": "warning",
                    "message": f"{repo_name} already has {writers} active writer(s) against its WIP cap of {wip_cap}.",
                })
        if int(repo["maxActiveLeases"]) == 0:
            advisories.append({
                "kind": "slots_frozen",
                "severity": "warning",
                "message": f"{repo_name} has maxActiveLeases=0; launches will queue until slots reopen.",
            })
    if ctx["openBlockers"]:
        names = ", ".join(b["title"] for b in ctx["openBlockers"][:3])
        extra = f" (+{len(ctx['openBlockers']) - 3} more)" if len(ctx["openBlockers"]) > 3 else ""
        advisories.append({
            "kind": "open_blockers",
            "severity": "warning",
            "message": f"Open blocker(s): {names}{extra}.",
        })
    if ctx["openPrerequisites"]:
        names = ", ".join(p["title"] for p in ctx["openPrerequisites"][:3])
        extra = f" (+{len(ctx['openPrerequisites']) - 3} more)" if len(ctx["openPrerequisites"]) > 3 else ""
        advisories.append({
            "kind": "unresolved_dependency",
            "severity": "warning",
            "message": f"Unmet prerequisite(s): {names}{extra}.",
        })
    return advisories


def build_default_step_prompt(ctx: dict[str, Any]) -> str:
    """Build the editable default prompt pre-filled in the Roadmap Step Sessions tab."""
    path_parts = [ctx["roadmapTitle"], *(a["title"] for a in ctx["ancestors"]), ctx["title"]]
    lines = [
        f"Work on roadmap step: {' / '.join(path_parts)}",
        f"Step ID: {ctx['id']} (Roadmap ID: {ctx['roadmapId']})",
    ]
    if ctx["workClass"]:
        lines.append(f"Work class: {ctx['workClass']}")
    if ctx["outcome"]:
        lines.append(f"Target outcome: {ctx['outcome']}")
    desc = (ctx["description"] or "").strip()
    if desc:
        trimmed = desc if len(desc) <= MAX_DESCRIPTION_CHARS else desc[:MAX_DESCRIPTION_CHARS].rstrip() + "..."
        lines.extend(["", "Step description:", trimmed])
    if ctx["openBlockers"]:
        lines.extend(["", "Open blockers:"])
        for blocker in ctx["openBlockers"][:8]:
            detail = f" — {blocker['details']}" if blocker["details"] else ""
            lines.append(f"- {blocker['title']}{detail}")
    if ctx["openPrerequisites"]:
        lines.extend(["", "Unmet prerequisites:"])
        for dep in ctx["openPrerequisites"][:6]:
            cond = f" — {dep['condition']}" if dep["condition"] else ""
            lines.append(f"- {dep['type']}: {dep['title']} ({dep['state']}){cond}")
    lines.extend([
        "",
        "Implement and verify this step cleanly, summarize changes and test evidence, and report progress in Worklog.",
    ])
    return "\n".join(lines)


def build_agent_bootstrap_block(
    *,
    agent_slug: str,
    step_id: str | None = None,
    item_id: str | None = None,
    worklog_port: int = 8877,
    data_dir: Path | None = None,
) -> str:
    """Instructions telling a launched agent how to use its pre-bound Worklog identity without tokens.

    Every command names the data folder that holds the identity's token: a session opened in a desktop
    app does not get the launcher's environment, and its CLI would otherwise look elsewhere."""
    folder_flag = f' --data-dir "{data_dir}"' if data_dir is not None else ""
    port_flag = f" --port {worklog_port}" if worklog_port != 8877 else ""
    prefix = f"worklog agent{folder_flag}{port_flag} --as {agent_slug}"
    target = f" --step {step_id}" if step_id else f" --item {item_id}" if item_id else ""
    lines = [
        "Worklog Agent Identity (pre-provisioned locally; no token needed):",
        f"- Identity name: --as {agent_slug}",
        f"- Check inbox: {prefix} inbox",
    ]
    if step_id:
        lines.append(f"- Inspect step: {prefix} step show {step_id}")
    elif item_id:
        lines.append(f"- Inspect item: {prefix} context --item {item_id}")
    lines.append(f"- Start a run (keep its id): {prefix} runs start --client-run-key RUN_KEY "
                 f"--display-name \"SHORT TITLE\" --request-id run-RUN_KEY")
    lines.append(f"- Report work on it: {prefix} participation start --run RUN_ID{target} --checkout WORKTREE_PATH "
                 f"--description \"What you are doing\" --request-id participation-RUN_KEY")
    return "\n".join(lines)


def compose_background_prompt(
    *,
    target_label: str,
    user_prompt: str,
    slot_header: str = "",
    agent_slug: str | None = None,
    step_id: str | None = None,
    item_id: str | None = None,
    worklog_port: int = 8877,
    data_dir: Path | None = None,
) -> str:
    """Compose the full prompt sent to a background provider session."""
    sections: list[str] = [target_label]
    if slot_header:
        sections.append(slot_header)
    if agent_slug:
        sections.append(
            build_agent_bootstrap_block(
                agent_slug=agent_slug,
                step_id=step_id,
                item_id=item_id,
                worklog_port=worklog_port,
                data_dir=data_dir,
            )
        )
    sections.append(f"Task instructions:\n{user_prompt.strip()}")
    return "\n\n".join(sections)


def _clip(value: str, limit: int) -> str:
    text_val = (value or "").strip()
    if len(text_val) <= limit:
        return text_val
    return text_val[: limit - 1].rstrip() + "…"


def build_handoff_brief(
    conn: sqlite3.Connection,
    chat_record_id: str,
    transcripts: TranscriptReader,
    *,
    data_dir: Path | None = None,
    port: int = 8877,
) -> dict[str, Any]:
    """Assemble a concise, copyable recovery/handoff brief for a tracked chat."""
    chat = conn.execute("SELECT * FROM agent_chats WHERE id=?", (chat_record_id,)).fetchone()
    if chat is None:
        raise AppError(404, "not_found", "Tracked chat not found")

    step_ids = [
        r[0]
        for r in conn.execute(
            "SELECT step_id FROM chat_steps WHERE chat_id=? ORDER BY created_at ASC, step_id ASC",
            (chat["id"],),
        )
    ]
    roadmap_id = chat["owner_id"] if chat["owner_type"] == "roadmap" else None
    item_id = chat["owner_id"] if chat["owner_type"] == "item" else None

    dq = conn.execute(
        "SELECT * FROM dispatch_queue WHERE chat_record_id=? OR session_id=? ORDER BY updated_at DESC LIMIT 1",
        (chat["id"], chat["chat_id"]),
    ).fetchone()
    lease = None
    if dq is not None:
        lease = conn.execute("SELECT * FROM repository_leases WHERE id=?", (dq["lease_id"],)).fetchone()
    if lease is None:
        lease = conn.execute(
            "SELECT * FROM repository_leases WHERE chat_id=? AND state IN ('offered','active','expired_dirty') "
            "ORDER BY last_heartbeat_at DESC LIMIT 1",
            (chat["chat_id"],),
        ).fetchone()

    agent_id: str | None = dq["agent_id"] if dq is not None and dq["agent_id"] else None
    if agent_id is None and lease is not None and lease["agent_id"]:
        agent_id = lease["agent_id"]
    if agent_id is None:
        cred_row = conn.execute(
            "SELECT agent_id FROM communication_credentials WHERE chat_id=? ORDER BY credential_id DESC LIMIT 1",
            (chat["chat_id"],),
        ).fetchone()
        if cred_row is not None:
            agent_id = cred_row["agent_id"]

    agent_label: str | None = None
    agent_slug: str | None = None
    if agent_id:
        arow = conn.execute("SELECT label FROM communication_agents WHERE id=?", (agent_id,)).fetchone()
        if arow is not None:
            agent_label = arow["label"]
        if data_dir is not None:
            agent_slug = find_agent_slug(data_dir, port, agent_id)
        if not agent_slug and agent_id:
            # Check if any active credential has a chat matching this identity.
            _ = identity_chat(conn, agent_id)

    worktree_path = lease["worktree_path"] if lease is not None else ""
    branch = (lease["branch"] if lease is not None and lease["branch"] else (dq["requested_branch"] if dq is not None else ""))
    lease_id = lease["id"] if lease is not None else None
    repo_name = ""
    if lease is not None:
        rrow = conn.execute("SELECT name FROM repositories WHERE id=?", (lease["repository_id"],)).fetchone()
        repo_name = rrow["name"] if rrow is not None else lease["repository_id"]
    else:
        linked_repos = linked_repositories(conn, "chat", [chat["id"]]).get(chat["id"], [])
        if linked_repos:
            rrow = conn.execute("SELECT name FROM repositories WHERE id=?", (linked_repos[0],)).fetchone()
            if rrow is not None:
                repo_name = rrow["name"]

    lines: list[str] = [
        f"# Handoff Brief: {chat['title']}",
        f"- Previous session: `{chat['provider'] or 'unknown'}` / `{chat['chat_id']}`",
    ]
    if repo_name or worktree_path or branch:
        slot_desc = f" (slot {lease['slot_index']})" if lease is not None and lease["slot_index"] else ""
        lines.append(f"- Repository: {repo_name or '(unspecified)'}{slot_desc}")
        if worktree_path:
            lines.append(f"- Worktree path: `{worktree_path}`")
        if branch:
            lines.append(f"- Branch: `{branch}`")
        if lease_id:
            lines.append(f"- Lease ID: `{lease_id}`")

    port_flag = f" --port {port}" if port != 8877 else ""
    continue_cmd: str | None = None
    if agent_slug:
        continue_cmd = f"worklog{port_flag} agent register --chat NEW_CHAT_ID --continue {agent_slug}"
        lines.append(f"- Worklog identity: {agent_label or agent_slug} (`--as {agent_slug}`)")
        lines.append(f"- Continue identity in new chat: `{continue_cmd}`")

    for sid in step_ids[:3]:
        try:
            ctx = step_context(conn, sid)
        except AppError:
            continue
        breadcrumb = " / ".join([ctx["roadmapTitle"], *(a["title"] for a in ctx["ancestors"]), ctx["title"]])
        lines.extend(["", f"## Step: {breadcrumb}", f"- Step ID: `{ctx['id']}` ({ctx['status']})"])
        if ctx["outcome"]:
            lines.append(f"- Outcome: {ctx['outcome']}")
        if ctx["openBlockers"]:
            lines.append(
                "- Open blockers: "
                + "; ".join(b["title"] for b in ctx["openBlockers"][:6])
            )
        if ctx["openPrerequisites"]:
            lines.append(
                "- Unmet prerequisites: "
                + "; ".join(f"{d['title']} ({d['state']})" for d in ctx["openPrerequisites"][:6])
            )

    if item_id:
        item_row = conn.execute("SELECT title,status,description FROM work_items WHERE id=?", (item_id,)).fetchone()
        if item_row is not None:
            lines.extend(["", f"## Work Item: {item_row['title']} ({item_row['status']})", f"- Item ID: `{item_id}`"])

    thread = transcripts.messages(chat["chat_id"], limit=HANDOFF_RECENT_TURNS)
    messages = thread.get("messages") or []
    if messages:
        lines.extend(["", f"## Last {len(messages)} Transcript Turns"])
        for msg in messages:
            role = "User" if msg.get("role") == "user" else "Assistant"
            body = _clip(str(msg.get("text") or ""), MAX_HANDOFF_MESSAGE_CHARS)
            if not body:
                tools = msg.get("tools") or []
                if tools:
                    names = ", ".join(str(t.get("name") or "tool") for t in tools[:5])
                    body = f"[Tools: {names}]"
                else:
                    body = "(no text)"
            lines.append(f"- **{role}**: {body}")

    # Include raw repos metadata if no catalog repo was linked.
    if not repo_name:
        try:
            raw_repos = json.loads(chat["repos"] or "[]")
            if isinstance(raw_repos, list) and raw_repos:
                lines.append(f"- Tagged repos: {', '.join(str(r) for r in raw_repos)}")
        except ValueError:
            pass

    return {
        "chatRecordId": chat["id"],
        "chatId": chat["chat_id"],
        "provider": chat["provider"] or None,
        "title": chat["title"],
        "roadmapId": roadmap_id,
        "itemId": item_id,
        "stepIds": step_ids,
        "worktreePath": worktree_path,
        "branch": branch,
        "leaseId": lease_id,
        "agentId": agent_id,
        "agentLabel": agent_label,
        "agentSlug": agent_slug,
        "continueCommand": continue_cmd,
        "brief": "\n".join(lines),
    }
