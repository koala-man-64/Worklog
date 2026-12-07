"""Reordering top-level roadmaps and sub-roadmaps (schema v51)."""

import sqlite3
import uuid
from contextlib import closing

import pytest
import sealed
from fastapi.testclient import TestClient
from worklog.app import create_app
from worklog.db import Database
from worklog.migrations import SCHEMA_VERSION

ORIGIN = "http://127.0.0.1:8877"


@pytest.fixture
def client(tmp_path):
    app = create_app(tmp_path, testing=True)
    with TestClient(app, base_url=ORIGIN) as c:
        c.headers["Origin"] = ORIGIN
        boot = c.post("/api/v1/session/bootstrap", headers={"X-Worklog-Bootstrap": "1"}, json={})
        assert boot.status_code == 200, boot.text
        c.headers["X-CSRF-Token"] = boot.json()["csrfToken"]
        yield c


def call(c, method, path, body=None, agent=None):
    headers = {"Idempotency-Key": str(uuid.uuid4())}
    if agent:
        headers["Authorization"] = "Bearer " + agent["token"]
    return c.request(method, "/api/v1" + path, json=body, headers=headers)


def ok(response):
    assert response.status_code == 200, response.text
    return response.json()


def make_roadmap(client, title, parent_id=None):
    body = {"title": title, "overview": "", "steps": []}
    if parent_id is not None:
        body["parentId"] = parent_id
    return ok(call(client, "POST", "/roadmaps", body))


def test_reorder_sub_roadmaps_and_top_level_preserves_revisions(client):
    parent = make_roadmap(client, "Asset Allocation")
    other = make_roadmap(client, "Watershed")
    a = make_roadmap(client, "Alpha", parent["id"])
    b = make_roadmap(client, "Beta", parent["id"])
    c = make_roadmap(client, "Gamma", parent["id"])
    archived = make_roadmap(client, "Archived sub", parent["id"])
    ok(call(client, "POST", f"/roadmaps/{archived['id']}/archive", {"revision": archived["revision"]}))

    # Initial creation order matches positions 0, 1, 2.
    detail = ok(call(client, "GET", f"/roadmaps/{parent['id']}"))
    assert [child["id"] for child in detail["children"] if not child["archived"]] == [a["id"], b["id"], c["id"]]
    revisions = {r["id"]: r["revision"] for r in (parent, other, a, b, c)}

    # Reorder active sub-roadmaps; archived sibling is excluded from payload and stays after active ones.
    result = ok(call(client, "POST", "/roadmaps/reorder", {
        "parentId": parent["id"],
        "roadmapIds": [c["id"], a["id"], b["id"]],
    }))
    assert result == {"parentId": parent["id"], "roadmapIds": [c["id"], a["id"], b["id"]]}

    after_detail = ok(call(client, "GET", f"/roadmaps/{parent['id']}"))
    active_children = [child for child in after_detail["children"] if not child["archived"]]
    assert [child["id"] for child in active_children] == [c["id"], a["id"], b["id"]]
    assert [child["position"] for child in active_children] == [0, 1, 2]
    assert after_detail["children"][-1]["id"] == archived["id"]
    assert after_detail["children"][-1]["position"] == 3

    listed = ok(call(client, "GET", "/roadmaps?archived=false"))
    listed_subs = [r for r in listed["items"] if r["parentId"] == parent["id"]]
    assert [r["id"] for r in listed_subs] == [c["id"], a["id"], b["id"]]
    # K4: reordering roadmaps leaves every roadmap's own revision untouched.
    for roadmap_id, expected_rev in revisions.items():
        assert ok(call(client, "GET", f"/roadmaps/{roadmap_id}"))["revision"] == expected_rev

    # Reorder top-level roadmaps (parentId omitted or null).
    ok(call(client, "POST", "/roadmaps/reorder", {"roadmapIds": [other["id"], parent["id"]]}))
    listed_after = ok(call(client, "GET", "/roadmaps?archived=false"))
    top = [r["id"] for r in listed_after["items"] if r["parentId"] is None]
    assert top == [other["id"], parent["id"]]

    # Moving a roadmap under another parent appends it to the end of the destination siblings.
    moved = ok(call(client, "POST", f"/roadmaps/{b['id']}/move", {"revision": b["revision"], "parentId": other["id"]}))
    assert moved["parentId"] == other["id"]
    assert moved["position"] == 0
    moved_back = ok(call(client, "POST", f"/roadmaps/{b['id']}/move", {"revision": moved["revision"], "parentId": parent["id"]}))
    assert moved_back["position"] == 4


def test_reorder_validation_conflicts_and_noop(client):
    parent = make_roadmap(client, "Program")
    a = make_roadmap(client, "A", parent["id"])
    b = make_roadmap(client, "B", parent["id"])

    # Missing a sibling -> 409 conflict.
    missing = call(client, "POST", "/roadmaps/reorder", {"parentId": parent["id"], "roadmapIds": [a["id"]]})
    assert missing.status_code == 409

    # Duplicate sibling -> 409 conflict.
    dup = call(client, "POST", "/roadmaps/reorder", {"parentId": parent["id"], "roadmapIds": [a["id"], a["id"]]})
    assert dup.status_code == 409

    # Unknown parent -> 404.
    unknown = call(client, "POST", "/roadmaps/reorder", {"parentId": str(uuid.uuid4()), "roadmapIds": [a["id"], b["id"]]})
    assert unknown.status_code == 404

    # No-op reorder writes no roadmap.reorder event.
    before_events = ok(call(client, "GET", f"/history?entityId={parent['id']}"))["items"]
    ok(call(client, "POST", "/roadmaps/reorder", {"parentId": parent["id"], "roadmapIds": [a["id"], b["id"]]}))
    after_events = ok(call(client, "GET", f"/history?entityId={parent['id']}"))["items"]
    assert len(after_events) == len(before_events)

    # Archived parent -> 409 conflict.
    ok(call(client, "POST", f"/roadmaps/{parent['id']}/archive", {"revision": parent["revision"]}))
    archived_resp = call(client, "POST", "/roadmaps/reorder", {"parentId": parent["id"], "roadmapIds": [b["id"], a["id"]]})
    assert archived_resp.status_code == 409


def test_agent_proposes_roadmap_reorder_and_supports_aliases(client):
    parent = make_roadmap(client, "Asset Allocation")
    first = make_roadmap(client, "First", parent["id"])
    second = make_roadmap(client, "Second", parent["id"])
    agent = ok(call(client, "POST", "/credentials", {"label": "Planner"}))

    # Agents cannot reorder directly; they propose through Review.
    direct = call(client, "POST", "/roadmaps/reorder", {
        "parentId": parent["id"], "roadmapIds": [second["id"], first["id"]],
    }, agent=agent)
    assert direct.status_code == 403
    assert direct.json()["error"]["code"] == "agent_scope"

    # Propose creating a third sub-roadmap and reordering all three in one proposal.
    proposal = ok(call(client, "POST", "/proposals", {
        "title": "Add and order sub-roadmaps",
        "rationale": "Place the new priority sub-roadmap first",
        "operations": [
            {"action": "roadmap.create", "payload": {"id": "@urgent", "title": "Urgent", "parentId": parent["id"]}},
            {"action": "roadmap.reorder", "payload": {"parentId": parent["id"], "roadmapIds": ["@urgent", second["id"], first["id"]]}},
        ],
    }, agent=agent))
    submitted = ok(call(client, "POST", f"/proposals/{proposal['id']}/submit", {"revision": proposal["revision"]}, agent=agent))

    # Proposal list scope resolves to the parent roadmap.
    listed = ok(call(client, "GET", "/proposals?status=submitted"))
    row = next(item for item in listed["items"] if item["id"] == submitted["id"])
    assert row["scope"] == {
        "record": {"type": "roadmap", "id": parent["id"], "title": "Asset Allocation", "roadmapId": parent["id"]},
        "others": 0,
    }

    # Current preview resolves parent, current order, and related roadmap titles without errors.
    current = ok(call(client, "GET", f"/proposals/{submitted['id']}/current"))
    reorder_preview = current["operations"][1]
    assert reorder_preview["state"] == "ready"
    assert reorder_preview["target"] == {"type": "roadmap", "id": parent["id"], "title": "Asset Allocation"}
    assert reorder_preview["current"]["roadmapIds"] == [first["id"], second["id"]]
    assert {r["id"]: r["title"] for r in reorder_preview["related"]} == {
        parent["id"]: "Asset Allocation",
        "@urgent": "Urgent",
        second["id"]: "Second",
        first["id"]: "First",
    }

    # Approving applies the create and reorder atomically and records proposal targets.
    ok(call(client, "POST", f"/proposals/{submitted['id']}/approve", {"revision": submitted["revision"]}))
    detail = ok(call(client, "GET", f"/roadmaps/{parent['id']}"))
    assert [child["title"] for child in detail["children"]] == ["Urgent", "Second", "First"]
    applied = ok(call(client, "GET", f"/roadmaps/{parent['id']}/proposals"))
    assert any(p["id"] == submitted["id"] for p in applied["items"])


def test_v50_upgrade_backfills_roadmap_positions_per_parent(tmp_path):
    path = tmp_path / "worklog.sqlite3"
    sealed.build(path, 50)
    with closing(sqlite3.connect(path)) as conn:
        conn.execute(
            "INSERT INTO roadmaps(id,title,overview,revision,archived,created_at,updated_at,parent_id) VALUES"
            "('r-top-2','Top 2','',1,0,'2026-12-01T02:00:00+00:00','2026-12-01T02:00:00+00:00',NULL),"
            "('r-top-1','Top 1','',1,0,'2026-12-01T01:00:00+00:00','2026-12-01T01:00:00+00:00',NULL),"
            "('r-sub-2','Sub 2','',1,0,'2026-12-02T02:00:00+00:00','2026-12-02T02:00:00+00:00','r-top-1'),"
            "('r-sub-1','Sub 1','',1,0,'2026-12-02T01:00:00+00:00','2026-12-02T01:00:00+00:00','r-top-1')"
        )
        conn.commit()
    Database(path).initialize()
    with closing(sqlite3.connect(path)) as conn:
        assert conn.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION
        rows = dict(conn.execute("SELECT id,position FROM roadmaps").fetchall())
        assert rows == {"r-top-1": 0, "r-top-2": 1, "r-sub-1": 0, "r-sub-2": 1}
