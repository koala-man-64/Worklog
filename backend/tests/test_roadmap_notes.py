"""Roadmap notes: schema v43 migration, pinning, categories, tags, tree rollup, proposals, and CLI."""

from __future__ import annotations

import io
import json
import sqlite3
import uuid
from contextlib import closing
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit

import pytest
import sealed
from fastapi.testclient import TestClient
from test_repo_execution_schema import to_v42
from test_sealed_schemas import contents
from test_step_update import approve, change, client, ok, read, refused, submit, write
from worklog import cli
from worklog.app import create_app
from worklog.db import Database
from worklog.doctor import doctor_database
from worklog.migrations import SCHEMA_VERSION
from worklog.recovery import validate_database

__all__ = ["client"]


def _seed_tree(c):
    root_step = str(uuid.uuid4())
    retired_step = str(uuid.uuid4())
    root = ok(write(c, "POST", "/roadmaps", {
        "title": "Platform",
        "steps": [
            {"id": root_step, "title": "Core API", "position": 0},
            {"id": retired_step, "title": "Legacy shim", "position": 1},
        ],
    }))
    sub_step = str(uuid.uuid4())
    child = ok(write(c, "POST", "/roadmaps", {
        "title": "Payments",
        "parentId": root["id"],
        "steps": [{"id": sub_step, "title": "Ledger", "position": 0}],
    }))
    archived_child = ok(write(c, "POST", "/roadmaps", {
        "title": "Old Subplan",
        "parentId": root["id"],
    }))
    ok(write(c, "POST", f"/roadmaps/{archived_child['id']}/archive", {"revision": archived_child["revision"]}))
    return root, root_step, retired_step, child, sub_step, archived_child


def test_v42_upgrade_preserves_notes_and_sets_v43_defaults(tmp_path):
    db_path = tmp_path / "upgrade-v42.sqlite3"
    sealed.build(db_path, 42)
    stamp = "2026-11-28T10:00:00+00:00"
    with closing(sqlite3.connect(db_path)) as conn:
        conn.execute(
            "INSERT INTO work_items(id,title,description,status,backlog_order,archived,revision,created_at,updated_at) "
            "VALUES('item-1','Task','','open',0,0,1,?,?)",
            (stamp, stamp),
        )
        conn.execute(
            "INSERT INTO roadmaps(id,title,overview,revision,archived,created_at,updated_at) "
            "VALUES('rm-1','Roadmap','',1,0,?,?)",
            (stamp, stamp),
        )
        conn.execute(
            "INSERT INTO steps(id,roadmap_id,title,description,parent_id,position,status,revision,retired,outcome,work_class) "
            "VALUES('step-1','rm-1','Step 1','',NULL,0,'open',1,0,'','standard')"
        )
        for nid, otype, oid, title, body in (
            ("n-item", "item", "item-1", "Scratchpad", "Item body"),
            ("n-rm", "roadmap", "rm-1", "Context", "Roadmap body"),
            ("n-step", "step", "step-1", "Step note", "Step body"),
        ):
            conn.execute(
                "INSERT INTO notes(id,owner_type,owner_id,title,text,archived,revision,created_at,updated_at) "
                "VALUES(?,?,?,?,?,0,1,?,?)",
                (nid, otype, oid, title, body, stamp, stamp),
            )
        conn.commit()

    before_version, before_shape, _ = contents(db_path)
    assert (before_version, before_shape) == (42, sealed.shape(42))
    validate_database(db_path)

    Database(db_path).initialize()

    after_version, after_shape, after = contents(db_path)
    assert (after_version, after_shape) == (SCHEMA_VERSION, sealed.current())
    assert after["note_tags"] == []
    with closing(sqlite3.connect(db_path)) as conn:
        conn.row_factory = sqlite3.Row
        rows = {r["id"]: dict(r) for r in conn.execute("SELECT * FROM notes")}
        assert set(rows) == {"n-item", "n-rm", "n-step"}
        for row in rows.values():
            assert row["pinned_at"] is None
            assert row["kind"] == "general"
        assert conn.execute("PRAGMA foreign_key_check").fetchall() == []
    validate_database(db_path)
    assert doctor_database(db_path)["ok"]


def test_v43_fixture_projection_refuses_to_drop_note_metadata(tmp_path):
    db_path = tmp_path / "fixture-v43.sqlite3"
    Database(db_path).initialize()
    stamp = "2026-11-29T10:00:00+00:00"
    with closing(sqlite3.connect(db_path)) as conn:
        conn.execute(
            "INSERT INTO roadmaps(id,title,overview,revision,archived,created_at,updated_at) "
            "VALUES('rm-1','Plan','',1,0,?,?)",
            (stamp, stamp),
        )
        conn.execute(
            "INSERT INTO notes(id,owner_type,owner_id,title,text,archived,revision,created_at,updated_at,pinned_at,kind) "
            "VALUES('n-1','roadmap','rm-1','Risk','Careful',0,1,?,?,?,'risk')",
            (stamp, stamp, stamp),
        )
        conn.execute("INSERT INTO note_tags(note_id,tag) VALUES('n-1','security')")
        conn.commit()

    with pytest.raises(ValueError, match="note_tags table must be empty"):
        to_v42(db_path)

    with closing(sqlite3.connect(db_path)) as conn:
        conn.execute("DELETE FROM note_tags")
        conn.commit()

    with pytest.raises(ValueError, match="note pinning/kind fields must be unused"):
        to_v42(db_path)


def test_note_pinning_categories_tags_and_updated_at_semantics(client):
    root, root_step, _, _, _, _ = _seed_tree(client)

    created = ok(write(client, "POST", "/notes", {
        "ownerType": "roadmap",
        "ownerId": root["id"],
        "title": "Architecture",
        "text": "Keep reads bounded.",
        "kind": "context",
        "tags": [" Auth ", "Backend", "auth", "v1.0"],
        "pinned": True,
    }))
    assert created["kind"] == "context"
    assert created["tags"] == ["auth", "backend", "v1.0"]
    assert created["pinned"] is True
    assert created["pinnedAt"] is not None
    original_updated = created["updatedAt"]
    original_pinned_at = created["pinnedAt"]

    # Pinning an already-pinned note keeps pinnedAt and preserves updatedAt.
    repinned = ok(write(client, "PATCH", f"/notes/{created['id']}", {
        "revision": created["revision"],
        "pinned": True,
    }))
    assert repinned["revision"] == created["revision"] + 1
    assert repinned["pinnedAt"] == original_pinned_at
    assert repinned["updatedAt"] == original_updated

    # Unpinning clears pinnedAt while preserving updatedAt.
    unpinned = ok(write(client, "PATCH", f"/notes/{created['id']}", {
        "revision": repinned["revision"],
        "pinned": False,
    }))
    assert unpinned["pinned"] is False
    assert unpinned["pinnedAt"] is None
    assert unpinned["updatedAt"] == original_updated

    # Updating kind and tags updates updatedAt and replaces tags cleanly.
    updated = ok(write(client, "PATCH", f"/notes/{created['id']}", {
        "revision": unpinned["revision"],
        "kind": "risk",
        "tags": ["migration"],
    }))
    assert updated["kind"] == "risk"
    assert updated["tags"] == ["migration"]
    assert updated["updatedAt"] >= original_updated

    # Clearing tags with empty list works.
    cleared = ok(write(client, "PATCH", f"/notes/{created['id']}", {
        "revision": updated["revision"],
        "tags": [],
    }))
    assert cleared["tags"] == []

    # Validation rejects invalid category, invalid tag format, and >20 tags.
    assert write(client, "POST", "/notes", {
        "ownerType": "roadmap", "ownerId": root["id"], "title": "Bad", "kind": "unknown",
    }).status_code == 422
    assert write(client, "POST", "/notes", {
        "ownerType": "roadmap", "ownerId": root["id"], "title": "Bad", "tags": ["bad tag!"],
    }).status_code == 422
    assert write(client, "POST", "/notes", {
        "ownerType": "step", "ownerId": root_step, "title": "Too many",
        "tags": [f"tag-{i}" for i in range(21)],
    }).status_code == 422


def test_work_item_scratchpad_refuses_pinning_categories_and_tags(client):
    item = ok(write(client, "POST", "/work-items", {"title": "Scratch test"}))
    agent = ok(write(client, "POST", "/credentials", {"label": "Writer"}))

    for extra in ({"pinned": True}, {"kind": "risk"}, {"tags": ["ops"]}):
        res = write(client, "POST", "/notes", {
            "ownerType": "item", "ownerId": item["id"], "text": "Hello", **extra,
        })
        assert res.status_code == 422, extra

    pad = ok(write(client, "POST", "/notes", {"ownerType": "item", "ownerId": item["id"], "text": "Plain"}))
    assert (pad["kind"], pad["tags"], pad["pinned"], pad["pinnedAt"]) == ("general", [], False, None)
    for extra in ({"pinned": True}, {"kind": "handoff"}, {"tags": ["ops"]}):
        res = write(client, "PATCH", f"/notes/{pad['id']}", {"revision": pad["revision"], **extra})
        assert res.status_code == 422, extra

    # Proposal targeting a work-item scratchpad with pinned/kind/tags is rejected on approve, not silently dropped.
    submitted = submit(client, agent, "Pin scratchpad", [
        change("note.create", ownerType="item", ownerId=item["id"], text="Oops", pinned=True),
    ])
    assert approve(client, submitted).status_code == 422


def test_roadmap_notes_tree_rollup_filtering_search_and_detail(client):
    root, root_step, retired_step, child, sub_step, archived_child = _seed_tree(client)
    long_body = "Long roadmap context " + ("detail " * 50)

    n_root_pinned = ok(write(client, "POST", "/notes", {
        "ownerType": "roadmap", "ownerId": root["id"],
        "title": "Rollout plan", "text": long_body, "kind": "handoff", "tags": ["release", "q4"], "pinned": True,
    }))
    n_root_plain = ok(write(client, "POST", "/notes", {
        "ownerType": "roadmap", "ownerId": root["id"],
        "title": "Standup summary", "text": "Agreed on milestone dates.", "kind": "meeting", "tags": ["sync"],
    }))
    n_step = ok(write(client, "POST", "/notes", {
        "ownerType": "step", "ownerId": root_step,
        "title": "API edge cases", "text": "Check pagination boundary.", "kind": "risk", "tags": ["api", "q4"],
    }))
    n_sub_rm = ok(write(client, "POST", "/notes", {
        "ownerType": "roadmap", "ownerId": child["id"],
        "title": "Settlement rules", "text": "Idempotency required.", "kind": "reference", "tags": ["ledger"],
    }))
    n_sub_step = ok(write(client, "POST", "/notes", {
        "ownerType": "step", "ownerId": sub_step,
        "title": "Ledger invariants", "text": "Double-entry must balance.", "kind": "context", "tags": ["ledger"], "pinned": True,
    }))
    n_retired = ok(write(client, "POST", "/notes", {
        "ownerType": "step", "ownerId": retired_step,
        "title": "Old shim note", "text": "Retiring soon.", "tags": ["legacy"],
    }))
    n_arch_child = ok(write(client, "POST", "/notes", {
        "ownerType": "roadmap", "ownerId": archived_child["id"],
        "title": "Archived subplan note", "text": "Hidden from parent tree.", "tags": ["old"],
    }))

    # Retire retired_step so its active note drops from active tree reads, and archive n_retired to verify archived view.
    ok(write(client, "POST", f"/roadmaps/{root['id']}/revisions", {
        "revision": root["revision"], "title": root["title"],
        "steps": [{"id": root_step, "title": "Core API", "position": 0}],
    }))
    # Tree scope: includes root, root_step, child, sub_step; excludes retired_step and archived_child.
    tree = ok(read(client, f"/roadmaps/{root['id']}/notes"))
    tree_ids = [item["id"] for item in tree["items"]]
    assert set(tree_ids) == {n_root_pinned["id"], n_root_plain["id"], n_step["id"], n_sub_rm["id"], n_sub_step["id"]}
    assert tree["total"] == 5
    # Pinned notes sort first, newest pinned first.
    assert tree_ids[:2] == [n_sub_step["id"], n_root_pinned["id"]]
    assert tree["tags"] == ["api", "ledger", "q4", "release", "sync"]
    pinned_entry = next(i for i in tree["items"] if i["id"] == n_root_pinned["id"])
    assert pinned_entry["truncated"] is True
    assert len(pinned_entry["excerpt"]) == 240
    assert (pinned_entry["ownerType"], pinned_entry["ownerTitle"], pinned_entry["roadmapId"], pinned_entry["roadmapTitle"]) == (
        "roadmap", "Platform", root["id"], "Platform",
    )

    # Own scope: only direct roadmap notes on root.
    own = ok(read(client, f"/roadmaps/{root['id']}/notes?scope=own"))
    assert [i["id"] for i in own["items"]] == [n_root_pinned["id"], n_root_plain["id"]]
    assert own["tags"] == ["q4", "release", "sync"]

    # Filters: ownerType, kind, tag, pinned, q, and pagination.
    steps_only = ok(read(client, f"/roadmaps/{root['id']}/notes?ownerType=step"))
    assert {i["id"] for i in steps_only["items"]} == {n_step["id"], n_sub_step["id"]}
    by_kind = ok(read(client, f"/roadmaps/{root['id']}/notes?kind=risk"))
    assert [i["id"] for i in by_kind["items"]] == [n_step["id"]]
    by_tag = ok(read(client, f"/roadmaps/{root['id']}/notes?tag=q4"))
    assert [i["id"] for i in by_tag["items"]] == [n_root_pinned["id"], n_step["id"]]
    # Available tags stays full for scope even when narrowed by a tag filter.
    assert by_tag["tags"] == ["api", "ledger", "q4", "release", "sync"]
    pinned_only = ok(read(client, f"/roadmaps/{root['id']}/notes?pinned=true"))
    assert [i["id"] for i in pinned_only["items"]] == [n_sub_step["id"], n_root_pinned["id"]]
    unpinned_only = ok(read(client, f"/roadmaps/{root['id']}/notes?pinned=false"))
    assert {i["id"] for i in unpinned_only["items"]} == {n_root_plain["id"], n_step["id"], n_sub_rm["id"]}
    # Search matches by tag and category as well as title/body.
    search_tag = ok(read(client, f"/roadmaps/{root['id']}/notes?q=ledger"))
    assert {i["id"] for i in search_tag["items"]} == {n_sub_rm["id"], n_sub_step["id"]}
    search_kind = ok(read(client, f"/roadmaps/{root['id']}/notes?q=handoff"))
    assert [i["id"] for i in search_kind["items"]] == [n_root_pinned["id"]]
    # Global search also finds notes by tag.
    global_hits = ok(read(client, "/search?q=release&type=note"))
    assert n_root_pinned["id"] in [h["id"] for h in global_hits["items"]]

    # Paging.
    page2 = ok(read(client, f"/roadmaps/{root['id']}/notes?limit=2&offset=2"))
    assert page2["total"] == 5 and len(page2["items"]) == 2

    # Archiving moves a note out of active list and into archived list (including on retired steps).
    ok(write(client, "POST", f"/notes/{n_retired['id']}/archive", {"revision": n_retired["revision"]}))
    archived_list = ok(read(client, f"/roadmaps/{root['id']}/notes?archived=true"))
    assert [i["id"] for i in archived_list["items"]] == [n_retired["id"]]
    assert archived_list["tags"] == ["legacy"]

    # Archived sub-roadmap opened directly still lists its own notes.
    direct_arch = ok(read(client, f"/roadmaps/{archived_child['id']}/notes"))
    assert [i["id"] for i in direct_arch["items"]] == [n_arch_child["id"]]

    # NoteDetail resolves full owner context for roadmap, active step, retired step, and item.
    detail_step = ok(read(client, f"/notes/{n_sub_step['id']}"))
    assert (detail_step["ownerTitle"], detail_step["roadmapId"], detail_step["roadmapTitle"], detail_step["ownerArchived"]) == (
        "Ledger", child["id"], "Payments", False,
    )
    detail_retired = ok(read(client, f"/notes/{n_retired['id']}"))
    assert detail_retired["ownerArchived"] is True
    detail_arch_rm = ok(read(client, f"/notes/{n_arch_child['id']}"))
    assert detail_arch_rm["ownerArchived"] is True

    # Unknown roadmap returns 404.
    assert read(client, f"/roadmaps/{uuid.uuid4()}/notes").status_code == 404


def test_agent_proposes_roadmap_notes_and_can_write_directly(client):
    root, root_step, _, _, _, _ = _seed_tree(client)
    agent = ok(write(client, "POST", "/credentials", {"label": "Planner"}))

    # Direct note create/update works for agents (audit-logged bookkeeping); archive stays human-only.
    direct = ok(write(client, "POST", "/notes", {
        "ownerType": "roadmap", "ownerId": root["id"], "title": "Direct", "text": "Agent handoff note",
    }, agent))
    updated_direct = ok(write(client, "PATCH", f"/notes/{direct['id']}", {
        "revision": direct["revision"], "pinned": True,
    }, agent))
    assert updated_direct["pinned"] is True
    refused(write(client, "POST", f"/notes/{direct['id']}/archive", {"revision": updated_direct["revision"]}, agent), 403, "agent_scope")
    ok(write(client, "POST", f"/notes/{direct['id']}/archive", {"revision": updated_direct["revision"]}))

    # Proposing note.create + note.update with kind, tags, and pinned still works end to end.
    submitted = submit(client, agent, "Add architecture note", [
        change(
            "note.create",
            id="@arch",
            ownerType="roadmap",
            ownerId=root["id"],
            title="Invariants",
            text="Single writer transaction.",
            kind="context",
            tags=["sqlite", "Locking"],
            pinned=True,
        ),
        change(
            "note.update",
            id="@arch",
            revision=1,
            kind="reference",
            tags=["sqlite", "transactions"],
        ),
    ])
    assert ok(approve(client, submitted))["status"] == "approved"

    listed = ok(read(client, f"/roadmaps/{root['id']}/notes", agent))
    assert listed["total"] == 1
    note = listed["items"][0]
    assert (note["title"], note["kind"], note["tags"], note["pinned"]) == (
        "Invariants", "reference", ["sqlite", "transactions"], True,
    )
    # Applied proposal counts toward the roadmap.
    applied = ok(read(client, f"/roadmaps/{root['id']}/proposals", agent))
    assert [p["id"] for p in applied["items"]] == [submitted["id"]]

    # Direct agent archive on that note is still refused.
    refused(write(client, "POST", f"/notes/{note['id']}/archive", {"revision": note["revision"]}, agent), 403, "agent_scope")


def test_agent_cli_roadmap_notes_and_note_show_and_allowlist(tmp_path, monkeypatch, capsys):
    app = create_app(tmp_path / "server", testing=True)
    with TestClient(app, base_url="http://127.0.0.1:8877") as person, TestClient(app, base_url="http://127.0.0.1:8877") as wire:
        person.headers["Origin"] = "http://127.0.0.1:8877"
        csrf = person.post("/api/v1/session/bootstrap", headers={"X-Worklog-Bootstrap": "1"}, json={}).json()["csrfToken"]

        def pwrite(path, body, key):
            res = person.post("/api/v1" + path, json=body, headers={"X-CSRF-Token": csrf, "Idempotency-Key": key})
            assert res.status_code == 200, res.text
            return res.json()

        token = pwrite("/credentials", {"label": "Reader"}, "cred-key-1")["token"]
        step_id = str(uuid.uuid4())
        rm = pwrite("/roadmaps", {"title": "CLI Plan", "steps": [{"id": step_id, "title": "Step A"}]}, "roadmap-key-1")
        note = pwrite("/notes", {
            "ownerType": "roadmap", "ownerId": rm["id"], "title": "Launch checklist",
            "text": "Run migrations first.", "kind": "handoff", "tags": ["deploy"], "pinned": True,
        }, "note-key-1")
        monkeypatch.setenv("WORKLOG_AGENT_TOKEN", token)

        captured = []

        def bridge(request, **kwargs):
            captured.append(request)
            response = wire.request(request.get_method(), request.full_url, content=request.data, headers=dict(request.header_items()))
            if response.status_code >= 400:
                raise HTTPError(request.full_url, response.status_code, "rejected", {}, io.BytesIO(response.content))
            return io.BytesIO(response.content)

        monkeypatch.setattr(cli, "_open", bridge)

        def run(*args):
            code = cli.main(["agent", *args])
            out, err = capsys.readouterr()
            assert code == 0, err
            return json.loads(out)

        listed = run(
            "roadmap", "notes", rm["id"],
            "--own", "--owner-type", "roadmap", "--kind", "handoff",
            "--tag", "deploy", "--pinned", "--q", "migrations", "--limit", "10", "--offset", "0",
        )
        assert [i["id"] for i in listed["items"]] == [note["id"]]
        sent = urlsplit(captured[-1].full_url)
        assert sent.path == f"/api/v1/roadmaps/{rm['id']}/notes"
        assert parse_qs(sent.query) == {
            "scope": ["own"], "archived": ["false"], "limit": ["10"], "offset": ["0"],
            "ownerType": ["roadmap"], "kind": ["handoff"], "tag": ["deploy"], "pinned": ["true"], "q": ["migrations"],
        }

        detail = run("note", "show", note["id"])
        assert (detail["id"], detail["text"], detail["kind"], detail["tags"], detail["pinned"], detail["ownerTitle"]) == (
            note["id"], "Run migrations first.", "handoff", ["deploy"], True, "CLI Plan",
        )

        # AgentClient allowlist blocks archive and invalid note routes (direct create/update are allowed).
        for method, path in (
            ("POST", f"/notes/{note['id']}/archive"),
            ("POST", f"/roadmaps/{rm['id']}/notes"),
        ):
            with pytest.raises(ValueError, match="outside"):
                cli.AgentClient().request(method, path, {})
