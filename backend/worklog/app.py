"""Single-origin local HTTP application. Importing this module starts no service."""

from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import secrets
import shutil
import sqlite3
import tempfile
import time
from collections.abc import Callable
from datetime import date
from pathlib import Path
from typing import Any, Literal
from urllib.parse import quote
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import Depends, FastAPI, Query, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles

from . import __version__, blockers, git_activity, locations, operations, policy, support
from . import models as m
from . import responses as out
from .active_sessions import running_sessions
from .agent_activity import active_work, mark_steps
from .blocker_api import install_blocker_routes
from .common import (
    FILE_LIMIT,
    AppError,
    event,
    now,
    rows_in,
    setting,
    text,
    today,
    uid,
)
from .coordination import CoordinationService, agents_may_register, close_credential_runs
from .coordination_api import install_coordination_routes
from .db import Database
from .deliverable_api import install_deliverable_routes
from .dependency_api import install_dependency_routes
from .diagrams import install_diagram_routes
from .discussion_api import install_discussion_routes
from .discussions import bind_credential, communication_actor, registered_by, registered_chats
from .dispatch_api import install_dispatch_routes
from .guard import RequestGuard, error_response, log_server_error, read_body, route_template
from .lease_api import install_lease_routes
from .leases import LeaseService
from .live_api import install_live_routes
from .local_session_discovery import discover_local_sessions
from .maintenance import prune_receipts
from .plans import (
    PlanService,
    leaf_counts_by_roadmap,
    prune_step_tree,
    recently_done,
    step_family,
    step_place,
)
from .proposal_current import current_values
from .proposals import (
    ProposalService,
    approval_required,
    open_proposals,
    visible_event,
    visible_history,
    waiting_on,
)
from .push_api import install_push_routes
from .records import check_owner, people_on, support_record
from .recovery import (
    MANUAL_KEPT,
    automatic_backup,
    backup_database,
    confirm_manual_pruning,
    list_backups,
    mark_backup,
    pruning_state,
    write_export,
)
from .registration import (
    ACTIVE_LIMIT,
    INACTIVE_DAYS,
    MAX_INACTIVE_DAYS,
    InactiveRevocation,
    active_registered_count,
    active_registrations,
    inactive_credentials,
    install_registration_routes,
    revoke_inactive,
    revoke_registered,
)
from .registry_api import install_registry_routes
from .reminder_api import install_reminder_routes
from .resource_api import install_resource_routes
from .resources import ResourceService
from .search import SearchType, global_search
from .services import WorkService
from .session_api import install_session_routes
from .session_launches import SessionLauncher
from .ticket_api import install_ticket_routes
from .tickets import TicketService
from .todo_api import install_todo_routes
from .transcripts import MESSAGE_LIMIT, TranscriptReader, TranscriptRoots
from .usage import FILE as USAGE_FILE
from .usage import Usage, UsageMiddleware, catalog, live_report

logger = logging.getLogger("worklog")


def default_data_directory() -> Path:
    """The data folder the CLI would choose: the process's WORKLOG_DATA_DIR, the user-level one, or
    the default (locations.locate)."""
    return locations.locate().path


# Settings warns when the backups take more than this many times the database (step 2.2).
BACKUP_RATIO = 40
# A keyed write's answer past this many bytes of JSON is stored in its receipt as what identifies its
# record, when its route passes a reader for a replay (audit finding B4, roadmap step 2.5).
RECEIPT_LIMIT = 64 * 1024
# The key of such a receipt: no response model has it, so a stored answer never holds it.
RECEIPT_MARK = "_receipt"
# The summary context's updates (audit finding P3): the latest ten, each its first line cut to this.
CONTEXT_UPDATES = 10
CONTEXT_LINE = 200


def first_line(value: str, limit: int) -> str:
    """The text's first line that holds anything, cut to limit characters with an ellipsis."""
    line = next((part.strip() for part in value.splitlines() if part.strip()), "")
    return line if len(line) <= limit else line[:limit - 1].rstrip() + "…"


BACKUP_FAILED = "Automatic backup failed. Check free disk space and retry a manual backup."


def daily_backup(app: FastAPI) -> bool:
    """Take the day's automatic backup unless it has one, and show a failure in Settings until one
    succeeds. Startup and the serve watcher call this, never a request (consolidation step 4.2,
    B-05): the first write of a day used to wait for the whole database to be copied. Any failure
    is shown and logged rather than raised, so neither a start nor the watcher stops on one."""
    try:
        automatic_backup(app.state.db.path, app.state.db.path.parent / "backups")
    except Exception:
        app.state.backup_error = BACKUP_FAILED
        logger.warning("Automatic backup failed; see storage settings", exc_info=True)
        return False
    app.state.backup_error = None
    return True


async def bounded_body(request: Request, maximum: int) -> bytes:
    """A body the guard leaves to its route (guard.STREAMED, and the bootstrap), read as the guard reads
    JSON, to the route's own limit. A client that leaves before it arrives is answered nothing."""
    return await read_body(request.receive, request.headers, maximum)


class TemporaryFileResponse(FileResponse):
    """A file response that removes its file once sent, or once sending stops part way, as when
    `stop` cuts a download short after its grace period (from the review of step 4.2)."""

    async def __call__(self, scope: Any, receive: Any, send: Any) -> None:
        try:
            await super().__call__(scope, receive, send)
        finally:
            Path(self.path).unlink(missing_ok=True)


def person_only(request: Request) -> None:
    """The second line behind the request guard (consolidation step 3.2, C-08). Settings, credentials,
    backups and the export refuse every caller but the person here too, so a mistake in policy.ROUTES
    cannot open them to an agent."""
    actor = getattr(request.state, "actor", None)
    if actor is None or actor["kind"] != "human":
        raise AppError(403, "agent_scope", "Only the person reads and changes settings, credentials, backups and the export")


def create_app(data_dir: str | Path | None = None, *, testing: bool = False,
               transcript_roots: TranscriptRoots | None = None,
               antigravity_brain_root: Path | None = None) -> FastAPI:
    directory = Path(data_dir) if data_dir else default_data_directory()
    db = Database(directory / "worklog.sqlite3")
    db.initialize()
    plans = PlanService(db)
    work = WorkService(db, plans)
    # Tests read only the transcripts they write; they never see this machine's own.
    transcripts = TranscriptReader(transcript_roots or (TranscriptRoots() if testing else TranscriptRoots.from_environment()))
    check_antigravity = (not testing) or (antigravity_brain_root is not None)
    leases = LeaseService(
        db,
        transcripts,
        antigravity_brain_root=antigravity_brain_root if check_antigravity else (directory / ".no-ag-brain"),
    )

    def dispatch(conn: sqlite3.Connection, actor: dict, action: str, payload: dict) -> dict:
        # A proposal's operation passes the same request model the person's own route takes,
        # then the same domain mutation; one that operations.py doesn't define never runs. Only
        # an approved proposal's change comes this way, which is what lets it write a resource.
        operations.validate(action, payload)
        return work.apply(conn, actor, action, payload, proposed=True)

    proposals = ProposalService(db, dispatch)
    work.proposals = proposals
    app = FastAPI(title="Worklog Local API", version=__version__, docs_url=None, redoc_url=None,
                  openapi_url="/api/v1/openapi.json")
    app.state.db, app.state.work, app.state.plans, app.state.proposals = db, work, plans, proposals
    app.state.transcripts = transcripts
    app.state.leases = leases
    app.state.session_launcher = SessionLauncher(
        db,
        work,
        leases,
        transcripts=transcripts,
        data_dir=directory,
        port=int(os.environ.get("WORKLOG_PORT") or "8877"),
    )
    leases.on_promote = app.state.session_launcher.drain_promoted
    app.state.sessions = {}
    app.state.instance_id = os.environ.get("WORKLOG_INSTANCE_ID", uid())
    app.state.backup_error = None
    port = os.environ.get("WORKLOG_PORT") or "8877"
    origin = f"http://127.0.0.1:{port}"
    allowed_hosts = {f"127.0.0.1:{port}"}
    allowed_origins = {origin}
    if os.environ.get("WORKLOG_DEV") == "1":
        allowed_hosts.add("127.0.0.1:5173")
        allowed_origins.add("http://127.0.0.1:5173")

    if not testing and os.environ.get("WORKLOG_AUTO_BACKUP") != "0":
        daily_backup(app)
    # Receipts only serve retries: each start drops those past the retention window, and the
    # serve watcher repeats it hourly. A busy database leaves them to the watcher rather than
    # stopping the start.
    try:
        with db.transaction() as conn:
            prune_receipts(conn)
    except AppError as exc:
        if exc.code != "database_busy":
            raise
        logger.warning("Receipts were not pruned at startup: the database was busy")

    @app.exception_handler(AppError)
    async def on_domain_error(request: Request, exc: AppError) -> Response:
        if exc.status >= 500:
            log_server_error(exc.status, request.method, route_template(request.scope, app.router.routes), exc.code)
        return error_response(exc)

    @app.exception_handler(RequestValidationError)
    async def on_validation_error(request: Request, exc: RequestValidationError) -> Response:
        return error_response(AppError(422, "validation", "Check the highlighted fields",
                                      [{"field": ".".join(map(str, e["loc"])), "message": e["msg"]} for e in exc.errors()]))

    @app.exception_handler(sqlite3.Error)
    async def on_database_error(request: Request, exc: sqlite3.Error) -> Response:
        template = route_template(request.scope, app.router.routes)
        if isinstance(exc, sqlite3.OperationalError) and any(s in str(exc) for s in ("locked", "busy")):
            log_server_error(503, request.method, template, "database_busy")
            return error_response(AppError(503, "database_busy", "Database is busy; retry this change"))
        log_server_error(503, request.method, template, "database_error")
        return error_response(AppError(503, "database_error", "The database operation failed; no partial change was committed"))

    @app.exception_handler(OSError)
    async def on_storage_error(request: Request, exc: OSError) -> Response:
        log_server_error(503, request.method, route_template(request.scope, app.router.routes), "storage_error")
        return error_response(AppError(503, "storage_error", "Storage operation failed. Check free disk space and folder permissions, then retry."))

    def worklog_timezone() -> str:
        with db.read() as c:
            return setting(c, "timezone", "America/Chicago")

    # Which features get used, counted by name and day (usage.py). Added before the guard, so it runs
    # inside it and counts only the calls the guard lets through. Nothing here writes the counts:
    # the serve process does, every minute and when it stops.
    app.state.usage = Usage(directory / USAGE_FILE, worklog_timezone)
    app.add_middleware(UsageMiddleware, usage=app.state.usage)
    # Commits and lines on each repository's default branch, counted from local checkouts into a side
    # file (git_activity.py). The serve process starts the count; tests run it themselves.
    app.state.git_activity = git_activity.Scanner(git_activity.Cache(directory / git_activity.FILE),
                                                  lambda: db.snapshot(git_activity.targets))
    # Host, origin, the caller and the route policy, a bounded JSON body, and the security headers on
    # every response (guard.py).
    app.add_middleware(RequestGuard, owner=app, db=db, hosts=allowed_hosts, origins=allowed_origins)
    # Install the concrete /work-items/{identity}/sessions path before the archive/recover verb route.
    install_session_routes(app, app.state.session_launcher)

    def mutate(request: Request, payload: Any, fn: Callable, *, required_key: bool = False,
               redact: tuple[str, ...] = (), communication: bool = False, check_current_on_replay: bool = False,
               replay: tuple[str, Callable[[sqlite3.Connection, dict, str], dict]] | None = None) -> dict:
        """Run a write once per Idempotency-Key, keeping its answer for a replay. `replay`, a kind and a
        reader of (connection, actor, record ID), lets an answer past RECEIPT_LIMIT be kept as what
        identifies its record; a replay then reads that record as it now stands. Without one the
        answer is kept whole, and one past the limit is logged with its route."""
        # A replay reads the record back whole, so a route that redacts a token never takes a reader.
        assert not (redact and replay), "a route that redacts its answer takes no replay reader"
        key = request.headers.get("idempotency-key")
        if required_key and not key:
            raise AppError(428, "idempotency", "An Idempotency-Key is required for this command")
        if key is not None and not 8 <= len(key) <= 200:
            raise AppError(422, "idempotency", "Use an idempotency key between 8 and 200 characters")
        digest = hashlib.sha256((request.method + str(request.url.path) + "?" + str(request.url.query) + json.dumps(payload, sort_keys=True)).encode()).hexdigest()
        actor = request.state.actor
        with db.transaction() as c:
            if actor["kind"] == "agent" and getattr(request.state, "agent_scope", None) == policy.COORDINATE:
                # Middleware authentication precedes the write lock; revoke may win that race.
                # Recheck before receipt replay as well as before a new mutation.
                communication_actor(c, actor)
            if communication:
                actor = communication_actor(c, actor)
            receipt_actor = "discussion:" + actor["id"] if communication else actor["id"]
            if key:
                receipt = c.execute("SELECT * FROM receipts WHERE actor_id=? AND key=?", (receipt_actor, key)).fetchone()
                if receipt:
                    if receipt["request_hash"] != digest:
                        raise AppError(409, "idempotency_conflict", "This key was already used for a different request")
                    if check_current_on_replay:
                        # A replayed delivery claim must never authorize a new send after its
                        # enrollment was disabled or the provider already accepted the notice.
                        return fn(c, actor)
                    answer = json.loads(receipt["response_json"])
                    if isinstance(answer, dict) and isinstance(answer.get(RECEIPT_MARK), dict):
                        if replay is None:
                            raise AppError(409, "idempotency_conflict", "This key was already used for a different request")
                        mark = answer[RECEIPT_MARK]
                        replayed = replay[1](c, actor, mark["id"])
                        if "staleProposals" in mark:  # what the edit sent back then, not now
                            replayed = {**replayed, "staleProposals": mark["staleProposals"]}
                        return replayed
                    return answer
            result = fn(c, actor)
            if key:
                text = json.dumps({**result, **dict.fromkeys(redact)})
                if len(text) > RECEIPT_LIMIT:
                    if replay is not None and isinstance(result.get("id"), str):
                        mark = {"kind": replay[0], "id": result["id"], "revision": result.get("revision")}
                        if "staleProposals" in result:
                            mark["staleProposals"] = result["staleProposals"]
                        text = json.dumps({RECEIPT_MARK: mark})
                    else:
                        route = request.scope.get("route")
                        logger.warning("A receipt of %s bytes was kept whole for %s %s", len(text), request.method,
                                       getattr(route, "path", request.url.path))
                c.execute("INSERT INTO receipts(actor_id,key,request_hash,response_json,created_at) VALUES(?,?,?,?,?)",
                          (receipt_actor, key, digest, text, now()))
            return result

    def discussion_mutate(request: Request, payload: Any, fn: Callable, *, required_key: bool = True,
                          replay: tuple[str, Callable[[sqlite3.Connection, dict, str], dict]] | None = None) -> dict:
        return mutate(request, payload, fn, required_key=required_key, communication=True, replay=replay)

    # How a replayed receipt reads each family's record back, in the shape its route answers.
    proposal_replay = ("proposal", lambda c, actor, identity: proposals.record(c, identity, actor))
    replays: dict[str, tuple[str, Callable[[sqlite3.Connection, dict, str], dict]]] = {
        "deliverable": ("deliverable", lambda c, actor, identity: work.deliverables.record(c, identity)),
        # A plan write's receipt from before v50 kept no staleProposals: it replays as none.
        "roadmap": ("roadmap", lambda c, actor, identity: {**plans.saved(c, identity), "staleProposals": []}),
        "todo_list": ("todo_list", lambda c, actor, identity: work.todos.list_record(c, identity)),
        "todo_item": ("todo_item", lambda c, actor, identity: work.todos.item_record(c, identity)),
        "progress.set": ("step", lambda c, actor, identity: {**plans.step_answer(c, identity), "staleProposals": []}),
        "step.update": ("step", lambda c, actor, identity: {**plans.step_answer(c, identity, with_roadmap=True),
                                                            "staleProposals": []}),
    }

    def apply(request: Request, action: str, payload: dict, *, create: bool = False) -> dict:
        family = action.split(".", 1)[0]
        result = mutate(request, payload, lambda c, a: work.apply(c, a, action, payload), required_key=create,
                        replay=replays.get(action) or replays.get(family))
        if action.startswith("github."):
            result.setdefault("submittedBy", "")  # Receipts from v31 and earlier omit this field.
        return result

    @app.get("/health", response_model=out.Health)
    def health() -> dict:
        with db.read() as c:
            return {"app": "worklog", "version": __version__, "instanceId": app.state.instance_id,
                    "dataId": setting(c, "dataId"), "ready": True}

    @app.post("/api/v1/session/bootstrap")
    async def bootstrap(request: Request) -> Response:
        if request.headers.get("authorization") or request.headers.get("origin") not in allowed_origins or request.headers.get("x-worklog-bootstrap") != "1":
            raise AppError(403, "bootstrap", "Open the local Worklog page to start a session")
        await bounded_body(request, 1024)
        old = request.cookies.get("worklog_session", "")
        previous = app.state.sessions.get(old)
        if previous and previous["expires"] > time.time():
            token, session_id = previous["csrf"], old
        else:
            token, session_id = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
            app.state.sessions = {k: v for k, v in app.state.sessions.items() if v["expires"] > time.time()}
            if len(app.state.sessions) >= 1024:
                raise AppError(429, "sessions", "Too many local sessions")
            app.state.sessions[session_id] = {"csrf": token, "expires": time.time() + 86400}
        with db.read() as c:
            tz = setting(c, "timezone", "America/Chicago")
            data_id = setting(c, "dataId")
        response = JSONResponse({"csrfToken": token, "today": today(tz), "timezone": tz, "dataId": data_id})
        response.set_cookie("worklog_session", session_id, httponly=True, samesite="strict", max_age=86400)
        return response

    @app.post("/api/v1/page-views", response_model=out.Done)
    def page_view(body: m.PageView) -> dict:
        # The browser counts each sidebar page the person opens, by its name alone (usage.py).
        app.state.usage.record("page", body.page, "person")
        return {"ok": True}

    @app.get("/api/v1/usage", response_model=out.UsageReport)
    def usage_report(days: int = Query(30, ge=1, le=3650, description="How many days to today it covers"),
                     actor: m.Actor | None = Query(None, description="Whose uses alone: the person's or agents'; everyone's when left out")) -> dict:
        # The Usage page: the counts in usage.sqlite3 and those held for the next write, each once, to
        # Worklog's today; what nothing used goes by what this version serves (usage.live_report).
        try:
            return live_report(app.state.usage, days, date.fromisoformat(today(worklog_timezone())),
                               catalog(app.router.routes), __version__, actor=actor)
        except ValueError as exc:
            raise AppError(503, "usage_unavailable", str(exc)) from exc

    @app.get("/api/v1/work-items", response_model=out.WorkItems)
    def items(view: str = "all", archived: bool = False,
              status: list[str] | None = Query(None, description="Repeat to match any of several states; active matches the work that shows the calculated Active status"),
              roadmapId: str | None = None, personId: str | None = None, q: str = "", repositoryId: str | None = None,
              limit: int = Query(100, ge=1, le=200), offset: int = Query(0, ge=0)) -> dict:
        return work.items.list(view=view, archived=archived, states=status, roadmap_id=roadmapId, person_id=personId, limit=limit, offset=offset, q=q, repository_id=repositoryId)

    @app.post("/api/v1/work-items", response_model=out.WorkItemRecord)
    def create_item(request: Request, body: m.ItemCreate) -> dict:
        return apply(request, "item.create", body.model_dump(), create=True)

    @app.post("/api/v1/work-items/reorder", response_model=out.Done)
    def reorder_items(request: Request, body: m.Reorder) -> dict:
        p = body.model_dump()
        return mutate(request, p, lambda c, a: work.items.reorder(c, a, p))

    @app.get("/api/v1/work-items/{identity}", response_model=out.WorkItem)
    def item_detail(identity: str) -> dict:
        return work.items.detail(identity)

    @app.patch("/api/v1/work-items/{identity}", response_model=out.WorkItemRecord)
    def update_item(identity: str, request: Request, body: m.ItemUpdate) -> dict:
        return apply(request, "item.update", {**body.model_dump(exclude_unset=True), "id": identity})

    @app.post("/api/v1/work-items/{identity}/move", response_model=out.Done)
    def move_item(identity: str, request: Request, body: m.Move) -> dict:
        p = body.model_dump()
        return mutate(request, p, lambda c, a: work.items.move_backlog(c, a, identity, p))

    @app.post("/api/v1/work-items/{identity}/rank", response_model=out.RankResult)
    def rank_item(identity: str, request: Request, body: m.Rank) -> dict:
        p = body.model_dump()
        return mutate(request, p, lambda c, a: work.items.rank(c, a, identity, p))

    @app.post("/api/v1/work-items/{identity}/{verb}", response_model=out.WorkItemRecord)
    def archive_item(identity: str, verb: str, request: Request, body: m.Expected) -> dict:
        if verb not in {"archive", "recover"}:
            raise AppError(404, "not_found", "Unknown command")
        return apply(request, "item." + verb, {**body.model_dump(), "id": identity})

    @app.get("/api/v1/days/{date}", response_model=out.Day)
    def day(date: str) -> dict:
        return work.items.day(date)

    @app.put("/api/v1/days/{date}/entries/{item_id}", response_model=out.DailyEntry)
    def update_entry(date: str, item_id: str, request: Request, body: m.EntryUpdate) -> dict:
        return apply(request, "entry.upsert", {**body.model_dump(exclude_unset=True), "date": date, "itemId": item_id})

    @app.post("/api/v1/days/{date}/entries/{item_id}/remove", response_model=out.Done)
    def remove_entry(date: str, item_id: str, request: Request, body: m.Expected) -> dict:
        p = body.model_dump()
        return mutate(request, p, lambda c, a: work.items.remove_entry(c, a, date, item_id, p))

    @app.post("/api/v1/days/{date}/reorder", response_model=out.Done)
    def reorder_day(date: str, request: Request, body: m.Reorder) -> dict:
        p = body.model_dump()
        return mutate(request, p, lambda c, a: work.items.reorder(c, a, p, date))

    @app.post("/api/v1/days/{date}/reschedule", response_model=out.DailyEntry)
    def reschedule(date: str, request: Request, body: m.Reschedule) -> dict:
        p = body.model_dump()
        return mutate(request, p, lambda c, a: work.items.reschedule(c, a, date, p))

    def authorize_history(conn: sqlite3.Connection, identity: str, actor: dict) -> None:
        # A chat message's history holds its text and every recipient. v30 dropped chat messages, but
        # an older database's history keeps them, and they stay with the person.
        if actor["kind"] == "agent" and conn.execute(
                "SELECT 1 FROM events WHERE entity_id=? AND kind IN ('chat.message','chat.message.deliver') LIMIT 1", (identity,)).fetchone():
            raise AppError(403, "agent_scope", "A chat's messages stay with the person")
        if conn.execute("SELECT 1 FROM proposals WHERE id=?", (identity,)).fetchone():
            proposals.detail(identity, actor)
        attachment = conn.execute("SELECT owner_type,owner_id FROM attachments WHERE id=?", (identity,)).fetchone()
        if attachment and attachment["owner_type"] == "proposal":
            proposals.detail(attachment["owner_id"], actor)

    @app.get("/api/v1/history", response_model=out.RecordHistory)
    def history(request: Request, entityId: str, limit: int = Query(100, ge=1, le=200),
                eventId: str | None = Query(None, max_length=200), payloads: bool = False) -> dict:
        # Who changed the record, how and when. A change's before and after can each repeat the whole
        # record, so they come only for the one change eventId names, or for every one with payloads.
        with db.read() as c:
            authorize_history(c, entityId, request.state.actor)
            if eventId is not None:
                return {"items": [visible_event(c, entityId, eventId, request.state.actor)]}
            return {"items": visible_history(c, entityId, limit, request.state.actor, payloads=payloads)}

    @app.get("/api/v1/pull-requests", response_model=out.PullRequests)
    def pull_requests(submittedBy: str = Query("", max_length=200),
                      limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0)) -> dict:
        return db.snapshot(lambda c: support.pull_requests(c, submittedBy, limit, offset))

    @app.get("/api/v1/pull-requests/activity", response_model=out.PullRequestActivity)
    def pull_request_activity(days: int = Query(30, description="How many days to today it covers: 7, 30, 90 or 365")) -> dict:
        # What the background count (git_activity.py) has found so far; no request runs git.
        if days not in git_activity.WINDOWS:
            raise AppError(422, "validation", "Choose 7, 30, 90 or 365 days", [{"field": "days", "message": "unsupported"}])
        zone, repos, prs = db.snapshot(lambda c: (setting(c, "timezone", "America/Chicago"),
                                                  git_activity.repositories(c), git_activity.registered(c)))
        return git_activity.report(app.state.git_activity.cache, app.state.git_activity.progress(), days=days,
                                   today=date.fromisoformat(today(zone)), timezone=zone, repos=repos, prs=prs)

    @app.get("/api/v1/notes/{identity}", response_model=out.NoteDetail)
    def note_detail(identity: str) -> dict:
        with db.read() as c:
            return support.note_detail(c, identity)

    @app.get("/api/v1/links/{identity}", response_model=out.WebLink)
    @app.get("/api/v1/chats/{identity}", response_model=out.TrackedChat)
    @app.get("/api/v1/github/{identity}", response_model=out.GithubReference)
    @app.get("/api/v1/questions/{identity}", response_model=out.Question)
    @app.get("/api/v1/decisions/{identity}", response_model=out.Decision)
    @app.get("/api/v1/risks/{identity}", response_model=out.Risk)
    def supporting_detail(identity: str, request: Request) -> dict:
        resource = request.url.path.split("/")[-2]
        table = {
            "links": "web_links",
            "chats": "agent_chats",
            "github": "github_refs",
            "questions": "roadmap_questions",
            "decisions": "roadmap_decisions",
            "risks": "roadmap_risks",
        }[resource]
        with db.read() as c:
            row = c.execute(f"SELECT * FROM {table} WHERE id=?", (identity,)).fetchone()
            if row is None:
                raise AppError(404, "not_found", "Supporting record not found")
            return support.chat_records(c, [row])[0] if resource == "chats" else support_record(row)

    @app.post("/api/v1/notes", response_model=out.Note)
    def create_note(request: Request, body: m.NoteCreate) -> dict:
        return apply(request, "note.create", body.model_dump(), create=True)

    @app.patch("/api/v1/notes/{identity}", response_model=out.Note)
    def update_note(identity: str, request: Request, body: m.NoteUpdate) -> dict:
        return apply(request, "note.update", {**body.model_dump(exclude_unset=True), "id": identity})

    @app.post("/api/v1/links", response_model=out.WebLink)
    def create_link(request: Request, body: m.LinkCreate) -> dict:
        return apply(request, "link.create", body.model_dump(), create=True)

    @app.patch("/api/v1/links/{identity}", response_model=out.WebLink)
    def update_link(identity: str, request: Request, body: m.LinkUpdate) -> dict:
        return apply(request, "link.update", {**body.model_dump(exclude_unset=True), "id": identity})

    @app.get("/api/v1/chats", response_model=out.Chats)
    def chat_list(archived: bool = False) -> dict:
        with db.read() as c:
            chats = support.chat_overview(c, archived)
            # Each chat's open runs, in one query: the page polls this list alone (audit finding P4).
            open_runs: dict[str, list[dict]] = {}
            for row in rows_in(c, "SELECT * FROM agent_runs WHERE ended_at IS NULL AND external_chat_id IN ({}) "
                                  "ORDER BY created_at DESC,id DESC", [chat["chatId"] for chat in chats]):
                open_runs.setdefault(row["external_chat_id"], []).append(CoordinationService.run_record(row))
        return {"items": [{**chat, "openRuns": open_runs.get(chat["chatId"], []),
                           "transcript": transcripts.summary(chat["chatId"])} for chat in chats]}

    @app.get("/api/v1/claude-sessions", response_model=out.ClaudeSessions)
    def claude_sessions() -> dict:
        """The Claude Code sessions running on this machine, each with the chats tracking it and
        the agents tied to it, so Chats can suggest the ones nothing tracks yet."""
        found = running_sessions(transcripts.roots.claude_sessions)
        with db.read() as c:
            sessions = support.session_ties(c, found)
        items = []
        for session in sessions:
            title, model = transcripts.headline(session["sessionId"])
            # A session Claude Code has not named yet goes by its title, its desktop session's, or its folder.
            name = (session["name"] or title or transcripts.label(session["hostSessionId"] or "")
                    or re.split(r"[\\/]", session["cwd"].rstrip("\\/"))[-1])
            items.append({**session, "name": name, "model": model})
        return {"items": items}

    @app.get("/api/v1/local-sessions", response_model=out.LocalSessions)
    def local_sessions(
        provider: Literal["claude", "codex", "antigravity"] | None = None,
        untrackedOnly: bool = False,
        limit: int = Query(50, ge=1, le=200),
    ) -> dict:
        """Active and recent local Claude Code, Codex, and Antigravity sessions for attachment or pairing."""
        found = discover_local_sessions(transcripts, provider=provider, limit=limit)
        with db.read() as c:
            tied = support.session_ties(c, found)
        if untrackedOnly:
            tied = [s for s in tied if not any(not t["archived"] for t in s["tracked"])]
        return {"items": tied}

    @app.get("/api/v1/chats/{identity}/transcript", response_model=out.Transcript, response_model_exclude_unset=True)
    def chat_transcript(identity: str, request: Request, response: Response,
                        limit: int = Query(200, ge=1, le=MESSAGE_LIMIT), thread: str | None = None) -> Any:
        with db.read() as c:
            row = c.execute("SELECT * FROM agent_chats WHERE id=?", (identity,)).fetchone()
            if row is None:
                raise AppError(404, "not_found", "Agent chat not found")
            chat = support.chat_records(c, [row])[0]
            labels = {r["chat_id"].strip().lower(): r["title"] for r in c.execute("SELECT chat_id,title FROM agent_chats WHERE archived=0")}
        # The page reads the open transcript every few seconds: one whose files, chat record, page and
        # agent have not changed answers 304 to the tag it was given, without being read (audit P4).
        basis = [chat, sorted(labels.items()), limit, thread, transcripts.fingerprint(chat["chatId"])]
        tag = '"' + hashlib.sha256(json.dumps(basis, default=str).encode()).hexdigest()[:32] + '"'
        given = {part.strip().removeprefix("W/") for part in request.headers.get("if-none-match", "").split(",")}
        if tag in given:
            return Response(status_code=304, headers={"ETag": tag})
        response.headers["ETag"] = tag
        return {"chat": chat, **transcripts.messages(chat["chatId"], limit=limit, thread=thread, labels=labels)}

    @app.post("/api/v1/chats", response_model=out.TrackedChat)
    def create_chat(request: Request, body: m.ChatCreate) -> dict:
        return apply(request, "chat.create", body.model_dump(), create=True)

    @app.patch("/api/v1/chats/{identity}", response_model=out.TrackedChat)
    def update_chat(identity: str, request: Request, body: m.ChatUpdate) -> dict:
        return apply(request, "chat.update", {**body.model_dump(exclude_unset=True), "id": identity})

    @app.post("/api/v1/github", response_model=out.ListedGithubReference)
    def create_github_ref(request: Request, body: m.GithubRefCreate) -> dict:
        payload = body.model_dump()
        if not body.submittedBy:
            payload.pop("submittedBy")  # Keep the request hash for pre-v32 retries.
        return apply(request, "github.create", payload, create=True)

    @app.patch("/api/v1/github/{identity}", response_model=out.ListedGithubReference)
    def update_github_ref(identity: str, request: Request, body: m.GithubRefUpdate) -> dict:
        return apply(request, "github.update", {**body.model_dump(exclude_unset=True), "id": identity})

    @app.post("/api/v1/questions", response_model=out.Question)
    def create_question(request: Request, body: m.QuestionCreate) -> dict:
        return apply(request, "question.create", body.model_dump(), create=True)

    @app.patch("/api/v1/questions/{identity}", response_model=out.Question)
    def update_question(identity: str, request: Request, body: m.QuestionUpdate) -> dict:
        return apply(request, "question.update", {**body.model_dump(exclude_unset=True), "id": identity})

    @app.post("/api/v1/decisions", response_model=out.Decision)
    def create_decision(request: Request, body: m.DecisionCreate) -> dict:
        return apply(request, "decision.create", body.model_dump(), create=True)

    @app.patch("/api/v1/decisions/{identity}", response_model=out.Decision)
    def update_decision(identity: str, request: Request, body: m.DecisionUpdate) -> dict:
        return apply(request, "decision.update", {**body.model_dump(exclude_unset=True), "id": identity})

    @app.post("/api/v1/risks", response_model=out.Risk)
    def create_risk(request: Request, body: m.RiskCreate) -> dict:
        return apply(request, "risk.create", body.model_dump(), create=True)

    @app.patch("/api/v1/risks/{identity}", response_model=out.Risk)
    def update_risk(identity: str, request: Request, body: m.RiskUpdate) -> dict:
        return apply(request, "risk.update", {**body.model_dump(exclude_unset=True), "id": identity})

    def support_command(kind: str, verb: str) -> Callable:
        def command(identity: str, request: Request, body: m.Expected) -> dict:
            return apply(request, f"{kind}.{verb}", {"id": identity, **body.model_dump()})
        return command

    # Each supporting record archives and recovers by its own literal route, so no route has to be
    # moved behind the others to keep from shadowing them.
    # Each answers with the record as it stands after, as its read does; a GitHub reference also
    # names the chat that made it, as its owner's list does.
    written = {"note": out.Note, "attachment": out.Attachment,
               "link": out.WebLink, "chat": out.TrackedChat, "github": out.ListedGithubReference,
               "question": out.Question, "decision": out.Decision, "risk": out.Risk}
    for resource, kind in {"notes": "note", "attachments": "attachment",
                           "links": "link", "chats": "chat", "github": "github", "questions": "question",
                           "decisions": "decision", "risks": "risk"}.items():
        for verb in ("archive", "recover"):
            app.add_api_route(f"/api/v1/{resource}/{{identity}}/{verb}", support_command(kind, verb),
                              methods=["POST"], name=f"{kind}_{verb}", response_model=written[kind])

    @app.get("/api/v1/attachments", response_model=out.Attachments)
    def attachments(request: Request, ownerType: str, ownerId: str, archived: bool = False) -> dict:
        with db.read() as c:
            if ownerType == "proposal":
                proposals.detail(ownerId, request.state.actor)
            else:
                check_owner(c, ownerType, ownerId, files=True)
            records = support.attachments_for_owner(c, ownerType, ownerId, archived=archived)
            return {"items": records, "total": len(records)}

    @app.post("/api/v1/attachments", response_model=out.Attachment)
    async def upload(request: Request, ownerType: str, ownerId: str, name: str) -> dict:
        data = await bounded_body(request, FILE_LIMIT)
        payload = {"ownerType": ownerType, "ownerId": ownerId, "name": name, "sha256": hashlib.sha256(data).hexdigest()}
        return await run_in_threadpool(mutate, request, payload,
                                      lambda c, a: support.upload(c, a, ownerType, ownerId, name, request.headers.get("content-type", "application/octet-stream"), data, proposals), required_key=True)

    def disposition(name: str, inline: bool = False) -> str:
        safe = "".join(ch if 32 <= ord(ch) < 127 and ch not in {'"', "\\", "/"} else "_" for ch in name)
        return f"{'inline' if inline else 'attachment'}; filename=\"{safe}\"; filename*=UTF-8''{quote(name, safe='')}"

    def download_response(content: bytes, name: str, mime: str = "application/octet-stream", inline: bool = False) -> Response:
        response = Response(content, media_type=mime)
        response.headers["Content-Disposition"] = disposition(name, inline)
        return response

    @app.get("/api/v1/attachments/{identity}")
    def download(identity: str, request: Request, download: int = 0) -> Response:
        with db.read() as c:
            row = c.execute("SELECT * FROM attachments WHERE id=?", (identity,)).fetchone()
            if row is None:
                raise AppError(404, "not_found", "Attachment not found")
            if row["owner_type"] == "proposal":
                proposals.detail(row["owner_id"], request.state.actor)
            if row["size"] and not row["content"]:
                raise AppError(410, "removed", f"{row['name']} was removed: its proposal was withdrawn or rejected over "
                               "30 days before compact ran, which keeps its name, size and hash but not its bytes")
            inline = not download and row["mime"] in {"image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/bmp", "text/plain"}
            return download_response(row["content"], row["name"], row["mime"], inline)

    @app.get("/api/v1/roadmaps", response_model=out.Roadmaps)
    def roadmap_list(archived: bool = False, personId: str | None = None, q: str = Query("", max_length=500)) -> dict:
        result = plans.list(archived)
        items_list = result["items"] if isinstance(result, dict) else result
        # Roadmaps whose title holds every word, in any case: how a picker finds one to tie.
        words = q.casefold().split()
        if words:
            items_list = [r for r in items_list if all(word in r["title"].casefold() for word in words)]
        with db.read() as c:
            if personId:
                linked_ids = {r[0] for r in c.execute("SELECT target_id FROM person_links WHERE target_type='roadmap' AND person_id=?", (personId,))}
                items_list = [r for r in items_list if r["id"] in linked_ids]
            people_map = people_on(c, "roadmap", [r["id"] for r in items_list])
            asked = dict(c.execute("SELECT roadmap_id,count(*) FROM roadmap_questions WHERE status='open' AND archived=0 "
                                   "GROUP BY roadmap_id").fetchall())
            counts = leaf_counts_by_roadmap(c)
            empty = {"open": 0, "doing": 0, "blocked": 0, "parked": 0, "done": 0, "total": 0}
            enriched = [{**r, "people": people_map.get(r["id"], []), "openQuestions": asked.get(r["id"], 0),
                         "stepCounts": counts.get(r["id"], empty)} for r in items_list]
        return {"items": enriched, "total": len(enriched)}

    @app.post("/api/v1/roadmaps", response_model=out.SavedRoadmap)
    def roadmap_create(request: Request, body: m.RoadmapCreate) -> dict:
        return apply(request, "roadmap.create", body.model_dump(), create=True)

    @app.post("/api/v1/roadmaps/reorder", response_model=out.RoadmapOrder)
    def roadmap_reorder(request: Request, body: m.RoadmapReorder) -> dict:
        p = body.model_dump()
        return mutate(request, p, lambda c, a: work.apply(c, a, "roadmap.reorder", p))

    @app.get("/api/v1/roadmaps/{identity}", response_model=out.Roadmap)
    def roadmap_detail(
        identity: str,
        request: Request,
        response: Response,
        includeDone: bool = False,
        includeParked: bool = False,
        includeRetired: bool = False,
        includeText: bool = False,
    ) -> Any:
        result = plans.detail(identity, include_text=includeText)
        with db.read() as c:
            result.update(support.for_owner(c, "roadmap", identity))
            active = active_work(c)
            mark_steps(c, result["steps"], active)
            result["steps"] = prune_step_tree(
                result["steps"],
                include_done=includeDone,
                include_parked=includeParked,
                include_retired=includeRetired,
            )
            counts = support.step_support_counts(c, [step["id"] for step in result["steps"]])
            for step in result["steps"]:
                step.update(counts.get(step["id"]) or {"noteCount": 0, "attachmentCount": 0})
            result["workItems"] = work.items.roadmap_items(c, identity, active)
            result["people"] = people_on(c, "roadmap", [identity]).get(identity, [])
        tag = '"' + hashlib.sha256(json.dumps(result, sort_keys=True, separators=(",", ":")).encode()).hexdigest()[:32] + '"'
        given = {part.strip().removeprefix("W/") for part in request.headers.get("if-none-match", "").split(",")}
        if tag in given:
            return Response(status_code=304, headers={"ETag": tag})
        response.headers["ETag"] = tag
        return result

    @app.get("/api/v1/roadmaps/{identity}/attachments", response_model=out.RoadmapAttachments)
    def roadmap_attachments(identity: str) -> dict:
        with db.read() as c:
            records = support.roadmap_attachments(c, identity)
        return {"items": records, "total": len(records)}

    @app.get("/api/v1/roadmaps/{identity}/notes", response_model=out.RoadmapNotes)
    def roadmap_notes(
        identity: str,
        scope: Literal["tree", "own"] = "tree",
        ownerType: Literal["roadmap", "step"] | None = None,
        kind: m.NoteKind | None = None,
        tag: str | None = Query(None, max_length=200),
        pinned: bool | None = None,
        q: str = Query("", max_length=500),
        archived: bool = False,
        limit: int = Query(50, ge=1, le=200),
        offset: int = Query(0, ge=0),
    ) -> dict:
        with db.read() as c:
            return support.roadmap_notes(
                c,
                identity,
                scope=scope,
                owner_type=ownerType,
                kind=kind,
                tag=tag,
                pinned=pinned,
                q=q,
                archived=archived,
                limit=limit,
                offset=offset,
            )

    @app.get("/api/v1/roadmaps/{identity}/board", response_model=out.RoadmapBoard)
    def roadmap_board(identity: str) -> dict:
        with db.read() as c:
            done = recently_done(c, identity)  # first: an unknown roadmap's 404 needs no proposal read
            return {"waiting": waiting_on(c, identity), "recentlyDone": done}

    @app.get("/api/v1/roadmaps/{identity}/outline", response_model=out.RoadmapOutline)
    def roadmap_outline(
        identity: str,
        includeDone: bool = False,
        includeParked: bool = False,
        parentId: str | None = None,
        limit: int = Query(200, ge=1, le=2000),
    ) -> dict:
        return plans.outline(
            identity,
            include_done=includeDone,
            include_parked=includeParked,
            parent_id=parentId,
            limit=limit,
        )

    @app.post("/api/v1/roadmaps/{identity}/revisions", response_model=out.SavedRoadmap)
    def roadmap_revise(identity: str, request: Request, body: m.RoadmapRevision) -> dict:
        return apply(request, "roadmap.revise", {"id": identity, **body.model_dump()}, create=True)

    @app.get("/api/v1/roadmaps/{identity}/revisions/{number}", response_model=out.RoadmapSnapshot)
    def roadmap_version(identity: str, number: int) -> dict:
        return plans.version(identity, number)

    @app.post("/api/v1/roadmaps/{identity}/restore", response_model=out.SavedRoadmap)
    def roadmap_restore(identity: str, request: Request, body: m.Restore) -> dict:
        return apply(request, "roadmap.restore", {"id": identity, **body.model_dump()})

    @app.post("/api/v1/roadmaps/{identity}/move", response_model=out.SavedRoadmap)
    def roadmap_move(identity: str, request: Request, body: m.RoadmapMove) -> dict:
        return apply(request, "roadmap.move", {"id": identity, **body.model_dump()})

    @app.post("/api/v1/roadmaps/{identity}/steps", response_model=out.CreatedStep)
    def step_create(identity: str, request: Request, body: m.StepCreate) -> dict:
        return apply(request, "step.create", {"roadmapId": identity, **body.model_dump(exclude_unset=True)}, create=True)

    @app.patch("/api/v1/steps/{identity}/progress", response_model=out.SavedProgress)
    def progress(identity: str, request: Request, body: m.Progress) -> dict:
        return apply(request, "progress.set", {"id": identity, **body.model_dump()})

    @app.post("/api/v1/steps/{identity}/split", response_model=out.SplitStepResult)
    def step_split(identity: str, request: Request, body: m.StepSplit) -> dict:
        return apply(request, "step.split", {"id": identity, **body.model_dump()}, create=True)

    @app.post("/api/v1/steps/{identity}/move", response_model=out.CreatedStep)
    def step_move(identity: str, request: Request, body: m.StepMove) -> dict:
        return apply(request, "step.move", {"id": identity, **body.model_dump(exclude_unset=True)})

    @app.patch("/api/v1/steps/{identity}", response_model=out.SavedStep)
    def update_step(identity: str, request: Request, body: m.StepUpdate) -> dict:
        return apply(request, "step.update", {**body.model_dump(exclude_unset=True), "id": identity})

    @app.get("/api/v1/steps/{identity}", response_model=out.Step)
    def step_detail(identity: str) -> dict:
        with db.read() as c:
            row = plans.get_step(c, identity)
            # Every step of the roadmap, retired ones included, so this one is among them: its own text
            # in full, and only the others' places and states, from which its progress and place come.
            steps = mark_steps(c, step_family(c, row["roadmap_id"], identity))
            current = next(s for s in steps if s["id"] == identity)
            summaries = blockers.summaries_for_roadmaps(c, [row["roadmap_id"]])
            current["blockerSummary"] = summaries.get(identity, blockers.empty_summary())
            # The roadmap's tracked chats on this step, in the order they were put there.
            chats = support.chat_records(c, c.execute(
                "SELECT ch.* FROM agent_chats ch JOIN chat_steps cs ON cs.chat_id=ch.id WHERE cs.step_id=? ORDER BY cs.created_at,ch.id",
                (identity,)).fetchall())
            return {**current, "roadmapId": row["roadmap_id"], **step_place(steps, identity), "chats": chats,
                    **support.for_owner(c, "step", identity)}

    @app.get("/api/v1/steps/{identity}/history", response_model=out.History)
    def step_history(identity: str) -> dict:
        return plans.history(identity)

    def proposal_detail(identity: str, actor: dict) -> dict:
        result = proposals.detail(identity, actor)
        with db.read() as c:
            result.update(support.for_owner(c, "proposal", identity))
        return result

    @app.get("/api/v1/proposals", response_model=out.Proposals)
    def proposal_list(request: Request, status: str | None = None, limit: int = Query(50, ge=1, le=200),
                      offset: int = Query(0, ge=0)) -> dict:
        return proposals.list(request.state.actor, status, limit, offset)

    @app.get("/api/v1/proposals/{identity}", response_model=out.Proposal)
    def proposal_show(identity: str, request: Request) -> dict:
        return proposal_detail(identity, request.state.actor)

    @app.get("/api/v1/proposals/{identity}/current", response_model=out.ProposalCurrent)
    def proposal_current(identity: str, request: Request) -> dict:
        def read(conn):
            proposal = proposals.record(conn, identity, request.state.actor)
            revisions = proposals.operation_revisions(conn, proposal["operations"])
            return current_values(conn, work, proposal, revisions)

        return db.snapshot(read)

    # Each record's proposal history, the latest first: what was applied to a work item or
    # roadmap, and what an agent proposed. Agents read the first two; /agents is the person's.
    @app.get("/api/v1/work-items/{identity}/proposals", response_model=out.AppliedProposals)
    def item_proposals(identity: str, limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0)) -> dict:
        return proposals.applied_to("item", identity, limit, offset)

    @app.get("/api/v1/roadmaps/{identity}/proposals", response_model=out.AppliedProposals)
    def roadmap_proposals(identity: str, limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0)) -> dict:
        return proposals.applied_to("roadmap", identity, limit, offset)

    @app.get("/api/v1/agents/{identity}/proposals", response_model=out.AgentProposals)
    def agent_proposals(identity: str, limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0)) -> dict:
        return proposals.from_agent(identity, limit, offset)

    @app.post("/api/v1/proposals", response_model=out.ProposalListed)
    def proposal_create(request: Request, body: m.ProposalCreate) -> dict:
        p = body.model_dump()
        return mutate(request, p, lambda c, a: proposals.create(p, a, conn=c), required_key=True, replay=proposal_replay)

    @app.patch("/api/v1/proposals/{identity}", response_model=out.ProposalListed)
    def proposal_update(identity: str, request: Request, body: m.ProposalUpdate) -> dict:
        return proposals.update(identity, body.model_dump(exclude_unset=True), request.state.actor)

    @app.get("/api/v1/search", response_model=out.SearchResults)
    def search(q: str, archived: bool = False, limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0),
               types: list[SearchType] = Query([], alias="type")) -> dict:
        with db.read() as c:
            return global_search(c, q, archived, limit, offset, types)

    @app.get("/api/v1/context", response_model=out.ContextSummary | out.WorkContext)
    def context(request: Request, date: str | None = None, itemId: str | None = None,
                repositoryId: str | None = None, limit: int = Query(100, ge=1, le=200),
                offset: int = Query(0, ge=0), detail: Literal["summary", "full"] = "summary") -> dict:
        # The summary by default (audit finding P3, Rudy's answer of 2026-11-24): the whole context ran
        # to 80,000 tokens, most of it updates, overviews and descriptions an agent reads when it needs
        # them. detail=full answers it whole.
        coordination = CoordinationService(db)
        actor = request.state.actor
        summary = detail == "summary"
        with db.read() as c:
            c.execute("BEGIN")
            current = today(setting(c, "timezone", "America/Chicago"))
            activity = {**coordination.context_summaries(c, item_id=itemId, repository_id=repositoryId, limit=limit, offset=offset, recent_only=summary),
                        "participations": coordination.participations(c, item_id=itemId, repository_id=repositoryId, limit=limit, offset=offset, active_only=summary),
                        "updates": coordination.updates(c, item_id=itemId, repository_id=repositoryId,
                                                        limit=CONTEXT_UPDATES if summary else limit,
                                                        offset=0 if summary else offset),
                        # Open, doing and blocked tickets, so an agent sees known issues before it starts.
                        "tickets": TicketService().list(c, item_id=itemId, repository_id=repositoryId, limit=limit, offset=offset),
                        # The person's reference pages by title and summary; `resources show` reads one.
                        "resources": ResourceService().list(c, limit=limit, offset=offset),
                        # Open proposals as summaries (K18); `proposal show` reads one whole.
                        "proposals": open_proposals(c, actor, limit, offset)}
        if summary:
            updates = activity["updates"]
            activity["updates"] = {"items": [{"id": u["id"], "kind": u["kind"], "text": first_line(u["text"], CONTEXT_LINE),
                                              "authorLabel": u["authorLabel"], "participationId": u["participationId"],
                                              "createdAt": u["createdAt"]} for u in updates["items"]],
                                   "total": updates["total"]}
            repos = activity["repositories"]
            activity["repositories"] = {
                **repos,
                "items": [{"id": r["id"], "name": r["name"], "url": r["url"], "discussionId": r["discussionId"],
                           "tier": r["tier"], "archived": r["archived"]} for r in repos["items"]],
            }
            runs = activity["runs"]
            activity["runs"] = {
                **runs,
                "items": [{"id": r["id"], "agentId": r["agentId"], "displayName": r["displayName"],
                           "provider": r["provider"], "externalChatId": r["externalChatId"],
                           "updatedAt": r["updatedAt"]} for r in runs["items"]],
            }
            parts = activity["participations"]
            activity["participations"] = {
                **parts,
                "items": [{"id": p["id"], "runId": p["runId"], "itemId": p["itemId"], "stepId": p["stepId"],
                           "description": first_line(p["description"], CONTEXT_LINE),
                           "contexts": [{"repositoryId": ctx["repositoryId"], "repositoryName": ctx["repositoryName"],
                                         "branch": ctx["branch"]} for ctx in p["contexts"]],
                           "lastSeenAt": p["lastSeenAt"], "stale": p["stale"]} for p in parts["items"]],
            }
            tks = activity["tickets"]
            activity["tickets"] = {
                **tks,
                "items": [{"id": t["id"], "number": t["number"], "key": t["key"], "title": t["title"],
                           "status": t["status"], "priority": t["priority"], "kind": t["kind"],
                           "assigneeId": t["assigneeId"], "itemId": t["itemId"],
                           "commentCount": t["commentCount"]} for t in tks["items"]],
            }
        return {"day": work.items.day(date or current),
                "workItems": work.items.list(item_id=itemId, repository_id=repositoryId, limit=limit, offset=offset, summary=summary),
                "roadmaps": plans.list(summary=summary), "people": work.people.list(summary=summary), **activity}

    @app.get("/api/v1/settings", dependencies=[Depends(person_only)], response_model=out.Settings)
    def settings() -> dict:
        with db.read() as c:
            tz = setting(c, "timezone", "America/Chicago")
            require_approval = approval_required(c)
            register_repositories = agents_may_register(c)
            rows = c.execute("SELECT c.id,c.label,c.created_at,c.revoked,b.agent_id FROM credentials c LEFT JOIN communication_credentials b ON b.credential_id=c.id").fetchall()
            sponsors = registered_by(c, [r["id"] for r in rows])
            chats = registered_chats(c, [r["id"] for r in rows])
            registered = active_registrations(c, [r["agent_id"] for r in rows if r["agent_id"]])
            creds = [{"id": r["id"], "label": r["label"], "createdAt": r["created_at"], "revoked": bool(r["revoked"]), "agentId": r["agent_id"],
                      "registeredBy": sponsors.get(r["id"]), "chatId": chats.get(r["id"]),
                      "registeredActive": registered.get(r["agent_id"], 0)} for r in rows]
            agents = [{"id": r["id"], "label": r["label"], "avatar": r["avatar"]} for r in c.execute("SELECT id,label,avatar FROM communication_agents ORDER BY label,id")]
        # Settings shows no hashes, and hashing would read every backup on each load.
        backups = list_backups(directory / "backups", hashed=False)
        return {"timezone": tz, "today": today(tz), "version": __version__, "requireProposalApproval": require_approval,
                "agentRepositoryRegistration": register_repositories,
                "credentials": creds, "agents": agents,
                "backups": backups, "storage": storage(db.path.stat().st_size, backups)}

    def storage(size: int, backups: list[dict]) -> dict:
        """The database and backups' sizes, by kind, the disk's free space, the rule for manual
        backups and what it would remove, and a warning when any of them needs the person (B2)."""
        kinds: dict[str, dict[str, int]] = {}
        for backup in backups:
            kind = kinds.setdefault(backup["kind"] or "other", {"count": 0, "bytes": 0})
            kind["count"] += 1
            kind["bytes"] += backup["size"]
        backup_bytes = sum(b["size"] for b in backups)
        try:
            free = shutil.disk_usage(directory).free
        except OSError:
            # Settings still loads; the warning below then says nothing of free space.
            free = 2 * size
        pruning = pruning_state(directory / "backups")
        candidates = [b for b in backups if b["prunable"]]
        warnings = [app.state.backup_error,
                    "Primary data exceeds 2 GB; review retained files and backup capacity" if size > 2_000_000_000 else None,
                    f"Backups take more than {BACKUP_RATIO} times the database; review the manual backups"
                    if size and backup_bytes > BACKUP_RATIO * size else None,
                    "Free disk space is less than twice the database; free some space before the next backup"
                    if free < 2 * size else None]
        return {"databaseBytes": size, "backupBytes": backup_bytes, "backupCount": len(backups),
                "backupKinds": kinds, "diskFreeBytes": free,
                "pruning": {"keep": MANUAL_KEPT, "confirmed": pruning["confirmed"],
                            "candidates": [b["name"] for b in candidates],
                            "candidateBytes": sum(b["size"] for b in candidates)},
                "warning": " ".join(w for w in warnings if w) or None}

    @app.patch("/api/v1/settings", dependencies=[Depends(person_only)], response_model=out.Settings)
    def settings_update(request: Request, body: m.SettingsUpdate) -> dict:
        if body.timezone is not None:
            try:
                ZoneInfo(body.timezone)
            except (ZoneInfoNotFoundError, ValueError):
                raise AppError(422, "timezone", "Choose a valid IANA timezone") from None
        with db.transaction() as c:
            if body.timezone is not None:
                before = setting(c, "timezone")
                c.execute("UPDATE settings SET value=? WHERE key='timezone'", (json.dumps(body.timezone),))
                event(c, request.state.actor, "settings.timezone", "settings", before, body.timezone)
            if body.requireProposalApproval is not None:
                # Agents never reach this route, so only the person can let their proposals skip review.
                was = approval_required(c)
                c.execute("INSERT INTO settings(key,value) VALUES('requireProposalApproval',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                          (json.dumps(body.requireProposalApproval),))
                event(c, request.state.actor, "settings.requireProposalApproval", "settings", was, body.requireProposalApproval)
            if body.agentRepositoryRegistration is not None:
                was = agents_may_register(c)
                c.execute("INSERT INTO settings(key,value) VALUES('agentRepositoryRegistration',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                          (json.dumps(body.agentRepositoryRegistration),))
                event(c, request.state.actor, "settings.agentRepositoryRegistration", "settings", was, body.agentRepositoryRegistration)
        return settings()

    @app.post("/api/v1/credentials", dependencies=[Depends(person_only)], response_model=out.CredentialIssued)
    def credential_create(request: Request, body: m.CredentialCreate) -> dict:
        def issue(c: sqlite3.Connection, actor: dict) -> dict:
            label, token, identity = text(body.label, "label", required=True, limit=200), secrets.token_urlsafe(32), uid()
            c.execute("INSERT INTO credentials(id,label,token_hash,created_at,revoked) VALUES(?,?,?,?,0)",
                      (identity, label, hashlib.sha256(token.encode()).hexdigest(), now()))
            agent = bind_credential(c, identity, label, avatar=body.avatar)
            event(c, actor, "credential.issue", identity, None, {"label": label, "avatar": agent["avatar"]})
            return {"id": identity, "agentId": agent["id"], "label": label, "avatar": agent["avatar"], "token": token}
        return mutate(request, body.model_dump(), issue, required_key=True, redact=("token",))

    @app.get("/api/v1/credentials/inactive", dependencies=[Depends(person_only)], response_model=out.InactiveCredentials)
    def credential_inactive(days: int = Query(INACTIVE_DAYS, ge=1, le=MAX_INACTIVE_DAYS)) -> dict:
        return db.snapshot(lambda c: {
            "days": days, "activeCount": active_registered_count(c), "activeLimit": ACTIVE_LIMIT,
            "items": inactive_credentials(c, days),
        })

    @app.post("/api/v1/credentials/revoke-inactive", dependencies=[Depends(person_only)],
              response_model=out.InactiveCredentialsRevoked)
    def credential_revoke_inactive(request: Request, body: InactiveRevocation) -> dict:
        result = mutate(request, body.model_dump(),
                        lambda c, actor: revoke_inactive(c, actor, body.days, body.credentialIds))
        leases.reap_deferred()
        return result

    @app.post("/api/v1/credentials/{identity}/rotate", dependencies=[Depends(person_only)], response_model=out.CredentialRotated)
    def credential_rotate(identity: str, request: Request, body: m.CredentialRotate) -> dict:
        def rotate(c: sqlite3.Connection, actor: dict) -> dict:
            previous = c.execute("SELECT * FROM credentials WHERE id=?", (identity,)).fetchone()
            if previous is None:
                raise AppError(404, "not_found", "Credential does not exist")
            binding = c.execute("SELECT agent_id FROM communication_credentials WHERE credential_id=?", (identity,)).fetchone()
            if binding is None:
                raise AppError(409, "identity_missing", "Credential has no communication identity")
            label = text(body.label if body.label is not None else previous["label"], "label", required=True, limit=200)
            token, replacement = secrets.token_urlsafe(32), uid()
            # Also handles reissue after an offline restore. A stale older token cannot
            # leave another live credential for the same identity behind.
            for linked in c.execute("SELECT credential_id FROM communication_credentials WHERE agent_id=?", (binding["agent_id"],)).fetchall():
                close_credential_runs(c, actor, linked["credential_id"], "credential_rotated")
            c.execute("UPDATE credentials SET revoked=1 WHERE id IN (SELECT credential_id FROM communication_credentials WHERE agent_id=?)", (binding["agent_id"],))
            c.execute("INSERT INTO credentials(id,label,token_hash,created_at,revoked) VALUES(?,?,?,?,0)",
                      (replacement, label, hashlib.sha256(token.encode()).hexdigest(), now()))
            agent = bind_credential(c, replacement, label, agent_id=binding["agent_id"])
            event(c, actor, "credential.rotate", replacement, {"credentialId": identity}, {"agentId": agent["id"], "label": label, "avatar": agent["avatar"]})
            return {"id": replacement, "agentId": agent["id"], "label": label, "token": token}
        return mutate(request, body.model_dump(), rotate, required_key=True, redact=("token",))

    @app.post("/api/v1/credentials/{identity}/revoke", dependencies=[Depends(person_only)], response_model=out.CredentialRevoked)
    def credential_revoke(identity: str, request: Request) -> dict:
        with db.transaction() as c:
            if not c.execute("UPDATE credentials SET revoked=1 WHERE id=?", (identity,)).rowcount:
                raise AppError(404, "not_found", "Credential does not exist")
            close_credential_runs(c, request.state.actor, identity)
            event(c, request.state.actor, "credential.revoke", identity, None, {"revoked": True})
            # Containment: what this identity registered loses access with it. Rotation keeps it.
            registered = revoke_registered(c, request.state.actor, identity)
        leases.reap_deferred()
        return {"ok": True, "registeredRevoked": registered}

    @app.post("/api/v1/backups", dependencies=[Depends(person_only)], response_model=out.HashedBackup)
    def manual_backup() -> dict:
        result = backup_database(db.path, directory / "backups")
        app.state.backup_error = None
        return result

    @app.post("/api/v1/backups/pruning", dependencies=[Depends(person_only)], response_model=out.BackupsPruned)
    def backups_pruning() -> dict:
        """Confirm the rule for manual backups once, and prune by it now (step 2.2)."""
        return {"removed": confirm_manual_pruning(directory / "backups")}

    @app.post("/api/v1/backups/{name}/keep", dependencies=[Depends(person_only)], response_model=out.BackupMark)
    def backup_keep(name: str, body: m.BackupKeep) -> dict:
        try:
            return mark_backup(directory / "backups", name, body.kept)
        except ValueError as exc:
            raise AppError(404, "not_found", str(exc)) from exc

    @app.get("/api/v1/export", dependencies=[Depends(person_only)])
    def export() -> Response:
        # Written to a file a piece at a time and sent from it, which is then removed (step 4.2,
        # REM-18): the export no longer passes through memory whole.
        handle, name = tempfile.mkstemp(prefix="worklog-export-", suffix=".zip")
        os.close(handle)
        archive = Path(name)
        try:
            write_export(db.path, archive)
        except BaseException:
            archive.unlink(missing_ok=True)
            raise
        return TemporaryFileResponse(archive, media_type="application/zip",
                                     headers={"Content-Disposition": disposition("worklog-export.zip")})

    @app.get("/api/v1/people", response_model=out.People)
    def people_list(archived: bool = False, q: str = "") -> dict:
        return work.people.list(archived=archived, q=q)

    @app.post("/api/v1/people", response_model=out.PersonRecord)
    def person_create(request: Request, body: m.PersonCreate) -> dict:
        return apply(request, "person.create", body.model_dump(), create=True)

    @app.get("/api/v1/people/{identity}", response_model=out.Person)
    def person_detail(identity: str) -> dict:
        return work.people.detail(identity)

    @app.patch("/api/v1/people/{identity}", response_model=out.PersonRecord)
    def person_update(identity: str, request: Request, body: m.PersonUpdate) -> dict:
        return apply(request, "person.update", {**body.model_dump(exclude_unset=True), "id": identity})

    @app.post("/api/v1/people/{identity}/{verb}", response_model=out.PersonRecord)
    def person_archive(identity: str, verb: str, request: Request, body: m.Expected) -> dict:
        if verb not in {"archive", "recover"}:
            raise AppError(404, "not_found", "Unknown person command")
        return apply(request, "person." + verb, {"id": identity, **body.model_dump()})

    @app.post("/api/v1/person-links", response_model=out.PersonTie)
    def person_link_create(request: Request, body: m.PersonLinkCreate) -> dict:
        return apply(request, "person.link", body.model_dump())

    @app.post("/api/v1/person-links/unlink", response_model=out.PersonUntied)
    def person_link_remove(request: Request, body: m.PersonLinkRemove) -> dict:
        return apply(request, "person.unlink", body.model_dump())

    # Install concrete writes before the /{verb} routes.
    install_deliverable_routes(app, work.deliverables, apply)
    install_todo_routes(app, work.todos, apply)
    install_blocker_routes(app, db, mutate, apply)
    install_dispatch_routes(app, db, mutate, proposals)

    @app.post("/api/v1/roadmaps/{identity}/{verb}", response_model=out.SavedRoadmap)
    def roadmap_archive(identity: str, verb: str, request: Request, body: m.Expected) -> dict:
        if verb not in {"archive", "recover"}:
            raise AppError(404, "not_found", "Unknown roadmap command")
        return apply(request, "roadmap." + verb, {"id": identity, **body.model_dump()})

    @app.post("/api/v1/proposals/{identity}/{verb}", response_model=out.ProposalListed)
    def proposal_transition(identity: str, verb: str, request: Request, body: m.ProposalTransition) -> dict:
        if verb not in {"submit", "withdraw", "reopen", "approve", "reject"}:
            raise AppError(404, "not_found", "Unknown proposal command")
        p = body.model_dump()
        if p["reason"].strip() and verb in {"submit", "withdraw", "approve"}:
            raise AppError(422, "validation", "Only returning a proposal to draft or rejecting it takes a reason",
                           {"reason": "Only reopen and reject take a reason"})

        def transition(c: sqlite3.Connection, actor: dict) -> dict:
            if actor["kind"] == "agent":
                # Middleware authentication precedes the write lock, and with approval off a submit
                # applies the proposal, so a revoke that wins that race must stop it here.
                communication_actor(c, actor)
            return proposals.transition(identity, verb, p, actor, conn=c)
        return mutate(request, p, transition, required_key=verb == "approve", replay=proposal_replay)

    # Install lease routes before coordination routes so /repositories/{identity}/base-lock precedes /{verb}.
    install_lease_routes(app, db, leases)
    install_coordination_routes(app, db, mutate)
    install_dependency_routes(app, db, mutate)
    install_ticket_routes(app, db, mutate)
    install_diagram_routes(app, db, mutate)
    install_reminder_routes(app, db, mutate)
    install_resource_routes(app, db, mutate)
    install_discussion_routes(app, db, discussion_mutate)
    install_registration_routes(app, db, support.continue_chats)
    install_registry_routes(app, db, transcripts)
    install_live_routes(app, db, transcripts, antigravity_brain_root=antigravity_brain_root, check_antigravity=check_antigravity)
    install_push_routes(app, db, mutate)
    dist = Path(__file__).resolve().parents[2] / "frontend" / "dist"
    if (dist / "assets").is_dir():
        app.mount("/assets", StaticFiles(directory=dist / "assets", follow_symlink=False), name="assets")

    @app.get("/")
    def frontend() -> Response:
        if not (dist / "index.html").is_file():
            return Response("Worklog UI is not built. Run scripts/Setup.ps1 first.", status_code=503, media_type="text/plain")
        return FileResponse(dist / "index.html")

    return app
