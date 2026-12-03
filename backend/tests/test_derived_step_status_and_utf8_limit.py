"""Tests for shared derived parent-step status helper and UTF-8 proposal byte limit (step 7.8)."""

from __future__ import annotations

import uuid
from pathlib import Path

from fastapi.testclient import TestClient
from worklog.app import create_app
from worklog.proposals import _operations

ORIGIN = "http://127.0.0.1:8877"


def _client(tmp_path: Path) -> TestClient:
    app = create_app(tmp_path, testing=True)
    client = TestClient(app, base_url=ORIGIN)
    client.headers["Origin"] = ORIGIN
    boot = client.post("/api/v1/session/bootstrap", headers={"X-Worklog-Bootstrap": "1"}, json={})
    assert boot.status_code == 200
    client.headers["X-CSRF-Token"] = boot.json()["csrfToken"]
    return client


def _req(client: TestClient, method: str, path: str, payload: dict) -> dict:
    resp = client.request(
        method,
        "/api/v1" + path,
        headers={"Idempotency-Key": str(uuid.uuid4())},
        json=payload,
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def _post(client: TestClient, path: str, payload: dict) -> dict:
    return _req(client, "POST", path, payload)


def test_discussion_tagged_with_parent_step_reads_derived_done_and_parked_status(tmp_path: Path):
    client = _client(tmp_path)
    parent_id = str(uuid.uuid4())
    child_a = str(uuid.uuid4())
    child_b = str(uuid.uuid4())
    roadmap = _post(
        client,
        "/roadmaps",
        {
            "title": "Derived status roadmap",
            "steps": [
                {"id": parent_id, "title": "Phase 1"},
                {"id": child_a, "title": "Leaf A", "parentId": parent_id},
                {"id": child_b, "title": "Leaf B", "parentId": parent_id},
            ],
        },
    )
    steps_by_id = {s["id"]: s for s in roadmap["steps"]}

    # Mark both active children done; stored parent row stays 'open', derived status is 'done'.
    for cid in (child_a, child_b):
        _req(client, "PATCH", f"/steps/{cid}/progress", {"revision": steps_by_id[cid]["revision"], "status": "done"})

    created = _post(
        client,
        "/discussions",
        {
            "text": "Phase 1 wrap-up",
            "title": "Phase 1 wrap-up",
            "contexts": [{"type": "step", "id": parent_id}],
        },
    )
    thread = client.get(f"/api/v1/discussions/{created['discussion']['id']}").json()
    step_ctx = next(ctx for ctx in thread["discussion"]["contexts"] if ctx["type"] == "step" and ctx["id"] == parent_id)
    assert step_ctx["status"] == "done"

    # Park one child -> parent derives 'parked' (all children are done or parked, not all done).
    refreshed = {s["id"]: s for s in client.get(f"/api/v1/roadmaps/{roadmap['id']}?includeDone=true&includeParked=true").json()["steps"]}
    _req(client, "PATCH", f"/steps/{child_b}/progress", {"revision": refreshed[child_b]["revision"], "status": "parked"})
    thread_after_park = client.get(f"/api/v1/discussions/{created['discussion']['id']}").json()
    step_ctx_parked = next(ctx for ctx in thread_after_park["discussion"]["contexts"] if ctx["type"] == "step" and ctx["id"] == parent_id)
    assert step_ctx_parked["status"] == "parked"

    # Chat assigned to parent step also reflects derived status.
    chat = _post(
        client,
        "/chats",
        {
            "ownerType": "roadmap",
            "ownerId": roadmap["id"],
            "title": "Parent chat",
            "chatId": "chat-parent-derived",
            "stepIds": [parent_id],
        },
    )
    chats_list = client.get("/api/v1/chats").json()["items"]
    listed = next(ch for ch in chats_list if ch["id"] == chat["id"])
    assert listed["steps"][0]["status"] == "parked"


def test_proposal_operations_size_limit_counts_utf8_bytes_not_ascii_escapes():
    # Each 'あ' is 3 UTF-8 bytes, but 6 ASCII bytes ('\\u3042') under ensure_ascii=True.
    # 1,500,000 chars = 4,500,000 UTF-8 bytes (< 5,000,000), which would have been 9,000,000 bytes ASCII-escaped!
    ops_under = [
        {"action": "item.create", "payload": {"title": "UTF-8 payload", "description": "あ" * 1_500_000}},
    ]
    encoded = _operations(ops_under)
    assert len(encoded.encode("utf-8")) < 5_000_000
    assert "\\u3042" not in encoded

    # Over 5,000,000 UTF-8 bytes is still rejected with 413 too_large.
    ops_over = [
        {"action": "item.create", "payload": {"title": "Too large", "description": "あ" * 1_700_000}},
    ]
    try:
        _operations(ops_over)
    except Exception as exc:
        assert getattr(exc, "status", None) == 413
        assert getattr(exc, "code", None) == "too_large"
    else:
        raise AssertionError("Expected 413 too_large for >5,000,000 UTF-8 bytes")
