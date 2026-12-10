"""What a waiting proposal changes, named for its row on Review's list (UI roadmap step 1.7).

The rule is the decision bar's (frontend/src/proposalScope.ts): the one record a proposal changes;
else the one roadmap all its changes land in; else its first record and how many others. A record
the proposal creates has no page yet, so it counts as the roadmap it lands in. A list names many
proposals at once, so this reads only their changes and the titles of what they name, a few
batched queries for a page, never the records' current values.
"""

from __future__ import annotations

import json
import sqlite3
from typing import Any

# The kinds a row can name, by the table and column that title them. A change to another kind
# counts as landing outside a roadmap, so its proposal names its first named record and others.
TITLES = {
    "roadmap": ("roadmaps", "title"),
    "step": ("steps", "title"),
    "item": ("work_items", "title"),
    "repository": ("repositories", "name"),
    "person": ("people", "name"),
    "ticket": ("tickets", "title"),
    "resource": ("resources", "title"),
    "deliverable": ("deliverables", "title"),
}
# Creates whose new record lands in a roadmap they name.
LANDS_IN_ROADMAP = {"step.create", "deliverable.create", "question.create", "decision.create", "risk.create", "todo_list.create"}


def _kind(action: str) -> str:
    return "step" if action == "progress.set" else action.split(".", 1)[0]


def _changes(operations: str) -> list[tuple[str, dict[str, Any]]]:
    try:
        stored = json.loads(operations)
    except ValueError:
        return []
    if not isinstance(stored, list):
        return []
    return [(op["action"], op["payload"]) for op in stored
            if isinstance(op, dict) and isinstance(op.get("action"), str) and isinstance(op.get("payload"), dict)]


def _existing(value: Any) -> str | None:
    """An ID of a record that exists before approval: not a name this proposal gives a new one."""
    return value if isinstance(value, str) and value and not value.startswith("@") else None


def _landing(action: str, payload: dict[str, Any]) -> str | None:
    """The roadmap a change's payload names as where it lands, before any record is read."""
    if action in LANDS_IN_ROADMAP:
        return _existing(payload.get("roadmapId"))
    if payload.get("ownerType") == "roadmap":
        return _existing(payload.get("ownerId"))
    if action in {"roadmap.create", "roadmap.reorder"}:
        return _existing(payload.get("parentId"))
    return None


def scopes(conn: sqlite3.Connection, rows: list[tuple[str, str]]) -> dict[str, dict | None]:
    """Each proposal's scope by its ID, from (id, operations) pairs: {record:{type,id,title,roadmapId},
    others}, or None when none of its changes names a record."""
    plans: dict[str, list[tuple[str, str | None, str | None]]] = {}
    wanted: dict[str, set[str]] = {kind: set() for kind in TITLES}
    for proposal, operations in rows:
        plan: list[tuple[str, str | None, str | None]] = []
        for action, payload in _changes(operations):
            kind = _kind(action)
            if action == "roadmap.reorder" and _existing(payload.get("parentId")) is None:
                roadmap_ids = payload.get("roadmapIds")
                if isinstance(roadmap_ids, list):
                    for rid in roadmap_ids:
                        existing_id = _existing(rid)
                        if existing_id:
                            wanted["roadmap"].add(existing_id)
                            plan.append(("roadmap", existing_id, None))
                continue
            created = action.endswith(".create") or not _existing(payload.get("id"))
            ident = None if created else _existing(payload.get("id"))
            landing = _landing(action, payload)
            if kind in TITLES and ident:
                wanted[kind].add(ident)
            if landing:
                wanted["roadmap"].add(landing)
            plan.append((kind, ident, landing))
        plans[proposal] = plan
    titles: dict[tuple[str, str], tuple[str | None, str | None]] = {}
    for kind, ids in wanted.items():
        if not ids:
            continue
        table, column = TITLES[kind]
        roadmap = "roadmap_id" if kind in {"step", "deliverable"} else "NULL"
        ordered = sorted(ids)
        for start in range(0, len(ordered), 500):
            chunk = ordered[start:start + 500]
            for ident, title, in_roadmap in conn.execute(
                    f"SELECT id,{column},{roadmap} FROM {table} WHERE id IN ({','.join('?' * len(chunk))})", chunk):
                titles[(kind, ident)] = (title, in_roadmap)
    # A step's or deliverable's roadmap is named too.
    missing = sorted({in_roadmap for (_, _), (_, in_roadmap) in titles.items()
                      if in_roadmap and ("roadmap", in_roadmap) not in titles})
    for start in range(0, len(missing), 500):
        chunk = missing[start:start + 500]
        for ident, title in conn.execute(f"SELECT id,title FROM roadmaps WHERE id IN ({','.join('?' * len(chunk))})", chunk):
            titles[("roadmap", ident)] = (title, None)
    return {proposal: _scope(plan, titles) for proposal, plan in plans.items()}


def _scope(plan: list[tuple[str, str | None, str | None]],
           titles: dict[tuple[str, str], tuple[str | None, str | None]]) -> dict | None:
    records: dict[tuple[str, str], dict] = {}
    roadmaps: dict[str, str | None] = {}
    outside = False
    for kind, ident, landing in plan:
        named = titles.get((kind, ident)) if ident else None
        # The roadmap the change lands in: the roadmap it changes, the one its step or deliverable
        # sits in, or the one its payload names.
        if named and kind == "roadmap":
            roadmap_id = ident
        elif named and named[1]:
            roadmap_id = named[1]
        else:
            roadmap_id = landing
        rid = roadmap_id if roadmap_id and ("roadmap", roadmap_id) in titles else None
        key: tuple[str, str]
        if named and ident:
            key, title = (kind, ident), named[0]
        elif rid:
            key, title = ("roadmap", rid), titles[("roadmap", rid)][0]
        else:
            outside = True
            continue
        if rid:
            roadmaps[rid] = titles[("roadmap", rid)][0]
        else:
            outside = True
        if key not in records:
            records[key] = {"type": key[0], "id": key[1], "title": title, "roadmapId": rid}
    if not records:
        return None
    first = next(iter(records.values()))
    if len(records) == 1:
        return {"record": first, "others": 0}
    if not outside and len(roadmaps) == 1:
        [(ident, title)] = roadmaps.items()
        return {"record": {"type": "roadmap", "id": ident, "title": title, "roadmapId": ident}, "others": 0}
    return {"record": first, "others": len(records) - 1}
