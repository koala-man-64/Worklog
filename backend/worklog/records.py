"""How each kind of record reads and how it is found: the shapes and lookups that work items,
people and supporting records share, and the one map from each kind of owner to its table.
"""

from __future__ import annotations

import builtins
import json
import sqlite3
from typing import Any

from .common import NOTE_LIMIT, AppError


def item_record(r: Any) -> dict:
    return {"id": r["id"], "title": r["title"], "description": r["description"],
            "status": r["status"], "adoUrl": r["ado_url"],
            "roadmapId": r["roadmap_id"] if "roadmap_id" in r.keys() else None,
            "stepId": r["step_id"],
            "backlogOrder": r["backlog_order"], "archived": bool(r["archived"]),
            "revision": r["revision"], "createdAt": r["created_at"], "updatedAt": r["updated_at"]}


def entry_record(r: Any) -> dict:
    return {"id": r["id"], "itemId": r["item_id"], "date": r["date"],
            "planned": bool(r["planned"]), "worked": bool(r["worked"]),
            "outcome": r["outcome"], "position": r["position"], "revision": r["revision"]}


def support_record(r: Any) -> dict:
    keys = {"owner_type": "ownerType", "owner_id": "ownerId", "item_id": "itemId",
            "chat_id": "chatId", "created_date": "createdDate", "chat_title": "chatTitle",
            "roadmap_id": "roadmapId", "decided_date": "decidedDate", "step_id": "stepId",
            "created_at": "createdAt", "updated_at": "updatedAt", "submitted_by": "submittedBy",
            "owner_title": "ownerTitle", "pinned_at": "pinnedAt"}
    # A file's bytes are read on their own. A file with a size and no bytes was emptied by compact.
    row = dict(r)
    record = {keys.get(k, k): bool(v) if k in {"archived", "removed"} else v
              for k, v in row.items() if k != "content"}
    if "content" in row and "size" in row:
        record["removed"] = bool(row["size"]) and not row["content"]
    if "repos" in record:
        record["repos"] = json.loads(r["repos"])
    return record


# A person's own fields, each named as its column, and their limits in UTF-8 bytes. The
# description is a paragraph and the notes Markdown; the others are single lines, trimmed.
PERSON_LIMITS = {"name": 500, "title": 500, "team": 500, "description": 10_000, "email": 320,
                 "phone": 100, "chat": 500, "location": 500, "notes": NOTE_LIMIT}
PERSON_FIELDS = tuple(PERSON_LIMITS)
# What a person can be tied to, by the table each lives in.
PERSON_TARGETS = {"item": "work_items", "roadmap": "roadmaps", "repository": "repositories"}


def person_record(r: Any) -> dict:
    keys = set(r.keys())
    res = {"id": r["id"], **{field: r[field] for field in PERSON_FIELDS},
           "archived": bool(r["archived"]), "revision": r["revision"],
           "createdAt": r["created_at"], "updatedAt": r["updated_at"]}
    for column, field in (("work_item_count", "workItemCount"), ("roadmap_count", "roadmapCount"),
                          ("repository_count", "repositoryCount")):
        if column in keys:
            res[field] = r[column]
    return res


def person_assignment_record(r: Any) -> dict:
    return {"id": r["id"], "personId": r["person_id"], "name": r["name"],
            "personTitle": r["person_title"], "personTeam": r["person_team"], "relationship": r["relationship"],
            "archived": bool(r["archived"]), "createdAt": r["created_at"]}


def people_on(c: sqlite3.Connection, target_type: str, target_ids: builtins.list[str]) -> dict[str, builtins.list[dict]]:
    """The people tied to each of these work items, roadmaps or repositories, by name."""
    if not target_ids:
        return {}
    placeholders = ",".join("?" for _ in target_ids)
    rows = c.execute(
        f"""SELECT pl.id, pl.person_id, pl.target_id, pl.relationship, pl.created_at,
                   p.name, p.title AS person_title, p.team AS person_team, p.archived
            FROM person_links pl
            JOIN people p ON p.id = pl.person_id
            WHERE pl.target_type = ? AND pl.target_id IN ({placeholders})
            ORDER BY p.name COLLATE NOCASE, pl.created_at, pl.id""",
        [target_type, *target_ids],
    ).fetchall()
    grouped: dict[str, builtins.list[dict]] = {tid: [] for tid in target_ids}
    for r in rows:
        grouped.setdefault(r["target_id"], []).append(person_assignment_record(r))
    return grouped


# The records that hold notes and files, by the table each lives in.
SUPPORT_OWNERS = {"item": "work_items", "roadmap": "roadmaps", "step": "steps", "proposal": "proposals"}
# Repositories and resources can hold files.
FILE_OWNERS = {**SUPPORT_OWNERS, "repository": "repositories", "resource": "resources"}


def check_owner(conn: sqlite3.Connection, owner_type: str, owner_id: str, *, files: bool = False) -> sqlite3.Row:
    """Find a supporting record's owner, including file-only owners when requested."""
    table = (FILE_OWNERS if files else SUPPORT_OWNERS).get(owner_type)
    if not table:
        raise AppError(422, "validation", "Invalid supporting-record owner")
    row = conn.execute(f"SELECT * FROM {table} WHERE id=?", (owner_id,)).fetchone()
    if row is None:
        raise AppError(404, "not_found", "Owner does not exist")
    return row


def boards_state(conn: sqlite3.Connection, item_id: str) -> dict | None:
    """The Azure Boards state last read for a work item's ADO link, or None when none was read."""
    r = conn.execute("SELECT boards_id,state,work_item_type,closed,changed_at,fetched_at FROM boards_states WHERE item_id=?",
                     (item_id,)).fetchone()
    if r is None:
        return None
    return {"id": r["boards_id"], "state": r["state"], "workItemType": r["work_item_type"], "closed": bool(r["closed"]),
            "changedAt": r["changed_at"], "fetchedAt": r["fetched_at"]}


def get_item(conn: sqlite3.Connection, item_id: str, *, active: bool = False) -> Any:
    row = conn.execute("SELECT * FROM work_items WHERE id=?", (item_id,)).fetchone()
    if row is None or (active and row["archived"]):
        raise AppError(404, "not_found", "Work item does not exist or is archived")
    return row


def get_person(conn: sqlite3.Connection, person_id: str, *, active: bool = False) -> Any:
    row = conn.execute("SELECT * FROM people WHERE id=?", (person_id,)).fetchone()
    if row is None or (active and row["archived"]):
        raise AppError(404, "not_found", "Person does not exist or is archived")
    return row
