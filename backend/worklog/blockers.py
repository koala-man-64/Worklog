"""Blocker records and the readiness they confer on the current outline."""

from __future__ import annotations

import sqlite3
from collections import defaultdict
from collections.abc import Iterable

from .common import AppError, event, now, read_events, require_revision, text, uid


def empty_summary() -> dict[str, int]:
    return {"directOpen": 0, "inheritedOpen": 0, "descendantOpen": 0}


def holds_open_work(status: str, summary: dict[str, int]) -> bool:
    return status == "open" and (summary["directOpen"] + summary["inheritedOpen"]) > 0


def summaries_for_roadmaps(
    conn: sqlite3.Connection, roadmap_ids: Iterable[str],
) -> dict[str, dict[str, int]]:
    ids = sorted(set(roadmap_ids))
    if not ids:
        return {}
    placeholders = ",".join("?" for _ in ids)
    rows = conn.execute(
        f"SELECT s.id,s.parent_id,count(b.id) AS direct_open FROM steps s "
        f"JOIN roadmaps r ON r.id=s.roadmap_id "
        f"LEFT JOIN step_blockers b ON b.step_id=s.id AND b.resolved_at IS NULL "
        f"WHERE s.roadmap_id IN ({placeholders}) AND s.retired=0 AND r.archived=0 GROUP BY s.id",
        ids,
    ).fetchall()
    summaries = {row["id"]: {**empty_summary(), "directOpen": row["direct_open"]} for row in rows}
    parents = {row["id"]: row["parent_id"] for row in rows}
    children: dict[str, list[str]] = defaultdict(list)
    pending: list[str] = []
    for sid, parent in parents.items():
        if parent in summaries:
            children[parent].append(sid)
        else:
            pending.append(sid)
    ordered: list[str] = []
    while pending:
        sid = pending.pop()
        ordered.append(sid)
        summary = summaries[sid]
        inherited = summary["directOpen"] + summary["inheritedOpen"]
        for child in children.get(sid, ()):
            summaries[child]["inheritedOpen"] = inherited
            pending.append(child)
    for sid in reversed(ordered):
        parent = parents[sid]
        if parent in summaries:
            summary = summaries[sid]
            summaries[parent]["descendantOpen"] += summary["directOpen"] + summary["descendantOpen"]
    return summaries


_SELECT = (
    "SELECT b.*,s.title AS step_title,s.roadmap_id,s.retired,r.archived AS roadmap_archived "
    "FROM step_blockers b JOIN steps s ON s.id=b.step_id JOIN roadmaps r ON r.id=s.roadmap_id"
)
_ORDER = " ORDER BY b.resolved_at IS NOT NULL,b.created_at DESC,b.id"


def _view(row: sqlite3.Row) -> dict:
    owner = (
        {"kind": row["owner_kind"], "id": row["owner_id"], "label": row["owner_label"]}
        if row["owner_id"] else None
    )
    return {
        "id": row["id"], "stepId": row["step_id"], "stepTitle": row["step_title"],
        "roadmapId": row["roadmap_id"], "title": row["title"], "details": row["details"],
        "owner": owner, "reportedBy": {
            "kind": row["reporter_kind"], "id": row["reporter_id"], "label": row["reporter_label"],
        },
        "state": "resolved" if row["resolved_at"] else "open",
        "resolutionNote": row["resolution_note"], "resolvedAt": row["resolved_at"],
        "revision": row["revision"], "createdAt": row["created_at"], "updatedAt": row["updated_at"],
    }


def _record(conn: sqlite3.Connection, identity: str) -> sqlite3.Row:
    row = conn.execute(_SELECT + " WHERE b.id=?", (identity,)).fetchone()
    if row is None:
        raise AppError(404, "not_found", "Blocker not found")
    return row


def get(conn: sqlite3.Connection, identity: str) -> dict:
    return _view(_record(conn, identity))


def history(conn: sqlite3.Connection, identity: str, limit: int, offset: int) -> dict:
    _record(conn, identity)
    items = read_events(conn, identity, limit, offset=offset)
    total = conn.execute("SELECT count(*) FROM events WHERE entity_id=?", (identity,)).fetchone()[0]
    return {"items": items, "total": total}


def _step(conn: sqlite3.Connection, identity: str) -> sqlite3.Row:
    row = conn.execute(
        "SELECT s.id,s.parent_id,s.roadmap_id,s.retired,r.archived AS roadmap_archived "
        "FROM steps s JOIN roadmaps r ON r.id=s.roadmap_id WHERE s.id=?", (identity,),
    ).fetchone()
    if row is None:
        raise AppError(404, "not_found", "Step not found")
    return row


def list_for_step(conn: sqlite3.Connection, identity: str) -> dict:
    step = _step(conn, identity)
    direct = conn.execute(_SELECT + " WHERE b.step_id=?" + _ORDER, (identity,))
    inherited: list[dict] = []
    if not step["retired"] and not step["roadmap_archived"]:
        inherited = [
            _view(row)
            for row in conn.execute(
                "WITH RECURSIVE ancestors(id,parent_id) AS ("
                "SELECT id,parent_id FROM steps WHERE id=? AND retired=0 AND roadmap_id=? UNION "
                "SELECT p.id,p.parent_id FROM steps p JOIN ancestors a ON p.id=a.parent_id "
                "WHERE p.retired=0 AND p.roadmap_id=?) "
                + _SELECT + " JOIN ancestors a ON a.id=s.id WHERE b.resolved_at IS NULL" + _ORDER,
                (step["parent_id"], step["roadmap_id"], step["roadmap_id"]),
            )
        ]
    return {"items": [_view(row) for row in direct], "inherited": inherited}


def list_for_roadmap(conn: sqlite3.Connection, identity: str) -> dict:
    if conn.execute("SELECT 1 FROM roadmaps WHERE id=?", (identity,)).fetchone() is None:
        raise AppError(404, "not_found", "Roadmap not found")
    rows = conn.execute(
        _SELECT + " WHERE s.roadmap_id=? AND s.retired=0 AND r.archived=0 AND b.resolved_at IS NULL"
        + _ORDER, (identity,),
    )
    items = [_view(row) for row in rows]
    summaries = summaries_for_roadmaps(conn, [identity]) if items else {}
    return {
        "items": items,
        "summaries": {sid: summary for sid, summary in summaries.items() if any(summary.values())},
    }


def _owner(conn: sqlite3.Connection, owner: dict | None) -> tuple[str | None, str | None, str | None]:
    if owner is None:
        return None, None, None
    kind, identity = owner["kind"], owner["id"]
    query = (
        "SELECT name FROM people WHERE id=? AND archived=0" if kind == "person"
        else "SELECT label FROM communication_agents WHERE id=?"
    )
    row = conn.execute(query, (identity,)).fetchone()
    if row is None:
        raise AppError(422, "validation", "Choose an available blocker owner", {"owner": "unavailable"})
    return kind, identity, row[0]


def _require_active(row: sqlite3.Row) -> None:
    if row["retired"] or row["roadmap_archived"]:
        raise AppError(409, "archived", "This blocker belongs to a retired step or archived roadmap")


def create(conn: sqlite3.Connection, actor: dict, payload: dict) -> dict:
    step = _step(conn, payload["stepId"])
    _require_active(step)
    identity, stamp = uid(), now()
    title = text(payload["title"], "title", required=True, limit=200)
    details = text(payload.get("details", ""), "details", limit=8000)
    owner = _owner(conn, payload.get("owner"))
    conn.execute(
        "INSERT INTO step_blockers(id,step_id,title,details,owner_kind,owner_id,owner_label,"
        "reporter_kind,reporter_id,reporter_label,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
        (identity, step["id"], title, details, *owner, actor["kind"], actor["id"], actor["label"], stamp, stamp),
    )
    result = get(conn, identity)
    event(conn, actor, "blocker.create", identity, None, result, at=stamp)
    return result


def change(conn: sqlite3.Connection, actor: dict, action: str, payload: dict, *, proposed: bool) -> dict:
    if action == "blocker.update" and actor["kind"] != "human" and not proposed:
        raise AppError(403, "agent_scope", "Use a proposal to edit a blocker")
    identity = payload["id"]
    row = _record(conn, identity)
    _require_active(row)
    require_revision(row, payload["revision"])
    before = _view(row)
    stamp = now()
    history_note = None
    if action == "blocker.update":
        if row["resolved_at"]:
            raise AppError(409, "conflict", "Reopen the blocker before editing it")
        title, details = row["title"], row["details"]
        if payload.get("title") is not None:
            title = text(payload["title"], "title", required=True, limit=200)
        if payload.get("details") is not None:
            details = text(payload["details"], "details", limit=8000)
        owner = (
            _owner(conn, payload["owner"]) if "owner" in payload
            else (row["owner_kind"], row["owner_id"], row["owner_label"])
        )
        conn.execute(
            "UPDATE step_blockers SET title=?,details=?,owner_kind=?,owner_id=?,owner_label=?,"
            "revision=revision+1,updated_at=? WHERE id=?", (title, details, *owner, stamp, identity),
        )
    elif action in {"blocker.resolve", "blocker.reopen"}:
        resolving = action == "blocker.resolve"
        if resolving == bool(row["resolved_at"]):
            raise AppError(409, "conflict", "The blocker is already " + before["state"])
        history_note = text(payload["note"], "note", required=True, limit=2000)
        conn.execute(
            "UPDATE step_blockers SET resolved_at=?,resolution_note=?,revision=revision+1,updated_at=? WHERE id=?",
            (stamp if resolving else None, history_note if resolving else None, stamp, identity),
        )
    else:
        raise AppError(422, "operation", "Unsupported blocker operation")
    result = get(conn, identity)
    audit = {**result, "reopenNote": history_note} if action == "blocker.reopen" else result
    event(conn, actor, action, identity, before, audit, at=stamp)
    return result