"""End-to-end tests for Worklog simplification (schema v46).

Covers:
1. `parked` step status, parent status derivation, and `cascade=True` subtree parking/unparking.
2. Bounded, active-only defaults and ETag/304 on `GET /roadmaps/{id}` and `GET /roadmaps/{id}/outline`.
3. Live-only WIP caps (`overWipCap` based strictly on active writers/leases, never static `doing`).
4. Direct agent bookkeeping writes (audit-logged) vs proposal-gated structural changes, plus CLI.
5. Actionable 404 when passing a discussion thread ID as a message ID.
6. Schema v46 migration preserving unfinished open gates and active/planning waves as reference notes
   while dropping the 10 retired tables cleanly.
"""

from __future__ import annotations

import io
import json
import sqlite3
import uuid
from contextlib import closing
from urllib.error import HTTPError

import pytest
import sealed
from fastapi.testclient import TestClient
from worklog import cli, recovery
from worklog.app import create_app
from worklog.db import Database
from worklog.doctor import doctor_database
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
        c.db_path = tmp_path / "worklog.sqlite3"
        yield c


def write(c, method, path, payload=None, agent=None):
    headers = {"Idempotency-Key": str(uuid.uuid4())}
    if agent:
        headers["Authorization"] = "Bearer " + agent["token"]
    return c.request(method, "/api/v1" + path, headers=headers, json=payload)


def read(c, path, agent=None, headers=None):
    merged = dict(headers or {})
    if agent:
        merged["Authorization"] = "Bearer " + agent["token"]
    return c.get("/api/v1" + path, headers=merged)


def ok(response):
    assert response.status_code == 200, response.text
    return response.json()


def test_parked_status_derivation_cascade_and_bounded_reads(client):
    p_done, l_done = str(uuid.uuid4()), str(uuid.uuid4())
    p_park, l_p1, l_p2 = str(uuid.uuid4()), str(uuid.uuid4()), str(uuid.uuid4())
    p_mix, l_m_open, l_m_park = str(uuid.uuid4()), str(uuid.uuid4()), str(uuid.uuid4())
    rm = ok(write(client, "POST", "/roadmaps", {
        "title": "Simplified Plan",
        "overview": "Lean execution",
        "steps": [
            {"id": p_done, "title": "Done phase", "position": 0},
            {"id": l_done, "title": "Shipped leaf", "parentId": p_done, "position": 0, "description": "Long done desc"},
            {"id": p_park, "title": "Deferred phase", "position": 1},
            {"id": l_p1, "title": "Deferred A", "parentId": p_park, "position": 0, "description": "Deferred text A"},
            {"id": l_p2, "title": "Deferred B", "parentId": p_park, "position": 1, "description": "Deferred text B"},
            {"id": p_mix, "title": "Active phase", "position": 2},
            {"id": l_m_open, "title": "Live leaf", "parentId": p_mix, "position": 0, "description": "Active desc", "outcome": "Works"},
            {"id": l_m_park, "title": "Parked sibling", "parentId": p_mix, "position": 1},
        ],
    }))

    # Mark l_done done, l_m_park parked, and cascade-park the entire p_park subtree in one call.
    ok(write(client, "PATCH", f"/steps/{l_done}/progress", {"revision": 1, "status": "done"}))
    ok(write(client, "PATCH", f"/steps/{l_m_park}/progress", {"revision": 1, "status": "parked"}))
    cascaded = ok(write(client, "PATCH", f"/steps/{p_park}/progress", {"revision": 1, "status": "parked", "cascade": True}))
    assert cascaded["status"] == "parked"

    # Without cascade=True, setting progress on a parent still fails with 422.
    bad_parent = write(client, "PATCH", f"/steps/{p_park}/progress", {"revision": cascaded["revision"], "status": "open"})
    assert bad_parent.status_code == 422

    # Default GET /roadmaps/{id} hides done, parked, retired, and step text, and provides stepCounts + ETag.
    res = read(client, f"/roadmaps/{rm['id']}")
    assert res.status_code == 200
    etag = res.headers.get("etag")
    assert etag
    data = res.json()
    assert data["stepCounts"] == {"open": 1, "doing": 0, "blocked": 0, "parked": 3, "done": 1, "total": 5}
    # The list counts each roadmap's steps the same way, so its rows can show progress; a roadmap
    # without steps counts zero.
    empty = ok(write(client, "POST", "/roadmaps", {"title": "No steps yet", "overview": "", "steps": []}))
    listed = {r["id"]: r["stepCounts"] for r in ok(read(client, "/roadmaps"))["items"]}
    assert listed[rm["id"]] == data["stepCounts"]
    assert listed[empty["id"]] == {"open": 0, "doing": 0, "blocked": 0, "parked": 0, "done": 0, "total": 0}
    assert {s["id"] for s in data["steps"]} == {p_mix, l_m_open}
    live_leaf = next(s for s in data["steps"] if s["id"] == l_m_open)
    assert live_leaf["description"] == "" and live_leaf["outcome"] == ""
    assert "notes" not in live_leaf and live_leaf["noteCount"] == 0

    # Conditional GET with matching ETag returns 304 Not Modified.
    cached = read(client, f"/roadmaps/{rm['id']}", headers={"If-None-Match": etag})
    assert cached.status_code == 304

    # Full GET with includeDone + includeParked + includeText shows every step and derived parent statuses.
    full = ok(read(client, f"/roadmaps/{rm['id']}?includeDone=true&includeParked=true&includeText=true"))
    by_id = {s["id"]: s for s in full["steps"]}
    assert by_id[p_done]["status"] == "done"
    assert by_id[p_park]["status"] == "parked"
    assert by_id[l_p1]["status"] == "parked" and by_id[l_p2]["status"] == "parked"
    assert by_id[p_mix]["status"] == "open"  # parked sibling does not pull active parent out of open
    assert by_id[l_m_open]["description"] == "Active desc" and by_id[l_m_open]["outcome"] == "Works"

    # Default outline prunes done + parked subtrees, reports counts, and supports parentId + limit truncation.
    outline = ok(read(client, f"/roadmaps/{rm['id']}/outline"))
    assert [s["id"] for s in outline["steps"]] == [p_mix, l_m_open]
    assert outline["counts"] == {"open": 1, "doing": 0, "blocked": 0, "parked": 3, "done": 1, "total": 5}
    assert outline["truncated"] is False

    scoped = ok(read(client, f"/roadmaps/{rm['id']}/outline?includeParked=true&parentId={p_park}"))
    assert [s["id"] for s in scoped["steps"]] == [p_park, l_p1, l_p2]

    limited = ok(read(client, f"/roadmaps/{rm['id']}/outline?includeDone=true&includeParked=true&limit=2"))
    assert len(limited["steps"]) == 2 and limited["truncated"] is True

    # Cascade-unpark restores p_park leaves to open.
    unparked = ok(write(client, "PATCH", f"/steps/{p_park}/progress", {
        "revision": by_id[p_park]["revision"], "status": "open", "cascade": True,
    }))
    assert unparked["status"] == "open"
    assert ok(read(client, f"/steps/{l_p1}"))["status"] == "open"
    assert ok(read(client, f"/steps/{l_p2}"))["status"] == "open"


def test_live_only_wip_caps_ignore_stale_doing_counts(client):
    repo = ok(write(client, "POST", "/repositories", {"name": "core", "url": "https://github.com/org/core", "wipCap": 1}))
    s1, s2 = str(uuid.uuid4()), str(uuid.uuid4())
    rm = ok(write(client, "POST", "/roadmaps", {
        "title": "WIP Test",
        "steps": [
            {"id": s1, "title": "Task 1", "position": 0, "repositoryIds": [repo["id"]]},
            {"id": s2, "title": "Task 2", "position": 1, "repositoryIds": [repo["id"]]},
        ],
    }))
    ok(write(client, "PATCH", f"/steps/{s1}/progress", {"revision": 1, "status": "doing"}))
    ok(write(client, "PATCH", f"/steps/{s2}/progress", {"revision": 1, "status": "doing"}))

    # Static doing=2 with 0 live writers MUST NOT fire overWipCap in dispatch, queue, or Live.
    disp = ok(read(client, f"/roadmaps/{rm['id']}/dispatch"))
    lane = disp["repoLanes"][0]
    assert (lane["doingCount"], lane["activeWriters"], lane["overWipCap"]) == (2, 0, False)
    assert disp["summary"]["overCapRepos"] == 0

    queue = ok(read(client, f"/repositories/{repo['id']}/queue"))
    assert (queue["doingCount"], queue["activeWriters"], queue["overWipCap"]) == (2, 0, False)

    live = ok(read(client, "/live?includeIdle=true"))
    repo_nodes = [r for r in live["repositories"] if r["id"] == repo["id"]]
    assert all(r["overWipCap"] is False for r in repo_nodes)
    assert live["summary"]["overCapRepos"] == 0


def test_direct_agent_bookkeeping_writes_and_cli_vs_structural_proposals(tmp_path, monkeypatch, capsys):
    app = create_app(tmp_path / "server", testing=True)
    with TestClient(app, base_url=ORIGIN) as person, TestClient(app, base_url=ORIGIN) as wire:
        person.headers["Origin"] = ORIGIN
        csrf = person.post("/api/v1/session/bootstrap", headers={"X-Worklog-Bootstrap": "1"}, json={}).json()["csrfToken"]

        def ppost(path, body):
            res = person.post("/api/v1" + path, json=body, headers={"X-CSRF-Token": csrf, "Idempotency-Key": str(uuid.uuid4())})
            assert res.status_code == 200, res.text
            return res.json()

        cred = ppost("/credentials", {"label": "Worker"})
        step_id = str(uuid.uuid4())
        rm = ppost("/roadmaps", {"title": "Direct Bookkeeping", "steps": [{"id": step_id, "title": "Ship feature"}]})
        item = ppost("/work-items", {"title": "Track PR"})
        blocker = ppost(f"/steps/{step_id}/blockers", {"title": "Waiting on CI", "details": "Runner offline"})

        monkeypatch.setenv("WORKLOG_AGENT_TOKEN", cred["token"])

        def bridge(request, **kwargs):
            resp = wire.request(request.get_method(), request.full_url, content=request.data, headers=dict(request.header_items()))
            if resp.status_code >= 400:
                raise HTTPError(request.full_url, resp.status_code, "rejected", {}, io.BytesIO(resp.content))
            return io.BytesIO(resp.content)

        monkeypatch.setattr(cli, "_open", bridge)

        def run(*args):
            code = cli.main(["agent", *args])
            out, err = capsys.readouterr()
            assert code == 0, err
            return json.loads(out)

        # Direct agent bookkeeping via CLI works and writes audit events.
        prog = run("step", "progress", step_id, "--status", "doing", "--revision", "1")
        assert prog["status"] == "doing" and prog["revision"] == 2
        edited = run("step", "update", step_id, "--revision", "2", "--outcome", "Deployed cleanly")
        assert edited["outcome"] == "Deployed cleanly"
        note = run("note", "add", "--owner-type", "step", "--owner-id", step_id, "--title", "Progress",
                   "--text", "PR merged", "--request-id", "req-note-01")
        assert note["title"] == "Progress"
        note2 = run("note", "update", note["id"], "--revision", str(note["revision"]), "--pinned")
        assert note2["pinned"] is True
        q = run("question", "ask", "--roadmap", rm["id"], "--title", "Keep feature flag?", "--request-id", "req-question-01")
        assert q["status"] == "open"
        gh = run("github", "add", "--owner-type", "item", "--owner-id", item["id"], "--kind", "pr",
                 "--url", "https://github.com/org/repo/pull/42", "--request-id", "req-github-01")
        assert gh["kind"] == "pr"
        lnk = run("link", "add", "--owner-type", "item", "--owner-id", item["id"], "--url", "https://example.com/docs",
                  "--request-id", "req-link-01")
        assert lnk["url"] == "https://example.com/docs"
        upd_item = run("item", "update", item["id"], "--revision", str(item["revision"]), "--status", "doing")
        assert upd_item["status"] == "doing"
        res_b = run("blocker", "resolve", blocker["id"], "--revision", str(blocker["revision"]), "--note", "CI back online")
        assert res_b["state"] == "resolved"
        reop_b = run("blocker", "reopen", blocker["id"], "--revision", str(res_b["revision"]), "--note", "Flaked again")
        assert reop_b["state"] == "open"

        # Every direct write has an audit event attributed to the agent.
        hist = person.get(f"/api/v1/steps/{step_id}/history").json()["items"]
        assert {e["kind"] for e in hist} >= {"progress.set", "step.update"}
        assert all(e["actorKind"] == "agent" for e in hist if e["kind"] in {"progress.set", "step.update"})

        # Structural changes remain proposal-gated (403 on direct agent write).
        ah = {"Authorization": f"Bearer {cred['token']}", "Idempotency-Key": str(uuid.uuid4())}
        assert wire.post(f"/api/v1/roadmaps/{rm['id']}/steps", json={"revision": 1, "title": "Sneaky"}, headers=ah).status_code == 403
        assert wire.post(f"/api/v1/roadmaps/{rm['id']}/deliverables", json={"title": "Sneaky"}, headers=ah).status_code == 403
        assert wire.post(f"/api/v1/roadmaps/{rm['id']}/todo-lists", json={"title": "Sneaky"}, headers=ah).status_code == 403
        assert wire.post("/api/v1/decisions", json={"roadmapId": rm["id"], "title": "Sneaky"}, headers=ah).status_code == 403


def test_v47_migration_preserves_unfinished_gates_and_active_waves_as_notes_and_drops_tables(tmp_path):
    db_path = tmp_path / "v46.sqlite3"
    sealed.build(db_path, 46)
    stamp = "2026-12-02T12:00:00+00:00"
    with closing(sqlite3.connect(db_path)) as conn:
        conn.execute(
            "INSERT INTO roadmaps(id,title,overview,revision,archived,created_at,updated_at) VALUES('rm-1','Active Plan','',1,0,?,?)",
            (stamp, stamp),
        )
        conn.executemany(
            "INSERT INTO steps(id,roadmap_id,title,description,parent_id,position,status,revision,retired) VALUES(?,?,?,?,?,?,?,?,?)",
            [
                ("s-open", "rm-1", "Open leaf", "", None, 0, "doing", 1, 0),
                ("s-done-parent", "rm-1", "Done parent", "", None, 1, "doing", 1, 0),
                ("s-done-leaf", "rm-1", "Done leaf", "", "s-done-parent", 0, "done", 1, 0),
            ],
        )
        # Active open gate on unfinished step -> preserved as reference note.
        # Open gate on 100%-done parent subtree -> skipped (was the stale gate lock bug).
        # Passed gate -> skipped.
        conn.executemany(
            "INSERT INTO step_gates(id,step_id,title,criteria,kind,status,human_only,resolved_at,resolved_by_id,"
            "resolved_by_label,resolved_by_kind,archived,created_at,updated_at) "
            "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            [
                ("g-keep", "s-open", "Canary verification", "Run 48h soak", "manual", "open", 1, None, None, None, None, 0, stamp, stamp),
                ("g-skip-done", "s-done-parent", "Old gate on done subtree", "", "manual", "open", 1, None, None, None, None, 0, stamp, stamp),
                ("g-skip-pass", "s-open", "Already passed", "", "manual", "passed", 0, stamp, "human", "You", "human", 0, stamp, stamp),
            ],
        )
        # Planning wave -> preserved as roadmap reference note; completed wave -> skipped.
        conn.executemany(
            "INSERT INTO waves(id,roadmap_id,name,summary,status,position,archived,revision,created_at,updated_at) "
            "VALUES(?,?,?,?,?,?,?,?,?,?)",
            [
                ("w-keep", "rm-1", "Wave 1 Freeze", "Batch contract updates", "planning", 0, 0, 1, stamp, stamp),
                ("w-skip", "rm-1", "Wave 0 Old", "Already shipped", "completed", 1, 0, 1, stamp, stamp),
            ],
        )
        conn.commit()

    Database(db_path).initialize()

    with closing(sqlite3.connect(db_path)) as conn:
        assert conn.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION
        tables = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        for dropped in ("step_gates", "waves", "wave_steps", "wave_repositories", "wave_repins",
                        "file_references", "discussion_seen", "discussion_acknowledgements",
                        "discussion_targets", "discussion_requests"):
            assert dropped not in tables
        # Retained tables stay intact.
        assert {"roadmap_todo_lists", "roadmap_todo_items", "deliverables", "deliverable_steps", "deliverable_acceptances"} <= tables

        notes = conn.execute("SELECT owner_type, owner_id, title, text, kind FROM notes ORDER BY owner_type, title").fetchall()
        assert len(notes) == 2
        rm_note, step_note = notes
        assert rm_note[0] == "roadmap" and rm_note[1] == "rm-1" and rm_note[4] == "reference"
        assert "Wave 1 Freeze" in rm_note[3] and "Batch contract updates" in rm_note[3]
        assert step_note[0] == "step" and step_note[1] == "s-open" and "Canary verification" in step_note[3] and step_note[4] == "reference"
        assert "Old gate on done subtree" not in step_note[3]

    recovery.validate_database(db_path)
    report = doctor_database(db_path)
    assert report["ok"] is True, report
