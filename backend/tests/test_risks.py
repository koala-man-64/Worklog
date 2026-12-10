"""A roadmap's risks (schema v53): a severity, a status, a mitigation and at most one step of the roadmap."""

import io
import sqlite3
import uuid
import zipfile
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


def call(c, method, path, body=None, token=None):
    headers = {"Idempotency-Key": str(uuid.uuid4())}
    if token:
        headers["Authorization"] = "Bearer " + token
    return c.request(method, "/api/v1" + path, json=body, headers=headers)


def ok(response):
    assert response.status_code == 200, response.text
    return response.json()


def roadmap_with_steps(client, title, *steps):
    roadmap = ok(call(client, "POST", "/roadmaps", {"title": title, "steps": [{"title": s} for s in steps]}))
    return roadmap, {s["title"]: s["id"] for s in ok(call(client, "GET", f"/roadmaps/{roadmap['id']}"))["steps"]}


def test_risks_are_raised_rated_mitigated_and_listed_open_and_severe_first(client):
    roadmap, steps = roadmap_with_steps(client, "Storage roadmap", "Pick a store", "Migrate data")
    other, other_steps = roadmap_with_steps(client, "Other roadmap", "Elsewhere")

    # A new risk is open and medium unless told otherwise; its title is trimmed and required.
    plain = ok(call(client, "POST", "/risks", {"roadmapId": roadmap["id"], "title": " Vendor lock-in "}))
    assert (plain["title"], plain["severity"], plain["status"], plain["stepId"], plain["details"], plain["mitigation"]) == (
        "Vendor lock-in", "medium", "open", None, "", "")
    severe = ok(call(client, "POST", "/risks", {
        "roadmapId": roadmap["id"], "title": "Migration loses rows", "severity": "high", "stepId": steps["Migrate data"],
        "details": "The **old schema** has nullable keys.", "mitigation": "Dry-run against a copy of production."}))
    assert (severe["stepId"], severe["severity"]) == (steps["Migrate data"], "high")
    low = ok(call(client, "POST", "/risks", {"roadmapId": roadmap["id"], "title": "Docs lag", "severity": "low"}))

    # Refused: a blank title, unknown severity or status, a missing roadmap, a step of another roadmap.
    for body, status in (
        ({"title": "  "}, 422),
        ({"title": "x", "severity": "critical"}, 422),
        ({"title": "x", "status": "closed"}, 422),
        ({"title": "x", "stepId": other_steps["Elsewhere"]}, 422),
        ({"title": "x", "stepId": str(uuid.uuid4())}, 422),
    ):
        assert call(client, "POST", "/risks", {"roadmapId": roadmap["id"], **body}).status_code == status, body
    assert call(client, "POST", "/risks", {"roadmapId": str(uuid.uuid4()), "title": "Orphan"}).status_code == 404

    # Mitigating it keeps its other fields; a stale revision is a conflict; it never moves roadmap.
    mitigated = ok(call(client, "PATCH", f"/risks/{severe['id']}", {"revision": severe["revision"], "status": "mitigated"}))
    assert (mitigated["status"], mitigated["severity"], mitigated["stepId"], mitigated["mitigation"]) == (
        "mitigated", "high", steps["Migrate data"], "Dry-run against a copy of production.")
    assert call(client, "PATCH", f"/risks/{severe['id']}", {"revision": severe["revision"], "title": "Stale"}).status_code == 409
    assert call(client, "PATCH", f"/risks/{severe['id']}", {"revision": mitigated["revision"], "roadmapId": other["id"]}).status_code == 422
    assert call(client, "PATCH", f"/risks/{severe['id']}", {"revision": mitigated["revision"], "stepId": other_steps["Elsewhere"]}).status_code == 422

    # An empty stepId takes the risk off its step; naming one links it.
    moved = ok(call(client, "PATCH", f"/risks/{plain['id']}", {"revision": plain["revision"], "stepId": steps["Pick a store"]}))
    assert moved["stepId"] == steps["Pick a store"]
    unlinked = ok(call(client, "PATCH", f"/risks/{moved['id']}", {"revision": moved["revision"], "stepId": ""}))
    assert unlinked["stepId"] is None
    assert ok(call(client, "GET", f"/risks/{plain['id']}"))["revision"] == unlinked["revision"]
    kinds = [e["kind"] for e in ok(call(client, "GET", f"/history?entityId={plain['id']}"))["items"]]
    assert kinds.count("risk.update") == 2 and "risk.create" in kinds

    # The roadmap lists open risks first, the most severe first, then handled ones.
    detail = ok(call(client, "GET", f"/roadmaps/{roadmap['id']}"))
    assert [r["id"] for r in detail["risks"]] == [plain["id"], low["id"], severe["id"]]
    assert ok(call(client, "GET", f"/roadmaps/{other['id']}"))["risks"] == []

    # Search finds a risk by its mitigation, routed to its roadmap; archiving takes it out and recovering brings it back.
    hit = ok(call(client, "GET", "/search?q=production"))["items"]
    assert hit and hit[0]["id"] == severe["id"] and hit[0]["type"] == "risk"
    assert (hit[0]["routeType"], hit[0]["routeId"]) == ("roadmaps", roadmap["id"])
    archived = ok(call(client, "POST", f"/risks/{severe['id']}/archive", {"revision": mitigated["revision"]}))
    assert archived["archived"] is True and ok(call(client, "GET", "/search?q=production"))["total"] == 0
    recovered = ok(call(client, "POST", f"/risks/{severe['id']}/recover", {"revision": archived["revision"]}))
    assert recovered["archived"] is False and ok(call(client, "GET", "/search?q=production"))["total"] == 1

    # A step removed later keeps the risk's link to it, so the risk still says what it was about.
    steps_now = ok(call(client, "GET", f"/roadmaps/{roadmap['id']}"))
    kept = [s for s in steps_now["steps"] if s["title"] != "Migrate data"]
    ok(call(client, "POST", f"/roadmaps/{roadmap['id']}/revisions", {
        "revision": steps_now["revision"], "title": steps_now["title"],
        "steps": [{"id": s["id"], "title": s["title"]} for s in kept]}))
    assert ok(call(client, "GET", f"/risks/{severe['id']}"))["stepId"] == steps["Migrate data"]

    with zipfile.ZipFile(io.BytesIO(client.get("/api/v1/export").content)) as archive:
        assert "records/roadmap_risks.json" in archive.namelist()


def test_agents_read_risks_and_raise_them_only_through_proposals(client):
    roadmap, steps = roadmap_with_steps(client, "Agent roadmap", "Ship it")
    risk = ok(call(client, "POST", "/risks", {"roadmapId": roadmap["id"], "title": "Flaky CI"}))
    token = ok(call(client, "POST", "/credentials", {"label": "Planning agent"}))["token"]

    assert ok(call(client, "GET", f"/risks/{risk['id']}", token=token))["title"] == "Flaky CI"
    assert ok(call(client, "GET", f"/roadmaps/{roadmap['id']}", token=token))["risks"][0]["id"] == risk["id"]
    for method, path, body in (
        ("POST", "/risks", {"roadmapId": roadmap["id"], "title": "Direct"}),
        ("PATCH", f"/risks/{risk['id']}", {"revision": risk["revision"], "status": "accepted"}),
        ("POST", f"/risks/{risk['id']}/archive", {"revision": risk["revision"]}),
    ):
        assert call(client, method, path, body, token=token).status_code == 403, path

    operations = [
        {"action": "risk.create", "payload": {"roadmapId": roadmap["id"], "title": "Rollout breaks old clients",
                                               "severity": "high", "stepId": steps["Ship it"], "mitigation": "Feature flag"}},
        {"action": "risk.update", "payload": {"id": risk["id"], "revision": risk["revision"], "status": "accepted"}},
    ]
    proposal = ok(call(client, "POST", "/proposals", {"title": "Risks", "rationale": "From the review", "operations": operations}, token=token))
    assert ok(call(client, "GET", f"/roadmaps/{roadmap['id']}"))["risks"] == [risk]
    submitted = ok(call(client, "POST", f"/proposals/{proposal['id']}/submit", {"revision": proposal["revision"]}, token=token))
    ok(call(client, "POST", f"/proposals/{submitted['id']}/approve", {"revision": submitted["revision"]}))

    risks = {r["title"]: r for r in ok(call(client, "GET", f"/roadmaps/{roadmap['id']}"))["risks"]}
    assert (risks["Rollout breaks old clients"]["severity"], risks["Rollout breaks old clients"]["stepId"]) == ("high", steps["Ship it"])
    assert risks["Flaky CI"]["status"] == "accepted"

    # The rules hold at approval: a risk on another roadmap's step applies nothing.
    other, other_steps = roadmap_with_steps(client, "Other roadmap", "Elsewhere")
    stray = ok(call(client, "POST", "/proposals", {"title": "Stray", "rationale": "x", "operations": [
        {"action": "risk.create", "payload": {"roadmapId": roadmap["id"], "title": "Stray", "stepId": other_steps["Elsewhere"]}}]}, token=token))
    stray = ok(call(client, "POST", f"/proposals/{stray['id']}/submit", {"revision": stray["revision"]}, token=token))
    assert call(client, "POST", f"/proposals/{stray['id']}/approve", {"revision": stray["revision"]}).status_code == 422
    assert "Stray" not in {r["title"] for r in ok(call(client, "GET", f"/roadmaps/{roadmap['id']}"))["risks"]}


def test_v52_upgrade_adds_an_empty_risk_table(tmp_path):
    path = tmp_path / "worklog.sqlite3"
    sealed.build(path, 52)
    with closing(sqlite3.connect(path)) as conn:
        assert conn.execute("SELECT name FROM sqlite_master WHERE name='roadmap_risks'").fetchone() is None
    Database(path).initialize()
    with closing(sqlite3.connect(path)) as conn:
        assert conn.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION
        assert conn.execute("SELECT count(*) FROM roadmap_risks").fetchone()[0] == 0
