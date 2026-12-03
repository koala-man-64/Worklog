"""Azure Boards owns the delivery status of the work items that link to it.

A work item's ADO link names one Boards item. The person's `worklog boards sync` reads that item's
state from Azure DevOps and hands it here: apply_states keeps it beside the work item, in
boards_states, and makes the work item's done or not done follow it. A work item's other statuses
(open, doing, waiting, blocked) stay Worklog's own, since Boards has no word for them.

Nothing here reaches the network, and the server never calls Azure: boards_azure does the reading,
from the command line alone.
"""

from __future__ import annotations

import re
import sqlite3
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlsplit

from .common import AppError, now
from .db import Database
from .items import Items

# Azure DevOps gives every state of every process one of five categories, whatever the state is
# called, so a custom state such as Accepted or Cancelled is read by its category and never guessed
# from its name. These two end the work. Removed counts: work Boards dropped is not work still to do.
CLOSED_CATEGORIES = frozenset({"Completed", "Removed"})
# The work has started, for a done work item Boards reopened.
STARTED_CATEGORIES = frozenset({"InProgress", "Resolved"})
CATEGORIES = CLOSED_CATEGORIES | STARTED_CATEGORIES | {"Proposed"}
# Who the history names for a status the sync changed.
ACTOR = {"id": "boards-sync", "label": "Azure Boards", "kind": "human"}

_ORGANIZATION = re.compile(r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,48}[A-Za-z0-9])?")
_MAX_ID = 2**31 - 1
_STATE_LIMIT = 200


@dataclass(frozen=True)
class BoardsLink:
    """The Boards item an ADO link names: its organization's address and its number."""

    organization: str
    boards_id: int


def parse_link(url: str | None) -> BoardsLink | None:
    """The Boards item a work item's ADO link names, or None for any other address.

    Only `https://dev.azure.com/ORG/[PROJECT/]_workitems/edit/N` and
    `https://ORG.visualstudio.com/[PROJECT/]_workitems/edit/N` count. The organization address this
    returns is where the sync sends the person's Azure token, so nothing but those two hosts, and
    no organization name outside Azure's own alphabet, ever gets one.
    """
    if not url:
        return None
    try:
        parts = urlsplit(url.strip())
        host, port = (parts.hostname or "").lower(), parts.port
    except ValueError:
        return None
    if parts.scheme != "https" or port not in {None, 443} or parts.username or parts.password:
        return None
    segments = [segment for segment in parts.path.split("/") if segment]
    if host == "dev.azure.com":
        if not segments or not _ORGANIZATION.fullmatch(segments[0]):
            return None
        organization, rest = f"https://dev.azure.com/{segments[0]}", segments[1:]
    elif host.endswith(".visualstudio.com") and _ORGANIZATION.fullmatch(host.removesuffix(".visualstudio.com")):
        organization, rest = f"https://{host}", segments
    else:
        return None
    if len(rest) not in {3, 4} or rest[-3:-1] != ["_workitems", "edit"] or not rest[-1].isascii() or not rest[-1].isdigit():
        return None
    boards_id = int(rest[-1])
    if not 0 < boards_id <= _MAX_ID:
        return None
    return BoardsLink(organization, boards_id)


def is_organization(address: str) -> bool:
    """Whether this is an organization address parse_link gives: the only place a token may go."""
    for prefix, suffix in (("https://dev.azure.com/", ""), ("https://", ".visualstudio.com")):
        if address.startswith(prefix) and address.endswith(suffix):
            name = address[len(prefix):len(address) - len(suffix)]
            if _ORGANIZATION.fullmatch(name):
                return True
    return False


def wanted_status(status: str, category: str) -> str:
    """The status a work item takes when its Boards item's state has this category: done exactly
    when Boards closed it, and otherwise the status it has."""
    if category in CLOSED_CATEGORIES:
        return "done"
    if status == "done":
        return "doing" if category in STARTED_CATEGORIES else "open"
    return status


def targets(db: Database) -> list[dict[str, Any]]:
    """Every unarchived work item whose ADO link names a Boards item, in backlog order."""
    with db.read() as c:
        rows = c.execute("SELECT id,title,status,ado_url FROM work_items WHERE archived=0 AND ado_url IS NOT NULL "
                         "ORDER BY backlog_order,id").fetchall()
    found = []
    for row in rows:
        link = parse_link(row["ado_url"])
        if link is not None:
            found.append({"itemId": row["id"], "title": row["title"], "status": row["status"],
                          "organization": link.organization, "boardsId": link.boards_id})
    return found


def _state(value: Any) -> dict[str, Any]:
    """One state as the sync hands it over, checked: {itemId,boardsId,state,category,workItemType,changedAt}."""
    if not isinstance(value, dict):
        raise ValueError("A Boards state must be an object")
    item_id, boards_id, state = value.get("itemId"), value.get("boardsId"), value.get("state")
    if not isinstance(item_id, str) or not item_id:
        raise ValueError("A Boards state needs the work item's id")
    if isinstance(boards_id, bool) or not isinstance(boards_id, int) or not 0 < boards_id <= _MAX_ID:
        raise ValueError("A Boards state needs the Boards item's number")
    if not isinstance(state, str) or not state.strip() or len(state) > _STATE_LIMIT:
        raise ValueError(f"Boards item {boards_id} has no usable state")
    category = value.get("category")
    if category not in CATEGORIES:
        raise ValueError(f"Boards item {boards_id} is in state {state.strip()!r}, whose category Azure DevOps did not give")
    kind, changed = value.get("workItemType") or "", value.get("changedAt") or ""
    if not isinstance(kind, str) or not isinstance(changed, str) or len(kind) > _STATE_LIMIT or len(changed) > _STATE_LIMIT:
        raise ValueError(f"Boards item {boards_id} has an unusable type or change date")
    return {"itemId": item_id, "boardsId": boards_id, "state": state.strip(), "category": category,
            "workItemType": kind.strip(), "changedAt": changed.strip()}


def _change(row: sqlite3.Row, state: dict[str, Any]) -> dict[str, Any] | None:
    """What this state does to the work item's status, or None when the two already agree."""
    wanted = wanted_status(row["status"], state["category"])
    if wanted == row["status"]:
        return None
    return {"itemId": row["id"], "title": row["title"], "boardsId": state["boardsId"], "boardsState": state["state"],
            "from": row["status"], "to": wanted}


def apply_states(db: Database, states: list[Any], *, fetched_at: str | None = None, dry_run: bool = False) -> dict[str, Any]:
    """Record each Boards state beside its work item and make the item's done or not done follow it.

    Each work item's state and status land together or not at all, and one work item that cannot
    be changed never holds back the others: it is reported under `failed`. A state is skipped, and
    reported, when its work item is gone, archived, or no longer links to that Boards item (the
    link may have changed since the sync read it), or when a sync that read Azure later has already
    recorded one. `fetched_at` is when Azure was read. With dry_run nothing is written, and the
    answer says what would change.
    """
    checked = [_state(value) for value in states]
    if len({state["itemId"] for state in checked}) != len(checked):
        raise ValueError("A work item has more than one Boards state")
    stamp = fetched_at or now()
    changed: list[dict[str, Any]] = []
    skipped: list[dict[str, Any]] = []
    failed: list[dict[str, Any]] = []
    recorded = 0
    items = Items(db)
    with (db.read() if dry_run else db.transaction()) as c:
        for state in checked:
            row = c.execute("SELECT * FROM work_items WHERE id=?", (state["itemId"],)).fetchone()
            link = parse_link(row["ado_url"]) if row is not None and not row["archived"] else None
            if row is None or link is None or link.boards_id != state["boardsId"]:
                skipped.append({"itemId": state["itemId"], "boardsId": state["boardsId"],
                                "reason": "The work item is archived or no longer links to this Boards item"})
                continue
            newer = c.execute("SELECT 1 FROM boards_states WHERE item_id=? AND fetched_at>?", (row["id"], stamp)).fetchone()
            if newer:
                skipped.append({"itemId": state["itemId"], "boardsId": state["boardsId"],
                                "reason": "A sync that read Azure Boards later has already recorded this item"})
                continue
            change = _change(row, state)
            if dry_run:
                recorded += 1
                if change is not None:
                    changed.append(change)
                continue
            c.execute("SAVEPOINT boards_item")
            try:
                c.execute("INSERT INTO boards_states(item_id,boards_id,state,work_item_type,closed,changed_at,fetched_at) "
                          "VALUES(?,?,?,?,?,?,?) ON CONFLICT(item_id) DO UPDATE SET boards_id=excluded.boards_id,"
                          "state=excluded.state,work_item_type=excluded.work_item_type,closed=excluded.closed,"
                          "changed_at=excluded.changed_at,fetched_at=excluded.fetched_at",
                          (row["id"], state["boardsId"], state["state"], state["workItemType"],
                           int(state["category"] in CLOSED_CATEGORIES), state["changedAt"], stamp))
                if change is not None:
                    items.apply(c, ACTOR, "item.update", {"id": row["id"], "revision": row["revision"], "status": change["to"]})
            except AppError as exc:
                # This work item alone stays as it was, its state unrecorded, and says why.
                c.execute("ROLLBACK TO boards_item")
                c.execute("RELEASE boards_item")
                failed.append({"itemId": row["id"], "title": row["title"], "boardsId": state["boardsId"], "reason": exc.message})
                continue
            c.execute("RELEASE boards_item")
            recorded += 1
            if change is not None:
                changed.append(change)
    return {"dryRun": dry_run, "fetchedAt": stamp, "recorded": recorded, "changed": changed, "skipped": skipped,
            "failed": failed}
