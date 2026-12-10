"""Supporting records: the notes, file references, attached files, links, agent chats, GitHub
references, questions and decisions kept on work items, roadmaps, steps, proposals,
repositories and resources.
"""

from __future__ import annotations

import builtins
import hashlib
import json
import re
import sqlite3
from collections.abc import Iterable
from pathlib import PureWindowsPath
from typing import Any
from urllib.parse import urlsplit

from . import record_kinds, scratchpad, search
from .common import (
    FILE_LIMIT,
    LIVE_AGENT,
    AppError,
    event,
    now,
    repository_labels,
    require_revision,
    rows_in,
    setting,
    text,
    today,
    uid,
    valid_date,
)
from .coordination import repository_takes_files
from .discussions import communication_actor, identity_chat
from .proposals import evidence_file
from .records import FILE_OWNERS, check_owner, support_record
from .repository_links import linked_repositories, replace_repository_associations

NOTE_KINDS = ("general", "context", "meeting", "handoff", "risk", "reference")
MAX_NOTE_TAGS = 20
_NOTE_TAG = re.compile(r"^[a-z0-9][a-z0-9._-]{0,49}$")
NOTE_EXCERPT = 240
NOTE_ORDER = "pinned_at IS NULL,pinned_at DESC,updated_at DESC,created_at DESC,id"


def _note_kind(value: Any) -> str:
    if not isinstance(value, str) or value not in NOTE_KINDS:
        raise AppError(422, "validation", "Choose a note category: " + ", ".join(NOTE_KINDS), {"kind": "invalid"})
    return value


def _note_tags(value: Any) -> builtins.list[str]:
    if not isinstance(value, list) or len(value) > MAX_NOTE_TAGS:
        raise AppError(422, "validation", f"Use at most {MAX_NOTE_TAGS} tags", {"tags": "invalid"})
    tags: set[str] = set()
    for tag in value:
        normalized = tag.strip().lower() if isinstance(tag, str) else ""
        if not _NOTE_TAG.fullmatch(normalized):
            raise AppError(
                422,
                "validation",
                "A tag is up to 50 letters, digits, '.', '_' or '-', starting with a letter or digit",
                {"tags": "invalid"},
            )
        tags.add(normalized)
    return sorted(tags)


def _set_note_tags(c: sqlite3.Connection, note_id: str, tags: builtins.list[str]) -> None:
    c.execute("DELETE FROM note_tags WHERE note_id=?", (note_id,))
    if tags:
        c.executemany("INSERT INTO note_tags(note_id,tag) VALUES(?,?)", [(note_id, tag) for tag in tags])


def _note_search_body(note: dict) -> str:
    extra = ([note["kind"]] if note.get("kind") and note["kind"] != "general" else []) + list(note.get("tags") or [])
    return "\n\n".join(part for part in (note.get("text", ""), " ".join(extra)) if part)


def note_records(c: sqlite3.Connection, rows: builtins.list[Any]) -> builtins.list[dict]:
    tags: dict[str, builtins.list[str]] = {}
    if rows:
        for r in rows_in(c, "SELECT note_id,tag FROM note_tags WHERE note_id IN ({}) ORDER BY tag",
                         [r["id"] for r in rows]):
            tags.setdefault(r["note_id"], []).append(r["tag"])
    result = []
    for r in rows:
        rec = support_record(r)
        rec["tags"] = tags.get(r["id"], [])
        rec["pinned"] = rec.get("pinnedAt") is not None
        result.append(rec)
    return result


def note_detail(c: sqlite3.Connection, identity: str) -> dict:
    row = c.execute("SELECT * FROM notes WHERE id=?", (identity,)).fetchone()
    if row is None:
        raise AppError(404, "not_found", "Supporting record not found")
    record = note_records(c, [row])[0]
    owner_title, roadmap_id, roadmap_title, owner_archived = "", None, None, False
    if record["ownerType"] == "roadmap":
        owner = c.execute("SELECT id,title,archived FROM roadmaps WHERE id=?", (record["ownerId"],)).fetchone()
        if owner is not None:
            owner_title, roadmap_id, roadmap_title, owner_archived = (
                owner["title"], owner["id"], owner["title"], bool(owner["archived"]),
            )
    elif record["ownerType"] == "step":
        owner = c.execute(
            """SELECT s.title, s.retired, r.id AS roadmap_id, r.title AS roadmap_title, r.archived AS roadmap_archived
               FROM steps s JOIN roadmaps r ON r.id=s.roadmap_id WHERE s.id=?""",
            (record["ownerId"],),
        ).fetchone()
        if owner is not None:
            owner_title = owner["title"]
            roadmap_id = owner["roadmap_id"]
            roadmap_title = owner["roadmap_title"]
            owner_archived = bool(owner["retired"] or owner["roadmap_archived"])
    elif record["ownerType"] == "item":
        owner = c.execute(
            """SELECT w.title, w.archived, r.id AS roadmap_id, r.title AS roadmap_title
               FROM work_items w
               LEFT JOIN steps s ON s.id=w.step_id
               LEFT JOIN roadmaps r ON r.id=COALESCE(s.roadmap_id, w.roadmap_id)
               WHERE w.id=?""",
            (record["ownerId"],),
        ).fetchone()
        if owner is not None:
            owner_title = owner["title"]
            roadmap_id = owner["roadmap_id"]
            roadmap_title = owner["roadmap_title"]
            owner_archived = bool(owner["archived"])
    return {
        **record,
        "ownerTitle": owner_title,
        "roadmapId": roadmap_id,
        "roadmapTitle": roadmap_title,
        "ownerArchived": owner_archived,
    }


def valid_http_url(raw: Any, field: str = "url") -> str:
    link = text(raw, field, required=True, limit=2048).strip()
    url = urlsplit(link)
    if url.scheme not in {"http", "https"} or not url.hostname or url.username or url.password or re.search(r"[\x00-\x20]", link):
        raise AppError(422, "validation", f"{field} must be an absolute HTTP(S) URL")
    return link


def infer_github_reference(kind: str, link: str) -> str:
    path = urlsplit(link).path.strip("/")
    pr_match = re.search(r"(?:^|/)([^/]+/[^/]+)/pull/(\d+)(?:/|$)", path)
    if pr_match:
        return f"{pr_match.group(1)}#{pr_match.group(2)}"
    commit_match = re.search(r"(?:^|/)(?:([^/]+/[^/]+)/)?commit/([0-9a-fA-F]{7,40})(?:/|$)", path)
    if commit_match:
        repo, sha = commit_match.group(1), commit_match.group(2)[:7]
        return f"{repo}@{sha}" if repo else sha
    return ""


def chat_steps(c: sqlite3.Connection, chat_ids: builtins.list[str]) -> dict[str, builtins.list[str]]:
    if not chat_ids:
        return {}
    placeholders = ",".join("?" for _ in chat_ids)
    grouped: dict[str, builtins.list[str]] = {cid: [] for cid in chat_ids}
    for r in c.execute(f"SELECT chat_id,step_id FROM chat_steps WHERE chat_id IN ({placeholders}) ORDER BY created_at,step_id", chat_ids):
        grouped[r["chat_id"]].append(r["step_id"])
    return grouped


def chat_records(c: sqlite3.Connection, rows: builtins.list[Any]) -> builtins.list[dict]:
    steps = chat_steps(c, [r["id"] for r in rows])
    repos = linked_repositories(c, "chat", [r["id"] for r in rows])
    return [{**support_record(r), "stepIds": steps[r["id"]], "repositoryIds": repos.get(r["id"], [])} for r in rows]


# The identities tied to chat IDs, closest tie first, with the column each tie keeps its chat ID in.
TIES = (
    ("registered", "SELECT reg.chat_id AS chat_id,reg.agent_id AS ref FROM communication_credentials reg WHERE {}", "reg.chat_id"),
    ("run", "SELECT ar.external_chat_id AS chat_id,ar.agent_id AS ref FROM agent_runs ar JOIN credentials cred ON cred.id=ar.credential_id "
            "WHERE ar.ended_at IS NULL AND cred.revoked=0 AND {}", "ar.external_chat_id"),
)


def chat_agents(c: sqlite3.Connection, chat_ids: Iterable[str], *, exact: bool) -> dict[str, builtins.list[dict]]:
    """The agent identities tied to each chat ID: to the chat it registered with, and to the chat an
    open run on a live credential reports. Each comes once per chat, with its closest tie as
    `binding`, and `chatId` as that tie stored it. `exact` compares chat IDs character for
    character, as runs report them, and keys the result by them; otherwise they are compared and
    keyed without case or surrounding space, which finds every tie to a session that goes by more
    than one ID."""
    def key(value: str) -> str:
        return value if exact else value.strip().lower()

    keys = builtins.list({key(i) for i in chat_ids if i and i.strip()})
    ties: dict[str, dict[str, tuple[str, str]]] = {}
    for binding, sql, column in TIES:
        match = f"{column} IN ({{}})" if exact else f"lower(trim({column})) IN ({{}})"
        for r in rows_in(c, sql.format(match), keys):
            ties.setdefault(key(r["chat_id"]), {}).setdefault(r["ref"], (binding, r["chat_id"]))
    agents = {r["id"]: r for r in rows_in(c, f"SELECT a.id,a.label,a.avatar,{LIVE_AGENT} AS active FROM communication_agents a WHERE a.id IN ({{}})",
                                          {ref for found in ties.values() for ref in found})}
    order = {tie[0]: place for place, tie in enumerate(TIES)}
    result: dict[str, builtins.list[dict]] = {}
    for chat_id, found in ties.items():
        listed = [{"id": ref, "label": agents[ref]["label"], "avatar": agents[ref]["avatar"], "active": bool(agents[ref]["active"]),
                   "binding": binding, "chatId": stored} for ref, (binding, stored) in found.items() if ref in agents]
        result[chat_id] = sorted(listed, key=lambda a: (order[a["binding"]], a["label"].casefold(), a["id"]))
    return result


def chat_overview(c: sqlite3.Connection, archived: bool = False) -> builtins.list[dict]:
    """Every agent chat with the record it belongs to, the roadmaps that record sits within, and the steps it works on."""
    chats = chat_records(c, c.execute("SELECT * FROM agent_chats WHERE archived=? ORDER BY created_date DESC,created_at DESC,id", (int(archived),)).fetchall())
    owners: dict[tuple[str, str], dict] = {}
    # The roadmap each owner sits directly in: a roadmap is its own, a work item takes its step's roadmap first.
    within: dict[tuple[str, str], str | None] = {}
    roadmaps = {r["id"]: r for r in c.execute("SELECT id,title,archived,parent_id FROM roadmaps")} if chats else {}
    for ch in chats:
        r = roadmaps.get(ch["ownerId"]) if ch["ownerType"] == "roadmap" else None
        if r is not None:
            owners[("roadmap", r["id"])] = {"type": "roadmap", "id": r["id"], "title": r["title"], "archived": bool(r["archived"])}
            within[("roadmap", r["id"])] = r["id"]
    ids = list({ch["ownerId"] for ch in chats if ch["ownerType"] == "item"})
    if ids:
        for r in c.execute(
            f"SELECT id,title,archived,COALESCE((SELECT roadmap_id FROM steps WHERE steps.id=work_items.step_id),roadmap_id) AS roadmap FROM work_items WHERE id IN ({','.join('?' for _ in ids)})",
            ids,
        ):
            owners[("item", r["id"])] = {"type": "item", "id": r["id"], "title": r["title"], "archived": bool(r["archived"])}
            within[("item", r["id"])] = r["roadmap"]

    def path(roadmap_id: str | None) -> builtins.list[dict]:
        """The roadmaps from the top level down to this one; a broken parent chain stops where it breaks."""
        chain: builtins.list[dict] = []
        while roadmap_id is not None and roadmap_id in roadmaps and all(r["id"] != roadmap_id for r in chain):
            row = roadmaps[roadmap_id]
            chain.append({"id": row["id"], "title": row["title"], "archived": bool(row["archived"])})
            roadmap_id = row["parent_id"]
        return chain[::-1]
    steps: dict[str, builtins.list[dict]] = {ch["id"]: [] for ch in chats}
    if chats:
        step_rows = c.execute(
            f"SELECT cs.chat_id,s.id,s.title,s.status,s.retired FROM chat_steps cs JOIN steps s ON s.id=cs.step_id WHERE cs.chat_id IN ({','.join('?' for _ in chats)}) ORDER BY cs.created_at,s.position,s.id",
            [ch["id"] for ch in chats],
        ).fetchall()
        derived = record_kinds.derived_step_statuses(c, [r["id"] for r in step_rows])
        for r in step_rows:
            steps[r["chat_id"]].append({
                "id": r["id"],
                "title": r["title"],
                "status": derived.get(r["id"], r["status"]),
                "retired": bool(r["retired"]),
            })
    # A tracked chat names only the agents tied to its own chat ID, compared exactly, as runs report it.
    agents = chat_agents(c, [ch["chatId"] for ch in chats], exact=True)
    return [{**ch, "owner": owners.get((ch["ownerType"], ch["ownerId"]), {"type": ch["ownerType"], "id": ch["ownerId"], "title": "", "archived": False}),
             "roadmaps": path(within.get((ch["ownerType"], ch["ownerId"]))), "steps": steps[ch["id"]],
             "agents": agents.get(ch["chatId"], [])} for ch in chats]


def session_ties(c: sqlite3.Connection, sessions: builtins.list[dict]) -> builtins.list[dict]:
    """Running sessions with the chats that track them, the agents tied to them, and the chat ID
    to track them by.

    A session goes by its own ID and, when the Claude desktop app runs it, by the desktop
    session's local_ ID too; either ties it, compared without case. A session is tracked by the ID
    its agents registered with or report, closest tie first, so the tracked chat ties to their runs,
    which match it exactly; failing those, by the ID a record already tracks it under, and
    otherwise by its own."""
    ids = {s["sessionId"]: [i for i in (s["sessionId"], s["hostSessionId"]) if i] for s in sessions}
    keys = {i for found in ids.values() for i in found}
    agents = chat_agents(c, keys, exact=False)
    chats = rows_in(c, "SELECT * FROM agent_chats WHERE lower(trim(chat_id)) IN ({})", keys)
    chats.sort(key=lambda ch: (ch["archived"], ch["created_at"], ch["id"]))
    owners = {("item", r["id"]): r for r in rows_in(c, "SELECT id,title FROM work_items WHERE id IN ({})",
                                                     [ch["owner_id"] for ch in chats if ch["owner_type"] == "item"])}
    owners.update((("roadmap", r["id"]), r) for r in rows_in(c, "SELECT id,title FROM roadmaps WHERE id IN ({})",
                                                             [ch["owner_id"] for ch in chats if ch["owner_type"] == "roadmap"]))
    order = {"registered": 0, "run": 1}
    result = []
    for s in sessions:
        own = ids[s["sessionId"]]
        tied: dict[str, dict] = {}
        for agent in (a for key in own for a in agents.get(key, [])):
            if agent["id"] not in tied or order[agent["binding"]] < order[tied[agent["id"]]["binding"]]:
                tied[agent["id"]] = agent
        listed = sorted(tied.values(), key=lambda a: (order[a["binding"]], a["label"].casefold(), a["id"]))
        tracked = [ch for ch in chats if ch["chat_id"].strip().lower() in own]
        references = [a["chatId"] for a in listed] + [ch["chat_id"].strip() for ch in tracked]
        result.append({**s, "chatId": references[0] if references else s["sessionId"], "agents": listed,
                       "tracked": [{"id": ch["id"], "title": ch["title"], "archived": bool(ch["archived"]),
                                    "ownerType": ch["owner_type"], "ownerId": ch["owner_id"],
                                    "ownerTitle": owners[(ch["owner_type"], ch["owner_id"])]["title"]
                                    if (ch["owner_type"], ch["owner_id"]) in owners else ""} for ch in tracked]})
    return result


def pull_requests(c: sqlite3.Connection, submitted_by: str, limit: int, offset: int) -> dict:
    where = "kind='pr' AND archived=0"
    params: tuple[str, ...] = ()
    if submitter := submitted_by.strip().casefold():
        # SQLite's built-in lower() handles only ASCII. Treat every character as literal text.
        c.create_function("casefold", 1, str.casefold, deterministic=True)
        where += " AND instr(casefold(submitted_by), ?) > 0"
        params = (submitter,)
    total = c.execute(f"SELECT COUNT(*) FROM github_refs WHERE {where}", params).fetchone()[0]
    rows = c.execute(
        f"""SELECT g.*, ac.title AS chat_title, COALESCE(w.title, r.title, '') AS owner_title
            FROM (SELECT * FROM github_refs WHERE {where}
                  ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?) AS g
            LEFT JOIN agent_chats ac ON ac.id=g.chat_id
            LEFT JOIN work_items w ON g.owner_type='item' AND w.id=g.owner_id
            LEFT JOIN roadmaps r ON g.owner_type='roadmap' AND r.id=g.owner_id
            ORDER BY g.created_at DESC, g.id DESC""",
        (*params, limit, offset),
    )
    return {"items": [support_record(row) for row in rows], "total": total, "limit": limit, "offset": offset}


def attachments_for_owner(c: sqlite3.Connection, owner_type: str, owner_id: str, *,
                          archived: bool | None = None) -> builtins.list[dict]:
    sql = ("SELECT id,owner_type,owner_id,name,mime,size,sha256,archived,revision,created_at,"
           "(size>0 AND length(content)=0) AS removed FROM attachments WHERE owner_type=? AND owner_id=?")
    params: tuple[str | int, ...] = (owner_type, owner_id)
    if archived is not None:
        sql += " AND archived=?"
        params += (int(archived),)
    return [support_record(row) for row in c.execute(sql + " ORDER BY created_at,id", params)]


def for_owner(c: sqlite3.Connection, owner_type: str, owner_id: str) -> dict:
    note_rows = c.execute(
        f"SELECT * FROM notes WHERE owner_type=? AND owner_id=? ORDER BY {NOTE_ORDER}",
        (owner_type, owner_id),
    ).fetchall()
    result = {"notes": note_records(c, note_rows),
              "attachments": attachments_for_owner(c, owner_type, owner_id)}
    if owner_type in {"item", "roadmap"}:
        result["links"] = [support_record(r) for r in c.execute("SELECT * FROM web_links WHERE owner_type=? AND owner_id=? ORDER BY created_at,id", (owner_type, owner_id))]
        result["chats"] = chat_records(c, c.execute("SELECT * FROM agent_chats WHERE owner_type=? AND owner_id=? ORDER BY created_date DESC,created_at DESC,id", (owner_type, owner_id)).fetchall())
        result["github"] = [
            support_record(r)
            for r in c.execute(
                """SELECT g.*, ac.title AS chat_title
                   FROM github_refs g
                   LEFT JOIN agent_chats ac ON ac.id = g.chat_id
                   WHERE g.owner_type=? AND g.owner_id=?
                   ORDER BY g.created_at, g.id""",
                (owner_type, owner_id),
            )
        ]
    if owner_type == "roadmap":
        result["questions"] = [support_record(r) for r in c.execute("SELECT * FROM roadmap_questions WHERE roadmap_id=? ORDER BY created_at,id", (owner_id,))]
        result["decisions"] = [support_record(r) for r in c.execute("SELECT * FROM roadmap_decisions WHERE roadmap_id=? ORDER BY decided_date DESC,created_at DESC,id", (owner_id,))]
        result["risks"] = [support_record(r) for r in c.execute(f"SELECT * FROM roadmap_risks WHERE roadmap_id=? ORDER BY {RISK_ORDER}", (owner_id,))]
    return result


RISK_SEVERITIES = ("low", "medium", "high")
RISK_STATUSES = ("open", "mitigated", "accepted", "occurred")
# Open risks first, then the most severe, then the oldest.
RISK_ORDER = ("CASE status WHEN 'open' THEN 0 ELSE 1 END, CASE severity WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, "
              "created_at, id")


def for_steps(c: sqlite3.Connection, roadmap_id: str) -> dict[str, dict]:
    """Each step of a roadmap's notes and files, as for_owner gives one step's, in bounded queries for
    the whole roadmap. A step with neither is absent."""
    found: dict[str, dict] = {}
    steps = "SELECT id FROM steps WHERE roadmap_id=?"
    note_rows = c.execute(
        f"SELECT * FROM notes WHERE owner_type='step' AND owner_id IN ({steps}) ORDER BY {NOTE_ORDER}",
        (roadmap_id,),
    ).fetchall()
    for note in note_records(c, note_rows):
        found.setdefault(note["ownerId"], {"notes": [], "attachments": []})["notes"].append(note)
    for r in c.execute("SELECT id,owner_type,owner_id,name,mime,size,sha256,archived,revision,created_at,"
                       "(size>0 AND length(content)=0) AS removed FROM attachments "
                       f"WHERE owner_type='step' AND owner_id IN ({steps}) ORDER BY created_at", (roadmap_id,)):
        found.setdefault(r["owner_id"], {"notes": [], "attachments": []})["attachments"].append(support_record(r))
    return found


def step_support_counts(c: sqlite3.Connection, step_ids: builtins.list[str]) -> dict[str, dict[str, int]]:
    """Active note and attachment counts for each step ID, without loading full note/file payloads."""
    counts = {sid: {"noteCount": 0, "attachmentCount": 0} for sid in step_ids}
    if not step_ids:
        return counts
    for owner_id, total in rows_in(
        c,
        "SELECT owner_id, count(*) FROM notes WHERE owner_type='step' AND archived=0 AND owner_id IN ({}) GROUP BY owner_id",
        step_ids,
    ):
        counts[owner_id]["noteCount"] = int(total)
    for owner_id, total in rows_in(
        c,
        "SELECT owner_id, count(*) FROM attachments WHERE owner_type='step' AND archived=0 AND owner_id IN ({}) GROUP BY owner_id",
        step_ids,
    ):
        counts[owner_id]["attachmentCount"] = int(total)
    return counts


def roadmap_notes(
    c: sqlite3.Connection,
    roadmap_id: str,
    *,
    scope: str = "tree",
    owner_type: str | None = None,
    kind: str | None = None,
    tag: str | None = None,
    pinned: bool | None = None,
    q: str = "",
    archived: bool = False,
    limit: int = 50,
    offset: int = 0,
) -> dict:
    """List roadmap and (in tree scope) step and active sub-roadmap notes, pinned first, with excerpts."""
    if scope not in {"tree", "own"}:
        raise AppError(422, "validation", "scope must be tree or own", {"scope": "invalid"})
    if owner_type is not None and owner_type not in {"roadmap", "step"}:
        raise AppError(422, "validation", "ownerType must be roadmap or step", {"ownerType": "invalid"})
    if kind is not None:
        kind = _note_kind(kind)
    check_owner(c, "roadmap", roadmap_id)
    cte = """
        WITH RECURSIVE family(id, title) AS (
            SELECT id, title FROM roadmaps WHERE id=?
            UNION
            SELECT r.id, r.title
            FROM roadmaps r JOIN family f ON r.parent_id=f.id
            WHERE ?='tree' AND r.archived=0
        ),
        owners(owner_type, owner_id, owner_title, roadmap_id, roadmap_title) AS (
            SELECT 'roadmap', id, title, id, title FROM family
            UNION ALL
            SELECT 'step', s.id, s.title, f.id, f.title
            FROM steps s JOIN family f ON s.roadmap_id=f.id
            WHERE ?='tree' AND (?=1 OR s.retired=0)
        )
    """
    cte_params: builtins.list[Any] = [roadmap_id, scope, scope, int(archived)]
    available_tags = [
        r[0]
        for r in c.execute(
            cte
            + """
            SELECT DISTINCT nt.tag
            FROM owners o
            JOIN notes n ON n.owner_type=o.owner_type AND n.owner_id=o.owner_id
            JOIN note_tags nt ON nt.note_id=n.id
            WHERE n.archived=?
            ORDER BY nt.tag
            """,
            [*cte_params, int(archived)],
        )
    ]
    clauses = ["n.archived=?"]
    params: builtins.list[Any] = [*cte_params, int(archived)]
    if owner_type is not None:
        clauses.append("o.owner_type=?")
        params.append(owner_type)
    if kind is not None:
        clauses.append("n.kind=?")
        params.append(kind)
    if tag is not None and tag.strip():
        clauses.append("EXISTS(SELECT 1 FROM note_tags nt WHERE nt.note_id=n.id AND nt.tag=?)")
        params.append(text(tag, "tag", limit=200).strip().lower())
    if pinned is not None:
        clauses.append("n.pinned_at IS NOT NULL" if pinned else "n.pinned_at IS NULL")
    match = search.prefix_match(text(q, "q", limit=500))
    if match:
        clauses.append("n.id IN (SELECT entity_id FROM search_index WHERE search_index MATCH ? AND type='note')")
        params.append(match)
    where = " AND ".join(clauses)
    total = c.execute(
        cte + f" SELECT COUNT(*) FROM owners o JOIN notes n ON n.owner_type=o.owner_type AND n.owner_id=o.owner_id WHERE {where}",
        params,
    ).fetchone()[0]
    rows = c.execute(
        cte
        + f"""
        SELECT n.id, n.owner_type, n.owner_id, o.owner_title, o.roadmap_id, o.roadmap_title,
               n.title, n.text, n.kind, n.pinned_at, n.archived, n.revision, n.created_at, n.updated_at
        FROM owners o
        JOIN notes n ON n.owner_type=o.owner_type AND n.owner_id=o.owner_id
        WHERE {where}
        ORDER BY n.pinned_at IS NULL, n.pinned_at DESC, n.updated_at DESC, n.created_at DESC, n.id
        LIMIT ? OFFSET ?
        """,
        [*params, limit, offset],
    ).fetchall()
    tags_by_note: dict[str, builtins.list[str]] = {}
    if rows:
        for r in rows_in(c, "SELECT note_id,tag FROM note_tags WHERE note_id IN ({}) ORDER BY tag",
                         [r["id"] for r in rows]):
            tags_by_note.setdefault(r["note_id"], []).append(r["tag"])
    items = []
    for r in rows:
        body = r["text"]
        truncated = len(body) > NOTE_EXCERPT
        items.append({
            "id": r["id"],
            "ownerType": r["owner_type"],
            "ownerId": r["owner_id"],
            "ownerTitle": r["owner_title"],
            "roadmapId": r["roadmap_id"],
            "roadmapTitle": r["roadmap_title"],
            "title": r["title"],
            "excerpt": body[:NOTE_EXCERPT],
            "truncated": truncated,
            "kind": r["kind"],
            "tags": tags_by_note.get(r["id"], []),
            "pinned": r["pinned_at"] is not None,
            "pinnedAt": r["pinned_at"],
            "archived": bool(r["archived"]),
            "revision": r["revision"],
            "createdAt": r["created_at"],
            "updatedAt": r["updated_at"],
        })
    return {"items": items, "total": total, "limit": limit, "offset": offset, "tags": available_tags}


def roadmap_attachments(c: sqlite3.Connection, roadmap_id: str) -> list[dict]:
    """Active attachment metadata below the selected roadmap. An archived roadmap
    remains accessible when opened directly; traversal follows active sub-roadmaps.
    """
    check_owner(c, "roadmap", roadmap_id, files=True)
    rows = c.execute(
        """
        WITH RECURSIVE family(id, title) AS (
            SELECT id, title FROM roadmaps WHERE id=?
            UNION
            SELECT r.id, r.title
            FROM roadmaps r JOIN family f ON r.parent_id=f.id
            WHERE r.archived=0
        ),
        family_steps AS (
            SELECT s.id, s.title, s.retired, s.roadmap_id
            FROM steps s JOIN family f ON s.roadmap_id=f.id
        ),
        owners(owner_type, owner_id, owner_title, roadmap_id, roadmap_title) AS (
            SELECT 'roadmap', id, title, id, title FROM family
            UNION ALL
            SELECT 'step', s.id, s.title, f.id, f.title
            FROM family_steps s JOIN family f ON s.roadmap_id=f.id
            WHERE s.retired=0
            UNION ALL
            SELECT 'item', w.id, w.title, f.id, f.title
            FROM work_items w
            LEFT JOIN family_steps s ON w.step_id=s.id
            JOIN family f ON f.id=coalesce(s.roadmap_id, w.roadmap_id)
            WHERE w.archived=0
        )
        SELECT a.id, a.owner_type, a.owner_id, a.name, a.mime, a.size, a.sha256,
               a.archived, a.revision, a.created_at, (a.size>0 AND length(a.content)=0) AS removed,
               o.owner_title, o.roadmap_id, o.roadmap_title AS roadmapTitle
        FROM owners o JOIN attachments a ON a.owner_type=o.owner_type AND a.owner_id=o.owner_id
        WHERE a.archived=0
        ORDER BY a.created_at, a.id
        """,
        (roadmap_id,),
    )
    return [support_record(row) for row in rows]


def apply(c: sqlite3.Connection, actor: dict, action: str, p: dict, *, moved_to: dict | None = None) -> dict:
    """Create or change a supporting record. `moved_to` is for continue_chats alone: the tracked chat
    that takes over the steps a chat.update takes off this one, which each step's history names."""
    kind, verb = action.split(".", 1)
    table = {
        "note": "notes",
        "attachment": "attachments",
        "link": "web_links",
        "chat": "agent_chats",
        "github": "github_refs",
        "question": "roadmap_questions",
        "decision": "roadmap_decisions",
        "risk": "roadmap_risks",
    }[kind]
    creating = verb == "create"
    row = None if creating else c.execute(f"SELECT * FROM {table} WHERE id=?", (p.get("id", ""),)).fetchone()
    if not creating:
        require_revision(row, p.get("revision"))
    if kind == "question" and verb in {"update", "recover"}:
        approval = c.execute("SELECT id FROM discussion_approvals WHERE source_question_id=?", (p["id"],)).fetchone()
        if approval:
            raise AppError(409, "question_reissued", "This question was reissued as an approval request",
                           {"approvalId": approval["id"]})
    before = (note_records(c, [row])[0] if kind == "note" else support_record(row)) if row else None
    if kind == "chat" and before is not None:
        before["repositoryIds"] = linked_repositories(c, "chat", [before["id"]]).get(before["id"], [])
        before["stepIds"] = chat_steps(c, [before["id"]])[before["id"]]
    val: dict[str, Any]
    if verb in {"archive", "recover"}:
        assert row is not None
        if kind == "note" and verb == "recover" and row["owner_type"] == "item":
            pad = scratchpad.find(c, row["owner_id"])
            if pad is not None and pad[0] != row["id"]:
                raise AppError(409, "conflict", "This work item already has a scratchpad; copy what you need from this note into it")
        c.execute(f"UPDATE {table} SET archived=?,revision=revision+1 WHERE id=?", (int(verb == "archive"), row["id"]))
    elif kind == "note" and verb in {"create", "update"}:
        stamp = now()
        val = before.copy() if before else {
            "id": uid(), "ownerType": p.get("ownerType"), "ownerId": p.get("ownerId"),
            "title": "", "text": "", "kind": "general", "tags": [],
            "pinned": False, "pinnedAt": None, "createdAt": stamp, "updatedAt": stamp, "revision": 0,
        }
        check_owner(c, val["ownerType"], val["ownerId"])
        if val["ownerType"] == "proposal":
            raise AppError(422, "validation", "Use proposal rationale for proposed notes")
        content_changed = creating
        for k in ("title", "text"):
            if k in p and p[k] is not None:
                next_val = text(p[k], k, limit=2000 if k == "title" else 1_000_000)
                if next_val != val[k]:
                    content_changed = True
                val[k] = next_val
        if "kind" in p and p["kind"] is not None:
            next_kind = _note_kind(p["kind"])
            if next_kind != val["kind"]:
                content_changed = True
            val["kind"] = next_kind
        if "tags" in p and p["tags"] is not None:
            next_tags = _note_tags(p["tags"])
            if next_tags != val["tags"]:
                content_changed = True
            val["tags"] = next_tags
        if "pinned" in p and p["pinned"] is not None:
            if not isinstance(p["pinned"], bool):
                raise AppError(422, "validation", "pinned must be true or false", {"pinned": "invalid"})
            if p["pinned"]:
                val["pinnedAt"] = val["pinnedAt"] or stamp
                val["pinned"] = True
            else:
                val["pinnedAt"] = None
                val["pinned"] = False
        if val["ownerType"] == "item" and (val["pinned"] or val["kind"] != "general" or val["tags"]):
            raise AppError(
                422,
                "validation",
                "Pinning, categories, and tags are only supported on roadmap and step notes",
            )
        # A scratchpad may be emptied; other notes need something in them.
        if val["ownerType"] != "item" and not val["title"].strip() and not val["text"].strip():
            raise AppError(422, "validation", "A note needs a title or text")
        # A work item has one scratchpad, its only active note (v8).
        if creating and val["ownerType"] == "item" and scratchpad.find(c, val["ownerId"]):
            raise AppError(409, "conflict", "This work item already has a scratchpad; edit it instead")
        updated_at = stamp if content_changed else val["updatedAt"]
        c.execute(
            "INSERT INTO notes(id,owner_type,owner_id,title,text,archived,revision,created_at,updated_at,pinned_at,kind) "
            "VALUES(?,?,?,?,?,?,?,?,?,?,?) "
            "ON CONFLICT(id) DO UPDATE SET title=excluded.title,text=excluded.text,updated_at=excluded.updated_at,"
            "revision=excluded.revision,pinned_at=excluded.pinned_at,kind=excluded.kind",
            (val["id"], val["ownerType"], val["ownerId"], val["title"], val["text"], 0, val["revision"] + 1,
             val["createdAt"], updated_at, val["pinnedAt"], val["kind"]),
        )
        if creating or ("tags" in p and p["tags"] is not None):
            _set_note_tags(c, val["id"], val["tags"])
        p = {**p, "id": val["id"]}
    elif kind == "link" and verb in {"create", "update"}:
        val = before.copy() if before else {"id": uid(), "ownerType": p.get("ownerType"), "ownerId": p.get("ownerId"), "url": "", "title": "", "description": "", "createdAt": now(), "revision": 0}
        if val["ownerType"] not in {"item", "roadmap"}:
            raise AppError(422, "validation", "Links must belong to a work item or roadmap")
        check_owner(c, val["ownerType"], val["ownerId"])
        for k in ("url", "title", "description"):
            if k in p and p[k] is not None:
                val[k] = p[k]
        val["url"] = valid_http_url(val["url"], "url")
        val["title"] = text(val["title"], "title", limit=1000).strip()
        val["description"] = text(val["description"], "description", limit=100_000).strip()
        c.execute(
            "INSERT INTO web_links(id,owner_type,owner_id,url,title,description,archived,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET url=excluded.url,title=excluded.title,description=excluded.description,revision=excluded.revision,updated_at=excluded.updated_at",
            (val["id"], val["ownerType"], val["ownerId"], val["url"], val["title"], val["description"], 0, val["revision"] + 1, val["createdAt"], now()),
        )
        p = {**p, "id": val["id"]}
    elif kind == "chat" and verb in {"create", "update"}:
        default_date = today(setting(c, "timezone", "America/Chicago"))
        val = before.copy() if before else {"id": uid(), "ownerType": p.get("ownerType"), "ownerId": p.get("ownerId"), "chatId": "", "title": "", "createdDate": default_date,
                                            "provider": "", "model": "", "repos": [], "stepIds": [], "createdAt": now(), "revision": 0}
        if val["ownerType"] not in {"item", "roadmap"}:
            raise AppError(422, "validation", "Agent chats must belong to a work item or roadmap")
        check_owner(c, val["ownerType"], val["ownerId"])
        if p.get("repos") is not None and repository_labels(p["repos"]) != val["repos"]:
            # K8: the labels a chat already has stay readable, and v24 linked the ones that name a
            # repository; a chat takes no new ones. Sending its labels back unchanged is no change.
            raise AppError(422, "validation", "Free-text repository labels are retired: link repositories from the "
                           "catalog instead, with repositoryIds", {"repos": "retired"})
        for k in ("chatId", "title", "createdDate", "provider", "model", "repos", "stepIds"):
            if k in p and p[k] is not None:
                val[k] = p[k]
        val["chatId"] = text(val["chatId"], "chatId", required=True, limit=500)
        val["title"] = text(val["title"], "title", required=True, limit=1000)
        raw_date = str(val.get("createdDate") or "").strip()
        val["createdDate"] = valid_date(raw_date) if raw_date else default_date
        val["provider"] = text(val["provider"], "provider", limit=200).strip()
        val["model"] = text(val["model"], "model", limit=200).strip()
        val["repos"] = repository_labels(val["repos"])
        previous = before["stepIds"] if before else []
        assigned = _chat_step_ids(c, val, previous)
        c.execute(
            "INSERT INTO agent_chats(id,owner_type,owner_id,chat_id,title,created_date,archived,revision,created_at,updated_at,provider,model,repos) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET chat_id=excluded.chat_id,title=excluded.title,created_date=excluded.created_date,provider=excluded.provider,model=excluded.model,repos=excluded.repos,revision=excluded.revision,updated_at=excluded.updated_at",
            (val["id"], val["ownerType"], val["ownerId"], val["chatId"], val["title"], val["createdDate"], 0, val["revision"] + 1, val["createdAt"], now(),
             val["provider"], val["model"], json.dumps(val["repos"])),
        )
        _assign_steps(c, actor, val, previous, assigned, moved_to)
        p = {**p, "id": val["id"]}
    elif kind == "github" and verb in {"create", "update"}:
        val = before.copy() if before else {"id": uid(), "ownerType": p.get("ownerType"), "ownerId": p.get("ownerId"), "kind": "pr", "url": "", "reference": "", "title": "", "description": "", "chatId": None, "submittedBy": "", "createdAt": now(), "revision": 0}
        if val["ownerType"] not in {"item", "roadmap"}:
            raise AppError(422, "validation", "GitHub references must belong to a work item or roadmap")
        check_owner(c, val["ownerType"], val["ownerId"])
        for k in ("kind", "url", "reference", "title", "description", "chatId", "submittedBy"):
            if k in p and (k == "chatId" or p[k] is not None):
                val[k] = p[k]
        if val["kind"] not in {"commit", "pr"}:
            raise AppError(422, "validation", "GitHub reference kind must be commit or pr")
        val["url"] = valid_http_url(val["url"], "url")
        val["reference"] = text(val["reference"], "reference", limit=300).strip() or infer_github_reference(val["kind"], val["url"])
        val["title"] = text(val["title"], "title", limit=1000).strip()
        val["description"] = text(val["description"], "description", limit=100_000).strip()
        val["submittedBy"] = text(val["submittedBy"], "submittedBy", limit=800).strip() if val["kind"] == "pr" else ""
        if val["chatId"]:
            if not isinstance(val["chatId"], str):
                raise AppError(422, "validation", "Invalid chatId")
            val["chatId"] = _github_chat_id(c, val["ownerType"], val["ownerId"], val["chatId"])
        else:
            val["chatId"] = None
        c.execute(
            """INSERT INTO github_refs(id,owner_type,owner_id,kind,url,reference,title,description,
                                       chat_id,archived,revision,created_at,updated_at,submitted_by)
               VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)
               ON CONFLICT(id) DO UPDATE SET kind=excluded.kind,url=excluded.url,reference=excluded.reference,
                   title=excluded.title,description=excluded.description,chat_id=excluded.chat_id,
                   revision=excluded.revision,updated_at=excluded.updated_at,submitted_by=excluded.submitted_by""",
            (val["id"], val["ownerType"], val["ownerId"], val["kind"], val["url"], val["reference"], val["title"],
             val["description"], val["chatId"], 0, val["revision"] + 1, val["createdAt"], now(), val["submittedBy"]),
        )
        p = {**p, "id": val["id"]}
    elif kind == "question" and verb in {"create", "update"}:
        val = before.copy() if before else {"id": uid(), "roadmapId": p.get("roadmapId"), "title": "", "details": "", "answer": "", "status": "open", "createdAt": now(), "revision": 0}
        check_owner(c, "roadmap", val["roadmapId"])
        for k in ("title", "details", "answer", "status"):
            if k in p and p[k] is not None:
                val[k] = p[k]
        val["title"] = text(val["title"], "title", required=True, limit=1000)
        val["details"] = text(val["details"], "details", limit=100_000)
        val["answer"] = text(val["answer"], "answer", limit=100_000)
        if val["status"] not in {"open", "answered"}:
            raise AppError(422, "validation", "Question status must be open or answered", {"status": "invalid"})
        # Reopening keeps the earlier answer; only an answered question needs one.
        if val["status"] == "answered" and not val["answer"].strip():
            raise AppError(422, "validation", "Write an answer before marking the question answered", {"answer": "required"})
        c.execute(
            "INSERT INTO roadmap_questions(id,roadmap_id,title,details,answer,status,archived,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,details=excluded.details,answer=excluded.answer,status=excluded.status,revision=excluded.revision,updated_at=excluded.updated_at",
            (val["id"], val["roadmapId"], val["title"], val["details"], val["answer"], val["status"], 0, val["revision"] + 1, val["createdAt"], now()),
        )
        p = {**p, "id": val["id"]}
    elif kind == "decision" and verb in {"create", "update"}:
        default_date = today(setting(c, "timezone", "America/Chicago"))
        val = before.copy() if before else {"id": uid(), "roadmapId": p.get("roadmapId"), "title": "", "rationale": "", "decidedDate": default_date, "createdAt": now(), "revision": 0}
        check_owner(c, "roadmap", val["roadmapId"])
        for k in ("title", "rationale", "decidedDate"):
            if k in p and p[k] is not None:
                val[k] = p[k]
        val["title"] = text(val["title"], "title", required=True, limit=1000)
        val["rationale"] = text(val["rationale"], "rationale", limit=100_000)
        raw_date = str(val.get("decidedDate") or "").strip()
        if raw_date:
            val["decidedDate"] = valid_date(raw_date)
        elif before is None:
            val["decidedDate"] = default_date
        else:
            # A blank date must not quietly redate a decision recorded earlier.
            raise AppError(422, "validation", "Give the date the decision was made", {"decidedDate": "required"})
        c.execute(
            "INSERT INTO roadmap_decisions(id,roadmap_id,title,rationale,decided_date,archived,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,rationale=excluded.rationale,decided_date=excluded.decided_date,revision=excluded.revision,updated_at=excluded.updated_at",
            (val["id"], val["roadmapId"], val["title"], val["rationale"], val["decidedDate"], 0, val["revision"] + 1, val["createdAt"], now()),
        )
        p = {**p, "id": val["id"]}
    elif kind == "risk" and verb in {"create", "update"}:
        val = before.copy() if before else {"id": uid(), "roadmapId": p.get("roadmapId"), "stepId": None, "title": "", "details": "",
                                            "mitigation": "", "severity": "medium", "status": "open", "createdAt": now(), "revision": 0}
        check_owner(c, "roadmap", val["roadmapId"])
        for k in ("title", "details", "mitigation", "severity", "status"):
            if k in p and p[k] is not None:
                val[k] = p[k]
        val["title"] = text(val["title"], "title", required=True, limit=1000)
        val["details"] = text(val["details"], "details", limit=100_000)
        val["mitigation"] = text(val["mitigation"], "mitigation", limit=100_000)
        if val["severity"] not in RISK_SEVERITIES:
            raise AppError(422, "validation", "Risk severity must be low, medium or high", {"severity": "invalid"})
        if val["status"] not in RISK_STATUSES:
            raise AppError(422, "validation", "Risk status must be open, mitigated, accepted or occurred", {"status": "invalid"})
        # stepId is optional; an empty string unlinks the step. A step named anew must be a live step of
        # this roadmap. A link kept from before stays even once its step is removed, so history reads true.
        if "stepId" in p and p["stepId"] is not None:
            step_id = p["stepId"] or None
            if step_id is not None and step_id != val["stepId"]:
                step = c.execute("SELECT roadmap_id,retired FROM steps WHERE id=?", (step_id,)).fetchone()
                if step is None or step["roadmap_id"] != val["roadmapId"] or step["retired"]:
                    raise AppError(422, "validation", "A risk can point only at a step of its own roadmap", {"stepId": "invalid"})
            val["stepId"] = step_id
        c.execute(
            "INSERT INTO roadmap_risks(id,roadmap_id,step_id,title,details,mitigation,severity,status,archived,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET step_id=excluded.step_id,title=excluded.title,details=excluded.details,mitigation=excluded.mitigation,severity=excluded.severity,status=excluded.status,revision=excluded.revision,updated_at=excluded.updated_at",
            (val["id"], val["roadmapId"], val["stepId"], val["title"], val["details"], val["mitigation"], val["severity"], val["status"], 0, val["revision"] + 1, val["createdAt"], now()),
        )
        p = {**p, "id": val["id"]}
    elif kind == "attachment" and creating:
        # Only an applied proposal attaches a file this way: a copy of evidence uploaded to it,
        # so the proposal keeps the file it was reviewed with. The person uploads directly.
        owner_type, owner_id = p.get("ownerType"), p.get("ownerId")
        if not (isinstance(owner_type, str) and owner_type in FILE_OWNERS.keys() - {"proposal"} and isinstance(owner_id, str)):
            raise AppError(422, "validation", "Files belong to a work item, roadmap, step, repository or resource")
        source = evidence_file(c, p.get("proposalId"), p.get("attachmentId"))
        _check_file_destination(c, owner_type, owner_id)
        identity = uid()
        c.execute("INSERT INTO attachments(id,owner_type,owner_id,name,mime,size,sha256,content,archived,revision,created_at) "
                  "SELECT ?,?,?,name,mime,size,sha256,content,0,1,? FROM attachments WHERE id=?",
                  (identity, owner_type, owner_id, now(), source["id"]))
        p = {**p, "id": identity}
    else:
        raise AppError(422, "operation", "Unsupported supporting-record operation")
    if kind == "github":
        after = support_record(
            c.execute(
                "SELECT g.*, ac.title AS chat_title FROM github_refs g LEFT JOIN agent_chats ac ON ac.id=g.chat_id WHERE g.id=?",
                (p["id"],),
            ).fetchone()
        )
    elif kind == "chat":
        if "repositoryIds" in p:
            replace_repository_associations(c, "chat", p["id"], p["repositoryIds"])
        after = chat_records(c, [c.execute("SELECT * FROM agent_chats WHERE id=?", (p["id"],)).fetchone()])[0]
    elif kind == "note":
        after = note_records(c, [c.execute("SELECT * FROM notes WHERE id=?", (p["id"],)).fetchone()])[0]
    else:
        after = support_record(c.execute(f"SELECT * FROM {table} WHERE id=?", (p["id"],)).fetchone())
    if kind == "note":
        search.put(c, after["id"], "note", after["title"], _note_search_body(after), after["ownerId"], after["archived"])
    elif kind == "attachment" and after.get("ownerType") != "proposal":
        search.put(c, after["id"], "attachment", after.get("name", ""), "", after["ownerId"], after["archived"])
    elif kind == "link":
        search.put(c, after["id"], "link", after.get("title") or after["url"], (after["url"] + "\n" + after.get("description", "")).strip(), after["ownerId"], after["archived"])
    elif kind == "chat":
        search.put(c, after["id"], "chat", after["title"], " ".join([after["chatId"], after["createdDate"], after["provider"], after["model"], *after["repos"]]).strip(), after["ownerId"], after["archived"])
    elif kind == "github":
        search.put(c, after["id"], "github", after.get("title") or after.get("reference") or after["url"], f"{after['kind']} {after.get('reference', '')} {after['url']}\n{after.get('description', '')}".strip(), after["ownerId"], after["archived"])
    elif kind == "question":
        search.put(c, after["id"], "question", after["title"], (after["details"] + "\n" + after["answer"]).strip(), after["roadmapId"], after["archived"])
    elif kind == "decision":
        search.put(c, after["id"], "decision", after["title"], after["rationale"], after["roadmapId"], after["archived"])
    elif kind == "risk":
        search.put(c, after["id"], "risk", after["title"], (after["details"] + "\n" + after["mitigation"]).strip(), after["roadmapId"], after["archived"])
    elif kind == "attachment":
        # Proposal evidence lands here: unapproved files never appear in global search.
        search.remove(c, after["id"])
    event(c, actor, action, p["id"], before, after)
    return after


def _github_chat_id(c: sqlite3.Connection, owner_type: str, owner_id: str, chat_ref: str) -> str:
    """Resolve a GitHub reference's chat by record ID or external chatId on this record or its linked roadmap/items."""
    ref = chat_ref.strip()
    if not ref:
        raise AppError(422, "validation", "Agent chat does not belong to this record")
    row = c.execute(
        """SELECT id FROM agent_chats
           WHERE owner_type=? AND owner_id=? AND (id=? OR chat_id=?)
           ORDER BY CASE WHEN id=? THEN 0 ELSE 1 END, archived ASC, created_at DESC, id DESC""",
        (owner_type, owner_id, ref, ref, ref),
    ).fetchone()
    if row is not None:
        return row["id"]
    if owner_type == "item":
        row = c.execute(
            """SELECT ac.id FROM agent_chats ac
               JOIN work_items w ON w.id=?
               LEFT JOIN steps s ON s.id=w.step_id
               WHERE ac.owner_type='roadmap'
                 AND ac.owner_id=COALESCE(s.roadmap_id, w.roadmap_id)
                 AND (ac.id=? OR ac.chat_id=?)
               ORDER BY CASE WHEN ac.id=? THEN 0 ELSE 1 END, ac.archived ASC, ac.created_at DESC, ac.id DESC""",
            (owner_id, ref, ref, ref),
        ).fetchone()
    elif owner_type == "roadmap":
        row = c.execute(
            """SELECT ac.id FROM agent_chats ac
               JOIN work_items w ON ac.owner_type='item' AND ac.owner_id=w.id
               LEFT JOIN steps s ON s.id=w.step_id
               WHERE COALESCE(s.roadmap_id, w.roadmap_id)=?
                 AND (ac.id=? OR ac.chat_id=?)
               ORDER BY CASE WHEN ac.id=? THEN 0 ELSE 1 END, ac.archived ASC, ac.created_at DESC, ac.id DESC""",
            (owner_id, ref, ref, ref),
        ).fetchone()
    if row is not None:
        return row["id"]
    raise AppError(422, "validation", "Agent chat does not belong to this record")


def _chat_step_ids(c: sqlite3.Connection, chat: dict, kept: builtins.list[str]) -> builtins.list[str]:
    """Validate a chat's complete step assignment; a retired step may stay but not be added."""
    step_ids = chat["stepIds"]
    if not isinstance(step_ids, list) or len(step_ids) > 500 or not all(isinstance(s, str) for s in step_ids):
        raise AppError(422, "validation", "stepIds must be a list of at most 500 step ids")
    step_ids = list(dict.fromkeys(step_ids))
    if step_ids and chat["ownerType"] != "roadmap":
        raise AppError(422, "validation", "Only a roadmap's agent chats can be assigned to steps")
    for step_id in step_ids:
        row = c.execute("SELECT roadmap_id,retired FROM steps WHERE id=?", (step_id,)).fetchone()
        if row is None or row["roadmap_id"] != chat["ownerId"]:
            raise AppError(422, "validation", "Assigned steps must belong to the chat's roadmap")
        if row["retired"] and step_id not in kept:
            raise AppError(409, "conflict", "Retired steps cannot take on agent chats")
    return step_ids


def _assign_steps(c: sqlite3.Connection, actor: dict, chat: dict,
                  previous: builtins.list[str], assigned: builtins.list[str], moved_to: dict | None = None) -> None:
    # Each step's own history records which chats took it on or let it go: a chat taken off a step
    # names no successor (_taken_off counts only those), one that continued elsewhere names its new chat.
    summary = {k: chat[k] for k in ("id", "chatId", "title", "provider", "model")}
    for step_id in previous:
        if step_id not in assigned:
            c.execute("DELETE FROM chat_steps WHERE chat_id=? AND step_id=?", (chat["id"], step_id))
            event(c, actor, "chat.unassign", step_id, summary, moved_to)
    stamp = now()
    for step_id in assigned:
        if step_id not in previous:
            c.execute("INSERT INTO chat_steps(chat_id,step_id,created_at) VALUES(?,?,?)", (chat["id"], step_id, stamp))
            event(c, actor, "chat.assign", step_id, None, summary)


# The work an agent tracks its own chat on, by the table each lives in.
CHAT_OWNERS = {"item": ("work_items", "work item"), "roadmap": ("roadmaps", "roadmap")}


def _lineage(c: sqlite3.Connection, record_id: str) -> builtins.list[str]:
    """A tracked chat's record and every record it continues (continue_chats), however far back."""
    found, pending = [record_id], [record_id]
    while pending:
        for (before,) in c.execute("SELECT json_extract(before_json,'$.id') FROM events WHERE entity_id=? AND kind='chat.continue'",
                                   (pending.pop(),)).fetchall():
            if before and before not in found:
                found.append(before)
                pending.append(before)
    return found


def _taken_off(c: sqlite3.Connection, record_id: str, step_ids: builtins.list[str]) -> builtins.list[str]:
    """The steps of step_ids that this tracked chat, or one it continues, was taken off.

    Only an update to a chat takes it off a step, the person's own or a proposal they let apply
    (_assign_steps), and each records chat.unassign in the step's history with nothing after it. A
    continuation also takes steps off the old chat, but its chat.unassign names the chat that took
    them over, so it never counts: the identity may come back to that chat later."""
    if not step_ids:
        return []
    lineage = _lineage(c, record_id)
    marks = ",".join("?" for _ in lineage)
    return [step_id for step_id in step_ids if c.execute(
        "SELECT 1 FROM events WHERE entity_id=? AND kind='chat.unassign' AND json_type(after_json)='null' "
        f"AND json_extract(before_json,'$.id') IN ({marks})", (step_id, *lineage)).fetchone()]


def continue_chats(c: sqlite3.Connection, actor: dict, old_chat: str, new_chat: str) -> builtins.list[dict]:
    """The chat an identity continues in takes over where its old chat is tracked
    (registration.continue_identity).

    On each active work item or roadmap that tracks the old chat, the new chat is tracked too, under
    the old one's title, provider, model and active repositories, unless the person archived the new
    chat there. It takes over the old chat's steps that are still in the plan, apart from any the new
    chat was taken off. The old chat stays tracked, with its transcript, its GitHub references and any
    step the new one did not take. What the person archived stays out: an archived record of the old
    chat is not carried over, and work they archived takes no new chat. Each new record notes the one
    it continues (chat.continue), so a step the person took the old chat off stays off the new one
    (_taken_off), and each step it takes names it in the old chat's chat.unassign, so moving the step
    never reads as taking the old chat off it. The records belong to the chat, not to one identity, so
    they move even when another identity registered with the old chat. Returns the new chat's records
    with their owners' titles and their steps' titles, each with `created`, once each: the person may
    have tracked the old chat twice on one record."""
    result: dict[str, dict] = {}
    for old in c.execute("SELECT * FROM agent_chats WHERE chat_id=? AND archived=0 ORDER BY created_at,id", (old_chat,)).fetchall():
        kind, owner_id = old["owner_type"], old["owner_id"]
        owner = c.execute(f"SELECT title,archived FROM {CHAT_OWNERS[kind][0]} WHERE id=?", (owner_id,)).fetchone()
        if owner is None or owner["archived"]:
            continue
        new = c.execute("SELECT * FROM agent_chats WHERE owner_type=? AND owner_id=? AND chat_id=? ORDER BY archived,created_at,id",
                        (kind, owner_id, new_chat)).fetchone()
        if new is not None and new["archived"]:
            continue
        steps = chat_steps(c, [old["id"]])[old["id"]]
        in_plan = {r["id"] for r in rows_in(c, "SELECT id,roadmap_id,retired FROM steps WHERE id IN ({})", steps)
                   if r["roadmap_id"] == owner_id and not r["retired"]}
        held = chat_steps(c, [new["id"]])[new["id"]] if new is not None else []
        refused = set(_taken_off(c, new["id"], [s for s in steps if s in in_plan and s not in held])) if new is not None else set()
        moving = [s for s in steps if s in in_plan and s not in refused]
        if new is None:
            repositories = [r["id"] for r in rows_in(c, "SELECT id,archived,merged_into FROM repositories WHERE id IN ({})",
                                                     linked_repositories(c, "chat", [old["id"]]).get(old["id"], []))
                            if not r["archived"] and r["merged_into"] is None]
            record = apply(c, actor, "chat.create", {"ownerType": kind, "ownerId": owner_id, "chatId": new_chat, "title": old["title"],
                                                     "provider": old["provider"], "model": old["model"], "stepIds": moving,
                                                     "repositoryIds": repositories})
        elif any(s not in held for s in moving):
            record = apply(c, actor, "chat.update", {"id": new["id"], "revision": new["revision"],
                                                     "stepIds": [*held, *(s for s in moving if s not in held)]})
        else:
            record = chat_records(c, [new])[0]
        summary = ("id", "chatId", "title", "provider", "model")
        successor = {k: record[k] for k in summary}
        if moving:
            apply(c, actor, "chat.update", {"id": old["id"], "revision": old["revision"], "stepIds": [s for s in steps if s not in moving]},
                  moved_to=successor)
        event(c, actor, "chat.continue", record["id"], {k: support_record(old)[k] for k in summary}, successor)
        titles = {r["id"]: r["title"] for r in rows_in(c, "SELECT id,title FROM steps WHERE id IN ({})", record["stepIds"])}
        created = new is None or result.get(record["id"], {}).get("created", False)
        result[record["id"]] = {"id": record["id"], "ownerType": kind, "ownerId": owner_id, "ownerTitle": owner["title"],
                                "title": record["title"], "steps": [{"id": s, "title": titles[s]} for s in record["stepIds"]],
                                "created": created}
    return builtins.list(result.values())


def track_own_chat(c: sqlite3.Connection, actor: dict, p: dict) -> dict:
    """An agent tracks the chat it registered with on a work item or roadmap, and on steps of that
    roadmap, without a proposal: the person asked for agents to do this themselves.

    Only the identity's registered chat counts, as when its reported work tracks it
    (coordination._track_chat), so an agent cannot fill work with chats by naming them. Where that
    chat is tracked already, it takes on the steps named and nothing else changes. What the person
    decided stays: a chat they archived there stays archived, and a step it was taken off, by them
    or by a proposal they let apply, is not assigned again, nor one they took a chat it continues
    off (continue_chats). Returns the chat with `created`."""
    if actor["kind"] != "agent":
        raise AppError(403, "forbidden", "Agents track their own chats here; add a chat under Agent chats")
    agent = communication_actor(c, actor)
    chat_id = identity_chat(c, agent["id"])
    if chat_id is None:
        raise AppError(403, "agent_scope", "Only an identity registered with its chat tracks it this way; register one "
                       "for your chat, or propose chat.create")
    table, kind = CHAT_OWNERS[p["ownerType"]]
    owner_id = text(p["ownerId"], "ownerId", required=True, limit=200)
    owner = c.execute(f"SELECT archived FROM {table} WHERE id=?", (owner_id,)).fetchone()
    if owner is None:
        raise AppError(404, "not_found", "Owner does not exist")
    if owner["archived"]:
        raise AppError(409, "archived", f"This {kind} is archived and takes no new chats")
    step_ids = list(dict.fromkeys(p.get("stepIds") or []))
    repo_ids = list(dict.fromkeys(p.get("repositoryIds") or []))
    # An active record before an archived one: the person may have tracked the chat there twice.
    row = c.execute("SELECT * FROM agent_chats WHERE owner_type=? AND owner_id=? AND chat_id=? ORDER BY archived,created_at,id",
                    (p["ownerType"], owner_id, chat_id)).fetchone()
    if row is None:
        title = agent["label"] if p.get("title") is None else p["title"]
        tracked = apply(c, actor, "chat.create", {"ownerType": p["ownerType"], "ownerId": owner_id, "chatId": chat_id,
                                                  "title": title, "provider": p.get("provider", ""),
                                                  "model": p.get("model", ""), "stepIds": step_ids,
                                                  "repositoryIds": repo_ids})
        return {**tracked, "created": True}
    if row["archived"]:
        raise AppError(409, "archived", f"The person archived your chat on this {kind}; it stays archived unless they recover it",
                       {"id": row["id"]})
    current = chat_steps(c, [row["id"]])[row["id"]]
    added = [step_id for step_id in step_ids if step_id not in current]
    taken_off = _taken_off(c, row["id"], added)
    if taken_off:
        raise AppError(403, "forbidden", "Your chat was taken off that step; ask the person to assign it again",
                       {"stepIds": taken_off})
    current_repos = linked_repositories(c, "chat", [row["id"]]).get(row["id"], [])
    added_repos = [repo_id for repo_id in repo_ids if repo_id not in current_repos]
    if not added and not added_repos:
        return {**chat_records(c, [row])[0], "created": False}
    update: dict[str, Any] = {"id": row["id"], "revision": row["revision"]}
    if added:
        update["stepIds"] = [*current, *added]
    if added_repos:
        update["repositoryIds"] = [*current_repos, *added_repos]
    tracked = apply(c, actor, "chat.update", update)
    return {**tracked, "created": False}


def _check_file_destination(c: sqlite3.Connection, owner_type: str, owner_id: str) -> None:
    owner = check_owner(c, owner_type, owner_id, files=True)
    if owner_type == "repository":
        repository_takes_files(c, owner_id)
    elif owner_type == "resource" and owner["archived"]:
        raise AppError(409, "archived", "Recover this page before attaching files to it", {"resourceId": owner_id})


def upload(c: sqlite3.Connection, actor: dict, owner_type: str, owner_id: str,
           name: str, mime: str, content: bytes, proposals: Any) -> dict:
    _check_file_destination(c, owner_type, owner_id)
    if owner_type == "proposal":
        proposals.check_upload(c, owner_id, actor, len(content))
    if not content or len(content) > FILE_LIMIT:
        raise AppError(413 if content else 422, "file_size", "Attach a nonempty file up to 25,000,000 bytes")
    name = PureWindowsPath(name.replace("/", "\\")).name
    name = "".join(ch for ch in name if ord(ch) >= 32 and ord(ch) != 127)[:200]
    if name in {"", ".", ".."}:
        raise AppError(422, "validation", "A filename is required")
    mime = mime.split(";", 1)[0].lower().strip()
    if not re.fullmatch(r"[a-z0-9!#$&^_.+-]+/[a-z0-9!#$&^_.+-]+", mime):
        mime = "application/octet-stream"
    identity = uid()
    c.execute("INSERT INTO attachments(id,owner_type,owner_id,name,mime,size,sha256,content,archived,revision,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)", (identity, owner_type, owner_id, name, mime, len(content), hashlib.sha256(content).hexdigest(), content, 0, 1, now()))
    after = support_record(c.execute("SELECT * FROM attachments WHERE id=?", (identity,)).fetchone())
    # Unapproved evidence must never appear in canonical global search.
    if owner_type != "proposal":
        search.put(c, identity, "attachment", name, "", owner_id, False)
    event(c, actor, "attachment.create", identity, None, after)
    return after
