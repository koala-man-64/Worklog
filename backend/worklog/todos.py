"""Roadmap-owned todo lists and ordered checkbox items."""

from __future__ import annotations

import sqlite3
from typing import Any

from .common import AppError, boolean, event, now, require_revision, text, uid
from .db import Database


def _roadmap(conn: sqlite3.Connection, identity: str) -> sqlite3.Row:
    row = conn.execute("SELECT id,archived FROM roadmaps WHERE id=?", (identity,)).fetchone()
    if row is None:
        raise AppError(404, "not_found", "Roadmap not found")
    return row


def _active_roadmap(conn: sqlite3.Connection, identity: str) -> sqlite3.Row:
    row = _roadmap(conn, identity)
    if row["archived"]:
        raise AppError(409, "conflict", "Recover this roadmap before changing its to-do lists")
    return row


def _list_row(conn: sqlite3.Connection, identity: str) -> sqlite3.Row:
    row = conn.execute(
        "SELECT id,roadmap_id,title,archived,revision,created_at,updated_at "
        "FROM roadmap_todo_lists WHERE id=?",
        (identity,),
    ).fetchone()
    if row is None:
        raise AppError(404, "not_found", "To-do list not found")
    return row


def _item_row(conn: sqlite3.Connection, identity: str) -> sqlite3.Row:
    row = conn.execute(
        "SELECT i.id,i.todo_list_id,l.roadmap_id,i.text,i.archived,i.completed,i.position,"
        "i.revision,i.created_at,i.updated_at,l.archived AS list_archived "
        "FROM roadmap_todo_items i JOIN roadmap_todo_lists l ON l.id=i.todo_list_id WHERE i.id=?",
        (identity,),
    ).fetchone()
    if row is None:
        raise AppError(404, "not_found", "To-do item not found")
    return row


def _list_summary(conn: sqlite3.Connection, row: sqlite3.Row) -> dict[str, Any]:
    counts = conn.execute(
        "SELECT count(*) AS item_count,"
        "coalesce(sum(CASE WHEN completed=1 THEN 1 ELSE 0 END),0) AS completed_count "
        "FROM roadmap_todo_items WHERE todo_list_id=? AND archived=0",
        (row["id"],),
    ).fetchone()
    return {
        "id": row["id"],
        "roadmapId": row["roadmap_id"],
        "title": row["title"],
        "archived": bool(row["archived"]),
        "revision": row["revision"],
        "itemCount": counts["item_count"],
        "completedCount": counts["completed_count"],
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
    }


def _item_records(conn: sqlite3.Connection, list_id: str) -> list[dict[str, Any]]:
    rows = conn.execute(
        "SELECT i.id,i.todo_list_id,l.roadmap_id,i.text,i.archived,i.completed,i.revision,"
        "i.created_at,i.updated_at FROM roadmap_todo_items i "
        "JOIN roadmap_todo_lists l ON l.id=i.todo_list_id "
        "WHERE i.todo_list_id=? ORDER BY i.position,i.id",
        (list_id,),
    )
    return [_item_record(row) for row in rows]


def _item_record(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "todoListId": row["todo_list_id"],
        "roadmapId": row["roadmap_id"],
        "text": row["text"],
        "archived": bool(row["archived"]),
        "completed": bool(row["completed"]),
        "revision": row["revision"],
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
    }


def _list_snapshot(summary: dict[str, Any]) -> dict[str, Any]:
    return {key: summary[key] for key in (
        "id", "roadmapId", "title", "archived", "revision", "itemCount", "completedCount"
    )}


class TodoService:
    def __init__(self, db: Database):
        self.db = db

    def list_record(self, conn: sqlite3.Connection, identity: str) -> dict[str, Any]:
        row = _list_row(conn, identity)
        return {**_list_summary(conn, row), "items": _item_records(conn, identity)}

    def item_record(self, conn: sqlite3.Connection, identity: str) -> dict[str, Any]:
        return _item_record(_item_row(conn, identity))

    def list_for_roadmap(
        self, identity: str, *, archived: bool = False, offset: int = 0, limit: int = 50
    ) -> dict[str, Any]:
        def read(conn: sqlite3.Connection) -> dict[str, Any]:
            _roadmap(conn, identity)
            total = conn.execute(
                "SELECT count(*) FROM roadmap_todo_lists WHERE roadmap_id=? AND archived=?",
                (identity, int(archived)),
            ).fetchone()[0]
            rows = conn.execute(
                "SELECT id,roadmap_id,title,archived,revision,created_at,updated_at "
                "FROM roadmap_todo_lists WHERE roadmap_id=? AND archived=? "
                "ORDER BY position,id LIMIT ? OFFSET ?",
                (identity, int(archived), limit, offset),
            )
            return {
                "items": [_list_summary(conn, row) for row in rows],
                "total": total,
                "limit": limit,
                "offset": offset,
            }

        return self.db.snapshot(read)

    def detail(self, identity: str) -> dict[str, Any]:
        return self.db.snapshot(lambda conn: self.list_record(conn, identity))

    def item_detail(self, identity: str) -> dict[str, Any]:
        return self.db.snapshot(lambda conn: self.item_record(conn, identity))

    def apply(self, conn: sqlite3.Connection, actor: dict, action: str, p: dict) -> dict[str, Any]:
        stamp = now()
        if action == "todo_list.create":
            roadmap = _active_roadmap(conn, p["roadmapId"])
            identity = uid()
            title = text(p.get("title"), "title", required=True, limit=1000)
            position = conn.execute(
                "SELECT coalesce(max(position),-1)+1 FROM roadmap_todo_lists WHERE roadmap_id=?",
                (roadmap["id"],),
            ).fetchone()[0]
            conn.execute(
                "INSERT INTO roadmap_todo_lists(id,roadmap_id,title,position,created_at,updated_at) "
                "VALUES(?,?,?,?,?,?)",
                (identity, roadmap["id"], title, position, stamp, stamp),
            )
            after = self.list_record(conn, identity)
            event(conn, actor, action, identity, None, _list_snapshot(after), at=stamp)
            return after

        if action == "todo_list.update":
            identity = p["id"]
            row = _list_row(conn, identity)
            require_revision(row, p.get("revision"))
            _active_roadmap(conn, row["roadmap_id"])
            if row["archived"]:
                raise AppError(409, "conflict", "Recover this to-do list before changing it")
            before = self.list_record(conn, identity)
            title = text(p.get("title"), "title", required=True, limit=1000)
            conn.execute(
                "UPDATE roadmap_todo_lists SET title=?,revision=revision+1,updated_at=? WHERE id=?",
                (title, stamp, identity),
            )
            after = self.list_record(conn, identity)
            event(conn, actor, action, identity, _list_snapshot(before), _list_snapshot(after), at=stamp)
            return after

        if action == "todo_item.create":
            list_id = p["todoListId"]
            list_row = _list_row(conn, list_id)
            _active_roadmap(conn, list_row["roadmap_id"])
            if list_row["archived"]:
                raise AppError(409, "conflict", "Recover this to-do list before adding items")
            position = conn.execute(
                "SELECT coalesce(max(position),-1)+1 FROM roadmap_todo_items WHERE todo_list_id=?",
                (list_id,),
            ).fetchone()[0]
            identity = uid()
            body = text(p.get("text"), "text", required=True, limit=100_000)
            conn.execute(
                "INSERT INTO roadmap_todo_items(id,todo_list_id,text,position,created_at,updated_at) "
                "VALUES(?,?,?,?,?,?)",
                (identity, list_id, body, position, stamp, stamp),
            )
            after = self.item_record(conn, identity)
            event(conn, actor, action, identity, None, after, at=stamp)
            return after

        if action == "todo_item.update":
            identity = p["id"]
            row = _item_row(conn, identity)
            require_revision(row, p.get("revision"))
            _active_roadmap(conn, row["roadmap_id"])
            if row["list_archived"]:
                raise AppError(409, "conflict", "Recover the owning to-do list before changing its items")
            if row["archived"]:
                raise AppError(409, "conflict", "Recover this to-do item before changing it")
            if "text" not in p and "completed" not in p:
                raise AppError(422, "validation", "Provide text and/or completed")
            before = self.item_record(conn, identity)
            body = text(p["text"], "text", required=True, limit=100_000) if "text" in p else row["text"]
            completed = boolean(p["completed"], "completed") if "completed" in p else bool(row["completed"])
            conn.execute(
                "UPDATE roadmap_todo_items SET text=?,completed=?,revision=revision+1,updated_at=? WHERE id=?",
                (body, int(completed), stamp, identity),
            )
            after = self.item_record(conn, identity)
            event(conn, actor, action, identity, before, after, at=stamp)
            return after

        if action in {"todo_list.archive", "todo_list.recover"}:
            if actor["kind"] != "human":
                raise AppError(403, "agent_scope", "Only the person can archive or recover to-do lists")
            identity = p["id"]
            row = _list_row(conn, identity)
            require_revision(row, p.get("revision"))
            _active_roadmap(conn, row["roadmap_id"])
            archived = action == "todo_list.archive"
            if archived == bool(row["archived"]):
                raise AppError(409, "conflict", "This to-do list is already in the requested archive state")
            before = self.list_record(conn, identity)
            conn.execute(
                "UPDATE roadmap_todo_lists SET archived=?,revision=revision+1,updated_at=? WHERE id=?",
                (int(archived), stamp, identity),
            )
            after = self.list_record(conn, identity)
            event(conn, actor, action, identity, _list_snapshot(before), _list_snapshot(after), at=stamp)
            return after

        if action in {"todo_item.archive", "todo_item.recover"}:
            if actor["kind"] != "human":
                raise AppError(403, "agent_scope", "Only the person can archive or recover to-do items")
            identity = p["id"]
            row = _item_row(conn, identity)
            require_revision(row, p.get("revision"))
            _active_roadmap(conn, row["roadmap_id"])
            if row["list_archived"]:
                raise AppError(409, "conflict", "Recover the owning to-do list before changing its items")
            archived = action == "todo_item.archive"
            if archived == bool(row["archived"]):
                raise AppError(409, "conflict", "This to-do item is already in the requested archive state")
            before = self.item_record(conn, identity)
            conn.execute(
                "UPDATE roadmap_todo_items SET archived=?,revision=revision+1,updated_at=? WHERE id=?",
                (int(archived), stamp, identity),
            )
            after = self.item_record(conn, identity)
            event(conn, actor, action, identity, before, after, at=stamp)
            return after

        raise AppError(422, "validation", "Unsupported todo action")
