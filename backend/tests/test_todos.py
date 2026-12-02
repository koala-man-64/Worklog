"""Roadmap todo lists, item ordering/revisions, archive rules, and HTTP contracts."""

from __future__ import annotations

import uuid

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from worklog.common import AppError, now
from worklog.db import Database
from worklog.todo_api import install_todo_routes
from worklog.todos import TodoService

HUMAN = {"id": "local-user", "label": "Rudy", "kind": "human"}
AGENT = {"id": "agent-a", "label": "Agent A", "kind": "agent"}


def _setup(tmp_path):
    db = Database(tmp_path / "worklog.sqlite3")
    db.initialize()
    stamp = now()
    with db.transaction() as conn:
        conn.execute(
            "INSERT INTO roadmaps(id,title,overview,revision,archived,created_at,updated_at,parent_id) "
            "VALUES(?,?,?,?,?,?,?,?)",
            ("roadmap-a", "Plan A", "", 1, 0, stamp, stamp, None),
        )
    service = TodoService(db)

    def apply(request, action, payload, *, create=False):
        with db.transaction() as conn:
            return service.apply(conn, HUMAN, action, payload)

    app = FastAPI()
    install_todo_routes(app, service, apply)
    return db, service, TestClient(app)


def _apply(db, service, action, payload, actor=HUMAN):
    with db.transaction() as conn:
        return service.apply(conn, actor, action, payload)


def _list_and_item(db, service):
    todo_list = _apply(db, service, "todo_list.create", {"roadmapId": "roadmap-a", "title": "Plan"})
    item = _apply(db, service, "todo_item.create", {"todoListId": todo_list["id"], "text": "First"})
    return todo_list, item


def test_todo_routes_append_items_track_independent_revisions_and_count_visible_items(tmp_path):
    db, service, client = _setup(tmp_path)
    first = client.post("/api/v1/roadmaps/roadmap-a/todo-lists", json={"title": "  Launch  "})
    second = client.post("/api/v1/roadmaps/roadmap-a/todo-lists", json={"title": "Follow-up"})
    assert first.status_code == second.status_code == 200
    one, two = first.json(), second.json()
    assert one["title"] == "Launch"
    assert one["revision"] == 1 and one["items"] == []
    assert str(uuid.UUID(one["id"])) == one["id"]
    with db.transaction() as conn:
        conn.execute("UPDATE roadmap_todo_lists SET created_at='9999-01-01' WHERE id=?", (one["id"],))
    one = client.patch(f"/api/v1/todo-lists/{one['id']}", json={"revision": 1, "title": "Launch plan"}).json()
    assert one["title"] == "Launch plan" and one["revision"] == 2

    item_one = client.post(f"/api/v1/todo-lists/{one['id']}/items", json={"text": "  Review  "})
    item_two = client.post(f"/api/v1/todo-lists/{one['id']}/items", json={"text": "Ship"})
    assert item_one.status_code == item_two.status_code == 200
    first_item, second_item = item_one.json(), item_two.json()
    assert first_item["text"] == "Review" and first_item["completed"] is False
    assert [item["text"] for item in client.get(f"/api/v1/todo-lists/{one['id']}").json()["items"]] == ["Review", "Ship"]
    assert first_item["revision"] == second_item["revision"] == 1
    assert first_item["todoListId"] == one["id"] and first_item["roadmapId"] == "roadmap-a"

    updated_item = client.patch(
        f"/api/v1/todo-items/{first_item['id']}", json={"revision": 1, "completed": True}
    ).json()
    assert updated_item["revision"] == 2 and updated_item["completed"] is True
    detail = client.get(f"/api/v1/todo-lists/{one['id']}").json()
    assert (detail["itemCount"], detail["completedCount"], detail["revision"]) == (2, 1, 2)

    archived_item = client.post(
        f"/api/v1/todo-items/{first_item['id']}/archive", json={"revision": 2}
    ).json()
    assert archived_item["archived"] is True and archived_item["revision"] == 3
    detail = client.get(f"/api/v1/todo-lists/{one['id']}").json()
    assert (detail["itemCount"], detail["completedCount"]) == (1, 0)
    assert detail["items"][0]["archived"] is True

    listing = client.get("/api/v1/roadmaps/roadmap-a/todo-lists?limit=1&offset=1").json()
    assert listing["total"] == 2 and listing["limit"] == 1 and listing["offset"] == 1
    assert len(listing["items"]) == 1 and listing["items"][0]["id"] == two["id"]
    assert all(set(item) >= {"id", "roadmapId", "title", "archived", "revision", "itemCount", "completedCount"}
               for item in listing["items"])
    assert client.get("/api/v1/roadmaps/roadmap-a/todo-lists").json()["items"][0]["id"] == one["id"]

    archived_list = client.post(f"/api/v1/todo-lists/{one['id']}/archive", json={"revision": 2}).json()
    assert archived_list["archived"] is True and archived_list["revision"] == 3
    assert client.get("/api/v1/roadmaps/roadmap-a/todo-lists").json()["total"] == 1
    archived_listing = client.get("/api/v1/roadmaps/roadmap-a/todo-lists?archived=true").json()
    assert archived_listing["total"] == 1 and archived_listing["items"][0]["id"] == one["id"]
    recovered_list = client.post(f"/api/v1/todo-lists/{one['id']}/recover", json={"revision": 3}).json()
    assert recovered_list["archived"] is False and recovered_list["revision"] == 4

    with db.read() as conn:
        events = [row[0] for row in conn.execute("SELECT kind FROM events ORDER BY rowid")]
    assert events == [
        "todo_list.create", "todo_list.create", "todo_list.update", "todo_item.create", "todo_item.create",
        "todo_item.update", "todo_item.archive", "todo_list.archive", "todo_list.recover",
    ]


def test_every_item_write_requires_an_active_list_and_archived_roadmap_is_read_only(tmp_path):
    db, service, _ = _setup(tmp_path)
    todo_list, item = _list_and_item(db, service)
    item = _apply(db, service, "todo_item.archive", {"id": item["id"], "revision": 1})
    todo_list = _apply(db, service, "todo_list.archive", {"id": todo_list["id"], "revision": 1})
    assert todo_list["revision"] == 2 and item["revision"] == 2

    for action, payload in (
        ("todo_item.update", {"id": item["id"], "revision": 2, "text": "Changed"}),
        ("todo_item.archive", {"id": item["id"], "revision": 2}),
        ("todo_item.recover", {"id": item["id"], "revision": 2}),
    ):
        with pytest.raises(AppError) as error:
            _apply(db, service, action, payload)
        assert error.value.status == 409

    todo_list = _apply(db, service, "todo_list.recover", {"id": todo_list["id"], "revision": 2})
    recovered_item = _apply(db, service, "todo_item.recover", {"id": item["id"], "revision": 2})
    assert todo_list["revision"] == 3 and recovered_item["revision"] == 3

    before_events = None
    with db.transaction() as conn:
        conn.execute("UPDATE roadmaps SET archived=1 WHERE id='roadmap-a'")
    with db.read() as conn:
        before_events = conn.execute("SELECT count(*) FROM events").fetchone()[0]
        before_list = dict(conn.execute("SELECT * FROM roadmap_todo_lists WHERE id=?", (todo_list["id"],)).fetchone())
        before_item = dict(conn.execute("SELECT * FROM roadmap_todo_items WHERE id=?", (item["id"],)).fetchone())

    for action, payload in (
        ("todo_list.update", {"id": todo_list["id"], "revision": 3, "title": "Changed"}),
        ("todo_list.archive", {"id": todo_list["id"], "revision": 3}),
        ("todo_item.update", {"id": item["id"], "revision": 3, "text": "Changed"}),
        ("todo_item.archive", {"id": item["id"], "revision": 3}),
    ):
        with pytest.raises(AppError) as error:
            _apply(db, service, action, payload)
        assert error.value.status == 409
    with pytest.raises(AppError) as error:
        _apply(db, service, "todo_list.create", {"roadmapId": "roadmap-a", "title": "Blocked"})
    assert error.value.status == 409

    with db.read() as conn:
        assert dict(conn.execute("SELECT * FROM roadmap_todo_lists WHERE id=?", (todo_list["id"],)).fetchone()) == before_list
        assert dict(conn.execute("SELECT * FROM roadmap_todo_items WHERE id=?", (item["id"],)).fetchone()) == before_item
        assert conn.execute("SELECT count(*) FROM events").fetchone()[0] == before_events


def test_archive_recover_are_person_only_and_item_patch_is_strict(tmp_path):
    db, service, client = _setup(tmp_path)
    todo_list, item = _list_and_item(db, service)
    for action, payload in (
        ("todo_list.archive", {"id": todo_list["id"], "revision": 1}),
        ("todo_item.archive", {"id": item["id"], "revision": 1}),
    ):
        with pytest.raises(AppError) as error:
            _apply(db, service, action, payload, AGENT)
        assert error.value.status == 403

    assert client.patch(f"/api/v1/todo-items/{item['id']}", json={"revision": 1, "completed": 1}).status_code == 422
    assert client.patch(
        f"/api/v1/todo-items/{item['id']}", json={"revision": 1, "text": None, "completed": True}
    ).status_code == 422
    assert client.patch(f"/api/v1/todo-items/{item['id']}", json={"revision": 1}).status_code == 422

    with pytest.raises(AppError) as error:
        _apply(db, service, "todo_list.update", {"id": todo_list["id"], "revision": 0, "title": "Stale"})
    assert error.value.status == 409
    with db.read() as conn:
        assert conn.execute("SELECT revision FROM roadmap_todo_lists WHERE id=?", (todo_list["id"],)).fetchone()[0] == 1
