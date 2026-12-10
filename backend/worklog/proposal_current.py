"""Read the records a proposal refers to without making or applying any changes."""

from __future__ import annotations

import re
import sqlite3
from collections.abc import Callable, Iterable
from typing import Any

from . import blockers, dependencies, scratchpad, support
from . import responses as out
from .common import AppError, valid_date
from .coordination import repository_record, repository_resolution, with_discussion
from .operations import NAMED, OPERATIONS, is_name, validate
from .plans import _roadmap, _step, _steps
from .records import entry_record, get_item, item_record, person_record, support_record
from .repository_links import linked_repositories
from .services import WorkService

UUID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", re.IGNORECASE)
TICKET_REF = re.compile(r"(?:T-)?[1-9][0-9]{0,8}", re.IGNORECASE)

SUPPORT_TABLES = {
    "link": "web_links",
    "chat": "agent_chats",
    "github": "github_refs",
    "question": "roadmap_questions",
    "decision": "roadmap_decisions",
    "risk": "roadmap_risks",
}
RECORD_KINDS = frozenset({
    *SUPPORT_TABLES, "blocker", "deliverable", "dependency", "item",
    "note", "person", "repository", "resource", "roadmap", "step", "ticket", "todo_item", "todo_list",
})
# The generic diff gets the proposed fields. Rich previews also read this context.
CONTEXT_FIELDS = {
    "deliverable": {"description", "status", "inputs", "outputs", "requirements", "stepIds",
                    "completion", "acceptedAt", "archived", "roadmapId"},
}


def _select(conn: sqlite3.Connection, table: str, identity: str) -> sqlite3.Row:
    row = conn.execute(f"SELECT * FROM {table} WHERE id=?", (identity,)).fetchone()
    if row is None:
        raise AppError(404, "not_found", "Target record not found")
    return row


def _record(conn: sqlite3.Connection, work: WorkService, kind: str, identity: str, steps: bool) -> dict:
    if kind == "roadmap":
        result = _roadmap(_select(conn, "roadmaps", identity))
        if steps:
            result["steps"] = _steps(conn, identity, retired=True)
        return result
    if kind == "step":
        row = _select(conn, "steps", identity)
        repos = linked_repositories(conn, "step", [identity]).get(identity, [])
        return {**_step(row), "roadmapId": row["roadmap_id"], "repositoryIds": repos}
    if kind == "item":
        repos = linked_repositories(conn, "item", [identity]).get(identity, [])
        return {**item_record(get_item(conn, identity)), "repositoryIds": repos}
    if kind == "person":
        return person_record(_select(conn, "people", identity))
    if kind == "repository":
        return with_discussion(conn, repository_record(_select(conn, "repositories", identity)))
    if kind == "note":
        return support.note_detail(conn, identity)
    if kind == "chat":
        return support.chat_records(conn, [_select(conn, "agent_chats", identity)])[0]
    if kind in SUPPORT_TABLES:
        return support_record(_select(conn, SUPPORT_TABLES[kind], identity))
    readers: dict[str, Callable[[sqlite3.Connection, str], dict[str, Any]]] = {
        "blocker": blockers.get,
        "deliverable": work.deliverables.record,
        "dependency": dependencies.get_link,
        "resource": work.resources.detail,
        "ticket": work.tickets.detail,
        "todo_item": work.todos.item_record,
        "todo_list": work.todos.list_record,
    }
    return readers[kind](conn, identity)


def _target(kind: str, record: dict) -> dict:
    title = record.get("name") if kind == "person" else (
        record.get("title") or record.get("name") or record.get("chatTitle") or record.get("question")
    )
    if kind == "todo_item":
        title = record.get("text")
    return {"type": kind, "id": record["id"], "title": title if isinstance(title, str) else None}


def _target_kind(action: str) -> str:
    if action == "progress.set":
        return "step"
    if action in {"person.link", "person.unlink"}:
        return "personLink"
    return action.split(".", 1)[0]


def _related(action: str, payload: dict, target: dict | None) -> Iterable[tuple[str, Any]]:
    if action in {"step.create", "deliverable.create", "question.create", "decision.create", "risk.create", "todo_list.create"}:
        yield "roadmap", payload.get("roadmapId")
    elif action == "todo_list.update" and target is not None:
        yield "roadmap", target.get("roadmapId")
    elif action == "todo_item.create":
        yield "todo_list", payload.get("todoListId")
    elif action == "todo_item.update" and target is not None:
        yield "todo_list", target.get("todoListId")
    elif action in {"note.create", "link.create", "chat.create", "github.create", "attachment.create"}:
        yield payload.get("ownerType", ""), payload.get("ownerId")
    elif action in {"person.link", "person.unlink"}:
        yield "person", payload.get("personId")
        yield payload.get("targetType", ""), payload.get("targetId")
    elif action == "dependency.create":
        for role in ("dependent", "prerequisite", "context"):
            reference = payload.get(role)
            if isinstance(reference, dict):
                yield reference.get("type", ""), reference.get("id")
    if action in {"roadmap.create", "roadmap.move", "roadmap.reorder"}:
        yield "roadmap", payload.get("parentId")
    if action == "roadmap.reorder" and isinstance(payload.get("roadmapIds"), list):
        for rid in payload["roadmapIds"]:
            yield "roadmap", rid
    if action in {"step.create", "step.move"}:
        yield "step", payload.get("parentId")
    if (action.startswith("step.") or action == "progress.set") and target is not None:
        # The roadmap a step change lands in, which Review names as the proposal's target.
        yield "roadmap", target.get("roadmapId")
    if action in {"item.create", "item.update"}:
        yield "roadmap", payload.get("roadmapId")
        yield "step", payload.get("stepId")
    if action in {"ticket.create", "ticket.update"}:
        yield "item", payload.get("itemId")


def _created_steps(action: str, payload: dict) -> Iterable[dict]:
    field = {"roadmap.create": "steps", "roadmap.revise": "steps", "step.split": "children"}.get(action)
    entries = payload.get(field) if field is not None else None
    if isinstance(entries, list):
        for entry in entries:
            if isinstance(entry, dict) and isinstance(entry.get("id"), str):
                yield entry


class ProposalCurrent:
    """A preview cache scoped to one proposal and one SQLite read snapshot."""

    def __init__(self, conn: sqlite3.Connection, work: WorkService, revisions: dict[int, dict]):
        self.conn, self.work, self.revisions = conn, work, revisions
        self.records: dict[tuple[str, str, bool], dict | None] = {}
        self.earlier: dict[tuple[str, str], tuple[int, dict]] = {}
        self.aliases: dict[str, str] = {}
        self.next_revisions: dict[tuple[str, str], int] = {}
        self.scratchpads: set[str] = set()
        self.dependency_states: dict[str, tuple[bool, bool]] = {}
        self.resource_archived: dict[str, bool] = {}

    def read(self, kind: str, identity: str, *, steps: bool = False) -> dict | None:
        key = kind, identity, steps
        if key not in self.records:
            try:
                self.records[key] = _record(self.conn, self.work, kind, identity, steps)
            except AppError as error:
                if error.status != 404:
                    raise
                self.records[key] = None
        return self.records[key]

    def related_record(self, kind: str, identity: str) -> dict | None:
        identity = self.aliases.get(identity, identity)
        current = self.read(kind, identity) if not is_name(identity) else None
        previous = self.earlier.get((kind, identity))
        return current if current is not None else (previous[1] if previous else None)

    def related(self, action: str, payload: dict, target: dict | None) -> tuple[list[dict], str | None]:
        results = []
        missing = None
        todo = action.startswith(("todo_list.", "todo_item."))
        for kind, identity in _related(action, payload, target):
            if not isinstance(kind, str) or kind not in RECORD_KINDS or not isinstance(identity, str):
                continue
            record = self.related_record(kind, identity)
            label = "to-do list" if kind == "todo_list" else kind
            if record is None:
                missing = missing or f"Related {label} not found"
                continue
            results.append(_target(kind, record))
            if todo and record.get("archived"):
                missing = missing or f"Recover the {label} before changing its to-dos"
            if action == "attachment.create" and kind == "resource":
                if self.resource_archived.get(record["id"], record.get("archived", False)):
                    missing = missing or "Recover this resource before attaching files"
            if kind == "todo_list" and isinstance(roadmap_id := record.get("roadmapId"), str):
                roadmap = self.related_record("roadmap", roadmap_id)
                if roadmap is not None:
                    results.append(_target("roadmap", roadmap))
                    if roadmap.get("archived"):
                        missing = missing or "Recover the roadmap before changing its to-dos"
        return results, missing

    def operation(self, number: int, action: str, payload: dict) -> dict:
        kind = _target_kind(action)
        raw_id = payload.get("id")
        identity = self.aliases.get(raw_id, raw_id) if isinstance(raw_id, str) else ""
        current = None
        created_by = None
        registration = None
        scratchpad_exists = None
        approval_record = None
        state = "new" if action.endswith(".create") else "ready"
        issue = None
        expected = payload.get("revision")
        try:
            if action == "repository.create" and isinstance(payload.get("url"), str):
                registration = repository_resolution(self.conn, payload["url"])["repository"]
                current = registration
                if registration is not None:
                    state = "ready"
                    if isinstance(raw_id, str) and is_name(raw_id):
                        self.aliases[raw_id] = registration["id"]
            elif action == "entry.upsert":
                current, approval_record = self.entry(payload)
                state = "ready" if current is not None else "new"
            elif action in {"person.link", "person.unlink"}:
                current = self.person_link(payload)
                if current is None:
                    if action == "person.link":
                        state = "new"
                    else:
                        state, issue = "unavailable", "Person link not found"
            elif action == "roadmap.reorder":
                parent_id = payload.get("parentId")
                if parent_id is not None:
                    identity = self.aliases.get(parent_id, parent_id) if isinstance(parent_id, str) else ""
                    current, created_by, state = self.existing(action, "roadmap", identity)
                    if current is not None and current["archived"]:
                        state, issue = "unavailable", "Recover the parent roadmap before reordering its sub-roadmaps"
                if state != "unavailable":
                    if parent_id is None:
                        actual = [
                            r[0] for r in self.conn.execute(
                                "SELECT id FROM roadmaps WHERE parent_id IS NULL AND archived=0 "
                                "ORDER BY position,created_at,id"
                            )
                        ]
                    elif created_by is None:
                        actual = [
                            r[0] for r in self.conn.execute(
                                "SELECT id FROM roadmaps WHERE parent_id=? AND archived=0 "
                                "ORDER BY position,created_at,id",
                                (parent_id,),
                            )
                        ]
                    else:
                        actual = []
                    current = {**(current or {}), "parentId": parent_id, "roadmapIds": actual}
            elif state != "new" and kind in RECORD_KINDS:
                current, created_by, state = self.existing(action, kind, identity)
                if kind == "todo_item" and current is not None and current["archived"]:
                    state, issue = "unavailable", "Recover this to-do item before changing it"
                if kind == "todo_list" and current is not None and current["archived"]:
                    state, issue = "unavailable", "Recover this to-do list before changing it"
            if action == "note.create" and payload.get("ownerType") == "item":
                owner_id = payload.get("ownerId")
                if isinstance(owner_id, str):
                    owner = self.read("item", owner_id) if not is_name(owner_id) else None
                    if owner or ("item", owner_id) in self.earlier:
                        scratchpad_exists = owner_id in self.scratchpads or scratchpad.find(self.conn, owner_id) is not None
                        self.scratchpads.add(owner_id)
                    else:
                        state, issue = "unavailable", "Work item not found"
        except AppError as error:
            if error.status not in {404, 422}:
                raise
            state, issue = ("unavailable" if error.status == 404 else "invalid"), error.message
        before = current
        if created_by is not None:
            before = self.earlier[(kind, identity)][1]
        related, missing_related = self.related(action, payload, before)
        if missing_related is not None and state not in {"invalid", "unavailable"}:
            state, issue = "unavailable", missing_related
        forecast = self.revisions.get(number)
        canonical = _target(kind, before) if before is not None and "id" in before else None
        if canonical is None and state == "new" and isinstance(raw_id, str):
            canonical = _target(kind, {**payload, "id": raw_id})
        approval_record = approval_record or canonical
        revision = before.get("revision") if before is not None else None
        if forecast is not None:
            revision = forecast["currentRevision"]
            approval_record = {"type": forecast["targetType"], "id": forecast["targetId"],
                               "title": forecast["targetTitle"]}
        elif action in {"step.create", "step.move"}:
            approval_record, revision = self.roadmap_revision(action, payload, before)
        elif action == "entry.upsert" and revision is None and approval_record is not None:
            revision = 0
        if expected is not None and approval_record is not None and type(revision) is int and forecast is None:
            key = approval_record["type"], approval_record["id"]
            revision = self.next_revisions.get(key, revision)
            if (state != "unavailable" and expected == revision
                    and (kind != "dependency" or self.advance_dependency(action, before))):
                self.next_revisions[key] = revision + 1
        conflict = type(expected) is int and revision is not None and expected != revision
        if state not in {"invalid", "unavailable"} and expected is not None and revision is None:
            state, issue = "unavailable", "Record used to check this revision was not found"
        keys = payload.keys() | {"id", "title"} | CONTEXT_FIELDS.get(kind, set())
        fields = {k: v for k, v in current.items() if k in keys} if current is not None else None

        if state not in {"invalid", "unavailable"} and not conflict:
            self.remember_creates(number, action, kind, payload, registration, before)
            if action in {"resource.archive", "resource.recover"}:
                self.resource_archived[identity] = action == "resource.archive"
        return {"number": number, "target": canonical, "related": related, "current": fields,
                "approvalTarget": approval_record if expected is not None else None,
                "currentRevision": revision if expected is not None else None, "conflict": conflict,
                "state": state, "issue": issue, "createdBy": created_by,
                "registeredRepository": registration, "scratchpadExists": scratchpad_exists}

    def existing(self, action: str, kind: str, identity: str) -> tuple[dict | None, int | None, str]:
        if isinstance(identity, str) and not is_name(identity):
            valid = UUID.fullmatch(identity) or kind == "ticket" and TICKET_REF.fullmatch(identity)
            if not valid:
                raise AppError(422, "validation", "Malformed target: this operation's ID is not valid")
            current = self.read(kind, identity, steps=action == "roadmap.revise")
            if current is not None:
                return current, None, "ready"
        if (earlier := self.earlier.get((kind, identity))) is not None:
            return None, earlier[0], "staged"
        raise AppError(404, "not_found", "Target record not found")

    def entry(self, payload: dict) -> tuple[dict | None, dict]:
        identity, date = payload.get("itemId"), payload.get("date")
        if not isinstance(identity, str) or not (UUID.fullmatch(identity) or is_name(identity)) or not isinstance(date, str):
            raise AppError(422, "validation", "Malformed target: this operation's ID or date is not valid")
        valid_date(date)
        owner = self.read("item", identity) if not is_name(identity) else None
        earlier = self.earlier.get(("item", identity))
        item = owner if owner is not None else earlier[1] if earlier is not None else None
        if item is None:
            raise AppError(404, "not_found", "Work item not found")
        row = self.conn.execute("SELECT * FROM daily_entries WHERE item_id=? AND date=?",
                                (identity, date)).fetchone()
        title = item.get("title")
        record = {**entry_record(row), "title": title} if row is not None else None
        target = {"type": "entry", "id": row["id"] if row is not None else f"{identity}/{date}", "title": title}
        return record, target

    def person_link(self, payload: dict) -> dict | None:
        person, kind, target = (payload.get(key) for key in ("personId", "targetType", "targetId"))
        if not isinstance(person, str) or not isinstance(kind, str) or not isinstance(target, str):
            raise AppError(422, "validation", "Malformed person link")
        row = self.conn.execute(
            "SELECT * FROM person_links WHERE person_id=? AND target_type=? AND target_id=?",
            (person, kind, target)).fetchone()
        return {**dict(row), "personId": person, "targetType": kind, "targetId": target} if row else None

    def advance_dependency(self, action: str, before: dict | None) -> bool:
        if before is None:
            return False
        identity = before["id"]
        archived, confirmed = self.dependency_states.get(
            identity, (bool(before.get("archived")), before.get("confirmation") is not None),
        )
        if archived:
            return False
        if action == "dependency.confirm":
            dependent, prerequisite = before["dependent"], before["prerequisite"]
            if confirmed or not dependencies._requires_confirmation(
                (dependent["type"], dependent["id"]), (prerequisite["type"], prerequisite["id"]),
            ):
                return False
            confirmed = True
        else:
            archived = True
        self.dependency_states[identity] = archived, confirmed
        return True

    def roadmap_revision(self, action: str, payload: dict, before: dict | None) -> tuple[dict | None, int | None]:
        identity = (before or {}).get("roadmapId") if action == "step.move" else payload.get("roadmapId")
        if isinstance(identity, str):
            current = self.read("roadmap", identity) if not is_name(identity) else None
            earlier = self.earlier.get(("roadmap", identity))
            record = current or (earlier[1] if earlier is not None else None)
            if record is not None:
                return _target("roadmap", record), record["revision"]
        return None, None

    def remember_creates(self, number: int, action: str, kind: str, payload: dict,
                         registration: dict | None, before: dict | None) -> None:
        name = payload.get("id")
        if action in NAMED and isinstance(name, str) and is_name(name) and registration is None:
            self.earlier.setdefault((kind, name), (number, {**payload, "revision": 1}))
        if action == "step.create" and isinstance(name, str) and UUID.fullmatch(name):
            self.earlier.setdefault(("step", name), (number, {**payload, "revision": 1}))
        for step in _created_steps(action, payload):
            if self.read("step", step["id"]) is None:
                roadmap_id = payload.get("id") if action.startswith("roadmap.") else (before or {}).get("roadmapId")
                self.earlier.setdefault(("step", step["id"]), (number, {**step, "roadmapId": roadmap_id, "revision": 1}))


def current_values(
    conn: sqlite3.Connection, work: WorkService, proposal: dict, revisions: Iterable[dict],
) -> dict:
    preview = ProposalCurrent(conn, work, {check["operation"]: check for check in revisions})
    results = []
    for number, operation in enumerate(proposal["operations"], 1):
        action, payload = operation["action"], operation["payload"]
        # Superseded operations from old proposals can outlive their command definitions.
        if action not in OPERATIONS:
            results.append(out.ProposalCurrentOperation(
                number=number, state="unavailable", issue="Operation no longer supported",
            ).model_dump())
            continue
        try:
            command = {**payload, "proposalId": proposal["id"]} if action == "attachment.create" else payload
            validate(action, command)
        except AppError as error:
            results.append(out.ProposalCurrentOperation(
                number=number, state="invalid", issue=error.message,
            ).model_dump())
            continue
        results.append(preview.operation(number, action, payload))
    return {"revision": proposal["revision"], "operations": results}
