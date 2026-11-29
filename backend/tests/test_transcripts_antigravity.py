"""Antigravity transcript parsing and HTTP transcript rendering tests."""

from __future__ import annotations

import json
import uuid

from fastapi.testclient import TestClient
from worklog.app import create_app
from worklog.transcripts import TranscriptReader, TranscriptRoots

ORIGIN = "http://127.0.0.1:8877"
AGY_ID = "6e12c6ca-1c22-4fcf-94ff-93e05b68e69f"


def _write_lines(path, records):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as handle:
        for rec in records:
            handle.write(json.dumps(rec) + "\n")
    return path


def _setup_brain(tmp_path):
    brain = tmp_path / "antigravity" / "brain"
    transcript = brain / AGY_ID / ".system_generated" / "logs" / "transcript.jsonl"
    _write_lines(transcript, [
        {
            "step_index": 0,
            "source": "USER_EXPLICIT",
            "type": "USER_INPUT",
            "status": "DONE",
            "created_at": "2026-11-29T03:48:41Z",
            "content": "<USER_REQUEST>\nBuild the roadmap session launcher\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\ntime\n</ADDITIONAL_METADATA>",
        },
        {
            "step_index": 1,
            "source": "SYSTEM_SDK",
            "type": "SYSTEM_MESSAGE",
            "status": "DONE",
            "created_at": "2026-11-29T03:48:42Z",
            "content": "Hook reminder",
        },
        {
            "step_index": 2,
            "source": "MODEL",
            "type": "PLANNER_RESPONSE",
            "status": "DONE",
            "created_at": "2026-11-29T03:48:43Z",
            "model": "gemini-4-neon-xhigh",
            "tool_calls": [
                {"name": "read_file", "args": {"Path": '"C:/repo/app.py"'}},
                {"name": "run_command", "args": {"toolSummary": '"Run pytest"'}},
            ],
        },
        {
            "step_index": 3,
            "source": "MODEL",
            "type": "GENERIC",
            "status": "DONE",
            "created_at": "2026-11-29T03:48:45Z",
            "content": "Created At: ... tool result ...",
        },
        {
            "step_index": 4,
            "source": "MODEL",
            "type": "PLANNER_RESPONSE",
            "status": "DONE",
            "created_at": "2026-11-29T03:48:50Z",
            "model": "gemini-4-neon-xhigh",
            "content": "Implementation is ready.",
        },
    ])
    return brain, transcript


def test_antigravity_transcript_reader_parses_incrementally(tmp_path):
    brain, transcript = _setup_brain(tmp_path)
    reader = TranscriptReader(TranscriptRoots(antigravity_brain=(brain,)))

    assert reader.locate(AGY_ID) == ("antigravity", AGY_ID)
    assert reader.locate(AGY_ID.upper()) == ("antigravity", AGY_ID)
    assert reader.archived(AGY_ID) is False

    summary = reader.summary(AGY_ID)
    assert summary["found"] is True
    assert summary["source"] == "antigravity"
    assert summary["state"] == "idle"
    assert summary["threads"][0]["name"] == "Antigravity"
    assert summary["threads"][0]["model"] == "gemini-4-neon-xhigh"
    assert summary["threads"][0]["title"] == "Build the roadmap session launcher"

    view = reader.messages(AGY_ID, limit=50)
    assert view["source"] == "antigravity"
    assert [m["kind"] for m in view["messages"]] == ["user", "tools", "assistant"]
    assert view["messages"][0]["text"] == "Build the roadmap session launcher"
    assert view["messages"][1]["count"] == 2
    assert view["messages"][1]["tools"][0] == {"name": "read_file", "summary": "C:/repo/app.py"}
    assert view["messages"][1]["tools"][1] == {"name": "run_command", "summary": "Run pytest"}
    assert view["messages"][2]["text"] == "Implementation is ready."

    # Appending an in-progress user turn flips state to working and updates messages incrementally.
    _write_lines(transcript, [{
        "step_index": 5,
        "source": "USER_EXPLICIT",
        "type": "USER_INPUT",
        "status": "DONE",
        "created_at": "2026-11-29T03:49:00Z",
        "content": "<USER_REQUEST>\nNow run tests\n</USER_REQUEST>",
    }])
    view2 = reader.messages(AGY_ID, limit=50)
    assert view2["state"] == "working"
    assert len(view2["messages"]) == 4
    assert view2["messages"][-1]["text"] == "Now run tests"


def test_antigravity_chat_transcript_http_and_etag(tmp_path):
    brain, _ = _setup_brain(tmp_path)
    app = create_app(tmp_path / "data", testing=True, transcript_roots=TranscriptRoots(antigravity_brain=(brain,)))
    with TestClient(app, base_url=ORIGIN) as client:
        client.headers["Origin"] = ORIGIN
        boot = client.post("/api/v1/session/bootstrap", headers={"X-Worklog-Bootstrap": "1"}, json={}).json()
        client.headers["X-CSRF-Token"] = boot["csrfToken"]

        rm = client.post(
            "/api/v1/roadmaps",
            headers={"Idempotency-Key": str(uuid.uuid4())},
            json={"title": "Session Launch", "steps": [{"title": "Build backend"}]},
        ).json()
        step_id = rm["steps"][0]["id"]
        created = client.post(
            "/api/v1/chats",
            headers={"Idempotency-Key": str(uuid.uuid4())},
            json={
                "ownerType": "roadmap",
                "ownerId": rm["id"],
                "chatId": AGY_ID,
                "title": "Antigravity — Build backend",
                "provider": "antigravity",
                "stepIds": [step_id],
            },
        )
        assert created.status_code == 200, created.text
        chat_id = created.json()["id"]

        listed = client.get("/api/v1/chats").json()["items"]
        assert listed[0]["transcript"]["found"] is True
        assert listed[0]["transcript"]["source"] == "antigravity"

        r1 = client.get(f"/api/v1/chats/{chat_id}/transcript")
        assert r1.status_code == 200
        assert r1.json()["source"] == "antigravity"
        assert len(r1.json()["messages"]) == 3
        etag = r1.headers["etag"]

        r2 = client.get(f"/api/v1/chats/{chat_id}/transcript", headers={"If-None-Match": etag})
        assert r2.status_code == 304
