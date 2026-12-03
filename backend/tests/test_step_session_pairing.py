"""Step session pairing/replacement and chat handoff brief generation."""

from __future__ import annotations

import json
import uuid
from pathlib import Path

from fastapi.testclient import TestClient
from worklog.app import create_app
from worklog.transcripts import TranscriptRoots

ORIGIN = "http://127.0.0.1:8877"


def _boot(client: TestClient) -> None:
    client.headers["Origin"] = ORIGIN
    boot = client.post("/api/v1/session/bootstrap", headers={"X-Worklog-Bootstrap": "1"}, json={})
    assert boot.status_code == 200, boot.text
    client.headers["X-CSRF-Token"] = boot.json()["csrfToken"]


def _headers(key: str | None = None) -> dict[str, str]:
    return {"Idempotency-Key": key or f"key-{uuid.uuid4().hex}"}


def _write_antigravity_transcript(brain_root: Path, conv_id: str) -> None:
    logs = brain_root / conv_id / ".system_generated" / "logs"
    logs.mkdir(parents=True, exist_ok=True)
    records = [
        {
            "source": "USER_EXPLICIT",
            "kind": "USER_INPUT",
            "created_at": "2026-11-28T10:00:00Z",
            "content": "<USER_REQUEST>Investigate step auth flow</USER_REQUEST>",
        },
        {
            "source": "MODEL",
            "kind": "PLANNER_RESPONSE",
            "created_at": "2026-11-28T10:01:00Z",
            "model": "gemini-3-pro",
            "content": "Traced the token refresh path and prepared the fix.",
        },
    ]
    (logs / "transcript.jsonl").write_text("\n".join(json.dumps(r) for r in records) + "\n", encoding="utf-8")


def _write_claude_desktop_session(claude_projects: Path, claude_desktop: Path, local_id: str, cli_id: str, cwd: str) -> None:
    session_dir = claude_desktop / "claude-code-sessions" / "org-1" / "acct-1"
    session_dir.mkdir(parents=True, exist_ok=True)
    (session_dir / f"{local_id}.json").write_text(
        json.dumps({
            "sessionId": local_id,
            "cliSessionId": cli_id,
            "title": "Desktop Recovery Chat",
            "cwd": cwd,
            "model": "claude-sonnet-4-6",
            "lastActivityAt": 1764325000000,
        }),
        encoding="utf-8",
    )
    proj = claude_projects / "workspace"
    proj.mkdir(parents=True, exist_ok=True)
    (proj / f"{cli_id}.jsonl").write_text(
        json.dumps({"type": "user", "timestamp": "2026-11-28T10:05:00Z", "message": {"role": "user", "content": "Continue step"}}) + "\n"
        + json.dumps({
            "type": "assistant",
            "timestamp": "2026-11-28T10:06:00Z",
            "message": {"id": "m1", "role": "assistant", "model": "claude-sonnet-4-6", "content": [{"type": "text", "text": "Continuing from handoff."}]},
        }) + "\n",
        encoding="utf-8",
    )


def test_pair_attach_replace_lease_transfer_and_handoff_brief(tmp_path):
    brain_root = tmp_path / "ag_brain"
    claude_projects = tmp_path / "claude_projects"
    claude_desktop = tmp_path / "claude_desktop"
    roots = TranscriptRoots(
        claude_projects=(claude_projects,),
        claude_desktop=(claude_desktop,),
        antigravity_brain=(brain_root,),
    )
    ag_conv = str(uuid.uuid4())
    _write_antigravity_transcript(brain_root, ag_conv)

    local_id = f"local_{uuid.uuid4()}"
    cli_id = str(uuid.uuid4())
    _write_claude_desktop_session(claude_projects, claude_desktop, local_id, cli_id, str(tmp_path))

    app = create_app(tmp_path / "data", testing=True, transcript_roots=roots, antigravity_brain_root=brain_root)
    with TestClient(app, base_url=ORIGIN) as client:
        _boot(client)
        rm = client.post(
            "/api/v1/roadmaps",
            json={
                "title": "Pairing Plan",
                "overview": "Test pairing and recovery",
                "steps": [{"title": "Auth refactor", "outcome": "Clean auth middleware"}],
            },
            headers=_headers(),
        )
        assert rm.status_code == 200, rm.text
        step_id = rm.json()["steps"][0]["id"]
        client.post(f"/api/v1/steps/{step_id}/blockers", json={"title": "Verify OAuth", "details": "Pending check"}, headers=_headers())

        # Create a repo & active lease bound to ag_conv to verify lease transfer on replace!
        repo = client.post(
            "/api/v1/repositories",
            json={"name": "auth-svc", "url": "https://example.com/auth-svc.git"},
            headers=_headers(),
        )
        assert repo.status_code == 200
        repo_id = repo.json()["id"]

        # 1. Attach Antigravity conversation to step with a new agent identity.
        paired = client.post(
            f"/api/v1/steps/{step_id}/sessions/pair",
            json={
                "provider": "antigravity",
                "sessionId": ag_conv,
                "mode": "attach",
                "agentAssignmentMode": "new",
                "agentLabel": "AG Auth Analyst",
            },
        )
        assert paired.status_code == 200, paired.text
        first = paired.json()
        assert first["chat"]["chatId"] == ag_conv
        assert first["chat"]["provider"] == "antigravity"
        assert step_id in first["chat"]["stepIds"]
        assert first["agentId"] is not None
        assert first["agentSlug"]

        # Attach an active lease referencing ag_conv directly in DB to simulate an active checkout slot.
        with app.state.db.transaction() as c:
            c.execute(
                "INSERT INTO repository_leases("
                "id,repository_id,agent_id,provider,chat_id,slot_index,worktree_path,branch,mode,state,"
                "queue_seq,requested_at,acquired_at,last_heartbeat_at,revision) "
                "VALUES('lease-pair-1',?,?, 'antigravity',?,1,'C:/slots/s1','auth-fix','shared','active',"
                "1,'2026-11-28T10:00:00+00:00','2026-11-28T10:00:00+00:00','2026-11-28T10:00:00+00:00',1)",
                (repo_id, first["agentId"], ag_conv),
            )

        # 2. Fetch Handoff Brief for the paired Antigravity chat!
        brief_res = client.get(f"/api/v1/chats/{first['chat']['id']}/handoff-brief")
        assert brief_res.status_code == 200, brief_res.text
        brief = brief_res.json()
        assert brief["chatId"] == ag_conv
        assert brief["worktreePath"] == "C:/slots/s1"
        assert brief["branch"] == "auth-fix"
        assert "Auth refactor" in brief["brief"]
        assert "Verify OAuth" in brief["brief"]
        assert "Traced the token refresh path" in brief["brief"]
        assert f"--continue {first['agentSlug']}" in (brief["continueCommand"] or "")

        # 3. Replace the step session with the Claude Desktop local_<uuid> session (resolves to cli_id!),
        #    transferring the active lease and continuing the Worklog agent identity!
        replaced = client.post(
            f"/api/v1/steps/{step_id}/sessions/pair",
            json={
                "provider": "claude",
                "sessionId": local_id,
                "mode": "replace",
                "replaceChatRecordId": first["chat"]["id"],
                "transferLease": True,
                "agentAssignmentMode": "continue",
                "agentId": first["agentId"],
            },
        )
        assert replaced.status_code == 200, replaced.text
        second = replaced.json()
        assert second["chat"]["chatId"] == cli_id
        assert second["chat"]["provider"] == "claude"
        assert step_id in second["chat"]["stepIds"]
        assert second["replacedChatRecordId"] == first["chat"]["id"]
        assert second["leaseTransferred"] is True
        assert second["agentId"] == first["agentId"]

        # Verify old chat was kept in history but detached from step_id, and lease now points to cli_id.
        with app.state.db.read() as c:
            old_steps = [r[0] for r in c.execute("SELECT step_id FROM chat_steps WHERE chat_id=?", (first["chat"]["id"],))]
            assert step_id not in old_steps
            lease_chat = c.execute("SELECT chat_id FROM repository_leases WHERE id='lease-pair-1'").fetchone()[0]
            assert lease_chat == cli_id

        # Agent credentials cannot call pair or handoff-brief.
        issued = client.post("/api/v1/credentials", json={"label": "Blocked"}, headers=_headers())
        agent_headers = {"Authorization": f"Bearer {issued.json()['token']}"}
        with TestClient(app, base_url=ORIGIN) as agent:
            assert agent.get(f"/api/v1/chats/{second['chat']['id']}/handoff-brief", headers=agent_headers).status_code == 403
            assert agent.post(
                f"/api/v1/steps/{step_id}/sessions/pair",
                json={"provider": "claude", "sessionId": cli_id},
                headers=agent_headers,
            ).status_code == 403
