"""Tests for unified local session discovery across Claude, Codex, and Antigravity."""

from __future__ import annotations

import json
import uuid

from fastapi.testclient import TestClient
from worklog import local_session_discovery
from worklog.app import create_app
from worklog.transcripts import TranscriptReader, TranscriptRoots

ORIGIN = "http://127.0.0.1:8877"
CLAUDE_ID = "1bcea1a1-6a24-41fa-8bcd-8465bfc49261"
CODEX_ID = "01a194b7-153b-7f41-83ed-80f5e52479d1"
CODEX_SUB_ID = "01a194b8-58f4-7991-98c5-4cfacd3ea5ea"
AGY_ID = "6e12c6ca-1c22-4fcf-94ff-93e05b68e69f"


def _seed_roots(tmp_path):
    codex = tmp_path / "codex"
    rollout = codex / "sessions" / "2026" / "11" / "28" / f"rollout-2026-11-28T10-00-00-{CODEX_ID}.jsonl"
    rollout.parent.mkdir(parents=True, exist_ok=True)
    rollout.write_text(
        "\n".join([
            json.dumps({"type": "session_meta", "timestamp": "2026-11-28T10:00:00Z",
                        "payload": {"id": CODEX_ID, "session_id": CODEX_ID, "cwd": "C:\\Projects\\worklog"}}),
            json.dumps({"type": "turn_context", "timestamp": "2026-11-28T10:00:01Z",
                        "payload": {"model": "gpt-5.6"}}),
            json.dumps({"type": "event_msg", "timestamp": "2026-11-28T10:00:02Z",
                        "payload": {"type": "task_complete"}}),
        ]) + "\n",
        encoding="utf-8",
    )
    sub = codex / "sessions" / "2026" / "11" / "28" / f"rollout-2026-11-28T10-01-00-{CODEX_SUB_ID}.jsonl"
    sub.write_text(
        json.dumps({"type": "session_meta", "timestamp": "2026-11-28T10:01:00Z",
                    "payload": {"id": CODEX_SUB_ID, "session_id": CODEX_ID, "parent_thread_id": CODEX_ID}}) + "\n",
        encoding="utf-8",
    )
    (codex / "session_index.jsonl").write_text(
        json.dumps({"id": CODEX_ID, "thread_name": "Implement step launcher"}) + "\n",
        encoding="utf-8",
    )

    brain = tmp_path / "antigravity" / "brain"
    ag = brain / AGY_ID / ".system_generated" / "logs" / "transcript.jsonl"
    ag.parent.mkdir(parents=True, exist_ok=True)
    ag.write_text(
        json.dumps({
            "step_index": 0,
            "source": "USER_EXPLICIT",
            "type": "USER_INPUT",
            "status": "DONE",
            "created_at": "2026-11-28T11:00:00Z",
            "content": "<USER_REQUEST>\nExplore roadmap session launch\n</USER_REQUEST>",
        }) + "\n",
        encoding="utf-8",
    )
    return TranscriptRoots(codex=(codex,), antigravity_brain=(brain,))


def test_discover_local_sessions_merges_all_three_providers(tmp_path):
    roots = _seed_roots(tmp_path)
    reader = TranscriptReader(roots)

    items = local_session_discovery.discover_local_sessions(
        reader,
        claude_running_fn=lambda: [],
        claude_bg_fn=lambda: [{
            "id": "1bcea1a1",
            "cwd": "C:\\Projects\\worklog",
            "kind": "background",
            "startedAt": 1_795_900_000_000,
            "sessionId": CLAUDE_ID,
            "name": "wp-bg-task",
            "state": "blocked",
        }],
    )
    by_provider = {s["provider"]: s for s in items}
    assert set(by_provider) == {"claude", "codex", "antigravity"}
    assert by_provider["claude"]["status"] == "waiting"
    assert by_provider["claude"]["backgroundHandle"] == "1bcea1a1"
    assert by_provider["codex"]["sessionId"] == CODEX_ID
    assert by_provider["codex"]["name"] == "Implement step launcher"
    assert by_provider["codex"]["cwd"] == "C:\\Projects\\worklog"
    assert by_provider["antigravity"]["sessionId"] == AGY_ID
    assert by_provider["antigravity"]["name"] == "Explore roadmap session launch"
    # Waiting session sorts first.
    assert items[0]["provider"] == "claude"
    # Subagent Codex thread is excluded.
    assert CODEX_SUB_ID not in {s["sessionId"] for s in items}


def test_local_sessions_endpoint_is_human_only_and_filters(tmp_path, monkeypatch):
    roots = _seed_roots(tmp_path)
    monkeypatch.setattr(local_session_discovery, "list_claude_agents", lambda **_: [])
    app = create_app(tmp_path / "data", testing=True, transcript_roots=roots)
    with TestClient(app, base_url=ORIGIN) as client:
        client.headers["Origin"] = ORIGIN
        boot = client.post("/api/v1/session/bootstrap", headers={"X-Worklog-Bootstrap": "1"}, json={}).json()
        client.headers["X-CSRF-Token"] = boot["csrfToken"]

        all_resp = client.get("/api/v1/local-sessions")
        assert all_resp.status_code == 200, all_resp.text
        ids = {s["sessionId"] for s in all_resp.json()["items"]}
        assert {CODEX_ID, AGY_ID} <= ids

        codex_only = client.get("/api/v1/local-sessions?provider=codex")
        assert [s["sessionId"] for s in codex_only.json()["items"]] == [CODEX_ID]

        # Track Codex session on a roadmap, then confirm untrackedOnly excludes it.
        rm = client.post(
            "/api/v1/roadmaps",
            headers={"Idempotency-Key": str(uuid.uuid4())},
            json={"title": "R1"},
        ).json()
        client.post(
            "/api/v1/chats",
            headers={"Idempotency-Key": str(uuid.uuid4())},
            json={"ownerType": "roadmap", "ownerId": rm["id"], "chatId": CODEX_ID, "title": "Codex chat"},
        )
        untracked = client.get("/api/v1/local-sessions?untrackedOnly=true").json()["items"]
        assert CODEX_ID not in {s["sessionId"] for s in untracked}
        assert AGY_ID in {s["sessionId"] for s in untracked}

        # Agent credentials must be refused with 403.
        cred = client.post(
            "/api/v1/credentials",
            headers={"Idempotency-Key": str(uuid.uuid4())},
            json={"label": "Agent A"},
        ).json()
        agent_resp = client.get("/api/v1/local-sessions", headers={"Authorization": f"Bearer {cred['token']}"})
        assert agent_resp.status_code == 403
