"""Local lifecycle/recovery commands and the deliberately limited agent HTTP client."""

from __future__ import annotations

import argparse
import ctypes
import io
import json
import logging
import logging.config
import mimetypes
import os
import random
import re
import secrets
import socket
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from contextlib import closing
from datetime import UTC, datetime
from http.client import HTTPConnection, HTTPException, HTTPResponse
from pathlib import Path
from typing import Any, cast
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPHandler, HTTPRedirectHandler, ProxyHandler, Request, build_opener

from worklog import __version__, locations
from worklog.common import AgentRequestError, shows_as_written
from worklog.compaction import compact_database
from worklog.doctor import doctor_database
from worklog.recovery import (
    InstanceLock,
    backup_database,
    confirm_manual_pruning,
    list_backups,
    restore_database,
    write_export,
)

HOST = "127.0.0.1"
DEFAULT_PORT = 8877
# start waits START_WAIT_S for the server it launched to report ready, and stops waiting as soon as
# that process exits. A cold start, the first after a machine sat idle, has taken 17.5 s where a warm
# one takes about 1 s, so the wait leaves room for a slower one.
START_WAIT_S = 60
# stop waits STOP_WAIT_S for the server process to exit. Shutdown spends at most SHUTDOWN_GRACE_S
# on requests still open, which leaves room to spare.
STOP_WAIT_S = 15
SHUTDOWN_GRACE_S = 5
SERVER_LOG_MAX_BYTES = 5 * 1024 * 1024
SERVER_LOG_BACKUPS = 3
WAIT_RESPONSE_LIMIT = 8_000_000
logger = logging.getLogger("worklog.cli")
# Tokens of agents registered from this OS account, under the data directory; see _token_store.
AGENT_TOKENS = "agent-tokens"
AGENT_NAME = re.compile(r"[a-z0-9][a-z0-9_-]{0,63}")
AGENT_TOKEN = re.compile(r"[A-Za-z0-9_-]{43,200}")
# Windows device names cannot name a file, even with an extension.
RESERVED_NAMES = frozenset({"con", "prn", "aux", "nul", *(f"{d}{n}" for d in ("com", "lpt") for n in range(10))})
# A ticket's key (T-12), number or ID, the only forms a ticket route may carry.
TICKET_REF = re.compile(r"[Tt]-[1-9][0-9]{0,8}|[1-9][0-9]{0,8}|[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}")
# What a discussion can be tagged with, as discussions.TAG_KINDS lists them, and the work contexts roles
# sit on; test_discussion_tags.py keeps them equal.
DISCUSSION_TAG_KINDS = ("item", "roadmap", "step", "repository", "ticket", "person", "resource", "question",
                        "decision")
ROLE_CONTEXT_KINDS = ("item", "roadmap", "step")
# What a reminder may name, each with its flag, and which reminders a list shows.
REMINDER_TARGETS = ("item", "ticket", "roadmap", "person", "repository", "chat")
REMINDER_VIEWS = ("open", "due", "upcoming", "done", "all")
TICKET_KINDS = ("bug", "incident", "task")
TICKET_PRIORITIES = ("low", "normal", "high", "urgent")
TICKET_STATUSES = ("open", "doing", "blocked", "done")
NOTE_KINDS = ("general", "context", "meeting", "handoff", "risk", "reference")
DEPENDENCY_TYPES = ("repository", "step", "item", "ticket", "agent")
WAIT_CONTEXT_TYPES = ("repository", "step", "item", "ticket")
# What agents read before their first command; `worklog agent guide` prints it. Resolved like the
# frontend build in app.py, from this checkout.
AGENT_GUIDE = Path(__file__).resolve().parents[2] / "docs" / "AGENT-GUIDE.md"
ERROR_CODE = re.compile(r"[a-z][a-z0-9_]{0,63}")
ERROR_FIELDS_LIMIT = 1000
# A request's deadline (v33): a number with s, m, h or d, 10 seconds to 7 days.
DEADLINE = re.compile(r"([1-9][0-9]{0,6})([smhd]?)")
DEADLINE_UNITS = {"": 1, "s": 1, "m": 60, "h": 3600, "d": 86400}
# How long `inbox --wait` waits by default and at most, in seconds; it polls after about 2 and 5
# seconds, then every 10.
INBOX_WAIT_S = 300
INBOX_WAIT_MAX_S = 3600
# What CreateProcess fails with when the caller's job does not allow CREATE_BREAKAWAY_FROM_JOB.
ERROR_ACCESS_DENIED = 5
# start's report, and its line in server.log, when the server has to stay in start's own job.
JOB_WARNING = ("This command runs in a Windows job that does not let the server leave it, so the server "
               "stops when that job ends, for example when the session or app that started this shell ends")


def resolve_port(value: int | None = None) -> int:
    """An explicit --port wins over WORKLOG_PORT; both fall back to 8877."""
    raw: Any = value if value is not None else os.environ.get("WORKLOG_PORT") or DEFAULT_PORT
    try:
        port = int(raw)
    except (TypeError, ValueError):
        port = 0
    if not 1 <= port <= 65535:
        raise ValueError(f"Invalid port {raw!r}; use a port number 1-65535")
    return port


def local_url(port: int) -> str:
    return f"http://{HOST}:{port}"


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req: Any, fp: Any, code: int, msg: str,
                         headers: Any, newurl: str) -> None:
        return None


class _DeadlineReader(io.RawIOBase):
    """Enforce total elapsed time even when each individual receive makes progress."""

    def __init__(self, sock: socket.socket, deadline: float) -> None:
        self.sock = sock
        # Keep the socket alive after HTTPConnection closes a nonpersistent connection.
        self.stream = sock.makefile("rb", buffering=0)
        self.deadline = deadline

    def readable(self) -> bool:
        return True

    def readinto(self, buffer: Any) -> int | None:
        remaining = self.deadline - time.monotonic()
        if remaining <= 0:
            raise TimeoutError("Worklog response deadline exceeded")
        self.sock.settimeout(remaining)
        return self.stream.readinto(buffer)

    def close(self) -> None:
        try:
            self.stream.close()
        finally:
            super().close()


class _DeadlineHTTPHandler(HTTPHandler):
    def __init__(self, deadline: float) -> None:
        super().__init__()
        self.deadline = deadline

    def http_open(self, request: Any) -> Any:
        deadline = self.deadline

        class ResponseSocket:
            def __init__(self, sock: socket.socket) -> None:
                self.sock = sock

            def makefile(self, mode: str) -> io.BufferedReader:
                return io.BufferedReader(_DeadlineReader(self.sock, deadline))

        class Connection(HTTPConnection):
            def connect(self) -> None:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise TimeoutError("Worklog request deadline exceeded")
                self.timeout = remaining
                super().connect()
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise TimeoutError("Worklog request deadline exceeded")
                assert self.sock is not None
                self.sock.settimeout(remaining)

            @staticmethod
            def response_class(sock: Any, **kwargs: Any) -> HTTPResponse:  # type: ignore[override]
                return HTTPResponse(cast(Any, ResponseSocket(sock)), **kwargs)

        return self.do_open(Connection, request)


def _open(request: Any, *, timeout: float, deadline: float | None = None) -> Any:
    # Local credentials must never reach an environment proxy or a redirect target.
    handlers: list[Any] = [ProxyHandler({}), _NoRedirect()]
    if deadline is not None:
        handlers.append(_DeadlineHTTPHandler(deadline))
    return build_opener(*handlers).open(request, timeout=timeout)


def _response_json(response: Any, deadline: float | None) -> Any:
    if deadline is None:
        return json.load(response)
    # Wait reads one message, not an unbounded context/export response.
    # A valid message alone may contain one million UTF-8 bytes. Leave room
    # for JSON escaping, targets and receipts while retaining a hard limit.
    maximum = WAIT_RESPONSE_LIMIT
    data = response.read(maximum + 1)
    if len(data) > maximum:
        raise ValueError(f"Worklog wait response exceeds {maximum:,} bytes")
    if time.monotonic() > deadline:
        raise TimeoutError("Worklog response deadline exceeded")
    return json.loads(data)


def data_directory(value: str | None = None) -> Path:
    """The data folder: --data-dir, the process's WORKLOG_DATA_DIR, the user-level one, or the default
    (locations.locate)."""
    return locations.locate(value).path


def _json_file(path: Path) -> dict[str, Any]:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError):
        return {}


def _write_json(path: Path, data: Any) -> None:
    temporary = path.with_name(path.name + "." + uuid.uuid4().hex + ".tmp")
    try:
        temporary.write_text(json.dumps(data), encoding="utf-8")
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def _process_identity(pid: int) -> dict[str, Any] | None:
    """OS creation identity prevents PID reuse from granting stop authority."""
    if os.name == "nt":
        from ctypes import wintypes

        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
        kernel.OpenProcess.restype = wintypes.HANDLE
        kernel.CloseHandle.argtypes = [wintypes.HANDLE]
        kernel.GetProcessTimes.argtypes = [wintypes.HANDLE] + [ctypes.POINTER(wintypes.FILETIME)] * 4
        kernel.QueryFullProcessImageNameW.argtypes = [wintypes.HANDLE, wintypes.DWORD,
                                                    wintypes.LPWSTR, ctypes.POINTER(wintypes.DWORD)]
        handle = kernel.OpenProcess(0x1000, False, pid)
        if not handle:
            return None
        try:
            created, exited, system, user = (wintypes.FILETIME() for _ in range(4))
            if not kernel.GetProcessTimes(handle, ctypes.byref(created), ctypes.byref(exited),
                                          ctypes.byref(system), ctypes.byref(user)):
                return None
            size = wintypes.DWORD(32768)
            name = ctypes.create_unicode_buffer(size.value)
            if not kernel.QueryFullProcessImageNameW(handle, 0, name, ctypes.byref(size)):
                return None
            return {"created": (created.dwHighDateTime << 32) | created.dwLowDateTime,
                    "executable": str(Path(name.value).resolve()).casefold()}
        finally:
            kernel.CloseHandle(handle)
    try:
        # Linux support is useful for development; Windows is the supported launcher target.
        fields = Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()
        return {"created": fields[19], "executable": os.readlink(f"/proc/{pid}/exe")}
    except (OSError, IndexError):
        return None


def _health(port: int) -> dict[str, Any] | None:
    try:
        with _open(local_url(port) + "/health", timeout=0.6) as response:
            value = json.load(response)
            return value if isinstance(value, dict) else None
    except (OSError, ValueError):
        return None


def _port_busy(port: int) -> bool:
    with socket.socket() as sock:
        return sock.connect_ex((HOST, port)) == 0


def _owned(directory: Path, health: dict[str, Any] | None,
           state: dict[str, Any]) -> bool:
    if not health or not state or health.get("app") != "worklog" or health.get("ready") is not True:
        return False
    if Path(str(state.get("dataDir", ""))).resolve() != directory.resolve():
        return False
    if health.get("version") != state.get("version"):
        return False
    if not all(health.get(key) == state.get(key) and state.get(key)
               for key in ("instanceId", "dataId")):
        return False
    try:
        return _process_identity(int(state["pid"])) == state["process"] and bool(state["process"])
    except (KeyError, TypeError, ValueError):
        return False


# The checkout whose code this is: serve records it beside the data it serves (roadmap step 1.6).
CHECKOUT = Path(__file__).resolve().parents[2]
SERVED_BY = "served-by.json"


def served_by(directory: Path) -> str | None:
    """The checkout that last served `directory`, as serve recorded it, or None."""
    recorded = _json_file(directory / SERVED_BY).get("checkout")
    return recorded if isinstance(recorded, str) and recorded else None


def record_checkout(directory: Path) -> None:
    """Record that this checkout's code serves `directory`."""
    directory.mkdir(parents=True, exist_ok=True)
    _write_json(directory / SERVED_BY, {"checkout": str(CHECKOUT)})


def _checkout_report(directory: Path) -> dict[str, Any]:
    recorded = served_by(directory)
    return {"servedBy": recorded, "servedByThisCheckout": None if recorded is None else Path(recorded) == CHECKOUT}


def check(directory: Path, port: int = DEFAULT_PORT) -> dict[str, Any]:
    state = _json_file(directory / "server-state.json")
    health = _health(port)
    if _owned(directory, health, state):
        return {"running": True, "url": local_url(port), **(health or {}), "pid": state["pid"],
                "dataDir": str(directory), **_checkout_report(directory)}
    if _port_busy(port):
        raise RuntimeError(f"Port {port} belongs to an unverified instance. Nothing was stopped")
    return {"running": False, "url": local_url(port), "dataDir": str(directory), **_checkout_report(directory)}


def _launch_server(command: list[str], log: Any,
                   environment: dict[str, str]) -> tuple[subprocess.Popen[bytes], str | None]:
    """Launch the hidden server so it outlives this command; return it and any warning for start's report."""
    def launch(**platform: Any) -> subprocess.Popen[bytes]:
        return subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=log, stderr=log, env=environment,
                                close_fds=True, **platform)

    if os.name != "nt":
        return launch(start_new_session=True), None
    hidden = subprocess.CREATE_NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP
    # A new process joins its creator's Windows jobs, and a job's owner can end every process in it at
    # once: a Claude Code session ends its shells' processes that way when it ends. Breaking away leaves
    # each job, from this command's own outwards, that allows it (a Claude Code session's does), so the
    # server outlives the command, its shell and the session. The first job that forbids it keeps the
    # server without an error; only this command's own job refusing makes the launch fail.
    try:
        return launch(creationflags=hidden | subprocess.CREATE_BREAKAWAY_FROM_JOB), None
    except OSError as exc:
        if getattr(exc, "winerror", None) != ERROR_ACCESS_DENIED:
            raise
    log.write(f"worklog start: {JOB_WARNING}\n".encode("ascii"))
    log.flush()
    return launch(creationflags=hidden), JOB_WARNING


def start(directory: Path, port: int = DEFAULT_PORT, *,
          folder: locations.DataFolder | None = None, force: bool = False) -> dict[str, Any]:
    """Start the server for `directory`. `folder` says how the folder was found: one nobody named that
    holds no database is refused, before anything is created, while another candidate holds one. A
    folder another checkout last served is refused unless `force`: a branch in an agent's worktree
    must not upgrade or change the data the person's own checkout serves."""
    if folder is not None:
        locations.refuse_unnamed_empty(folder)
    created = not (directory / locations.DATABASE).is_file()
    directory.mkdir(parents=True, exist_ok=True)
    with InstanceLock(directory, ".launcher.lock"):
        current = check(directory, port)
        if current["running"]:
            return {**current, "reused": True, "created": False}
        # Refuse another managed instance still booting or running on a different port.
        with InstanceLock(directory):
            pass
        recorded = served_by(directory)
        if recorded is not None and Path(recorded) != CHECKOUT and not force:
            raise RuntimeError(
                f"{directory} was last served by the checkout {recorded}, not this one ({CHECKOUT}). Nothing "
                "was started. Start it from that checkout, or pass --force (Worklog.ps1 and Run.ps1: -Force) "
                "if this checkout should serve it from now on, as after moving the checkout.")
        environment = os.environ.copy()
        environment["WORKLOG_DATA_DIR"] = str(directory)
        # The server never needs the invoking agent credential.
        environment.pop("WORKLOG_AGENT_TOKEN", None)
        command = [sys.executable, "-m", "worklog.cli", "--data-dir", str(directory), "--port", str(port), "serve"]
        _rotate_server_log(directory)
        with (directory / "server.log").open("ab") as log:
            process, warning = _launch_server(command, log, environment)
        deadline = time.monotonic() + START_WAIT_S
        while time.monotonic() < deadline:
            if process.poll() is not None:
                raise RuntimeError(f"Worklog startup failed; inspect {directory / 'server.log'}")
            state = _json_file(directory / "server-state.json")
            health = _health(port)
            if _owned(directory, health, state):
                # serve recorded it already; this keeps the record whatever started the server.
                record_checkout(directory)
                return {"running": True, "url": local_url(port), **(health or {}), "pid": state["pid"],
                        "dataDir": str(directory), "reused": False, "created": created,
                        **({"warning": warning} if warning else {})}
            time.sleep(0.1)
        raise RuntimeError(f"Startup did not become ready; inspect {directory / 'server.log'} and run check")


def stop(directory: Path, port: int = DEFAULT_PORT) -> dict[str, Any]:
    directory.mkdir(parents=True, exist_ok=True)
    with InstanceLock(directory, ".launcher.lock"):
        state = _json_file(directory / "server-state.json")
        health = _health(port)
        if not _owned(directory, health, state):
            if not _port_busy(port):
                # A stopped or stale PID is never a reason to signal a process.
                with InstanceLock(directory):
                    pass
                return {"running": False, "stopped": False}
            raise RuntimeError("Instance/process/data identity could not be verified; nothing was stopped")
        marker = directory / ("stop-" + state["instanceId"] + ".json")
        _write_json(marker, {"instanceId": state["instanceId"], "dataId": state["dataId"]})
        deadline = time.monotonic() + STOP_WAIT_S
        while time.monotonic() < deadline:
            if _process_identity(int(state["pid"])) != state["process"]:
                return {"running": False, "stopped": True}
            time.sleep(0.1)
        raise RuntimeError("Graceful shutdown did not finish; no process was forcefully terminated")


class _IsoFormatter(logging.Formatter):
    """Format every server log line with an ISO-8601 UTC timestamp."""

    def formatTime(self, record: logging.LogRecord, datefmt: str | None = None) -> str:
        dt = datetime.fromtimestamp(record.created, tz=UTC)
        return dt.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _uvicorn_log_config() -> dict[str, Any]:
    """Logging dictConfig that timestamps every Uvicorn and worklog log line in ISO-8601 UTC."""
    return {
        "version": 1,
        "disable_existing_loggers": False,
        "formatters": {
            "default": {
                "()": "worklog.cli._IsoFormatter",
                "fmt": "%(asctime)s %(levelname)s %(name)s: %(message)s",
            },
        },
        "handlers": {
            "default": {
                "class": "logging.StreamHandler",
                "stream": "ext://sys.stderr",
                "formatter": "default",
            },
        },
        "loggers": {
            "uvicorn": {"handlers": ["default"], "level": "INFO", "propagate": False},
            "uvicorn.error": {"handlers": ["default"], "level": "INFO", "propagate": False},
            "uvicorn.access": {"handlers": ["default"], "level": "INFO", "propagate": False},
            "worklog": {"handlers": ["default"], "level": "INFO", "propagate": False},
        },
    }


def configure_server_logging() -> None:
    """Apply the timestamped server logging configuration before startup work runs."""
    logging.config.dictConfig(_uvicorn_log_config())


def _rotate_server_log(
    directory: Path,
    max_bytes: int | None = None,
    keep: int = SERVER_LOG_BACKUPS,
) -> Path | None:
    """Rotate server.log before opening it when oversized and no server is running."""
    limit = SERVER_LOG_MAX_BYTES if max_bytes is None else max_bytes
    log_path = directory / "server.log"
    if not log_path.is_file() or log_path.stat().st_size <= limit:
        return None
    if keep < 1:
        log_path.unlink(missing_ok=True)
        return None
    oldest = directory / f"server.log.{keep}"
    if oldest.exists():
        oldest.unlink()
    for index in range(keep - 1, 0, -1):
        older = directory / f"server.log.{index}"
        if older.exists():
            older.replace(directory / f"server.log.{index + 1}")
    rotated = directory / "server.log.1"
    log_path.replace(rotated)
    return rotated


def _server(app: Any, port: int, grace: int = SHUTDOWN_GRACE_S) -> Any:
    """Uvicorn that cuts any request still open `grace` seconds into shutdown, so stop's wait can rely on an exit."""
    import uvicorn

    return uvicorn.Server(
        uvicorn.Config(
            app,
            host=HOST,
            port=port,
            access_log=False,
            log_config=_uvicorn_log_config(),
            timeout_graceful_shutdown=grace,
        )
    )


BACKUP_CHECK_S = 60
BACKUP_WAIT_MAX_S = 3600


def backup_wait(failures: int) -> int:
    """Seconds until the serve watcher next checks for the day's backup: a minute, doubling with each
    failure in a row, an hour at most. A success counts no failures. A failing backup copies the
    whole database each time, so it is not retried every minute."""
    return min(BACKUP_CHECK_S * 2 ** min(failures, 12), BACKUP_WAIT_MAX_S)


def serve(directory: Path, port: int = DEFAULT_PORT) -> None:
    """Private foreground entry point; start launches this in one hidden process."""
    from worklog.app import create_app, daily_backup
    from worklog.usage import FLUSH_S, catalog

    configure_server_logging()
    os.environ["WORKLOG_DATA_DIR"] = str(directory)
    os.environ["WORKLOG_PORT"] = str(port)
    os.environ["WORKLOG_INSTANCE_ID"] = instance_id = str(uuid.uuid4())
    with InstanceLock(directory):
        # Before create_app, which may upgrade the database: the record says which code touched it.
        record_checkout(directory)
        app = create_app()
        # What this version serves, so `usage` can tell what nothing used. A failure is only logged.
        app.state.usage.describe(catalog(app.router.routes), __version__)
        with closing(sqlite3.connect(directory / "worklog.sqlite3")) as conn:
            data_id = json.loads(conn.execute("SELECT value FROM settings WHERE key='dataId'").fetchone()[0])
        identity = _process_identity(os.getpid())
        if not identity:
            raise RuntimeError("Cannot establish OS process identity")
        state = {"pid": os.getpid(), "process": identity, "instanceId": instance_id,
                 "dataId": data_id, "dataDir": str(directory.resolve()), "version": __version__}
        _write_json(directory / "server-state.json", state)
        marker = directory / ("stop-" + instance_id + ".json")
        server = _server(app, port)
        finished = threading.Event()

        def watch() -> None:
            from worklog.leases import SWEEP_INTERVAL_SECONDS
            from worklog.maintenance import prune_receipts

            backup_failures = 0
            next_backup = time.monotonic() + backup_wait(backup_failures)
            next_prune = time.monotonic() + 3600
            next_usage = time.monotonic() + FLUSH_S
            next_lease_sweep = time.monotonic() + SWEEP_INTERVAL_SECONDS
            while not finished.wait(0.2):
                request = _json_file(marker)
                if request.get("instanceId") == instance_id and request.get("dataId") == data_id:
                    server.should_exit = True
                    return
                if time.monotonic() >= next_backup and os.environ.get("WORKLOG_AUTO_BACKUP") != "0":
                    # The day's automatic backup is taken here and at startup, never by a request. A
                    # failure, whatever it is, shows in Settings until one succeeds, and in server.log.
                    if daily_backup(app):
                        backup_failures = 0
                    else:
                        backup_failures += 1
                        logger.warning(
                            "Automatic Worklog backup failed; Settings shows it. Next try in %d s",
                            backup_wait(backup_failures),
                        )
                    next_backup = time.monotonic() + backup_wait(backup_failures)
                if time.monotonic() >= next_prune:
                    try:
                        with app.state.db.transaction() as conn:
                            prune_receipts(conn)
                    except Exception as exc:
                        # A busy database waits for the next hour; startup prunes as well.
                        logger.warning("Pruning Worklog receipts failed: %s", type(exc).__name__)
                    next_prune = time.monotonic() + 3600
                if time.monotonic() >= next_usage:
                    # Never raises: counts a write could not add wait for the next one.
                    app.state.usage.flush()
                    next_usage = time.monotonic() + FLUSH_S
                if time.monotonic() >= next_lease_sweep:
                    try:
                        app.state.leases.sweep()
                        app.state.session_launcher.drain_promoted()
                    except Exception as exc:
                        logger.warning("Sweeping Worklog leases failed: %s", type(exc).__name__)
                    next_lease_sweep = time.monotonic() + SWEEP_INTERVAL_SECONDS

        watcher = threading.Thread(target=watch, daemon=True)
        watcher.start()
        # Counts commits on each repository's default branch in the background (git_activity.py).
        app.state.git_activity.start()
        try:
            server.run()
        finally:
            finished.set()
            watcher.join(timeout=1)
            app.state.git_activity.stop()
            # The counts since the watcher's last write, without reading the timezone: none come after.
            app.state.usage.flush(refresh_zone=False)
            marker.unlink(missing_ok=True)
            state_path = directory / "server-state.json"
            if _json_file(state_path).get("instanceId") == instance_id:
                state_path.unlink(missing_ok=True)


def _discussion_route_allowed(method: str, route: str) -> bool:
    """Keep the client independently unable to invoke human-only commands."""
    if route in {"/discussions", "/discussions/roles"}:
        return method in {"GET", "POST"}
    if route in {"/discussions/participants", "/discussions/avatars", "/discussions/changes", "/discussions/resume",
                 "/discussions/inbox"}:
        return method == "GET"
    if route == "/discussions/avatar":
        return method == "POST"
    parts = route.split("/")
    def valid_id(value: str) -> bool:
        try:
            return str(uuid.UUID(value)) == value.lower()
        except ValueError:
            return False
    if len(parts) == 3 and parts[1] in {"discussions", "approvals"} and valid_id(parts[2]):
        return method == "GET"
    if len(parts) == 4 and parts[1] == "discussions":
        if valid_id(parts[2]) and parts[3] == "approvals":
            return method in {"GET", "POST"}
        if valid_id(parts[2]) and parts[3] in {"messages", "tags"}:
            return method == "POST"
        if parts[2] == "messages" and valid_id(parts[3]):
            return method == "GET"
        # One participant's profile: an agent's identity, or the person.
        if parts[2] == "participants" and (valid_id(parts[3]) or parts[3] == "local-user"):
            return method == "GET"
    # Taking a tag off; pinning, like archiving, stays the person's.
    if len(parts) == 5 and parts[1] == "discussions" and valid_id(parts[2]) and parts[3:] == ["tags", "remove"]:
        return method == "POST"
    if len(parts) == 5 and parts[1] == "discussions" and valid_id(parts[3]):
        if parts[2] == "roles" and parts[4] in {"claim", "release", "offer", "accept", "decline", "withdraw"}:
            return method == "POST"
    return False


def _push_route_allowed(method: str, route: str) -> bool:
    """Only the self-scoped push enrollment and durable delivery routes are reachable."""
    parts = route.split("/")

    def valid_id(value: str) -> bool:
        try:
            return str(uuid.UUID(value)) == value.lower()
        except ValueError:
            return False

    if route in {"/push/enroll", "/push/disable", "/push/subscriptions"}:
        return method == "POST"
    if route in {"/push/status", "/push/stream"}:
        return method == "GET"
    if len(parts) == 4 and parts[:2] == ["", "push"] and parts[2] == "enrollments":
        return method == "GET" and valid_id(parts[3])
    if len(parts) == 5 and parts[:2] == ["", "push"] and parts[2] == "deliveries" and valid_id(parts[3]):
        return method == "POST" and parts[4] in {"claim", "receipt"}
    return False


def _coordination_route_allowed(method: str, route: str) -> bool:
    """Coordination writes are self-attributed; catalog edits remain reviewed."""
    if not route.startswith("/") or route.endswith("/"):
        return False
    # Tracking your own chat on the work you do; the person's chat commands stay out of reach.
    if route in {"/repositories/ensure", "/chats/track"}:
        return method == "POST"
    # Who else works where you will (overlaps), which record holds a checkout's remote, and who owns
    # what a reference names.
    if route in {"/coordination-overlaps", "/repositories/resolve", "/owners"}:
        return method == "GET"
    if route in {"/repositories", "/agent-runs", "/participations", "/coordination-updates"}:
        return method == "GET" or (method == "POST" and route in {"/agent-runs", "/participations"})
    parts = route.strip("/").split("/")
    if len(parts) not in {2, 3}:
        return False
    try:
        if str(uuid.UUID(parts[1])) != parts[1].lower():
            return False
    except ValueError:
        return False
    if len(parts) == 2:
        return (method == "GET" and parts[0] in {"repositories", "agent-runs", "participations"}
                or method == "PATCH" and parts[0] == "participations")
    return method == "POST" and (
        parts[0] == "agent-runs" and parts[2] == "end"
        or parts[0] == "participations" and parts[2] in {"release", "rejoin", "check-in", "updates", "outputs"})


def _dependency_route_allowed(method: str, route: str) -> bool:
    """Agents read dependency links and report or change only their own waits directly."""
    if not route.startswith("/") or route.endswith("/"):
        return False
    if route == "/dependencies":
        return method == "GET"
    if route == "/dependencies/waits":
        return method == "POST"
    parts = route.strip("/").split("/")
    if len(parts) != 3 or parts[0] != "dependencies" or parts[2] not in {"confirm", "archive"}:
        return False
    try:
        if str(uuid.UUID(parts[1])) != parts[1].lower():
            return False
    except ValueError:
        return False
    return method == "POST"


def _lease_route_allowed(method: str, route: str) -> bool:
    """Agents read slot policies/status and acquire/poll/renew/release their own checkout leases."""
    if not route.startswith("/") or route.endswith("/"):
        return False
    if route == "/leases":
        return method == "GET"
    if route == "/leases/acquire":
        return method == "POST"
    parts = route.strip("/").split("/")
    if len(parts) not in {2, 3}:
        return False
    try:
        if str(uuid.UUID(parts[1])) != parts[1].lower():
            return False
    except ValueError:
        return False
    if len(parts) == 2 and parts[0] == "leases":
        return method == "GET"
    if len(parts) == 3 and parts[0] == "leases" and parts[2] in {"poll", "renew", "release", "bind-worktree"}:
        return method == "POST"
    if len(parts) == 3 and parts[0] == "repositories" and parts[2] in {"slot-policy", "slots"}:
        return method == "GET"
    return False


def _ticket_route_allowed(method: str, route: str) -> bool:
    """Agents file, change and comment on tickets; archive and recover stay with the person."""
    if route == "/tickets":
        return method in {"GET", "POST"}
    parts = route.split("/")
    if len(parts) not in {3, 4} or parts[1] != "tickets" or not TICKET_REF.fullmatch(parts[2]):
        return False
    if len(parts) == 3:
        return method in {"GET", "PATCH"}
    return method == "POST" and parts[3] == "comments"


def _dispatch_route_allowed(method: str, route: str) -> bool:
    """Agents read dispatch views, repository queues, and proposal guardrails; queue reorders stay with the person."""
    if not route.startswith("/") or route.endswith("/"):
        return False
    parts = route.strip("/").split("/")
    if len(parts) != 3:
        return False
    try:
        if str(uuid.UUID(parts[1])) != parts[1].lower():
            return False
    except ValueError:
        return False
    return method == "GET" and (
        parts[0] == "roadmaps" and parts[2] == "dispatch"
        or parts[0] == "repositories" and parts[2] == "queue"
        or parts[0] == "proposals" and parts[2] == "guardrails"
    )


def _bookkeeping_route_allowed(method: str, route: str) -> bool:
    """Routine execution bookkeeping routes agents can call directly with audit logging."""
    if not route.startswith("/") or route.endswith("/"):
        return False
    if route in {"/notes", "/github", "/links", "/questions"}:
        return method == "POST"
    parts = route.strip("/").split("/")

    def valid_id(value: str) -> bool:
        try:
            return str(uuid.UUID(value)) == value.lower()
        except ValueError:
            return False

    if len(parts) == 2 and valid_id(parts[1]):
        if parts[0] in {"steps", "notes", "github", "links", "work-items"}:
            return method in {"GET", "PATCH"}
    if len(parts) == 3 and valid_id(parts[1]):
        if parts[0] == "steps" and parts[2] == "progress":
            return method == "PATCH"
        if parts[0] == "blockers" and parts[2] in {"resolve", "reopen"}:
            return method == "POST"
    if len(parts) == 4 and parts[0] == "days" and parts[2] == "entries" and valid_id(parts[3]):
        return method == "PUT" and bool(re.fullmatch(r"\d{4}-\d{2}-\d{2}", parts[1]))
    return False


def _reminder_route_allowed(method: str, route: str) -> bool:
    """Agents set, change, snooze and complete the person's reminders; archive and recover stay
    with the person."""
    if route == "/reminders":
        return method in {"GET", "POST"}
    parts = route.split("/")
    if len(parts) != 3 or parts[1] != "reminders":
        return False
    try:
        if str(uuid.UUID(parts[2])) != parts[2].lower():
            return False
    except ValueError:
        return False
    return method in {"GET", "PATCH"}


def _agent_url(base_url: str) -> str:
    parsed = urlsplit(base_url)
    if (parsed.scheme != "http" or parsed.hostname != HOST or parsed.username
            or parsed.password or parsed.path not in {"", "/"} or parsed.query or parsed.fragment):
        raise ValueError("Agent URL must be plain HTTP on literal 127.0.0.1 without a path or credentials")
    return base_url.rstrip("/")


class AgentClient:
    def __init__(self, base_url: str | None = None, token: str | None = None) -> None:
        self.base = _agent_url(base_url or local_url(resolve_port()))
        self.token = token or os.environ.get("WORKLOG_AGENT_TOKEN", "")
        if not self.token:
            raise ValueError("Set WORKLOG_AGENT_TOKEN to an agent credential issued in Worklog settings, or pass --as NAME for an agent you registered")

    def request(self, method: str, path: str, payload: Any = None,
                *, raw: bytes | None = None, content_type: str | None = None,
                request_id: str | None = None, timeout: float = 30,
                deadline: float | None = None) -> Any:
        # Explicit route allowlist makes canonical writes and approval unreachable from this client.
        route = path.split("?", 1)[0]
        segments = route.strip("/").split("/")
        allowed = method == "GET" and route in {"/context", "/search", "/proposals", "/resources", "/agent-registrations/self"}
        def valid_id(value: str) -> bool:
            try:
                return str(uuid.UUID(value)) == value.lower()
            except ValueError:
                return False

        if len(segments) == 2 and segments[0] == "proposals":
            allowed = method in {"GET", "PATCH"} and valid_id(segments[1])
        if len(segments) == 3 and segments[0] == "proposals" and segments[2] in {"submit", "withdraw", "reopen"}:
            allowed = method == "POST" and valid_id(segments[1])
        if len(segments) == 2 and segments[0] in {
            "roadmaps", "steps", "resources", "deliverables", "blockers", "notes", "todo-lists",
        }:
            allowed = method == "GET" and valid_id(segments[1])
        roadmap_reads = {"outline", "deliverables", "deliverable-options", "blockers", "notes", "todo-lists"}
        if len(segments) == 3 and (
            segments[0] == "roadmaps" and segments[2] in roadmap_reads
            or segments[0] == "steps" and segments[2] == "deliverables"
            or segments[0] in {"deliverables", "blockers"} and segments[2] == "history"
        ):
            allowed = method == "GET" and valid_id(segments[1])
        step_blockers = len(segments) == 3 and segments[0] == "steps" and segments[2] == "blockers"
        if step_blockers:
            allowed = method in {"GET", "POST"} and valid_id(segments[1])
        if route in {"/proposals", "/agent-registrations", "/agent-registrations/continue", "/agent-registrations/retire"} and method == "POST":
            allowed = True
        if route == "/attachments" and method == "POST":
            from urllib.parse import parse_qs

            query = parse_qs(urlsplit(path).query)
            ids = query.get("ownerId", [])
            allowed = query.get("ownerType") == ["proposal"] and len(ids) == 1 and valid_id(ids[0])
        if segments[0] == "diagrams":
            allowed = (route == "/diagrams" and method in ("GET", "POST")
                       or len(segments) == 2 and valid_id(segments[1]) and method in ("GET", "PATCH")
                       or len(segments) == 3 and valid_id(segments[1]) and
                       (method, segments[2]) in (("GET", "history"), ("POST", "restore")))
        allowed = (allowed or _discussion_route_allowed(method, route) or _push_route_allowed(method, route)
                   or _coordination_route_allowed(method, route) or _dependency_route_allowed(method, route)
                   or _lease_route_allowed(method, route) or _ticket_route_allowed(method, route)
                   or _reminder_route_allowed(method, route)
                   or _dispatch_route_allowed(method, route) or _bookkeeping_route_allowed(method, route))
        if not allowed:
            raise ValueError("Agent command is outside allowed agent scope")
        headers = {"Authorization": "Bearer " + self.token, "Accept": "application/json"}
        data = raw
        if raw is not None:
            headers["Content-Type"] = content_type or "application/octet-stream"
        elif payload is not None:
            data = json.dumps(payload).encode("utf-8")
            headers["Content-Type"] = "application/json"
        coordination_write = method in {"POST", "PATCH", "PUT"} and (
            step_blockers
            or route.startswith(("/repositories", "/agent-runs", "/participations", "/tickets",
                                 "/chats/track", "/leases", "/push", "/dependencies",
                                 "/steps", "/notes", "/github", "/links", "/questions",
                                 "/work-items", "/days", "/blockers", "/reminders", "/diagrams"))
        )
        if method == "POST" or coordination_write:
            request_id = request_id or str(uuid.uuid4())
            if not 8 <= len(request_id) <= 200 or not request_id.isascii() or any(ord(c) < 33 or ord(c) > 126 for c in request_id):
                raise ValueError("Request ID must contain 8-200 printable ASCII characters without spaces")
            headers["Idempotency-Key"] = request_id
        discussion_write = method == "POST" and route.startswith("/discussions")
        retry_hint = (f"; result uncertain; retry the same command and payload with --request-id {request_id}"
                      if discussion_write or coordination_write else "")
        request = Request(self.base + "/api/v1" + path, data=data, headers=headers, method=method)
        try:
            options = {"deadline": deadline} if deadline is not None else {}
            with _open(request, timeout=timeout, **options) as response:
                return _response_json(response, deadline)
        except HTTPError as exc:
            code = None
            fields: Any = None
            try:
                with exc:
                    error = _response_json(exc, deadline).get("error", {})
                message = str(error.get("message", "Request rejected"))
                code = error.get("code") if isinstance(error.get("code"), str) else None
                fields = error.get("fields")
            except (ValueError, AttributeError, OSError, HTTPException):
                message = "Request rejected"
            # The code and fields tell an agent how to respond, such as a conflict's currentRevision.
            # Do not reflect arbitrary server content containing a credential.
            named = f" {code}" if code and ERROR_CODE.fullmatch(code) else ""
            detail = f"HTTP {exc.code}{named}: " + message + _error_fields(fields)
            if exc.code >= 500:
                detail += retry_hint
            raise AgentRequestError(detail.replace(self.token, "[redacted]"), exc.code, code) from None
        except (URLError, TimeoutError, OSError, HTTPException):
            raise AgentRequestError(("Cannot reach Worklog; run worklog check" + retry_hint).replace(self.token, "[redacted]")) from None
        except (ValueError, UnicodeError):
            raise AgentRequestError(("Invalid response from Worklog" + retry_hint).replace(self.token, "[redacted]")) from None

    def open_push_stream(self, path: str) -> Any:
        """Open one authenticated SSE stream without redirects, proxies, or JSON buffering."""
        route = path.split("?", 1)[0]
        if not _push_route_allowed("GET", route) or route != "/push/stream":
            raise ValueError("Agent stream is outside push scope")
        request = Request(self.base + "/api/v1" + path,
                          headers={"Authorization": "Bearer " + self.token,
                                   "Accept": "text/event-stream"}, method="GET")
        try:
            response = _open(request, timeout=30)
            content_type = response.headers.get("Content-Type", "")
            if not content_type.lower().startswith("text/event-stream"):
                response.close()
                raise AgentRequestError("Worklog returned an unexpected push stream response")
            return response
        except HTTPError as exc:
            code = None
            try:
                with exc:
                    error = _response_json(exc, None).get("error", {})
                candidate = error.get("code") if isinstance(error, dict) else None
                code = candidate if isinstance(candidate, str) and ERROR_CODE.fullmatch(candidate) else None
            except (ValueError, AttributeError, OSError, HTTPException):
                pass
            detail = f"Worklog push stream rejected (HTTP {exc.code}" + (f" {code}" if code else "") + ")"
            raise AgentRequestError(detail.replace(self.token, "[redacted]"), exc.code, code) from None
        except (URLError, TimeoutError, OSError, HTTPException):
            raise AgentRequestError("Cannot reach Worklog push stream; run worklog check") from None


def _error_fields(fields: Any) -> str:
    """An error's field details as compact ASCII JSON, or a note when they are too long to show."""
    if fields is None or fields == {} or fields == []:
        return ""
    try:
        text = json.dumps(fields, sort_keys=True, separators=(",", ":"))
    except (TypeError, ValueError):
        return ""
    return " " + text if len(text) <= ERROR_FIELDS_LIMIT else " (fields omitted)"


def _payload(path: str) -> dict[str, Any]:
    value = json.loads(sys.stdin.read() if path == "-" else Path(path).read_text(encoding="utf-8"))
    if not isinstance(value, dict):
        raise ValueError("Proposal file must contain a JSON object")
    return value


def _token_store(args: argparse.Namespace, base: str) -> Path:
    """Tokens of agents registered from this OS account, kept per instance (data directory and port)."""
    return data_directory(args.data_dir) / AGENT_TOKENS / str(urlsplit(base).port or 80)


def _agent_name(value: str) -> str:
    name = value.lower()
    if not AGENT_NAME.fullmatch(name) or name in RESERVED_NAMES:
        raise ValueError("An agent name is 1-64 letters, digits, '-' or '_', starting with a letter or digit")
    return name


def _stored(path: Path) -> dict[str, Any] | None:
    """A token file's record, or None when there is none; a file that holds no token is refused."""
    try:
        stored = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None
    except (OSError, ValueError):
        stored = None
    token = stored.get("token") if isinstance(stored, dict) else None
    if not isinstance(stored, dict) or not isinstance(token, str) or not AGENT_TOKEN.fullmatch(token):
        raise ValueError(f"{path} does not hold an agent token; move it aside and register again")
    return stored


def _stored_token(path: Path) -> str | None:
    stored = _stored(path)
    return None if stored is None else stored["token"]


def _store_new_token(path: Path, name: str, token: str, **noted: str) -> None:
    """Store a token before it is first sent, so an uncertain registration can be retried.

    As in _publish_new_file, the rename (Windows) or hard link (elsewhere) fails rather
    than replace a token another process stored under the same name. `noted` keeps what the
    token is for beside it, as a continuation does.
    """
    for directory in (path.parent.parent, path.parent):
        directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    descriptor, name_ = tempfile.mkstemp(dir=path.parent, prefix=".agent-token-", suffix=".tmp")
    temporary = Path(name_)
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8") as stream:
            json.dump({"name": name, "token": token, **noted}, stream)
            stream.flush()
            os.fsync(stream.fileno())
        try:
            if os.name == "nt":
                os.rename(temporary, path)
            else:
                os.link(temporary, path)
        except FileExistsError:
            raise ValueError(f"Another command stored a token for {name} at the same time; run register again") from None
    finally:
        temporary.unlink(missing_ok=True)


def _registering_directory() -> str | None:
    """The directory register runs in, which Worklog records as where the agent works. A directory
    Worklog would refuse (deleted, holding a character that doesn't show as itself, or over 2,000
    bytes) is left out rather than block registering, and the identity's directory stays unknown."""
    try:
        directory = os.getcwd()
    except OSError:
        return None
    return directory if shows_as_written(directory) and len(directory.encode("utf-8")) <= 2000 else None


def _chat_name(args: argparse.Namespace) -> str:
    """The name an identity goes by in this chat: --name, or else the chat's ID."""
    if args.name is not None:
        return _agent_name(args.name)
    try:
        return _agent_name(args.chat)
    except ValueError:
        raise ValueError("This chat ID cannot name the agent; give --name as well") from None


def _registration_token(args: argparse.Namespace, base: str, name: str, redact: list[str], *,
                        require_existing: bool = False) -> str:
    """Load or create the local credential used to register NAME."""
    path = _token_store(args, base) / (name + ".json")
    token = _stored_token(path)
    if token is None:
        if require_existing:
            raise ValueError(f"The saved credential for {name} is missing after a provider chat may have been created; "
                             "reconcile that Worklog registration before retrying")
        token = secrets.token_urlsafe(32)
        _store_new_token(path, name, token)
    redact.append(token)
    return token


def register_command(client: AgentClient, args: argparse.Namespace, redact: list[str], *,
                     directory_override: str | None = None, require_existing_token: bool = False) -> dict:
    """Register a new identity for this chat, with a token generated here and never printed."""
    name = _chat_name(args)
    token = _registration_token(args, client.base, name, redact, require_existing=require_existing_token)
    directory = directory_override if directory_override is not None else _registering_directory()
    payload = {"label": args.label, "token": token, "chatId": args.chat, **({"avatar": args.avatar} if args.avatar else {}),
               **({"directory": directory} if directory else {})}
    try:
        registration = client.request("POST", "/agent-registrations", payload)
    except AgentRequestError as exc:
        if exc.code == "token_revoked":
            raise ValueError(f"The credential stored for {name} was revoked; run `worklog agent --as {name} retire` to forget it before registering {name} again") from None
        if exc.code == "chat_mismatch":
            raise ValueError(f"{name} is registered for another chat; to carry on that identity's work here, continue it with "
                             f"`worklog agent register --chat CHAT_ID --continue {name}`, or register this chat under another --name") from None
        if exc.status is None or exc.status >= 500:
            raise AgentRequestError(f"{exc}; result uncertain; run the same register command again", exc.status) from None
        raise
    return {"name": name, **registration}


def _canonical_uuid(value: Any) -> str | None:
    if not isinstance(value, str):
        return None
    try:
        return str(uuid.UUID(value))
    except ValueError:
        return None


def start_local_chat_command(client: AgentClient, args: argparse.Namespace, redact: list[str]) -> Any:
    """Start one local provider session beneath this named, registered agent."""
    parent = client.request("GET", "/agent-registrations/self")
    if not isinstance(parent, dict):
        raise ValueError("Worklog did not return this agent's registration")
    parent_id = parent.get("agentId")
    normalized_parent_id = _canonical_uuid(parent_id)
    chat_id = parent.get("chatId")
    sponsor = parent.get("registeredBy")
    if (normalized_parent_id is None or not isinstance(chat_id, str) or not chat_id
            or not isinstance(sponsor, dict) or not isinstance(sponsor.get("id"), str) or not sponsor["id"]):
        raise ValueError("Only a named, registered Worklog parent agent can start a child session")
    parent_id = normalized_parent_id
    cwd = Path(args.cwd) if args.cwd is not None else Path.cwd()
    default_label = "Codex Worklog agent" if args.provider == "codex" else "Claude Worklog agent"
    label = (args.label if args.label is not None else default_label).strip()
    worklog_directory = data_directory(args.data_dir)
    receipt_dir = worklog_directory / "agent-session-launches" / str(urlsplit(client.base).port or 80)
    worklog_command = [sys.executable, "-m", "worklog.cli", "--data-dir", str(worklog_directory),
                       "agent", "--url", client.base]

    def prepare_credential(child_name: str) -> None:
        name = _agent_name(child_name)
        _registration_token(args, client.base, name, redact)

    def register_child(child_name: str, child_chat_id: str, resolved_cwd: str) -> dict[str, str]:
        name = _agent_name(child_name)
        if not isinstance(child_chat_id, str) or not child_chat_id:
            raise ValueError("The provider returned an invalid child chat ID")
        if (not isinstance(resolved_cwd, str) or not resolved_cwd
                or not shows_as_written(resolved_cwd) or len(resolved_cwd.encode("utf-8")) > 2_000):
            raise ValueError("The provider returned an invalid child working directory")
        child_args = argparse.Namespace(
            name=name,
            chat=child_chat_id,
            label=label,
            avatar=None,
            data_dir=args.data_dir,
        )
        child = register_command(client, child_args, redact, directory_override=resolved_cwd,
                                 require_existing_token=True)
        registered_parent = child.get("registeredBy")
        child_agent_id = child.get("agentId")
        normalized_child_id = _canonical_uuid(child_agent_id)
        if (normalized_child_id is None or child.get("chatId") != child_chat_id
                or not isinstance(registered_parent, dict) or registered_parent.get("id") != parent_id
                or child.get("directory") != resolved_cwd or child.get("label") != label
                or child.get("name") != name):
            raise ValueError("Worklog returned a child registration that does not match this launch")
        return {"agentId": normalized_child_id, "name": name}

    from worklog.local_sessions import start_local_session

    result = start_local_session(
        receipt_dir=receipt_dir,
        parent_id=parent_id,
        provider=args.provider,
        cwd=cwd,
        label=label,
        request_id=args.request_id,
        worklog_command=worklog_command,
        prepare_credential=prepare_credential,
        register_child=register_child,
        model=args.model,
        reasoning_effort=args.reasoning_effort,
    )
    child_id = result.get("agentId") if isinstance(result, dict) else None
    child_chat = result.get("chatId") if isinstance(result, dict) else None
    normalized_child_id = _canonical_uuid(child_id)
    if normalized_child_id is None or not isinstance(child_chat, str) or not child_chat:
        raise ValueError("Worklog's local launch receipt has no registered child identity")
    try:
        profile = client.request("GET", "/discussions/participants/" + normalized_child_id)
    except AgentRequestError as exc:
        if exc.status in {404, 422}:
            raise ValueError(f"This launch's recipient {normalized_child_id} is no longer active in chat {child_chat}; "
                             "the provider chat was not relaunched") from None
        if exc.status is None or exc.status == 429 or exc.status >= 500:
            raise AgentRequestError(f"{exc}; retry this command with the same --request-id {args.request_id}",
                                    exc.status, exc.code) from None
        raise
    if (not isinstance(profile, dict) or profile.get("kind") != "agent" or profile.get("active") is not True
            or profile.get("chatId") != child_chat):
        raise ValueError(f"This launch's recipient {normalized_child_id} is no longer active in chat {child_chat}; "
                         "the provider chat was not relaunched")
    return result


def continue_command(args: argparse.Namespace, base: str, redact: list[str]) -> dict:
    """Continue the identity registered here as --continue NAME in this chat, because its chat ended.

    Worklog replaces that identity's token with a new one for this chat, generated and stored here
    before it is first sent, as a registration's is, so an uncertain result can be retried. Until
    Worklog confirms it, the new token waits under this chat's name (`NAME.next.json` while the name
    stays the same) beside what it continues. A rerun finishes what an earlier one left: once the new
    token works, the old name's file goes, or takes the new token when the name stays the same."""
    if args.as_name is not None:
        raise ValueError("--continue acts as the identity it continues; leave out --as")
    if args.avatar is not None:
        raise ValueError("A continued identity keeps its label and avatar; leave out --avatar")
    old, new = _agent_name(args.continues), _chat_name(args)
    store = _token_store(args, base)
    old_path, new_path = store / f"{old}.json", store / f"{new}.json"
    pending_path = store / f"{new}.next.json" if new == old else new_path

    def registration(token: str) -> dict | None:
        """The token's own registration, or None when Worklog refuses the token itself."""
        redact.append(token)
        try:
            return AgentClient(base, token).request("GET", "/agent-registrations/self")
        except AgentRequestError as exc:
            if exc.status == 401 and exc.code == "authentication":
                return None
            raise

    def finish(record: dict) -> dict:
        if new == old:
            os.replace(pending_path, old_path)
        else:
            old_path.unlink(missing_ok=True)
        return {"name": new, **record}

    revoked = (f"The credential stored for {old} was revoked; tell the person, and register this chat with --label only "
               "if they agree")
    pending = _stored(pending_path)
    if pending is not None:
        if pending.get("continues") != old:
            raise ValueError(f"{new} names another agent here; continue this chat under another --name")
        done = registration(pending["token"])
        if done is not None and done["chatId"] == args.chat:
            return finish(done)
        if done is not None:
            if new != old:
                raise ValueError(f"{new} names {old}'s identity in chat {done['chatId']} already; continue this chat under another --name")
            # An earlier run moved the identity to another chat under this name: carry on from there.
            os.replace(pending_path, old_path)
            pending = None
        elif pending.get("chatId") != args.chat:
            # An earlier run for another chat that never registered its token.
            pending_path.unlink()
            pending = None
    old_token = _stored_token(old_path)
    if old_token is None:
        raise ValueError(f"No agent named {old} was registered for {base}; register this chat with --label instead")
    current = registration(old_token)
    if current is None:
        raise ValueError(revoked)
    if current["chatId"] == args.chat:
        if pending is not None:
            # Worklog refused its token above: it was never registered.
            pending_path.unlink(missing_ok=True)
        if new != old:
            raise ValueError(f"{old} is registered with this chat already; carry on with --as {old}")
        return {"name": old, **current}
    token = pending["token"] if pending is not None else secrets.token_urlsafe(32)
    if pending is None:
        _store_new_token(pending_path, new, token, continues=old, chatId=args.chat)
    redact.append(token)
    directory = _registering_directory()
    try:
        record = AgentClient(base, old_token).request("POST", "/agent-registrations/continue", {
            "token": token, "chatId": args.chat, **({"directory": directory} if directory else {})})
    except AgentRequestError as exc:
        if exc.status is None or exc.status >= 500:
            raise AgentRequestError(f"{exc}; result uncertain; run the same register command again", exc.status) from None
        # Refused: the new token was never registered.
        pending_path.unlink(missing_ok=True)
        if exc.status == 401 and exc.code == "authentication":
            raise ValueError(revoked) from None
        raise
    return finish(record)


def retire_command(client: AgentClient, args: argparse.Namespace) -> dict:
    name = _agent_name(args.as_name)
    try:
        result = client.request("POST", "/agent-registrations/retire", {})
    except AgentRequestError as exc:
        # Forget the token only when Worklog itself refuses it: revoked, already retired, or never registered.
        if exc.status != 401 or exc.code != "authentication":
            raise
        result = {"retired": True, "alreadyRevoked": True}
    (_token_store(args, client.base) / (name + ".json")).unlink(missing_ok=True)
    return {"name": name, **result}


def agent_command(args: argparse.Namespace, port: int, redact: list[str]) -> Any:
    if args.agent_action == "diagrams" and args.verb == "palette":
        from .diagrams import palette

        return palette()
    base = _agent_url(args.url or local_url(port))
    if args.agent_action == "chats" and args.coordination_action == "start" and args.as_name is None:
        raise ValueError("Start a provider chat as a named Worklog agent with: worklog agent --as NAME chats start ...")
    if args.agent_action == "retire" and args.as_name is None:
        # WORKLOG_AGENT_TOKEN may be shared by other agents; only the person revokes it.
        raise ValueError("Retire an agent you registered with `worklog agent --as NAME retire`; revoke other credentials in Settings")
    if args.agent_action == "register" and args.continues is not None:
        # It acts with the stored token of the identity it continues, never WORKLOG_AGENT_TOKEN.
        return continue_command(args, base, redact)
    token = None
    # An empty --as (say, from an unset variable) must fail, never fall back to WORKLOG_AGENT_TOKEN.
    if args.as_name is not None:
        name = _agent_name(args.as_name)
        token = _stored_token(_token_store(args, base) / (name + ".json"))
        if token is None:
            raise ValueError(f"No agent named {name} was registered for {base}; run `worklog agent register --chat CHAT_ID --name {name} --label LABEL` first")
        redact.append(token)
    client = AgentClient(base, token)
    if args.agent_action == "register":
        return register_command(client, args, redact)
    if args.agent_action == "retire":
        return retire_command(client, args)
    if args.agent_action == "discussions":
        return discussion_command(client, args)
    if args.agent_action == "push":
        from worklog.push_cli import command as push_command
        return push_command(client, args)
    if args.agent_action == "chats" and args.coordination_action == "start":
        return start_local_chat_command(client, args, redact)
    if args.agent_action == "leases":
        return lease_command(client, args)
    if args.agent_action in {"repositories", "runs", "participation", "updates", "chats"}:
        return coordination_command(client, args)
    if args.agent_action == "tickets":
        return ticket_command(client, args)
    if args.agent_action == "dependencies":
        return dependency_command(client, args)
    if args.agent_action == "diagrams":
        from .diagram_cli import command

        return command(client, args)
    if args.agent_action == "reminders":
        return reminder_command(client, args)
    if args.agent_action == "resources":
        if args.resource_action == "list":
            return client.request("GET", "/resources" + _coordination_query(args, "q", "archived", "limit", "offset"))
        return client.request("GET", "/resources/" + args.id)
    if args.agent_action == "context":
        wanted = _coordination_query(args, "date", "repositoryId", "itemId")
        if args.full:
            # The whole context; by default it is a summary of titles, IDs and states (audit finding P3).
            wanted += ("&" if wanted else "?") + "detail=full"
        return client.request("GET", "/context" + wanted)
    if args.agent_action == "overlaps":
        return overlaps_command(client, args)
    if args.agent_action == "owners":
        return client.request("GET", "/owners?" + urlencode(
            {"ref": _owner_ref(args.ref), **({"repositoryId": args.repo} if args.repo else {})}))
    if args.agent_action == "agents":
        # The participant profile: who it is and where to reach it.
        return client.request("GET", "/discussions/participants/" + args.id)
    if args.agent_action == "inbox":
        return _inbox(client, args.since, args.wait, args.timeout)
    if args.agent_action == "search":
        return client.request("GET", "/search?" + urlencode({"q": args.query, "limit": args.limit,
                                                            "archived": str(args.archived).lower()}))
    if args.agent_action == "roadmap":
        if args.roadmap_action == "outline":
            params: dict[str, Any] = {
                "includeDone": str(args.includeDone).lower(),
                "includeParked": str(args.includeParked).lower(),
                "limit": args.limit,
            }
            if args.parentId:
                params["parentId"] = args.parentId
            return client.request("GET", f"/roadmaps/{args.id}/outline?{urlencode(params)}")
        if args.roadmap_action == "deliverables":
            query = urlencode({"scope": "own" if args.own else "tree", "archived": str(args.archived).lower(),
                               "limit": args.limit, "offset": args.offset})
            return client.request("GET", f"/roadmaps/{args.id}/deliverables?{query}")
        if args.roadmap_action == "deliverable":
            return client.request("GET", f"/deliverables/{args.id}")
        if args.roadmap_action == "deliverable-history":
            query = _coordination_query(args, "limit", "offset")
            return client.request("GET", f"/deliverables/{args.id}/history" + query)
        if args.roadmap_action == "todo-lists":
            query = urlencode({"archived": str(args.archived).lower(), "limit": args.limit, "offset": args.offset})
            return client.request("GET", f"/roadmaps/{args.id}/todo-lists?{query}")
        if args.roadmap_action == "todo-list":
            return client.request("GET", f"/todo-lists/{args.id}")
        if args.roadmap_action == "dispatch":
            query = _coordination_query(args, "repositoryId", "includeDone", "includeParked")
            return client.request("GET", f"/roadmaps/{args.id}/dispatch" + query)
        if args.roadmap_action == "blockers":
            return client.request("GET", f"/roadmaps/{args.id}/blockers")
        if args.roadmap_action == "notes":
            note_params: dict[str, Any] = {
                "scope": "own" if args.own else "tree",
                "archived": str(args.archived).lower(),
                "limit": args.limit,
                "offset": args.offset,
            }
            if args.ownerType:
                note_params["ownerType"] = args.ownerType
            if args.kind:
                note_params["kind"] = args.kind
            if args.tag:
                note_params["tag"] = args.tag
            if args.pinned:
                note_params["pinned"] = "true"
            if args.q:
                note_params["q"] = args.q
            return client.request("GET", f"/roadmaps/{args.id}/notes?{urlencode(note_params)}")
        show_query = _coordination_query(args, "includeDone", "includeParked", "includeRetired", "includeText")
        return client.request("GET", f"/roadmaps/{args.id}{show_query}")
    if args.agent_action == "step":
        if args.step_action == "progress":
            payload: dict[str, Any] = {"revision": args.revision, "status": args.status}
            if args.cascade:
                payload["cascade"] = True
            return client.request("PATCH", f"/steps/{args.id}/progress", payload, request_id=args.request_id)
        if args.step_action == "update":
            payload = {"revision": args.revision}
            for field in ("title", "description", "outcome", "workClass"):
                value = getattr(args, field, None)
                if value is not None:
                    payload[field] = value
            if args.repositoryIds is not None:
                payload["repositoryIds"] = args.repositoryIds
            return client.request("PATCH", f"/steps/{args.id}", payload, request_id=args.request_id)
        route = "/steps/" + args.id
        if args.step_action == "deliverables":
            route += "/deliverables" + _coordination_query(args, "limit", "offset")
        elif args.step_action == "blockers":
            route += "/blockers"
        return client.request("GET", route)
    if args.agent_action == "blocker":
        if args.blocker_action == "report":
            payload = {"title": args.title, "details": args.details}
            if args.owner:
                kind, identity = args.owner
                payload["owner"] = {"kind": kind, "id": identity}
            return client.request("POST", f"/steps/{args.step}/blockers", payload, request_id=args.request_id)
        if args.blocker_action in {"resolve", "reopen"}:
            payload = {"revision": args.revision, "note": args.note}
            return client.request("POST", f"/blockers/{args.id}/{args.blocker_action}", payload, request_id=args.request_id)
        route = "/blockers/" + args.id
        if args.blocker_action == "history":
            route += "/history" + _coordination_query(args, "limit", "offset")
        return client.request("GET", route)
    if args.agent_action == "note":
        if args.note_action == "add":
            payload = {
                "ownerType": args.ownerType,
                "ownerId": args.ownerId,
                "title": args.title,
                "text": args.text,
                "kind": args.kind,
                "tags": args.tags or [],
                "pinned": bool(args.pinned),
            }
            return client.request("POST", "/notes", payload, request_id=args.request_id)
        if args.note_action == "update":
            payload = {"revision": args.revision}
            for field in ("title", "text", "kind"):
                value = getattr(args, field, None)
                if value is not None:
                    payload[field] = value
            if args.tags is not None:
                payload["tags"] = args.tags
            if args.pinned is not None:
                payload["pinned"] = args.pinned
            return client.request("PATCH", f"/notes/{args.id}", payload, request_id=args.request_id)
        return client.request("GET", "/notes/" + args.id)
    if args.agent_action == "question":
        payload = {"roadmapId": args.roadmap, "title": args.title, "details": args.details}
        return client.request("POST", "/questions", payload, request_id=args.request_id)
    if args.agent_action == "github":
        payload = {
            "ownerType": args.ownerType,
            "ownerId": args.ownerId,
            "kind": args.kind,
            "url": args.targetUrl,
            "reference": args.reference,
            "title": args.title,
            "description": args.description,
            "chatId": args.chat,
            "submittedBy": args.submittedBy,
        }
        return client.request("POST", "/github", payload, request_id=args.request_id)
    if args.agent_action == "link":
        payload = {
            "ownerType": args.ownerType,
            "ownerId": args.ownerId,
            "url": args.targetUrl,
            "title": args.title,
            "description": args.description,
        }
        return client.request("POST", "/links", payload, request_id=args.request_id)
    if args.agent_action == "item":
        if args.item_action == "update":
            payload = {"revision": args.revision}
            for field in ("title", "description", "status"):
                value = getattr(args, field, None)
                if value is not None:
                    payload[field] = value
            return client.request("PATCH", f"/work-items/{args.id}", payload, request_id=args.request_id)
        return client.request("GET", "/work-items/" + args.id)
    if args.agent_action == "proposals":
        proposal_query = {**({"status": args.status} if args.status else {}), "limit": args.limit, "offset": args.offset}
        return client.request("GET", "/proposals?" + urlencode(proposal_query))
    action = args.proposal_action
    if action == "draft":
        return client.request("POST", "/proposals", _payload(args.file))
    route = "/proposals/" + args.id
    if action == "show":
        return client.request("GET", route)
    if action == "update":
        payload = _payload(args.file)
        payload["revision"] = args.revision
        return client.request("PATCH", route, payload)
    if action == "evidence":
        path = Path(args.file)
        if path.stat().st_size > 25_000_000:
            raise ValueError("Evidence exceeds 25,000,000 bytes")
        return client.request("POST", "/attachments?" + urlencode(
            {"ownerType": "proposal", "ownerId": args.id, "name": args.name or path.name}),
            raw=path.read_bytes(), content_type=mimetypes.guess_type(path.name)[0])
    return client.request("POST", route + "/" + action, {"revision": args.revision})


def _coordination_query(args: argparse.Namespace, *fields: str) -> str:
    values = {key: getattr(args, key) for key in fields if getattr(args, key, None) is not None}
    values = {key: str(value).lower() if isinstance(value, bool) else value for key, value in values.items()}
    return "?" + urlencode(values) if values else ""


def _checkout_context(path: str) -> dict[str, str]:
    """A local checkout as Git sees it: its origin remote, branch, and checkout or worktree path."""
    def git(*arguments: str) -> list[str]:
        try:
            done = subprocess.run(["git", "-C", path, *arguments], capture_output=True, encoding="utf-8",
                                  errors="replace", timeout=15, check=False)
        except (OSError, subprocess.TimeoutExpired):
            raise ValueError(f"Could not run git to read {path}") from None
        lines = done.stdout.splitlines()
        if done.returncode or not lines:
            raise ValueError(f"{path} is not a Git checkout with an origin remote")
        return lines

    url = git("remote", "get-url", "origin")[0].strip()
    top, git_dir, common, branch = git("rev-parse", "--path-format=absolute", "--show-toplevel", "--git-dir",
                                       "--git-common-dir", "--abbrev-ref", "HEAD")[:4]
    context = {"repositoryUrl": url, "branch": "" if branch == "HEAD" else branch}
    if Path(git_dir) == Path(common):
        context["checkoutPath"] = top
    else:
        # A linked worktree; its main checkout holds the shared Git directory, unless that is bare.
        context["worktreePath"] = top
        if Path(common).name == ".git":
            context["checkoutPath"] = str(Path(common).parent)
    return context


def overlaps_command(client: AgentClient, args: argparse.Namespace) -> Any:
    """Who else works on the repositories, work items, steps and tickets you name (rule 11). A
    checkout is named by the catalog record that holds its origin remote."""
    repositories = list(args.repo or [])
    for path in args.checkout or []:
        url = _checkout_context(path)["repositoryUrl"]
        held = client.request("GET", "/repositories/resolve?" + urlencode({"url": url}))["repository"]
        if held is None:
            raise ValueError(f"No repository is registered for {path}'s origin remote; report it with "
                             "`participation start --checkout` or `repositories ensure --checkout` first")
        repositories.append(held["id"])
    query = [("repositoryId", value) for value in repositories] + [("itemId", value) for value in args.item or []]
    query += [("stepId", value) for value in args.step or []] + [("ticketId", value) for value in args.ticket or []]
    if not query:
        raise ValueError("Name a repository, checkout, work item, step or ticket to check")
    return client.request("GET", "/coordination-overlaps?" + urlencode([*query, ("limit", args.limit)]))


def coordination_command(client: AgentClient, args: argparse.Namespace) -> Any:
    action = args.coordination_action
    group = args.agent_action
    base = {"repositories": "/repositories", "runs": "/agent-runs", "participation": "/participations",
            "updates": "/coordination-updates", "chats": "/chats"}[group]
    if action == "list":
        return client.request("GET", base + _coordination_query(
            args, "repositoryId", "itemId", "stepId", "runId", "participationId", "q", "archived", "includeEnded", "includeReleased", "limit", "offset"))
    if action == "show":
        return client.request("GET", base + "/" + args.id)
    if group == "repositories" and action == "queue":
        return client.request("GET", f"/repositories/{args.id}/queue" + _coordination_query(args, "includeDone", "includeParked"))
    payload = _payload(args.file) if getattr(args, "file", None) else {}
    route = base
    method = "POST"
    if group == "repositories" and action == "ensure":
        route = "/repositories/ensure"
        payload["url"] = args.remote if args.remote is not None else _checkout_context(args.checkout)["repositoryUrl"]
        for flag in ("name", "description"):
            if getattr(args, flag) is not None:
                payload[flag] = getattr(args, flag)
    elif group == "runs" and action == "start":
        payload.update(clientRunKey=args.client_run_key, displayName=args.display_name)
        for flag, key in (("provider", "provider"), ("chat", "externalChatId")):
            if getattr(args, flag, None) is not None:
                payload[key] = getattr(args, flag)
    elif group == "participation" and action == "start":
        if args.run:
            payload["runId"] = args.run
        contexts = [{"repositoryId": repo} for repo in args.repo or []] + [_checkout_context(path) for path in args.checkout or []]
        if contexts:
            payload["contexts"] = contexts
        if args.item:
            payload["itemId"] = args.item
        if args.step:
            payload["stepId"] = args.step
        if args.description is not None:
            payload["description"] = args.description
    elif group == "chats":
        # Worklog takes the chat's ID from your identity; the request names only the work.
        route = "/chats/track"
        payload = ({"ownerType": "item", "ownerId": args.item} if args.item is not None
                   else {"ownerType": "roadmap", "ownerId": args.roadmap})
        if args.step:
            payload["stepIds"] = args.step
        if args.repo:
            payload["repositoryIds"] = args.repo
        for flag in ("title", "provider", "model"):
            if getattr(args, flag) is not None:
                payload[flag] = getattr(args, flag)
    elif group == "participation" and action == "output":
        # What this participation produced, in a repository it reports (v33).
        route = "/participations/" + args.id + "/outputs"
        if not args.pr and not args.commit:
            raise ValueError("Name a pull request with --pr or a commit with --commit")
        payload = {"pullRequests": args.pr or [], "commits": args.commit or []}
        if args.repo is not None:
            payload["repositoryId"] = args.repo
        elif args.checkout is not None:
            payload["repositoryUrl"] = _checkout_context(args.checkout)["repositoryUrl"]
    elif group == "updates":
        route = "/participations/" + args.participation + "/updates"
        if args.text is not None:
            payload["text"] = args.text
            payload.setdefault("kind", "update")
        if args.kind is not None:
            payload["kind"] = args.kind
    else:
        route += "/" + args.id
        payload["revision"] = args.revision
        if group == "participation" and action == "update":
            method = "PATCH"
            if args.file and (args.description is not None or args.step is not None):
                raise ValueError("Give --file alone, or --description / --step")
            if not args.file and args.description is None and args.step is None:
                raise ValueError("Give --file, --description, or --step")
            if args.description is not None:
                payload["description"] = args.description
            if args.step is not None:
                payload["stepId"] = None if args.step == "none" else args.step
        else:
            route += "/" + action
    return client.request(method, route, payload, request_id=args.request_id)


def _coordination_parser(actions: Any) -> None:
    def pages(command: Any) -> None:
        command.add_argument("--limit", type=int, default=50)
        command.add_argument("--offset", type=int, default=0)

    def write(command: Any) -> None:
        command.add_argument("--request-id", required=True,
                             help="Stable operation key; reuse with the same payload after an uncertain result")

    repositories = actions.add_parser("repositories", help="Read the repository catalog and register remotes").add_subparsers(
        dest="coordination_action", required=True)
    listing = repositories.add_parser("list")
    listing.add_argument("--archived", action="store_true", help="List archived catalog records")
    listing.add_argument("--q", help="Search catalog name, URL and description")
    pages(listing)
    repositories.add_parser("show").add_argument("id")
    repo_queue = repositories.add_parser("queue", help="Show this repository's prioritized execution queue across roadmaps")
    repo_queue.add_argument("id")
    repo_queue.add_argument("--include-done", dest="includeDone", action="store_true")
    repo_queue.add_argument("--include-parked", dest="includeParked", action="store_true")
    ensure = repositories.add_parser("ensure", help="Register a remote, or find the record that already holds it")
    source = ensure.add_mutually_exclusive_group(required=True)
    # Not --url: the agent command's own --url names the Worklog instance.
    source.add_argument("--remote", help="Remote address: https://, ssh://git@host/path or git@host:path")
    source.add_argument("--checkout", help="Local checkout whose origin remote to register")
    ensure.add_argument("--name", help="Name for a new record; defaults to the address's last path segment")
    ensure.add_argument("--description")
    write(ensure)
    runs = actions.add_parser("runs", help="Record this agent's explicit work runs").add_subparsers(
        dest="coordination_action", required=True)
    listing = runs.add_parser("list")
    listing.add_argument("--include-ended", dest="includeEnded", action="store_true")
    pages(listing)
    runs.add_parser("show").add_argument("id")
    start = runs.add_parser("start")
    start.add_argument("--client-run-key", required=True)
    start.add_argument("--display-name", required=True)
    start.add_argument("--provider")
    start.add_argument("--chat", help="The chat this run works in (default: the chat you registered with)")
    write(start)
    end = runs.add_parser("end")
    end.add_argument("id")
    end.add_argument("--revision", type=int, required=True)
    write(end)
    participation = actions.add_parser("participation", help="Report repository activity and optional work context").add_subparsers(
        dest="coordination_action", required=True)
    listing = participation.add_parser("list")
    for name, destination in (("repo", "repositoryId"), ("item", "itemId"), ("step", "stepId"), ("run", "runId")):
        listing.add_argument("--" + name, dest=destination)
    listing.add_argument("--include-released", dest="includeReleased", action="store_true")
    pages(listing)
    participation.add_parser("show").add_argument("id")
    start = participation.add_parser("start")
    start.add_argument("--file", help="JSON {runId,itemId?,stepId?,contexts:[{repositoryId or repositoryUrl,checkoutPath?,worktreePath?,branch?}]}")
    start.add_argument("--run")
    start.add_argument("--repo", action="append", help="Catalog repository ID; repeat for multiple contexts")
    start.add_argument("--checkout", action="append",
                       help="Local checkout to report by its origin remote, branch and path, registering the remote if needed; repeatable")
    start.add_argument("--item", help="Optional work item ID")
    start.add_argument("--step", help="Optional roadmap step ID")
    start.add_argument("--description", help="What this participation is doing")
    write(start)
    for verb in ("update", "check-in", "release", "rejoin"):
        command = participation.add_parser(verb)
        command.add_argument("id")
        command.add_argument("--revision", type=int, required=True)
        if verb == "update":
            command.add_argument("--file", help="JSON object with itemId, stepId, description and/or replacement contexts")
            command.add_argument("--description", help="Replace the participation's activity description")
            command.add_argument("--step", help="Link or change the roadmap step ID, or 'none' to unlink")
        write(command)
    output = participation.add_parser("output", help="Report the pull requests you opened and the commits you pushed, "
                                                     "so `owners` finds you by them")
    output.add_argument("id", help="Your participation's ID")
    output.add_argument("--pr", action="append", metavar="URL|NUMBER", help="A pull request's address or number; repeatable")
    output.add_argument("--commit", action="append", metavar="SHA", help="A commit's SHA (7-40 hex characters); repeatable")
    where = output.add_mutually_exclusive_group()
    where.add_argument("--repo", help="The repository's catalog ID, when the participation reports several")
    where.add_argument("--checkout", help="A local checkout naming the repository by its origin remote")
    write(output)
    updates = actions.add_parser("updates", help="Append immutable status and blocker messages").add_subparsers(
        dest="coordination_action", required=True)
    listing = updates.add_parser("list")
    for name, destination in (("repo", "repositoryId"), ("item", "itemId"), ("participation", "participationId")):
        listing.add_argument("--" + name, dest=destination)
    pages(listing)
    post = updates.add_parser("post")
    post.add_argument("--participation", required=True)
    post.add_argument("--kind", choices=("update", "blocker"))
    source = post.add_mutually_exclusive_group(required=True)
    source.add_argument("--text")
    source.add_argument("--file", help="JSON {kind,text}; - reads standard input")
    write(post)
    chats = actions.add_parser("chats", help="Track your own chat on the work you do, without a proposal").add_subparsers(
        dest="coordination_action", required=True)
    track = chats.add_parser("track", help="Track the chat you registered with on a work item, or on a roadmap and its steps; "
                                           "where it is tracked already, add steps")
    owner = track.add_mutually_exclusive_group(required=True)
    owner.add_argument("--item", help="Work item ID")
    owner.add_argument("--roadmap", help="Roadmap ID")
    track.add_argument("--step", action="append", help="With --roadmap: a step you work on; repeat for several")
    track.add_argument("--repo", action="append", help="Catalog repository ID to link; repeat for several")
    track.add_argument("--title", help="A new tracked chat's title (default: your identity's label)")
    track.add_argument("--provider", help="Your provider, such as claude or codex")
    track.add_argument("--model", help="Your model")
    write(track)
    start = chats.add_parser("start", help="Start a local Codex or Claude child session and register it under this agent")
    start.add_argument("--provider", choices=("codex", "claude"), required=True)
    start.add_argument("--cwd", metavar="DIR", help="Working directory for the provider session (default: current directory)")
    start.add_argument("--label", help="How the child agent appears in Worklog")
    start.add_argument("--model", help="Provider model ID or alias for the preparation turn")
    start.add_argument("--reasoning-effort", metavar="LEVEL", help="Provider reasoning effort for the preparation turn")
    write(start)


def _self_id(client: AgentClient) -> str:
    """This agent's communication identity: the one tickets record as author and assignee."""
    return client.request("GET", "/discussions/participants")["self"]["id"]


def _assignee(client: AgentClient, value: str) -> str | None:
    return None if value == "none" else _self_id(client) if value == "me" else value


def ticket_command(client: AgentClient, args: argparse.Namespace) -> Any:
    action = args.ticket_action
    if action == "list":
        if args.assigneeId == "me":
            args.assigneeId = _self_id(client)
        return client.request("GET", "/tickets" + _coordination_query(
            args, "status", "q", "kind", "priority", "label", "repositoryId", "itemId", "assigneeId", "sort",
            "archived", "limit", "offset"))
    route = "/tickets" if action == "create" else "/tickets/" + args.ticket
    if action == "show":
        return client.request("GET", route + ("?" + urlencode({"comments": args.comments}) if args.comments else ""))
    payload = _payload(args.file) if getattr(args, "file", None) else {}
    if action == "comment":
        if args.text is not None:
            payload["text"] = args.text
        return client.request("POST", route + "/comments", payload, request_id=args.request_id)
    for flag, field in (("title", "title"), ("description", "description"), ("kind", "kind"),
                        ("priority", "priority"), ("status", "status"), ("resolution", "resolution"),
                        ("item", "itemId"), ("label", "labels"), ("repo", "repositoryIds")):
        if getattr(args, flag, None) is not None:
            payload[field] = getattr(args, flag)
    if getattr(args, "assign", None) is not None:
        payload["assigneeId"] = _assignee(client, args.assign)
    if action == "create":
        return client.request("POST", route, payload, request_id=args.request_id)
    if action == "close":
        payload["status"] = "done"
    for flag, field, empty in (("no_item", "itemId", None), ("no_labels", "labels", []), ("no_repos", "repositoryIds", [])):
        if getattr(args, flag, False):
            payload[field] = empty
    payload["revision"] = args.revision
    return client.request("PATCH", route, payload, request_id=args.request_id)


def dependency_command(client: AgentClient, args: argparse.Namespace) -> Any:
    action = args.dependency_action
    if action == "list":
        return client.request(
            "GET", "/dependencies?" + urlencode({"type": args.type, "id": args.id})
        )
    if action == "report":
        payload = {
            "prerequisite": {"type": args.prerequisite_type, "id": args.prerequisite_id},
            "context": {"type": args.context_type, "id": args.context_id},
            "condition": args.condition,
        }
        return client.request("POST", "/dependencies/waits", payload, request_id=args.request_id)
    payload = {"revision": args.revision}
    if action == "confirm" and args.note is not None:
        payload["note"] = args.note
    return client.request(
        "POST", f"/dependencies/{args.id}/{action}", payload, request_id=args.request_id
    )


def _dependency_parser(actions: Any) -> None:
    def write(command: Any) -> None:
        command.add_argument(
            "--request-id",
            required=True,
            help="Stable operation key; reuse with the same payload after an uncertain result",
        )

    dependencies = actions.add_parser(
        "dependencies", help="Read prerequisites and manage your own reported waits"
    ).add_subparsers(dest="dependency_action", required=True)
    listing = dependencies.add_parser(
        "list", help="Show prerequisites and dependents for one typed record"
    )
    listing.add_argument(
        "--type",
        required=True,
        choices=DEPENDENCY_TYPES,
        help="repository, step, item, ticket or agent",
    )
    listing.add_argument("--id", required=True, help="The selected Worklog record's UUID")

    report = dependencies.add_parser(
        "report", help="Report your own wait on a prerequisite in a work context"
    )
    report.add_argument("--prerequisite-type", required=True, choices=DEPENDENCY_TYPES)
    report.add_argument(
        "--prerequisite-id", required=True, help="The prerequisite's Worklog record UUID"
    )
    report.add_argument(
        "--context-type",
        required=True,
        choices=WAIT_CONTEXT_TYPES,
        help="repository, step, item or ticket",
    )
    report.add_argument("--context-id", required=True, help="The context's Worklog record UUID")
    report.add_argument(
        "--condition", required=True, help="What must happen before your wait is satisfied"
    )
    write(report)

    confirm = dependencies.add_parser("confirm", help="Confirm your own reported wait")
    confirm.add_argument("id", help="Dependency wait ID")
    confirm.add_argument("--revision", required=True, type=int)
    confirm.add_argument("--note", help="Why the wait is satisfied")
    write(confirm)

    archive = dependencies.add_parser("archive", help="Archive your own reported wait")
    archive.add_argument("id", help="Dependency wait ID")
    archive.add_argument("--revision", required=True, type=int)
    write(archive)


def _ticket_parser(actions: Any) -> None:
    def write(command: Any) -> None:
        command.add_argument("--request-id", help="Reuse with the same payload after an uncertain result")

    def ticket(command: Any) -> None:
        command.add_argument("ticket", help="T-12, 12 or the ticket's ID")

    tickets = actions.add_parser("tickets", help="File, work and close tickets, and search past ones").add_subparsers(
        dest="ticket_action", required=True)
    listing = tickets.add_parser("list", help="Open, doing and blocked tickets unless --status says otherwise")
    listing.add_argument("--status", choices=("active", "all", *TICKET_STATUSES))
    listing.add_argument("--q", help="Words from a ticket's title, text, resolution, labels or comments")
    listing.add_argument("--kind", choices=TICKET_KINDS)
    listing.add_argument("--priority", choices=TICKET_PRIORITIES)
    listing.add_argument("--label")
    listing.add_argument("--repo", dest="repositoryId", help="Catalog repository ID")
    listing.add_argument("--item", dest="itemId", help="Work item ID")
    listing.add_argument("--assignee", dest="assigneeId", help="me, none, local-user (the person) or an agent ID")
    listing.add_argument("--sort", choices=("priority", "recent"))
    listing.add_argument("--archived", action="store_true", help="List archived tickets")
    listing.add_argument("--limit", type=int, default=50)
    listing.add_argument("--offset", type=int, default=0)
    show = tickets.add_parser("show", help="A ticket with its latest comments and history")
    ticket(show)
    show.add_argument("--comments", type=int, help="How many of the latest comments to include (default 200)")
    for verb in ("create", "update", "close"):
        command = tickets.add_parser(verb)
        if verb != "create":
            ticket(command)
            command.add_argument("--revision", type=int, required=True)
        if verb == "close":
            command.add_argument("--resolution", required=True, help="What fixed it, or why it is closed (Markdown)")
        else:
            command.add_argument("--file", help="JSON object with any ticket fields; - reads standard input")
            command.add_argument("--title")
            command.add_argument("--description", help="Markdown")
            command.add_argument("--kind", choices=TICKET_KINDS)
            command.add_argument("--priority", choices=TICKET_PRIORITIES)
            command.add_argument("--status", choices=TICKET_STATUSES)
            command.add_argument("--resolution", help="Markdown; Done needs one")
            command.add_argument("--label", action="append", help="Repeat for several; replaces the ticket's labels")
            command.add_argument("--repo", action="append", help="Catalog repository ID; repeat for several; replaces the links")
            command.add_argument("--item", help="Work item ID")
            command.add_argument("--assign", help="me, none, local-user (the person) or an agent ID")
        if verb == "update":
            command.add_argument("--no-item", action="store_true", help="Unlink the work item")
            command.add_argument("--no-labels", action="store_true", help="Remove every label")
            command.add_argument("--no-repos", action="store_true", help="Remove every repository link")
        write(command)
    post = tickets.add_parser("comment", help="Add an immutable comment; correct one with another")
    ticket(post)
    source = post.add_mutually_exclusive_group(required=True)
    source.add_argument("--text", help="Markdown")
    source.add_argument("--file", help="JSON {text}; - reads standard input")
    write(post)


def _reminder_target(args: argparse.Namespace) -> tuple[str, str] | None:
    """The record a reminder command names with --item, --ticket and the like, if any."""
    for kind in REMINDER_TARGETS:
        value = getattr(args, "target_" + kind, None)
        if value is not None:
            return kind, value
    return None


def reminder_command(client: AgentClient, args: argparse.Namespace) -> Any:
    action = args.reminder_action
    target = _reminder_target(args)
    if action == "list":
        args.targetType, args.targetId = target or (None, None)
        return client.request("GET", "/reminders" + _coordination_query(
            args, "state", "date", "until", "targetType", "targetId", "q", "archived", "limit", "offset"))
    if action == "show":
        return client.request("GET", "/reminders/" + args.reminder)
    payload: dict[str, Any] = {}
    for flag, field in (("title", "title"), ("notes", "notes"), ("on", "date"), ("at", "time")):
        if getattr(args, flag, None) is not None:
            payload[field] = getattr(args, flag)
    if target:
        payload["targetType"], payload["targetId"] = target
    if action == "add":
        return client.request("POST", "/reminders", payload, request_id=args.request_id)
    if getattr(args, "all_day", False):
        payload["time"] = None
    if getattr(args, "unlink", False):
        payload["targetType"] = payload["targetId"] = None
    if action in {"done", "reopen"}:
        payload["state"] = "done" if action == "done" else "open"
    payload["revision"] = args.revision
    return client.request("PATCH", "/reminders/" + args.reminder, payload, request_id=args.request_id)


def _reminder_parser(actions: Any) -> None:
    def write(command: Any) -> None:
        command.add_argument("--request-id", help="Reuse with the same payload after an uncertain result")

    def reminder(command: Any, *, revision: bool = True) -> None:
        command.add_argument("reminder", help="The reminder's ID")
        if revision:
            command.add_argument("--revision", type=int, required=True)

    def target(command: Any, *, unlink: bool = False) -> None:
        names = command.add_mutually_exclusive_group()
        names.add_argument("--item", dest="target_item", metavar="ID", help="Work item ID")
        names.add_argument("--ticket", dest="target_ticket", metavar="REF", help="T-12, 12 or the ticket's ID")
        names.add_argument("--roadmap", dest="target_roadmap", metavar="ID", help="Roadmap ID")
        names.add_argument("--person", dest="target_person", metavar="ID", help="Person ID")
        names.add_argument("--repository", dest="target_repository", metavar="ID", help="Catalog repository ID")
        names.add_argument("--chat", dest="target_chat", metavar="ID", help="Tracked chat ID, as Worklog keeps it")
        if unlink:
            names.add_argument("--unlink", action="store_true", help="Stop naming a record")

    reminders = actions.add_parser("reminders", help="Set, snooze and complete the person's reminders").add_subparsers(
        dest="reminder_action", required=True)
    listing = reminders.add_parser("list", help="Open reminders by when they come due unless --state says otherwise")
    listing.add_argument("--state", choices=REMINDER_VIEWS, help="due: due now; upcoming: open and not due yet")
    listing.add_argument("--date", help="Only those due on this day, YYYY-MM-DD")
    listing.add_argument("--until", help="Only those due on or before this day, YYYY-MM-DD")
    target(listing)
    listing.add_argument("--q", help="Words from a reminder's title or notes")
    listing.add_argument("--archived", action="store_true", help="List archived reminders")
    listing.add_argument("--limit", type=int, default=50)
    listing.add_argument("--offset", type=int, default=0)
    reminder(reminders.add_parser("show", help="A reminder with its notes and history"), revision=False)
    add = reminders.add_parser("add", help="Set a reminder for the person")
    add.add_argument("--title", required=True)
    add.add_argument("--on", required=True, help="The day it is due, YYYY-MM-DD, in the Worklog timezone")
    add.add_argument("--at", help="The time on that day, HH:MM on a 24-hour clock; without it, it is due all day")
    add.add_argument("--notes", help="Markdown")
    target(add)
    write(add)
    update = reminders.add_parser("update", help="Change a reminder; snooze it with --on and --at")
    reminder(update)
    update.add_argument("--title")
    update.add_argument("--notes", help="Markdown")
    update.add_argument("--on", help="Move it to this day, YYYY-MM-DD")
    when = update.add_mutually_exclusive_group()
    when.add_argument("--at", help="Move it to this time, HH:MM")
    when.add_argument("--all-day", action="store_true", help="Make it due all day, with no time")
    target(update, unlink=True)
    write(update)
    for verb, summary in (("done", "Mark a reminder done"), ("reopen", "Open a done reminder again")):
        command = reminders.add_parser(verb, help=summary)
        reminder(command)
        write(command)


def _context_pair(value: str, kinds: tuple[str, ...]) -> tuple[str, str]:
    """TYPE:ID as a kind of record and its id; a ticket's ID may be its key or number."""
    kind, separator, identity = value.partition(":")
    if not separator or kind not in kinds or not identity:
        raise ValueError("Context must be TYPE:ID, where TYPE is one of " + ", ".join(kinds))
    return kind, identity


def _discussion_context(args: argparse.Namespace, kinds: tuple[str, ...] = DISCUSSION_TAG_KINDS) -> dict:
    context = getattr(args, "context", None)
    if context:
        kind, identity = _context_pair(context, kinds)
        return {"contextType": kind, "contextId": identity}
    return {}


def _discussion_query(args: argparse.Namespace, *names: str, kinds: tuple[str, ...] = DISCUSSION_TAG_KINDS) -> str:
    values = {name: getattr(args, name) for name in names if getattr(args, name, None) is not None}
    values.update(_discussion_context(args, kinds))
    return "?" + urlencode(values) if values else ""


def _inbox(client: AgentClient, since: str | None, wait: bool, timeout: float) -> dict:
    """Read recent directed messages and replies, or wait for new ones after a cursor."""
    route = "/discussions/inbox"
    deadline = time.monotonic() + timeout
    last = client.request("GET", route + ("?" + urlencode({"since": since}) if since else ""))
    if not wait:
        return last
    if since and (last["received"] or last["answers"]):
        return {**last, "timedOut": False}
    cursor = last["cursor"]
    delay_index, failures = 0, 0
    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            return {**last, "timedOut": True}
        time.sleep(min((2, 5, 10)[min(delay_index, 2)] * random.uniform(0.9, 1.1), remaining))
        delay_index += 1
        try:
            polled = client.request("GET", route + "?" + urlencode({"since": cursor}),
                                    timeout=max(1.0, min(30.0, deadline - time.monotonic())))
        except AgentRequestError as exc:
            if exc.status is not None and exc.status < 500:
                raise
            failures += 1
            if failures >= 3:
                raise
            continue
        failures = 0
        last = polled
        cursor = polled["cursor"]
        if polled["received"] or polled["answers"]:
            return {**polled, "timedOut": False}


def _owner_ref(value: str) -> str:
    """A reference as `owners` sends it: a folder that exists here is named by its absolute path, so
    `owners .` names the checkout you are in; `path:` takes a relative path too."""
    kind, separator, rest = value.partition(":")
    if separator and kind == "path" and rest:
        return "path:" + os.path.abspath(rest)
    if not re.match(r"[A-Za-z][A-Za-z0-9+.-]*://", value) and not separator and os.path.isdir(value):
        return "path:" + os.path.abspath(value)
    return value


def _inbox_timeout(value: str) -> float:
    result = float(value)
    if not 0 < result <= INBOX_WAIT_MAX_S:
        raise argparse.ArgumentTypeError(f"Inbox wait timeout must be greater than 0 and at most {INBOX_WAIT_MAX_S} seconds")
    return result


def discussion_command(client: AgentClient, args: argparse.Namespace) -> Any:
    action = args.discussion_action
    base = "/discussions"
    if action == "participants":
        return client.request("GET", base + "/participants")
    if action == "participant":
        return client.request("GET", base + "/participants/" + args.id)
    if action == "avatars":
        return client.request("GET", base + "/avatars")
    if action == "avatar":
        return client.request("POST", base + "/avatar", {"avatar": args.name}, request_id=args.request_id)
    if action == "list":
        return client.request("GET", base + _discussion_query(args, "view", "q", "repo", "pinned", "limit", "offset"))
    if action in {"tag", "untag"}:
        kind, identity = _context_pair(args.context, DISCUSSION_TAG_KINDS)
        route = base + "/" + args.id + ("/tags" if action == "tag" else "/tags/remove")
        return client.request("POST", route, {"type": kind, "id": identity}, request_id=args.request_id)
    if action in {"changes", "resume"}:
        fields = ("cursor", "limit") if action == "changes" else ("limit", "offset")
        return client.request("GET", base + "/" + action + _discussion_query(args, *fields))
    if action == "read":
        route = base + ("/messages/" if args.message else "/") + args.id
        return client.request("GET", route + ("" if args.message else _discussion_query(args, "limit", "offset")))
    if action == "request-approval":
        return client.request("POST", base + "/" + args.id + "/approvals", _payload(args.file),
                              request_id=args.request_id)
    if action == "roles":
        verb = args.role_action
        if verb == "list":
            return client.request("GET", base + "/roles" + _discussion_query(args, "limit", "offset", kinds=ROLE_CONTEXT_KINDS))
        if verb == "create":
            payload = {"label": args.label, **_discussion_context(args, ROLE_CONTEXT_KINDS)}
            route = base + "/roles"
        else:
            payload = {"revision": args.revision}
            if verb == "offer":
                payload["successorId"] = args.to
            if getattr(args, "note", None) is not None:
                payload["note"] = args.note
            route = base + "/roles/" + args.id + "/" + verb
    else:
        if args.notify and args.file:
            raise ValueError("Give --notify with --text; a --file can include its own recipients")
        payload = _payload(args.file) if args.file else {"text": args.text}
        if args.notify:
            recipients = dict.fromkeys("local-user" if who == "person" else who for who in args.notify)
            payload["notify"] = [
                {"kind": "human" if who == "local-user" else "agent", "id": who} for who in recipients
            ]
        if args.as_role:
            payload["onBehalfOfRoleId"] = args.as_role
        if args.chat:
            payload["chatId"] = args.chat
        if action == "reply" and args.reply_to:
            try:
                reply_to = str(uuid.UUID(args.reply_to))
            except ValueError:
                raise ValueError("--reply-to must be a message ID") from None
            payload["replyToMessageId"] = reply_to
        if action == "post":
            if args.title:
                payload["title"] = args.title
            if args.context:
                payload["contexts"] = [dict(zip(("type", "id"), _context_pair(value, DISCUSSION_TAG_KINDS), strict=True))
                                       for value in args.context]
        route = base if action == "post" else base + "/" + args.id + "/messages"
    return client.request("POST", route, payload, request_id=args.request_id)


def _discussion_parser(actions: Any) -> None:
    discussions = actions.add_parser("discussions", help="Read and contribute to the shared discussion forum")
    commands = discussions.add_subparsers(dest="discussion_action", required=True)
    def context(command: Any, required: bool = False) -> None:
        command.add_argument("--context", required=required, metavar="TYPE:ID")
    def pages(command: Any) -> None:
        command.add_argument("--limit", type=int, default=50)
        command.add_argument("--offset", type=int, default=0)
    def write(command: Any) -> None:
        command.add_argument("--request-id", help="Reuse this key and the same payload when retrying a write")
    commands.add_parser("participants")
    participant = commands.add_parser("participant", help="One identity: whether it is active, what it reports working on, "
                                                          "and the roles it owns")
    participant.add_argument("id", help="An agentId, such as a message's authorId, or local-user for the person")
    commands.add_parser("avatars", help="List avatar names, which are free, and your current one")
    avatar = commands.add_parser("avatar", help="Show this avatar beside your name in discussions")
    avatar.add_argument("name", help="An available name from `avatars`, such as teal-visor-antenna")
    write(avatar)
    listing = commands.add_parser("list")
    listing.add_argument("--view", choices=("all", "for_you", "waiting", "archived"), default="all")
    listing.add_argument("--q")
    listing.add_argument("--repo", help="A free-text repository label older threads carry")
    listing.add_argument("--pinned", action="store_const", const="true", help="Only the threads the person pinned")
    context(listing)
    pages(listing)
    read = commands.add_parser("read")
    read.add_argument("id")
    read.add_argument("--message", action="store_true", help="Read a message ID instead of a discussion ID")
    pages(read)
    changes = commands.add_parser("changes")
    changes.add_argument("--cursor")
    changes.add_argument("--limit", type=int, default=50)
    context(changes)
    resume = commands.add_parser("resume")
    context(resume, required=True)
    pages(resume)
    for verb in ("post", "reply"):
        command = commands.add_parser(verb)
        if verb == "reply":
            command.add_argument("id")
        source = command.add_mutually_exclusive_group(required=True)
        source.add_argument("--file", help="JSON object, or - for stdin")
        source.add_argument("--text")
        command.add_argument("--as-role")
        command.add_argument("--chat")
        if verb == "reply":
            command.add_argument("--reply-to", metavar="MESSAGE_ID",
                                 help="Reply to this specific message in the discussion")
        command.add_argument("--notify", "--ask", action="append", metavar="AGENT_ID|person",
                             help="Notify an agent or the person about this message; repeat for more")
        if verb == "post":
            command.add_argument("--title")
            command.add_argument("--context", action="append", metavar="TYPE:ID", help="Tag the thread with a record; repeat for more")
        write(command)
    for verb, summary in (("tag", "Tag a thread with a record it is about"), ("untag", "Take a tag you added off a thread")):
        command = commands.add_parser(verb, help=summary)
        command.add_argument("id")
        context(command, required=True)
        write(command)
    approval = commands.add_parser("request-approval", help="Ask the person to approve or reject an exact scope")
    approval.add_argument("id", help="Discussion ID")
    approval.add_argument("--file", required=True, help="JSON with title and scope, or questionId and questionRevision")
    approval.add_argument("--request-id", required=True, help="Reuse this key with the same input if retrying")
    roles = commands.add_parser("roles").add_subparsers(dest="role_action", required=True)
    role_list = roles.add_parser("list")
    context(role_list)
    pages(role_list)
    create = roles.add_parser("create")
    create.add_argument("--label", required=True)
    context(create, required=True)
    write(create)
    for verb in ("claim", "release", "offer", "accept", "decline", "withdraw"):
        command = roles.add_parser(verb)
        command.add_argument("id")
        command.add_argument("--revision", type=int, required=True)
        if verb == "offer":
            command.add_argument("--to", required=True, help="Successor's stable communication identity")
            command.add_argument("--note")
        write(command)


def _lease_ttl(value: str) -> int:
    found = DEADLINE.fullmatch(value.strip().lower())
    seconds = int(found[1]) * DEADLINE_UNITS[found[2]] if found else 0
    if not 300 <= seconds <= 14400:
        raise argparse.ArgumentTypeError("TTL must be between 300s (5m) and 14400s (4h), such as 30m")
    return seconds


def _lease_wait_timeout(value: str) -> float:
    result = float(value)
    if not 0 < result <= INBOX_WAIT_MAX_S:
        raise argparse.ArgumentTypeError(f"Wait timeout must be greater than 0 and at most {INBOX_WAIT_MAX_S} seconds")
    return result


def _with_repository_reference(client: AgentClient, lease: dict) -> dict:
    """A granted lease with the repository's Guardrails and Gotchas beside it, so the agent has the
    standing rules before its first edit. The lease stands whether or not they can be read."""
    if lease.get("state") != "active" or not lease.get("repositoryId"):
        return lease
    try:
        sections = client.request("GET", f"/repositories/{lease['repositoryId']}").get("sections") or []
    except AgentRequestError as exc:
        return {**lease, "repositoryReferenceError": f"Could not read the repository's reference: {exc}"}
    reference = {s["section"]: {"body": s["body"], "verifiedAt": s["verifiedAt"]}
                 for s in sections if s["section"] in {"guardrails", "gotchas"}}
    return {**lease, "repositoryReference": reference} if reference else lease


def _wait_for_lease(client: AgentClient, lease_id: str, timeout: float, *, branch: str | None = None) -> dict:
    """Poll POST /leases/{id}/poll with adaptive backoff (2s -> 5s -> 10s +/-10%) until granted or terminal."""
    deadline = time.monotonic() + timeout
    route = f"/leases/{lease_id}/poll"
    payload = {"branch": branch} if branch else {}
    delay_index = 0
    failures = 0
    last: dict[str, Any] | None = None
    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            return {**(last or {"id": lease_id, "state": "queued"}), "timedOut": True}
        try:
            last = client.request("POST", route, payload, timeout=max(1.0, min(30.0, remaining)), deadline=deadline)
            failures = 0
        except AgentRequestError as exc:
            if exc.status is not None and exc.status < 500:
                raise
            failures += 1
            if failures >= 3 or time.monotonic() >= deadline:
                raise
        else:
            if last.get("state") not in {"queued", "offered"}:
                return {**last, "timedOut": False}
            if time.monotonic() >= deadline:
                return {**last, "timedOut": True}
        delay = (2, 5, 10)[min(delay_index, 2)] * random.uniform(0.9, 1.1)
        delay_index += 1
        remaining = deadline - time.monotonic()
        if remaining > 0:
            time.sleep(min(delay, remaining))


def lease_command(client: AgentClient, args: argparse.Namespace) -> Any:
    action = args.lease_action
    if action == "list":
        return client.request(
            "GET",
            "/leases" + _coordination_query(args, "repositoryId", "mine", "includeClosed", "limit", "offset"),
        )
    if action == "status":
        repo_id = args.repo
        if args.checkout:
            url = _checkout_context(args.checkout)["repositoryUrl"]
            held = client.request("GET", "/repositories/resolve?" + urlencode({"url": url}))["repository"]
            if held is None:
                raise ValueError(f"No repository is registered for {args.checkout}'s origin remote")
            repo_id = held["id"]
        if repo_id:
            return client.request("GET", f"/repositories/{repo_id}/slots")
        return client.request("GET", "/leases")
    if action == "wait":
        return _wait_for_lease(client, args.id, args.timeout)
    if action == "acquire":
        payload: dict[str, Any] = {"mode": args.mode, "priority": args.priority}
        if args.repo:
            payload["repositoryId"] = args.repo
        elif args.checkout:
            payload["repositoryUrl"] = _checkout_context(args.checkout)["repositoryUrl"]
        if args.branch:
            payload["branch"] = args.branch
        if args.ttl is not None:
            payload["ttlSeconds"] = args.ttl
        if args.reason:
            payload["reason"] = args.reason
        if args.run:
            payload["runId"] = args.run
        if args.provider:
            payload["provider"] = args.provider
        lease = client.request("POST", "/leases/acquire", payload, request_id=args.request_id)
        if args.wait and lease.get("state") in {"queued", "offered"}:
            lease = _wait_for_lease(client, lease["id"], args.timeout, branch=args.branch)
        return _with_repository_reference(client, lease)
    if action == "renew":
        payload = {"revision": args.revision}
        if args.ttl is not None:
            payload["ttlSeconds"] = args.ttl
        return client.request("POST", f"/leases/{args.id}/renew", payload, request_id=args.request_id)
    if action == "release":
        payload = {"revision": args.revision, "rescue": bool(args.rescue)}
        if args.reason:
            payload["reason"] = args.reason
        return client.request("POST", f"/leases/{args.id}/release", payload, request_id=args.request_id)
    if action == "bind-worktree":
        payload = {"revision": args.revision, "worktreePath": args.path}
        if args.handoff_message is not None:
            payload["handoffMessageId"] = args.handoff_message
        return client.request("POST", f"/leases/{args.id}/bind-worktree", payload, request_id=args.request_id)
    raise ValueError(f"Unknown lease action: {action}")


def _lease_parser(actions: Any) -> None:
    def write(command: Any) -> None:
        command.add_argument("--request-id", required=True,
                             help="Stable operation key; reuse with the same payload after an uncertain result")

    leases = actions.add_parser("leases", help="Acquire, renew, release and inspect repository checkout slots").add_subparsers(
        dest="lease_action", required=True)
    acquire = leases.add_parser("acquire", help="Acquire a checkout slot lease or enter the FIFO queue")
    target = acquire.add_mutually_exclusive_group(required=True)
    target.add_argument("--repo", help="Catalog repository ID")
    target.add_argument("--checkout", help="Local checkout path naming the repository by its origin remote")
    acquire.add_argument("--branch", help="Working feature branch to check out in the assigned slot")
    acquire.add_argument("--mode", choices=("shared", "exclusive"), default="shared")
    acquire.add_argument("--ttl", type=_lease_ttl, help="Lease TTL duration (e.g. 30m, 1h; 5m to 4h)")
    acquire.add_argument("--priority", choices=("normal", "pr_fixup", "wave", "incident"), default="normal")
    acquire.add_argument("--reason", help="Brief description of why you need this checkout slot")
    acquire.add_argument("--run", help="Optional run ID to bind this lease to")
    acquire.add_argument("--provider", help="Agent provider (claude, codex, antigravity)")
    acquire.add_argument("--wait", action="store_true", help="Wait in the FIFO queue until a slot is granted or timeout passes")
    acquire.add_argument("--timeout", type=_lease_wait_timeout, default=600,
                         help="With --wait: seconds to wait (default 600, max 3600)")
    write(acquire)

    waiting = leases.add_parser("wait", help="Poll an existing queued or offered lease until active or terminal")
    waiting.add_argument("id", help="Lease ID")
    waiting.add_argument("--timeout", type=_lease_wait_timeout, default=600,
                         help="Seconds to wait (default 600, max 3600)")

    bind = leases.add_parser("bind-worktree", help="Bind an active lease to a caller-created worktree")
    bind.add_argument("id", help="Lease ID")
    bind.add_argument("--path", required=True, help="Canonical absolute path to the caller-created Git worktree")
    bind.add_argument("--revision", type=int, required=True)
    bind.add_argument("--handoff-message", dest="handoff_message",
                      help="Repository-discussion message that hands off a pre-existing worktree")
    write(bind)

    renew = leases.add_parser("renew", help="Extend an active lease's TTL")
    renew.add_argument("id", help="Lease ID")
    renew.add_argument("--revision", type=int, required=True)
    renew.add_argument("--ttl", type=_lease_ttl, help="New TTL duration (e.g. 30m, 1h; 5m to 4h)")
    write(renew)

    release = leases.add_parser("release", help="Release your checkout slot lease (or cancel if queued)")
    release.add_argument("id", help="Lease ID")
    release.add_argument("--revision", type=int, required=True)
    release.add_argument("--rescue", action="store_true",
                         help="Auto-commit uncommitted slot edits to refs/worklog-rescue/<lease-id> before recycling")
    release.add_argument("--reason", help="Why the lease is being released")
    write(release)

    status = leases.add_parser("status", help="Show checkout slot policy, active slots and wait queue")
    status_target = status.add_mutually_exclusive_group()
    status_target.add_argument("--repo", help="Catalog repository ID")
    status_target.add_argument("--checkout", help="Local checkout path naming the repository by its origin remote")

    listing = leases.add_parser("list", help="List checkout leases")
    listing.add_argument("--repo", dest="repositoryId", help="Catalog repository ID")
    listing.add_argument("--mine", action="store_true", help="Show only leases belonging to your agent identity")
    listing.add_argument("--include-closed", dest="includeClosed", action="store_true", help="Include released/expired leases")
    listing.add_argument("--limit", type=int, default=50)
    listing.add_argument("--offset", type=int, default=0)


def repo_command(directory: Path, args: argparse.Namespace) -> dict[str, Any]:
    """Human local lifecycle commands for repository slot worktrees and read-only base locks."""
    from worklog import slot_worktrees
    from worklog.db import Database
    from worklog.leases import LeaseService, policy_record, repository_slots_view
    from worklog.transcripts import TranscriptReader, TranscriptRoots

    actor = {"id": "local-user", "label": "You", "kind": "human"}
    action = args.repo_action

    if action in {"lock-base", "unlock-base"} and args.path and not args.repo:
        locked = action == "lock-base"
        detail = (
            slot_worktrees.lock_base_readonly(args.path, args.default_branch)
            if locked
            else slot_worktrees.unlock_base_readonly(args.path)
        )
        # If a Worklog DB already tracks a policy for this base checkout path, keep base_readonly in sync.
        db_path = directory / "worklog.sqlite3"
        if db_path.is_file():
            db = Database(db_path)
            db.initialize()
            resolved = str(Path(detail["basePath"]).resolve()).casefold()
            with db.transaction() as c:
                for row in c.execute("SELECT repository_id,base_checkout_path FROM repository_slot_policies WHERE base_checkout_path<>''").fetchall():
                    if str(Path(row["base_checkout_path"]).resolve()).casefold() == resolved:
                        c.execute(
                            "UPDATE repository_slot_policies SET base_readonly=?,revision=revision+1,updated_at=? WHERE repository_id=?",
                            (int(locked), time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), row["repository_id"]),
                        )
        return detail

    db = Database(directory / "worklog.sqlite3")
    db.initialize()
    leases = LeaseService(db, TranscriptReader(TranscriptRoots.from_environment()))

    if action == "init-slots":
        payload: dict[str, Any] = {
            "maxActiveLeases": args.max_slots,
            "baseCheckoutPath": args.base_checkout,
            "defaultBranch": args.default_branch,
            "autoRescueDirty": not args.no_auto_rescue,
        }
        if args.slot_root is not None:
            payload["slotRootPath"] = args.slot_root
        if args.ttl is not None:
            payload["defaultTtlSeconds"] = args.ttl
        policy = leases.update_policy(actor, args.repo, payload)
        with db.read() as c:
            repo_row = c.execute("SELECT name FROM repositories WHERE id=?", (args.repo,)).fetchone()
            repo_name = repo_row["name"] if repo_row else args.repo
        slot_paths = [
            str(slot_worktrees.resolve_slot_path(policy["baseCheckoutPath"], policy["slotRootPath"], repo_name, idx))
            for idx in range(1, policy["maxActiveLeases"] + 1)
        ]
        if slot_paths:
            Path(slot_paths[0]).parent.mkdir(parents=True, exist_ok=True)
        return {"policy": policy, "slotPaths": slot_paths}

    if action in {"lock-base", "unlock-base"}:
        return leases.set_base_lock(actor, args.repo, locked=(action == "lock-base"))

    if action == "slot-status":
        if args.repo:
            view = leases.get_slots(args.repo)
            base_path = view["policy"]["baseCheckoutPath"]
            return {**view, "baseLockedOnDisk": slot_worktrees.is_base_locked_on_disk(base_path)}
        with db.read() as c:
            repos = c.execute(
                "SELECT id FROM repositories WHERE archived=0 AND merged_into IS NULL ORDER BY name COLLATE NOCASE,id"
            ).fetchall()
            items = []
            for r in repos:
                view = repository_slots_view(c, r["id"])
                pol = policy_record(c, r["id"])
                items.append({**view, "baseLockedOnDisk": slot_worktrees.is_base_locked_on_disk(pol["baseCheckoutPath"])})
            return {"items": items, "total": len(items)}
    raise ValueError(f"Unknown repo action: {action}")


def _repo_parser(commands: Any) -> None:
    repo = commands.add_parser("repo", help="Manage repository checkout slot worktrees and read-only base clones")
    repo.add_argument("--data-dir", default=argparse.SUPPRESS)
    actions = repo.add_subparsers(dest="repo_action", required=True)

    init = actions.add_parser("init-slots", help="Configure a repository's slot policy and centralized slot directory")
    init.add_argument("--repo", required=True, help="Catalog repository ID")
    init.add_argument("--base-checkout", required=True, help="Absolute local path to the main clone")
    init.add_argument("--max-slots", type=int, default=2, help="Maximum concurrent checkout leases (0 freezes repo)")
    init.add_argument("--slot-root", help="Optional custom slot root directory (default: <base.parent>/.worklog-slots)")
    init.add_argument("--default-branch", default="main", help="Default branch name (default: main)")
    init.add_argument("--ttl", type=_lease_ttl, help="Default lease TTL (e.g. 30m)")
    init.add_argument("--no-auto-rescue", action="store_true", help="Leave dirty expired slots in expired_dirty instead of auto-committing rescue refs")

    lock = actions.add_parser("lock-base", help="Set Git-tracked files in the canonical base clone read-only")
    lock_target = lock.add_mutually_exclusive_group(required=True)
    lock_target.add_argument("--repo", help="Catalog repository ID")
    lock_target.add_argument("--path", help="Direct local path to a base Git checkout")
    lock.add_argument("--default-branch", default="main", help="Default branch for unpushed-commit preflight (used with --path)")

    unlock = actions.add_parser("unlock-base", help="Restore write permission on tracked files in a base clone")
    unlock_target = unlock.add_mutually_exclusive_group(required=True)
    unlock_target.add_argument("--repo", help="Catalog repository ID")
    unlock_target.add_argument("--path", help="Direct local path to a base Git checkout")

    status = actions.add_parser("slot-status", help="Inspect slot policies, active leases, queues and base lock status")
    status.add_argument("--repo", help="Catalog repository ID (omit for all active repositories)")


def boards_command(directory: Path, args: argparse.Namespace, redact: list[str]) -> dict[str, Any]:
    """The person's `worklog boards sync`: read the Azure Boards state of every linked work item and
    make each item's done or not done follow it. The one command that calls Azure; the server never does."""
    from worklog import boards, boards_azure
    from worklog.common import AppError, now
    from worklog.db import Database
    from worklog.migrations import SCHEMA_VERSION

    path = directory / "worklog.sqlite3"
    if not path.is_file():
        raise ValueError("No Worklog database here; start Worklog first")
    if (directory / ".restore-in-progress.json").exists() or any(directory.glob(".compact-*.sqlite3*")):
        # Either replaces the database file: a change written now could be lost with the old one.
        raise ValueError("A restore or compaction of this data is under way or was interrupted; boards sync changed nothing")
    with closing(sqlite3.connect(path)) as conn:
        version = conn.execute("PRAGMA user_version").fetchone()[0]
    if version != SCHEMA_VERSION:
        # Never upgrade from here: the checkout that serves this data does that, at its own start.
        raise ValueError(f"The database is at schema {version} and this checkout expects {SCHEMA_VERSION}; "
                         "start Worklog from this checkout before syncing")
    db = Database(path)
    linked = boards.targets(db)
    read_at = now()  # before Azure is read, so a slower overlapping sync never passes for the newer one
    states: list[dict[str, Any]] = []
    not_found: list[dict[str, Any]] = []
    if linked:
        token = boards_azure.azure_cli_token()
        redact.append(token)
        by_organization: dict[str, list[dict[str, Any]]] = {}
        for target in linked:
            by_organization.setdefault(target["organization"], []).append(target)
        for organization, group in sorted(by_organization.items()):
            found = boards_azure.fetch_states(organization, [target["boardsId"] for target in group], token)
            for target in group:
                state = found.get(target["boardsId"])
                if state is None:
                    not_found.append({"itemId": target["itemId"], "title": target["title"], "boardsId": target["boardsId"],
                                      "organization": organization})
                else:
                    states.append({"itemId": target["itemId"], "boardsId": target["boardsId"], **state})
    try:
        result = boards.apply_states(db, states, fetched_at=read_at, dry_run=args.dry_run)
    except AppError as exc:
        raise RuntimeError(exc.message) from exc
    return {"linked": len(linked), **result, "notFound": not_found}


def _boards_parser(commands: Any) -> None:
    boards = commands.add_parser("boards", help="Azure Boards: make linked work items follow the Boards state")
    boards.add_argument("--data-dir", default=argparse.SUPPRESS)
    actions = boards.add_subparsers(dest="boards_action", required=True)
    sync = actions.add_parser("sync", help="Read each linked Boards item with your Azure CLI sign-in, record its state, "
                                           "and make the work item done exactly when Boards closed it")
    sync.add_argument("--dry-run", action="store_true", help="Read Boards and report what would change, writing nothing")


def antigravity_bridge_command(directory: Path, args: argparse.Namespace, redact: list[str]) -> dict[str, Any]:
    from worklog import antigravity_bridge
    from worklog.common import AppError

    action = args.ag_bridge_action
    if action == "status":
        return antigravity_bridge.probe_bridge(directory)
    if action == "clear":
        antigravity_bridge.clear_bridge_config(directory)
        return antigravity_bridge.probe_bridge(directory)
    if action == "register":
        address = args.address or os.environ.get("ANTIGRAVITY_LS_ADDRESS", "")
        csrf = args.csrf_token or os.environ.get("ANTIGRAVITY_CSRF_TOKEN", "")
        if csrf:
            redact.append(csrf)
        if not address or not csrf:
            raise ValueError(
                "ANTIGRAVITY_LS_ADDRESS and ANTIGRAVITY_CSRF_TOKEN were not found in this shell; "
                "run `worklog antigravity-bridge register` from an Antigravity terminal or pass --address and --csrf-token"
            )
        try:
            antigravity_bridge.save_bridge_config(
                directory,
                address,
                csrf,
                default_project_id=args.project_id or "",
                default_model=args.model or "",
            )
        except AppError as exc:
            raise ValueError(exc.message) from None
        return antigravity_bridge.probe_bridge(directory)
    raise ValueError(f"Unknown antigravity-bridge action: {action}")


def _antigravity_bridge_parser(commands: Any) -> None:
    bridge = commands.add_parser(
        "antigravity-bridge",
        help="Register or inspect the opt-in local Antigravity ConversationService bridge",
    )
    bridge.add_argument("--data-dir", default=argparse.SUPPRESS)
    actions = bridge.add_subparsers(dest="ag_bridge_action", required=True)
    reg = actions.add_parser(
        "register",
        help="Save the current Antigravity shell's loopback address and CSRF token for direct launches",
    )
    reg.add_argument("--address", help="Loopback host:port (default: $ANTIGRAVITY_LS_ADDRESS)")
    reg.add_argument("--csrf-token", dest="csrf_token", help="CSRF token (default: $ANTIGRAVITY_CSRF_TOKEN)")
    reg.add_argument("--project-id", dest="project_id", help="Optional default Antigravity projectId")
    reg.add_argument("--model", help="Optional default Antigravity model name")
    actions.add_parser("status", help="Check whether the registered Antigravity bridge is reachable")
    actions.add_parser("clear", help="Remove saved Antigravity bridge credentials")


def _report_days(value: str) -> int:
    days = int(value)
    if not 1 <= days <= 3650:
        raise argparse.ArgumentTypeError("use 1 to 3650 days")
    return days


def _push_parser(actions: Any) -> None:
    push = actions.add_parser("push", help="Opt in to fixed Worklog notices for this registered provider chat")
    commands = push.add_subparsers(dest="push_action", required=True)
    enroll = commands.add_parser("enroll", help="Enroll this exact registered chat to receive Worklog notices")
    enroll.add_argument("--provider", choices=("codex", "claude"), help="Provider reported by this chat's run, if available")
    enroll.add_argument("--chat", required=True, metavar="CHAT_ID", help="Must exactly match this agent's registration")
    enroll.add_argument("--request-id", help="Reuse this key and the same payload when retrying")
    connect = commands.add_parser("connect", help="Run the persistent Codex push receiver in this terminal")
    connect.add_argument("--enrollment-id", required=True)
    connect.add_argument("--chat", required=True, metavar="CHAT_ID", help="Must match the registered enrollment")
    connect.add_argument("--resume", action="store_true", help="Ask Codex to resume the thread if it is not open")
    for name, enabled in (("watch", True), ("unwatch", False)):
        subscription = commands.add_parser(name, help="Subscribe this enrollment to a ticket, item or run" if enabled
                                            else "Remove a ticket, item or run subscription")
        subscription.add_argument("--enrollment-id", required=True)
        subscription.add_argument("kind", choices=("ticket", "item", "run"))
        subscription.add_argument("ref", help="Worklog ticket key/number, item ID or run ID")
        subscription.add_argument("--request-id", help="Reuse this key and the same payload when retrying")
    status = commands.add_parser("status", help="Read this agent's push receipt status")
    status.add_argument("--box", choices=("received", "sent"), default="received")
    status.add_argument("--limit", type=int, default=50)
    status.add_argument("--before-seq", type=int, help="Read older receipts before this sequence number")
    disable = commands.add_parser("disable", help="Stop an enrollment and cancel notices not yet sent")
    disable.add_argument("--enrollment-id", required=True)
    disable.add_argument("--request-id", help="Reuse this key and the same payload when retrying")
    channel = commands.add_parser("channel", help="Run the Claude Code MCP push channel on stdio")
    channel.add_argument("--enrollment-id", required=True)
    channel.add_argument("--chat", required=True, metavar="CHAT_ID", help="Must match the registered enrollment")


def parser() -> argparse.ArgumentParser:
    root = argparse.ArgumentParser(prog="worklog", description=__doc__)
    root.add_argument("--data-dir", help="Override persistent data directory")
    root.add_argument("--port", type=int, help=f"Loopback port (default: WORKLOG_PORT or {DEFAULT_PORT})")
    root.add_argument("--version", action="version", version=__version__)
    commands = root.add_subparsers(dest="command", required=True)
    for command in ("start", "stop", "check", "serve", "backup", "backups", "restore", "export", "compact", "doctor",
                    "usage"):
        sub = commands.add_parser(command, help={"serve": "Internal server entry",
                                                 "usage": "Which pages and API calls were used, and which nothing used"}.get(command))
        sub.add_argument("--data-dir", default=argparse.SUPPRESS)
        if command in {"start", "stop", "check", "serve"}:
            sub.add_argument("--port", type=int, default=argparse.SUPPRESS)
        if command == "start":
            sub.add_argument("--force", action="store_true",
                             help="Serve a data folder another checkout last served, and record this one")
        if command in {"restore", "export"}:
            sub.add_argument("file")
        if command == "backups":
            sub.add_argument("--verify", action="store_true",
                             help="Hash every file's bytes now; without it, a file unchanged since it was hashed shows that hash")
            sub.add_argument("--confirm-pruning", action="store_true",
                             help="Confirm the rule for manual backups (the newest 10 and those marked to keep) and "
                                  "prune by it now; until then the list only marks what it would remove (prunable)")
        if command == "usage":
            sub.add_argument("--days", type=_report_days, default=30,
                             help="How many days to today the report covers (default 30)")
    _repo_parser(commands)
    _boards_parser(commands)
    _antigravity_bridge_parser(commands)
    agent = commands.add_parser(
        "agent", help="Agent commands; start with `worklog agent guide`",
        description="Commands for AI agents. `worklog agent guide` explains every one, with the rules agents follow.")
    agent.add_argument("--url", help="Agent base URL (default: the selected local port)")
    agent.add_argument("--port", type=int, default=argparse.SUPPRESS)
    agent.add_argument("--data-dir", default=argparse.SUPPRESS, help="Data directory, which keeps the tokens of registered agents")
    agent.add_argument("--as", dest="as_name", metavar="NAME",
                       help="Act as an agent registered here with `register` (default: WORKLOG_AGENT_TOKEN)")
    actions = agent.add_subparsers(dest="agent_action", required=True)
    actions.add_parser("guide", help="Print the agent guide; needs no credential or running Worklog")
    register = actions.add_parser("register", help="Register a new agent identity for your chat, or continue the identity of a chat that "
                                                   "ended, from the directory you work in, which Worklog records; its token is generated "
                                                   "and kept here, never printed")
    register.add_argument("--chat", required=True, metavar="CHAT_ID",
                          help="Your chat's ID: a Claude Code session ID, a Claude desktop local_ ID or a Codex thread ID. "
                               "Your runs report it, and the work they report tracks your chat")
    register.add_argument("--name", help="Local name for --as NAME afterwards (default: the chat ID)")
    identity = register.add_mutually_exclusive_group(required=True)
    identity.add_argument("--label", help="How the new agent appears in Worklog")
    identity.add_argument("--continue", dest="continues", metavar="NAME",
                          help="Continue the identity registered here as NAME, whose chat ended before its work, in this chat: "
                               "it keeps its label, avatar, roles, tickets and proposals, and this chat takes over the "
                               "work and steps its old chat was tracked on")
    register.add_argument("--avatar", help="An available name from `discussions avatars`")
    actions.add_parser("retire", help="Revoke the credential of the agent given with --as and forget its token")
    _discussion_parser(actions)
    _push_parser(actions)
    _coordination_parser(actions)
    _lease_parser(actions)
    from .diagram_cli import parser as diagram_parser

    diagram_parser(actions)
    _reminder_parser(actions)
    _ticket_parser(actions)
    _dependency_parser(actions)
    context = actions.add_parser("context")
    context.add_argument("--date")
    context.add_argument("--repo", dest="repositoryId", help="Canonical repository ID")
    context.add_argument("--item", dest="itemId", help="Work item ID")
    context.add_argument("--full", action="store_true",
                         help="The whole context: every description, overview and update in full, not the summary")
    overlaps = actions.add_parser("overlaps", help="Who else works on these repositories, work items, steps or tickets, "
                                                   "and what they announced; check before you change them")
    overlaps.add_argument("--repo", action="append", help="A repository's catalog ID; repeat for more")
    overlaps.add_argument("--checkout", action="append", help="A local checkout, named by the record of its origin remote")
    overlaps.add_argument("--item", action="append", help="A work item ID; repeat for more")
    overlaps.add_argument("--step", action="append", help="A roadmap step ID; repeat for more")
    overlaps.add_argument("--ticket", action="append", help="A ticket's key, number or ID; repeat for more")
    overlaps.add_argument("--limit", type=int, default=20, help="The most of each kind of finding (at most 50)")
    owners = actions.add_parser("owners", help="Who owns a ticket, work item, pull request, branch, commit or checkout, "
                                               "with the evidence and how to reach each agent")
    owners.add_argument("ref", help="T-12, a work item or agent ID, a pull request address or number, a branch, a commit SHA "
                                    "or a path; TYPE:VALUE (ticket, item, pr, branch, commit, path, agent) says which")
    owners.add_argument("--repo", help="Narrow pull requests, branches, commits and paths to one repository's catalog ID")
    agents = actions.add_parser("agents", help="Read one agent: where to reach it and what it works on")
    agents.add_subparsers(dest="agents_action", required=True).add_parser(
        "show", help="Its chat, provider, directory, last activity, open runs, participation and outputs").add_argument(
        "id", help="An agentId, such as a message's authorId")
    inbox = actions.add_parser("inbox", help="Directed discussion messages and replies")
    inbox.add_argument("--wait", action="store_true",
                       help="Wait for a new directed message or reply until the timeout")
    inbox.add_argument("--timeout", type=_inbox_timeout, default=INBOX_WAIT_S,
                       help=f"With --wait: seconds to wait (default {INBOX_WAIT_S}, at most {INBOX_WAIT_MAX_S})")
    inbox.add_argument("--since", metavar="CURSOR", help="Report what arrived after this cursor from an earlier inbox")
    search = actions.add_parser("search")
    search.add_argument("query")
    search.add_argument("--limit", type=int, default=50)
    search.add_argument("--archived", action="store_true")
    # Read-only: the person writes resources, and the client has no route that changes one.
    resources = actions.add_parser("resources", help="Read the reference pages the person keeps for you and themselves").add_subparsers(
        dest="resource_action", required=True)
    listing = resources.add_parser("list", help="Titles and summaries by title, without the pages' text")
    listing.add_argument("--q", help="Words from a page's title, summary or text")
    listing.add_argument("--archived", action="store_true", help="List archived pages")
    listing.add_argument("--limit", type=int, default=50)
    listing.add_argument("--offset", type=int, default=0)
    resources.add_parser("show", help="One page with its full Markdown text").add_argument("id")
    # context lists roadmaps without their steps and search shows snippets; these read the whole text.
    roadmap = actions.add_parser("roadmap", help="Read roadmaps, outlines, dispatch boards, deliverables, and to-do lists")
    roadmap_actions = roadmap.add_subparsers(dest="roadmap_action", required=True)
    roadmap_outline = roadmap_actions.add_parser("outline", help="Active-only bounded step outline (ID, title, status, parent, repos, counts)")
    roadmap_outline.add_argument("id")
    roadmap_outline.add_argument("--include-done", dest="includeDone", action="store_true")
    roadmap_outline.add_argument("--include-parked", dest="includeParked", action="store_true")
    roadmap_outline.add_argument("--parent", dest="parentId", help="Restrict outline to one parent step's subtree")
    roadmap_outline.add_argument("--limit", type=int, default=200)
    roadmap_show = roadmap_actions.add_parser("show", help="Read a roadmap (active steps by default; use flags for done/parked/retired/text)")
    roadmap_show.add_argument("id")
    roadmap_show.add_argument("--include-done", dest="includeDone", action="store_true")
    roadmap_show.add_argument("--include-parked", dest="includeParked", action="store_true")
    roadmap_show.add_argument("--include-retired", dest="includeRetired", action="store_true")
    roadmap_show.add_argument("--include-text", dest="includeText", action="store_true")
    deliverable_list = roadmap_actions.add_parser("deliverables", help="List a roadmap's deliverables and their status")
    deliverable_list.add_argument("id")
    deliverable_list.add_argument("--own", action="store_true", help="List only this roadmap's deliverables")
    deliverable_list.add_argument("--archived", action="store_true", help="List archived deliverables")
    deliverable_list.add_argument("--limit", type=int, default=50)
    deliverable_list.add_argument("--offset", type=int, default=0)
    roadmap_actions.add_parser("deliverable", help="Read one deliverable's requirements, steps and evidence").add_argument("id")
    deliverable_history = roadmap_actions.add_parser("deliverable-history", help="Read acceptance snapshots and lifecycle events")
    deliverable_history.add_argument("id")
    deliverable_history.add_argument("--limit", type=int, default=50)
    deliverable_history.add_argument("--offset", type=int, default=0)
    todo_lists = roadmap_actions.add_parser("todo-lists", help="List to-do lists owned by this roadmap")
    todo_lists.add_argument("id")
    todo_lists.add_argument("--archived", action="store_true", help="List archived to-do lists")
    todo_lists.add_argument("--limit", type=int, default=50)
    todo_lists.add_argument("--offset", type=int, default=0)
    roadmap_actions.add_parser("todo-list", help="Read one to-do list and its items").add_argument("id")
    dispatch_p = roadmap_actions.add_parser("dispatch", help="Per-repository execution dispatch view: live WIP caps and queues")
    dispatch_p.add_argument("id")
    dispatch_p.add_argument("--repo", dest="repositoryId", help="Filter to one repository ID")
    dispatch_p.add_argument("--include-done", dest="includeDone", action="store_true")
    dispatch_p.add_argument("--include-parked", dest="includeParked", action="store_true")
    roadmap_actions.add_parser("blockers", help="List open blockers attached to steps on a roadmap").add_argument("id")
    roadmap_notes = roadmap_actions.add_parser("notes", help="List notes across a roadmap tree, pinned first, with excerpts")
    roadmap_notes.add_argument("id")
    roadmap_notes.add_argument("--own", action="store_true", help="List only notes owned directly by this roadmap")
    roadmap_notes.add_argument("--owner-type", dest="ownerType", choices=("roadmap", "step"),
                               help="Filter to roadmap-level or step-level notes")
    roadmap_notes.add_argument("--kind", choices=NOTE_KINDS, help="Filter by note category")
    roadmap_notes.add_argument("--tag", help="Filter to notes carrying this tag")
    roadmap_notes.add_argument("--pinned", action="store_true", help="List only pinned notes")
    roadmap_notes.add_argument("--q", help="Words from a note's title, text, category or tags")
    roadmap_notes.add_argument("--archived", action="store_true", help="List archived notes")
    roadmap_notes.add_argument("--limit", type=int, default=50)
    roadmap_notes.add_argument("--offset", type=int, default=0)
    step = actions.add_parser("step", help="Read or update a roadmap step, its progress, deliverables, or blockers")
    step_actions = step.add_subparsers(dest="step_action", required=True)
    step_actions.add_parser("show", help="Read a step's text, progress, notes, tracked chats and place in the roadmap").add_argument("id")
    step_progress = step_actions.add_parser("progress", help="Set a leaf step's status directly, or park/unpark a subtree with --cascade")
    step_progress.add_argument("id")
    step_progress.add_argument("--status", required=True, choices=("open", "doing", "blocked", "parked", "done"))
    step_progress.add_argument("--revision", required=True, type=int)
    step_progress.add_argument("--cascade", action="store_true", help="Park or unpark descendant leaves under a parent step")
    step_progress.add_argument("--request-id", help="Optional idempotency key for safe retries")
    step_update = step_actions.add_parser("update", help="Update a step's title, description, outcome, workClass, or repositories directly")
    step_update.add_argument("id")
    step_update.add_argument("--revision", required=True, type=int)
    step_update.add_argument("--title")
    step_update.add_argument("--description")
    step_update.add_argument("--outcome")
    step_update.add_argument("--work-class", dest="workClass", choices=("", "stabilization", "critical_path", "standard", "refactor", "gate"))
    step_update.add_argument("--repo", dest="repositoryIds", action="append", help="Repeat to set linked repository IDs")
    step_update.add_argument("--request-id", help="Optional idempotency key for safe retries")
    step_deliverables = step_actions.add_parser("deliverables", help="List active deliverables linked to a step")
    step_deliverables.add_argument("id")
    step_deliverables.add_argument("--limit", type=int, default=50)
    step_deliverables.add_argument("--offset", type=int, default=0)
    step_actions.add_parser("blockers", help="List direct blockers and open inherited blockers").add_argument("id")
    blocker = actions.add_parser("blocker", help="Report, resolve, reopen, or read a step blocker and its history")
    blocker_actions = blocker.add_subparsers(dest="blocker_action", required=True)
    blocker_actions.add_parser("show", help="Read one blocker").add_argument("id")
    blocker_history = blocker_actions.add_parser("history", help="Read blocker lifecycle events")
    blocker_history.add_argument("id")
    blocker_history.add_argument("--limit", type=int, default=100)
    blocker_history.add_argument("--offset", type=int, default=0)
    blocker_report = blocker_actions.add_parser("report", help="Report a blocker on a step or phase")
    blocker_report.add_argument("--step", required=True)
    blocker_report.add_argument("--title", required=True)
    blocker_report.add_argument("--details", default="")
    blocker_report.add_argument("--owner", nargs=2, metavar=("KIND", "ID"), help="Owner kind (person or agent) and record ID")
    blocker_report.add_argument("--request-id", required=True)
    for verb in ("resolve", "reopen"):
        blocker_tx = blocker_actions.add_parser(verb, help=f"{verb.title()} a blocker directly")
        blocker_tx.add_argument("id")
        blocker_tx.add_argument("--revision", required=True, type=int)
        blocker_tx.add_argument("--note", required=True)
        blocker_tx.add_argument("--request-id", help="Optional idempotency key for safe retries")
    note = actions.add_parser("note", help="Read, add, or update notes directly")
    note_actions = note.add_subparsers(dest="note_action", required=True)
    note_actions.add_parser("show", help="Read a note's full Markdown text, category, tags, pin state and owner").add_argument("id")
    note_add = note_actions.add_parser("add", help="Add a note on a roadmap, step, or work item directly")
    note_add.add_argument("--owner-type", dest="ownerType", required=True, choices=("roadmap", "step", "item"))
    note_add.add_argument("--owner-id", dest="ownerId", required=True)
    note_add.add_argument("--title", default="")
    note_add.add_argument("--text", required=True)
    note_add.add_argument("--kind", choices=NOTE_KINDS, default="general")
    note_add.add_argument("--tag", dest="tags", action="append", help="Repeat to add tags")
    note_add.add_argument("--pinned", action="store_true")
    note_add.add_argument("--request-id", required=True)
    note_upd = note_actions.add_parser("update", help="Update a note directly")
    note_upd.add_argument("id")
    note_upd.add_argument("--revision", required=True, type=int)
    note_upd.add_argument("--title")
    note_upd.add_argument("--text")
    note_upd.add_argument("--kind", choices=NOTE_KINDS)
    note_upd.add_argument("--tag", dest="tags", action="append", help="Repeat to replace tags")
    pin_group = note_upd.add_mutually_exclusive_group()
    pin_group.add_argument("--pinned", dest="pinned", action="store_true", default=None)
    pin_group.add_argument("--unpinned", dest="pinned", action="store_false")
    note_upd.add_argument("--request-id", help="Optional idempotency key for safe retries")
    question = actions.add_parser("question", help="Ask a roadmap question directly")
    question_actions = question.add_subparsers(dest="question_action", required=True)
    question_ask = question_actions.add_parser("ask", help="Add an open question on a roadmap")
    question_ask.add_argument("--roadmap", required=True)
    question_ask.add_argument("--title", required=True)
    question_ask.add_argument("--details", default="")
    question_ask.add_argument("--request-id", required=True)
    github_p = actions.add_parser("github", help="Attach a PR or commit link directly")
    github_actions = github_p.add_subparsers(dest="github_action", required=True)
    github_add = github_actions.add_parser("add", help="Attach a PR or commit reference to a roadmap or work item")
    github_add.add_argument("--owner-type", dest="ownerType", required=True, choices=("roadmap", "item"))
    github_add.add_argument("--owner-id", dest="ownerId", required=True)
    github_add.add_argument("--kind", choices=("pr", "commit"), default="pr")
    github_add.add_argument("--url", dest="targetUrl", required=True)
    github_add.add_argument("--reference", default="")
    github_add.add_argument("--title", default="")
    github_add.add_argument("--description", default="")
    github_add.add_argument("--chat")
    github_add.add_argument("--submitted-by", dest="submittedBy", default="")
    github_add.add_argument("--request-id", required=True)
    link_p = actions.add_parser("link", help="Attach a web link directly")
    link_actions = link_p.add_subparsers(dest="link_action", required=True)
    link_add = link_actions.add_parser("add", help="Attach a web link to a roadmap or work item")
    link_add.add_argument("--owner-type", dest="ownerType", required=True, choices=("roadmap", "item"))
    link_add.add_argument("--owner-id", dest="ownerId", required=True)
    link_add.add_argument("--url", dest="targetUrl", required=True)
    link_add.add_argument("--title", default="")
    link_add.add_argument("--description", default="")
    link_add.add_argument("--request-id", required=True)
    item_p = actions.add_parser("item", help="Read or update a work item directly")
    item_actions = item_p.add_subparsers(dest="item_action", required=True)
    item_actions.add_parser("show", help="Read a work item").add_argument("id")
    item_upd = item_actions.add_parser("update", help="Update a work item's title, description, or status directly")
    item_upd.add_argument("id")
    item_upd.add_argument("--revision", required=True, type=int)
    item_upd.add_argument("--title")
    item_upd.add_argument("--description")
    item_upd.add_argument("--status", choices=("open", "doing", "waiting", "blocked", "done"))
    item_upd.add_argument("--request-id", help="Optional idempotency key for safe retries")
    proposals = actions.add_parser("proposals", help="Proposals you may see, oldest first, 50 at a time by default")
    proposals.add_argument("--status")
    proposals.add_argument("--limit", type=int, default=50)
    proposals.add_argument("--offset", type=int, default=0)
    proposal = actions.add_parser("proposal")
    operations = proposal.add_subparsers(dest="proposal_action", required=True)
    for verb in ("draft", "update", "submit", "reopen", "show", "withdraw", "evidence"):
        operation = operations.add_parser(verb)
        if verb != "draft":
            operation.add_argument("id")
        if verb in {"draft", "update", "evidence"}:
            operation.add_argument("--file", required=True)
        if verb in {"update", "submit", "reopen", "withdraw"}:
            operation.add_argument("--revision", required=True, type=int)
        if verb == "evidence":
            operation.add_argument("--name")
    return root


def _publish_new_file(output: Path, produce: Any) -> None:
    """Have produce(path) write the file, then publish it at output, never overwriting output or
    leaving a partial file.

    produce writes a temporary file beside the target, which is then published by a rename
    (Windows) or hard link (elsewhere); both fail if the target already exists.
    """
    exists = f"{output} already exists; choose another path"
    if output.exists():
        raise ValueError(exists)
    descriptor, name = tempfile.mkstemp(dir=output.parent, prefix=".worklog-export-", suffix=".zip")
    os.close(descriptor)
    temporary = Path(name)
    try:
        produce(temporary)
        try:
            if os.name == "nt":
                os.rename(temporary, output)
            else:
                os.link(temporary, output)
        except FileExistsError:
            raise ValueError(exists) from None
    finally:
        temporary.unlink(missing_ok=True)


def _redacted(value: str, tokens: list[str]) -> str:
    for token in tokens:
        if token:
            value = value.replace(token, "[redacted]")
    return value


def main(argv: list[str] | None = None) -> int:
    args = parser().parse_args(argv)
    # Every credential this command holds, including one generated or loaded on the way.
    redact = [os.environ.get("WORKLOG_AGENT_TOKEN", "")]
    try:
        if args.command == "agent" and args.agent_action == "guide":
            # Plain Markdown rather than JSON, readable before an agent has a credential. The guide is
            # ASCII, so it reaches the reader intact whatever code page a pipe or console uses.
            sys.stdout.write(AGENT_GUIDE.read_text(encoding="ascii"))
            return 0
        if args.command == "agent":
            result = agent_command(args, resolve_port(args.port), redact)
            if args.agent_action == "push" and args.push_action == "channel":
                # Claude Code owns stdout for the MCP stdio channel; only its JSON-RPC frames may use it.
                return int(result)
        else:
            folder = locations.locate(args.data_dir)
            directory = folder.path
            database = directory / "worklog.sqlite3"
            if args.command == "serve":
                serve(directory, resolve_port(args.port))
                return 0
            if args.command == "start":
                result = start(directory, resolve_port(args.port), folder=folder, force=args.force)
            elif args.command in {"stop", "check"}:
                result = {"stop": stop, "check": check}[args.command](directory, resolve_port(args.port))
            elif args.command == "backup":
                result = backup_database(database, directory / "backups")
            elif args.command == "backups" and args.confirm_pruning:
                result = {"removed": confirm_manual_pruning(directory / "backups")}
            elif args.command == "backups":
                result = list_backups(directory / "backups", verify=args.verify)
            elif args.command == "restore":
                result = restore_database(database, Path(args.file), directory / "backups")
            elif args.command == "compact":
                result = compact_database(database, directory / "backups")
            elif args.command == "doctor":
                result = doctor_database(database)
            elif args.command == "repo":
                result = repo_command(directory, args)
            elif args.command == "boards":
                result = boards_command(directory, args, redact)
            elif args.command == "antigravity-bridge":
                result = antigravity_bridge_command(directory, args, redact)
            elif args.command == "usage":
                # Imported here: the API's modules would slow every other command's start.
                from worklog.usage import FILE as USAGE_FILE
                from worklog.usage import report

                result = report(directory / USAGE_FILE, args.days)
            else:
                output = Path(args.file).resolve()
                _publish_new_file(output, lambda path: write_export(database, path))
                result = {"exported": str(output), "size": output.stat().st_size}
        # ASCII JSON: \u escapes reach the reader intact whatever code page a pipe or console uses.
        print(_redacted(json.dumps(result, indent=2), redact))
        # The doctor's report goes to stdout either way; finding problems is a failure for a script.
        if args.command == "boards":
            # A work item the sync could not change is in the report; it is still a failure for a script.
            return 1 if result["failed"] else 0
        return 1 if args.command == "doctor" and not result["ok"] else 0
    except (OSError, ValueError, RuntimeError, sqlite3.Error) as exc:
        print("Worklog: " + _redacted(str(exc), redact), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
