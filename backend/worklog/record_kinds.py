"""The kinds of record other records name, and the query that summarizes each.

Discussion tags (discussions.py, v22) name records of many kinds by type and id, and roles and the
overlap check name some of the same. Each kind's query gives its id, title and archived state, and
what a page needs to link to it: a step, question or decision opens on its roadmap, and a ticket shows
its key. A step that is retired and a repository that is merged count as archived. Each user of these
lists its own kinds in its own order. Agent ties named three more kinds (discussions, proposals and
agents) until v29 dropped them.
"""

from __future__ import annotations

import sqlite3
from collections.abc import Iterable, Mapping
from typing import Any

from .common import rows_in

SUMMARIES: dict[str, str] = {
    "item": "SELECT id,title,archived,status FROM work_items WHERE id IN ({})",
    "roadmap": "SELECT id,title,archived FROM roadmaps WHERE id IN ({})",
    "step": "SELECT s.id,s.title,s.retired AS archived,s.status,s.roadmap_id AS roadmapId,r.title AS roadmapTitle "
            "FROM steps s JOIN roadmaps r ON r.id=s.roadmap_id WHERE s.id IN ({})",
    "repository": "SELECT id,name AS title,(archived=1 OR merged_into IS NOT NULL) AS archived,merged_into AS mergedInto "
                  "FROM repositories WHERE id IN ({})",
    "person": "SELECT id,name AS title,archived FROM people WHERE id IN ({})",
    "resource": "SELECT id,title,archived FROM resources WHERE id IN ({})",
    "ticket": "SELECT id,title,archived,status,number FROM tickets WHERE id IN ({})",
    "question": "SELECT q.id,q.title,q.archived,q.status,q.roadmap_id AS roadmapId,r.title AS roadmapTitle "
                "FROM roadmap_questions q JOIN roadmaps r ON r.id=q.roadmap_id WHERE q.id IN ({})",
    "decision": "SELECT d.id,d.title,d.archived,d.status,d.roadmap_id AS roadmapId,r.title AS roadmapTitle "
                "FROM roadmap_decisions d JOIN roadmaps r ON r.id=d.roadmap_id WHERE d.id IN ({})",
}


def derive_step_statuses(steps: list[dict[str, Any]]) -> None:
    """Derive each active parent step's status from its active children in-place."""
    active = {s["id"]: s for s in steps if not s.get("retired")}
    children: dict[str | None, list[dict[str, Any]]] = {}
    for step in active.values():
        children.setdefault(step["parentId"], []).append(step)

    def derive(step: dict[str, Any]) -> str:
        descendants = children.get(step["id"], [])
        if not descendants:
            return str(step["status"])
        states = [derive(child) for child in descendants]
        if all(s == "done" for s in states):
            step["status"] = "done"
        elif all(s in {"done", "parked"} for s in states):
            step["status"] = "parked"
        else:
            live = [s for s in states if s != "parked"]
            if "blocked" in live:
                step["status"] = "blocked"
            elif any(s in {"doing", "done"} for s in live):
                step["status"] = "doing"
            else:
                step["status"] = "open"
        return str(step["status"])

    for root in [step for step in active.values() if step["parentId"] not in active]:
        derive(root)


def derived_step_statuses(c: sqlite3.Connection, step_ids: Iterable[str]) -> dict[str, str]:
    """Derive current statuses for the named steps using the shared child/parked-aware rule."""
    wanted = list(dict.fromkeys(step_ids))
    if not wanted:
        return {}
    roadmap_ids = list({
        r[0]
        for r in rows_in(c, "SELECT DISTINCT roadmap_id FROM steps WHERE id IN ({})", wanted)
    })
    if not roadmap_ids:
        return {}
    step_dicts: list[dict[str, Any]] = [
        {
            "id": r["id"],
            "parentId": r["parent_id"],
            "status": r["status"],
            "retired": bool(r["retired"]),
        }
        for r in rows_in(
            c,
            "SELECT id,parent_id,status,retired FROM steps WHERE roadmap_id IN ({})",
            roadmap_ids,
        )
    ]
    derive_step_statuses(step_dicts)
    by_id = {s["id"]: str(s["status"]) for s in step_dicts}
    return {sid: by_id[sid] for sid in wanted if sid in by_id}


def rows(c: sqlite3.Connection, kind: str, ids: Iterable[str]) -> list[sqlite3.Row] | list[dict[str, Any]]:
    """The rows of the named records of one kind that exist. The kind is one of SUMMARIES' keys,
    never a caller's text."""
    found = rows_in(c, SUMMARIES[kind], ids)
    if kind != "step" or not found:
        return found
    statuses = derived_step_statuses(c, [row["id"] for row in found])
    return [{**dict(row), "status": statuses.get(row["id"], row["status"])} for row in found]


def summary(row: sqlite3.Row | Mapping[str, Any]) -> dict[str, Any]:
    """A summary row as a record shows it, archived a boolean."""
    record = {key: row[key] for key in row.keys()}
    record["archived"] = bool(record["archived"])
    return record
