"""Prepare and reopen provider chats linked to human-owned Worklog items, and open the chat of an
agent a request waits on.

The provider CLI creates each session once. Worklog persists an idempotent launch receipt before
starting that process, then atomically links the returned chat and completes the receipt.
"""

from __future__ import annotations

import atexit
import hashlib
import json
import logging
import os
import re
import shutil
import signal
import sqlite3
import subprocess
import sys
import threading
import tomllib
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import quote

from . import antigravity_bridge, antigravity_sessions
from .claude_settings import require_claude_settings
from .common import AppError, event, now
from .db import Database
from .leases import LeaseService, policy_record, repository_slot_summaries
from .local_session_discovery import discover_local_sessions
from .models import CLAUDE_PERMISSION_MODES, CLAUDE_SESSION_EFFORTS, CODEX_SANDBOX_MODES
from .records import get_item
from .registry import AgentRegistry
from .repository_links import linked_repositories
from .services import WorkService
from .session_context import (
    build_default_step_prompt,
    build_handoff_brief,
    build_step_advisories,
    cli_attach_command,
    compose_background_prompt,
    step_context,
)
from .session_identities import (
    AGENT_NAME_RE,
    bind_identity_chat,
    continue_existing_identity,
    find_agent_slug,
    grant_sandbox_read,
    list_continuable_agents,
    provision_new_identity,
    token_store_dir,
)
from .transcripts import TranscriptReader

RECEIPT_PREFIX = "session-launch:"
PREPARE_TIMEOUT_SECONDS = 90
OPEN_TIMEOUT_SECONDS = 30
CHILD_ENVIRONMENT = frozenset({
    "SYSTEMROOT", "WINDIR", "COMSPEC", "PATH", "PATHEXT", "TEMP", "TMP",
    "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA",
    "PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMW6432", "SYSTEMDRIVE", "USERNAME",
    "OS", "PROCESSOR_ARCHITECTURE", "PROCESSOR_ARCHITEW6432", "NUMBER_OF_PROCESSORS",
})
logger = logging.getLogger("worklog")
_SESSION_ID = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")


class _ProviderFailure(RuntimeError):
    """A provider failure with no provider output attached."""


@dataclass(frozen=True)
class _LaunchJob:
    launcher: SessionLauncher
    identity: str
    actor: dict[str, Any]
    provider: str
    item_id: str
    item_title: str
    cwd: str
    prompt: str
    requested_options: dict[str, str]
    prepare: Callable[[str, str, str, dict[str, str]], tuple[str, str]]
    target_kind: str = "item"
    roadmap_id: str | None = None
    launch_mode: str = "prepare"
    permission_mode: str = ""
    agent_info: dict[str, Any] | None = None


def _safe_session_id(value: Any) -> str:
    if not isinstance(value, str) or not _SESSION_ID.fullmatch(value):
        raise _ProviderFailure("provider returned an invalid session identifier")
    return str(uuid.UUID(value))


def _clean_model(value: Any) -> str:
    if not isinstance(value, str):
        return ""
    value = value.strip()
    if len(value) > 200 or any(ord(ch) < 32 for ch in value):
        return ""
    return value


def _chat_title(provider: str, item_title: str) -> str:
    prefix = f"{provider.title()} — "
    return (prefix + item_title).encode("utf-8")[:1000].decode("utf-8", errors="ignore")

def _cli_executable(name: str) -> str:
    for candidate in (shutil.which(f"{name}.exe"), shutil.which(name)):
        if candidate and Path(candidate).suffix.lower() not in {".cmd", ".bat", ".ps1"}:
            return candidate
    raise FileNotFoundError(f"{name} CLI is unavailable")


def _codex_executable() -> list[str]:
    direct = None
    for candidate in (shutil.which("codex.exe"), shutil.which("codex")):
        if candidate and Path(candidate).suffix.lower() not in {".cmd", ".bat", ".ps1"}:
            direct = candidate
            break
    if direct:
        return [direct]

    npm_roots: list[Path] = []
    for wrapper in (shutil.which("codex.ps1"), shutil.which("codex.cmd"), shutil.which("codex.bat")):
        if wrapper:
            npm_roots.append(Path(wrapper).parent)
    appdata = os.environ.get("APPDATA")
    if appdata:
        npm_roots.append(Path(appdata) / "npm")

    for root in npm_roots:
        package = root / "node_modules" / "@openai" / "codex"
        native = (package / "node_modules" / "@openai" / "codex-win32-x64" / "vendor" /
                  "x86_64-pc-windows-msvc" / "bin" / "codex.exe")
        if native.is_file():
            return [str(native)]
        script = package / "bin" / "codex.js"
        node = shutil.which("node.exe") or shutil.which("node")
        if script.is_file() and node:
            return [node, str(script)]
    raise FileNotFoundError("Codex CLI is unavailable")


def _child_environment(provider: str, *, data_dir: Path | None = None, port: int | None = None) -> dict[str, str]:
    # Use the desktop subscription's saved profile, never unrelated service credentials or
    # alternate API/cloud authentication inherited by the Worklog server.
    profile = "CODEX_HOME" if provider == "codex" else "CLAUDE_CONFIG_DIR"
    allowed = CHILD_ENVIRONMENT | {profile}
    env = {name: value for name, value in os.environ.items() if name.upper() in allowed}
    # A launched agent's `worklog agent --as NAME` finds its token under this instance's data folder.
    # Name it rather than leave the CLI to the user-level variable, which a sandboxed child may not
    # read and so would land on the default folder, where no token is.
    if data_dir is not None:
        env["WORKLOG_DATA_DIR"] = str(data_dir)
    if port is not None:
        env["WORKLOG_PORT"] = str(port)
    return env


def _slot_header(
    *,
    repo_name: str,
    repo_id: str,
    slot_index: int | None,
    max_slots: int,
    worktree_path: str,
    branch: str,
    lease_id: str,
    revision: int,
) -> str:
    slot_desc = f"{slot_index}/{max_slots}" if slot_index is not None else f"?/{max_slots}"
    lines = [
        "Worklog Checkout Slot Assignment:",
        f"- Repository: {repo_name} ({repo_id})",
        f"- Slot: {slot_desc}",
        f"- Worktree Path: {worktree_path or '(logical lease)'}",
        f"- Branch: {branch or '(unassigned)'}",
        f"- Lease ID: {lease_id}",
    ]
    if worktree_path:
        lines.append(f"- Edit files strictly inside {worktree_path}; never edit the read-only base checkout.")
    lines.append(
        f"- Renew if needed: worklog agent --as NAME leases renew {lease_id} --revision {revision} --request-id lease-renew-{lease_id[:8]}"
    )
    lines.append(
        f"- Release after pushing PR: worklog agent --as NAME leases release {lease_id} --revision {revision} --request-id lease-rel-{lease_id[:8]}"
    )
    return "\n".join(lines)


def _antigravity_brief(
    target_id: str,
    target_title: str,
    task_prompt: str,
    slot_header: str,
    *,
    target_kind: str = "item",
    agent_slug: str | None = None,
    worklog_port: int = 8877,
    data_dir: Path | None = None,
) -> str:
    prefix = f"Worklog step {target_id}: {target_title}" if target_kind == "step" else f"Worklog item {target_id}: {target_title}"
    if agent_slug:
        return compose_background_prompt(
            target_label=prefix,
            user_prompt=task_prompt,
            slot_header=slot_header,
            agent_slug=agent_slug,
            step_id=target_id if target_kind == "step" else None,
            item_id=target_id if target_kind == "item" else None,
            worklog_port=worklog_port,
            data_dir=data_dir,
        ) + "\n"
    header = f"\n\n{slot_header}" if slot_header else ""
    return f"{prefix}{header}\n\nTask request:\n{task_prompt}\n"


def _initialization_prompt(
    target_id: str,
    title: str,
    task_prompt: str,
    slot_header: str = "",
    *,
    target_kind: str = "item",
) -> str:
    header = f"\n\n{slot_header}" if slot_header else ""
    noun = "roadmap step" if target_kind == "step" else "item"
    return (
        f"This desktop chat is being prepared for Worklog {noun} {target_id}: {title}{header}\n\n"
        f"Task request to retain as context:\n{task_prompt}\n\n"
        "This is preparation only. Do not inspect files, use tools, run commands, or begin task work. "
        "Respond exactly WORKLOG_READY, then wait. Begin only after the user sends a separate "
        "message containing Continue in this desktop chat."
    )


def _process_options(*, new_console: bool = False) -> dict[str, Any]:
    if os.name != "nt":
        return {"start_new_session": True}
    if new_console:
        startupinfo = subprocess.STARTUPINFO()
        startupinfo.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        startupinfo.wShowWindow = 0
        return {
            "creationflags": getattr(subprocess, "CREATE_NEW_CONSOLE", 0),
            "startupinfo": startupinfo,
        }
    return {
        "creationflags": (getattr(subprocess, "CREATE_NO_WINDOW", 0) |
                          getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)),
    }


def _kill_owned_tree(process: subprocess.Popen[bytes]) -> None:
    """Terminate only the provider process started by this service and its descendants."""
    if process.poll() is not None:
        return
    if sys.platform == "win32":
        taskkill = shutil.which("taskkill.exe") or "taskkill.exe"
        try:
            subprocess.run(
                [taskkill, "/T", "/F", "/PID", str(process.pid)],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=5,
                check=False,
                shell=False,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        except Exception:
            try:
                process.kill()
            except OSError:
                pass
        return
    try:
        os.killpg(process.pid, signal.SIGKILL)
    except OSError:
        try:
            process.kill()
        except OSError:
            pass


_ACTIVE_PROCESSES: set[subprocess.Popen[bytes]] = set()
_ACTIVE_LOCK = threading.Lock()


def _stop_active_processes() -> None:
    with _ACTIVE_LOCK:
        processes = list(_ACTIVE_PROCESSES)
    for process in processes:
        _kill_owned_tree(process)
        try:
            process.wait(timeout=2)
        except (OSError, subprocess.TimeoutExpired):
            try:
                process.kill()
            except OSError:
                pass


atexit.register(_stop_active_processes)


def _run_cli(
    command: list[str],
    *,
    cwd: str,
    env: dict[str, str],
    input_bytes: bytes | None,
    timeout: int,
    capture_output: bool,
    new_console: bool = False,
) -> subprocess.CompletedProcess[bytes]:
    options: dict[str, Any] = {
        "cwd": cwd,
        "env": env,
        "stdin": subprocess.PIPE if input_bytes is not None else None,
        "stdout": subprocess.PIPE if capture_output else None,
        "stderr": subprocess.PIPE if capture_output else None,
        "close_fds": True,
        "shell": False,
        **_process_options(new_console=new_console),
    }
    process = subprocess.Popen(command, **options)
    with _ACTIVE_LOCK:
        _ACTIVE_PROCESSES.add(process)
    try:
        try:
            stdout, stderr = process.communicate(input=input_bytes, timeout=timeout)
        except subprocess.TimeoutExpired as exc:
            _kill_owned_tree(process)
            try:
                stdout, stderr = process.communicate(timeout=5)
            except subprocess.TimeoutExpired:
                try:
                    process.kill()
                except OSError:
                    pass
                try:
                    stdout, stderr = process.communicate(timeout=2)
                except subprocess.TimeoutExpired:
                    stdout, stderr = None, None
            raise subprocess.TimeoutExpired(command, timeout, output=stdout, stderr=stderr) from exc
        return subprocess.CompletedProcess(command, process.returncode, stdout, stderr)
    finally:
        with _ACTIVE_LOCK:
            _ACTIVE_PROCESSES.discard(process)


_CODEX_SANDBOX_MODES = frozenset({"read-only", "workspace-write", "danger-full-access"})
_MAX_CODEX_CONFIG_BYTES = 262_144


def _codex_configured_sandbox(env: dict[str, str]) -> tuple[str, bool]:
    """Read the user's configured Codex sandbox_mode so push-woken chats start children inherit it.

    Never elevates past what the user configured in CODEX_HOME/config.toml; falls back to read-only.
    """
    codex_home_raw = env.get("CODEX_HOME")
    if codex_home_raw:
        codex_home = Path(codex_home_raw)
    else:
        home_raw = env.get("USERPROFILE") or env.get("HOME")
        codex_home = (Path(home_raw) if home_raw else Path.home()) / ".codex"
    config_path = codex_home / "config.toml"
    try:
        if not config_path.is_file() or config_path.stat().st_size > _MAX_CODEX_CONFIG_BYTES:
            return "read-only", False
        parsed = tomllib.loads(config_path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, tomllib.TOMLDecodeError, ValueError):
        return "read-only", False
    if not isinstance(parsed, dict):
        return "read-only", False
    mode = parsed.get("sandbox_mode")
    if not isinstance(mode, str) or mode not in _CODEX_SANDBOX_MODES:
        return "read-only", False
    ws = parsed.get("sandbox_workspace_write")
    network_access = mode == "workspace-write" and isinstance(ws, dict) and ws.get("network_access") is True
    return mode, network_access


def _prepare_session(
    provider: str, cwd: str, prompt: str, requested_options: dict[str, str] | None = None,
    *, allow_non_git: bool = False,
) -> tuple[str, str]:
    """Create one completed, ready-only provider turn and return its durable session ID and model."""
    options = requested_options or {}
    requested_model = options.get("requestedModel")
    reasoning_effort = options.get("reasoningEffort")
    if provider == "codex":
        child_env = _child_environment(provider)
        sandbox_mode = "read-only"
        ws_network = False
        if allow_non_git:
            # Codex CLI persists the preparation turn's sandbox policy onto the thread and replays
            # it when `codex queue --resume` wakes the session. Inherit the user's configured
            # sandbox_mode here while keeping all tools disabled for this preparation turn.
            sandbox_mode, ws_network = _codex_configured_sandbox(child_env)
        command = [
            *_codex_executable(), "exec", "--json", "--sandbox", sandbox_mode,
            "--ignore-user-config", "--disable", "shell_tool", "--disable", "multi_agent",
            "--disable", "apps", "--disable", "plugins",
            "--disable", "skill_mcp_dependency_install",
            "-c", 'web_search="disabled"',
        ]
        if ws_network:
            command.extend(["-c", "sandbox_workspace_write.network_access=true"])
        if allow_non_git:
            command.append("--skip-git-repo-check")
        if requested_model:
            command.extend(["--model", requested_model])
        if reasoning_effort:
            command.extend(["-c", f"model_reasoning_effort={json.dumps(reasoning_effort)}"])
        command.append("-")
        completed = _run_cli(
            command,
            cwd=cwd,
            env=child_env,
            input_bytes=prompt.encode("utf-8"),
            timeout=PREPARE_TIMEOUT_SECONDS,
            capture_output=True,
        )
        if completed.returncode != 0:
            raise _ProviderFailure("Codex did not complete session preparation")
        thread_id = ""
        model: Any = ""
        turn_completed = False
        output = (completed.stdout or b"").decode("utf-8-sig", errors="replace")
        for line in output.splitlines():
            try:
                event = json.loads(line)
            except (TypeError, ValueError):
                continue
            if not isinstance(event, dict):
                continue
            if event.get("type") == "thread.started":
                thread = event.get("thread")
                candidate = event.get("thread_id")
                if not isinstance(candidate, str) and isinstance(thread, dict):
                    candidate = thread.get("id")
                if isinstance(candidate, str):
                    thread_id = candidate
            elif event.get("type") == "turn.started":
                turn = event.get("turn")
                if isinstance(turn, dict) and isinstance(turn.get("model"), str):
                    model = turn["model"]
                elif isinstance(event.get("model"), str):
                    model = event["model"]
            elif event.get("type") == "turn.completed":
                turn_completed = True
        if not turn_completed:
            raise _ProviderFailure("Codex did not confirm session preparation")
        return _safe_session_id(thread_id), _clean_model(model)

    if provider == "claude":
        session_id = str(uuid.uuid4())
        command = [
            _cli_executable("claude"), "-p", "--session-id", session_id,
            "--output-format", "json", "--max-turns", "1", "--tools", "",
        ]
        if requested_model:
            command.extend(["--model", requested_model])
        if reasoning_effort:
            command.extend(["--effort", reasoning_effort])
        completed = _run_cli(
            command,
            cwd=cwd,
            env=_child_environment(provider),
            input_bytes=prompt.encode("utf-8"),
            timeout=PREPARE_TIMEOUT_SECONDS,
            capture_output=True,
        )
        if completed.returncode != 0:
            raise _ProviderFailure("Claude did not complete session preparation")
        try:
            result = json.loads((completed.stdout or b"").decode("utf-8-sig", errors="replace"))
        except (TypeError, ValueError) as exc:
            raise _ProviderFailure("Claude did not return a session receipt") from exc
        if not isinstance(result, dict) or result.get("is_error"):
            raise _ProviderFailure("Claude did not confirm session preparation")
        reported_id = result.get("session_id")
        if not isinstance(reported_id, str) or _safe_session_id(reported_id) != session_id:
            raise _ProviderFailure("Claude returned an invalid session identifier")
        return session_id, _clean_model(result.get("model"))

    raise _ProviderFailure("Unsupported provider")


def _open_desktop(provider: str, cwd: str, chat_id: str) -> None:
    """Open an already prepared chat, waiting for the provider handoff to finish."""
    chat_id = _safe_session_id(chat_id)
    if provider == "codex":
        uri = f"codex://threads/{quote(chat_id, safe='-')}"
        startfile = getattr(os, "startfile", None)
        if startfile is None:
            raise OSError("Codex desktop URL handling is unavailable")
        startfile(uri)
        return

    if provider == "claude":
        command = [_cli_executable("claude"), "--desktop", "--resume", chat_id]
        completed = _run_cli(
            command,
            cwd=cwd,
            env=_child_environment(provider),
            input_bytes=None,
            timeout=OPEN_TIMEOUT_SECONDS,
            capture_output=False,
            new_console=True,
        )
        if completed.returncode != 0:
            raise _ProviderFailure("Claude Desktop did not accept the prepared chat")
        return

    raise _ProviderFailure("Unsupported provider")


def _build_claude_background_command(
    session_id: str,
    title: str,
    permission_mode: str,
    requested_options: dict[str, str] | None = None,
) -> list[str]:
    options = requested_options or {}
    perm = permission_mode if permission_mode in CLAUDE_PERMISSION_MODES else "acceptEdits"
    command = [
        _cli_executable("claude"),
        "-p",
        "--session-id",
        session_id,
        "--name",
        title[:120],
        "--permission-mode",
        perm,
        "--output-format",
        "json",
    ]
    if options.get("requestedModel"):
        command.extend(["--model", options["requestedModel"]])
    if options.get("reasoningEffort"):
        command.extend(["--effort", options["reasoningEffort"]])
    return command


def _build_codex_background_command(
    sandbox_mode: str,
    requested_options: dict[str, str] | None = None,
    *,
    env: dict[str, str],
    allow_non_git: bool = False,
) -> list[str]:
    options = requested_options or {}
    sandbox = sandbox_mode if sandbox_mode in CODEX_SANDBOX_MODES else "workspace-write"
    _, ws_network = _codex_configured_sandbox(env)
    command = [*_codex_executable(), "exec", "--json", "--sandbox", sandbox]
    if sandbox == "workspace-write" and ws_network:
        command.extend(["-c", "sandbox_workspace_write.network_access=true"])
    if allow_non_git:
        command.append("--skip-git-repo-check")
    if options.get("requestedModel"):
        command.extend(["--model", options["requestedModel"]])
    if options.get("reasoningEffort"):
        command.extend(["-c", f"model_reasoning_effort={json.dumps(options['reasoningEffort'])}"])
    command.append("-")
    return command


def _spawn_background_process(
    command: list[str],
    *,
    cwd: str,
    env: dict[str, str],
) -> subprocess.Popen[bytes]:
    process = subprocess.Popen(
        command,
        cwd=cwd,
        env=env,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        close_fds=True,
        shell=False,
        **_process_options(),
    )
    with _ACTIVE_LOCK:
        _ACTIVE_PROCESSES.add(process)
    return process


def _stop_external_claude_bg(handle: str, cwd: str) -> None:
    if not handle.startswith("claude-bg:"):
        return
    bg_id = handle.removeprefix("claude-bg:").strip()
    if not bg_id or any(ch.isspace() or ord(ch) < 32 for ch in bg_id):
        return
    try:
        _run_cli(
            [_cli_executable("claude"), "stop", bg_id],
            cwd=cwd or str(Path.home()),
            env=_child_environment("claude"),
            input_bytes=None,
            timeout=15,
            capture_output=True,
        )
    except Exception:
        logger.warning("Stopping external claude --bg handle failed", exc_info=True)


def _extract_codex_thread_id(event_obj: dict[str, Any]) -> str | None:
    if event_obj.get("type") != "thread.started":
        return None
    candidate = event_obj.get("thread_id")
    if not isinstance(candidate, str):
        thread = event_obj.get("thread")
        if isinstance(thread, dict):
            candidate = thread.get("id")
    if isinstance(candidate, str) and _SESSION_ID.fullmatch(candidate.strip()):
        return str(uuid.UUID(candidate.strip()))
    return None


def _extract_codex_model(event_obj: dict[str, Any]) -> str:
    if event_obj.get("type") != "turn.started":
        return ""
    turn = event_obj.get("turn")
    if isinstance(turn, dict) and isinstance(turn.get("model"), str):
        return _clean_model(turn["model"])
    return _clean_model(event_obj.get("model"))


def _local_session_id_is_valid(value: str) -> bool:
    clean = value.strip()
    if not clean or len(clean) > 500 or any(ch.isspace() or ord(ch) < 32 for ch in clean):
        return False
    return bool(_SESSION_ID.fullmatch(clean) or re.fullmatch(r"local_[0-9a-fA-F-]{8,128}", clean))

class SessionLauncher:
    """Durable launch receipts, repo-slot dispatch queueing, background runners, and session pairing."""

    def __init__(
        self,
        db: Database,
        work: WorkService,
        leases: LeaseService | None = None,
        *,
        transcripts: TranscriptReader | None = None,
        data_dir: Path | None = None,
        port: int = 8877,
    ):
        self.db, self.work, self.leases = db, work, leases
        self.transcripts = transcripts
        self.data_dir = Path(data_dir) if data_dir is not None else db.path.parent
        self.port = int(port)
        self.token = uuid.uuid4().hex
        self.lock = threading.RLock()
        self.workers: dict[str, threading.Thread] = {}
        self.bg_watchers: dict[str, threading.Thread] = {}
        self.bg_processes: dict[str, subprocess.Popen[bytes]] = {}
        self.stopping: set[str] = set()
        self.opening: set[str] = set()

    @staticmethod
    def _namespace(actor: dict) -> str:
        if actor.get("kind") != "human" or not actor.get("id"):
            raise AppError(403, "agent_scope", "Only the person starts desktop sessions")
        return RECEIPT_PREFIX + actor["id"]

    def _load(self, c: Any, identity: str, actor: dict) -> dict:
        if not re.fullmatch(r"[0-9a-f]{64}", identity):
            raise AppError(404, "not_found", "Session launch not found")
        row = c.execute("SELECT response_json FROM receipts WHERE actor_id=? AND key=?",
                        (self._namespace(actor), identity)).fetchone()
        if row is None:
            raise AppError(404, "not_found", "Session launch not found")
        return json.loads(row["response_json"])

    def _save(self, c: Any, identity: str, actor: dict, record: dict) -> None:
        changed = c.execute("UPDATE receipts SET response_json=? WHERE actor_id=? AND key=?",
                            (json.dumps(record), self._namespace(actor), identity))
        if changed.rowcount != 1:
            raise AppError(404, "not_found", "Session launch not found")

    @staticmethod
    def _dispatch_receipt(c: sqlite3.Connection, identity: str) -> dict:
        row = c.execute(
            "SELECT response_json FROM receipts WHERE actor_id=? AND key=?",
            (RECEIPT_PREFIX + "local-user", identity),
        ).fetchone()
        return json.loads(row["response_json"]) if row is not None else {}

    @staticmethod
    def _requested_options(provider: str, payload: dict) -> dict[str, str]:
        model = payload.get("model")
        effort = payload.get("reasoningEffort")
        if provider == "antigravity" and (model is not None or effort is not None):
            raise AppError(422, "validation", "Model and reasoning settings are available for Codex and Claude")
        if provider == "claude" and effort is not None and effort not in CLAUDE_SESSION_EFFORTS:
            raise AppError(422, "validation", "Choose low, medium, high, xhigh, or max for Claude",
                           {"reasoningEffort": "invalid"})
        return {key: value for key, value in (("requestedModel", model), ("reasoningEffort", effort))
                if value is not None}

    @staticmethod
    def _validate(
        payload: dict,
        *,
        default_launch_mode: str = "prepare",
        default_agent_mode: str = "none",
    ) -> dict[str, Any]:
        provider = payload.get("provider")
        repository_id = payload.get("repositoryId")
        cwd = payload.get("cwd")
        branch = str(payload.get("branch") or "").strip()
        mode = str(payload.get("mode") or "shared")
        priority = str(payload.get("priority") or "normal")
        prompt = payload.get("prompt")
        launch_mode = str(payload.get("launchMode") or default_launch_mode)
        raw_perm = payload.get("permissionMode")
        permission_mode = str(raw_perm).strip() if raw_perm is not None else ""
        agent_mode = str(payload.get("agentAssignmentMode") or default_agent_mode)
        agent_id = payload.get("agentId")
        agent_label = payload.get("agentLabel")
        ag_project_id = str(payload.get("antigravityProjectId") or "").strip()
        ag_model = str(payload.get("antigravityModel") or "").strip()

        if provider not in {"codex", "claude", "antigravity"}:
            raise AppError(422, "validation", "Choose Codex, Claude, or Antigravity")
        if repository_id is not None:
            if not isinstance(repository_id, str) or not repository_id.strip() or len(repository_id) > 200:
                raise AppError(422, "validation", "Invalid repositoryId", {"repositoryId": "invalid"})
            repository_id = repository_id.strip()
        if cwd is not None:
            if (not isinstance(cwd, str) or not cwd or len(cwd) > 2000 or "\0" in cwd or
                    not re.match(r"^[A-Za-z]:[\\/]", cwd)):
                raise AppError(422, "validation", "Choose an absolute local drive working folder")
        if mode not in {"shared", "exclusive"}:
            raise AppError(422, "validation", "Choose shared or exclusive mode", {"mode": "invalid"})
        if priority not in {"normal", "pr_fixup", "wave", "incident"}:
            raise AppError(422, "validation", "Invalid priority", {"priority": "invalid"})
        if launch_mode not in {"prepare", "background"}:
            raise AppError(422, "validation", "Choose prepare or background launchMode", {"launchMode": "invalid"})
        if launch_mode == "background":
            if provider == "claude":
                if not permission_mode:
                    permission_mode = "acceptEdits"
                elif permission_mode not in CLAUDE_PERMISSION_MODES:
                    raise AppError(422, "validation", "Choose a valid Claude permission mode",
                                   {"permissionMode": "invalid"})
            elif provider == "codex":
                if not permission_mode:
                    permission_mode = "workspace-write"
                elif permission_mode not in CODEX_SANDBOX_MODES:
                    raise AppError(422, "validation", "Choose read-only, workspace-write, or danger-full-access for Codex",
                                   {"permissionMode": "invalid"})
            else:
                permission_mode = ""
        else:
            permission_mode = ""
        if agent_mode not in {"none", "new", "continue"}:
            raise AppError(422, "validation", "Choose none, new, or continue for agentAssignmentMode",
                           {"agentAssignmentMode": "invalid"})
        if agent_mode == "continue":
            if not isinstance(agent_id, str) or not agent_id.strip():
                raise AppError(422, "validation", "Choose an existing agent identity to continue", {"agentId": "required"})
            agent_id = agent_id.strip()
        else:
            agent_id = None
        if agent_label is not None:
            if not isinstance(agent_label, str) or not agent_label.strip() or len(agent_label.strip()) > 200:
                raise AppError(422, "validation", "Agent label must be 1 to 200 characters", {"agentLabel": "invalid"})
            agent_label = agent_label.strip()
        if not isinstance(prompt, str) or not prompt.strip() or len(prompt) > 12000:
            raise AppError(422, "validation", "Enter a task prompt of at most 12,000 characters")
        return {
            "provider": provider,
            "repositoryId": repository_id,
            "cwd": cwd,
            "branch": branch,
            "mode": mode,
            "priority": priority,
            "prompt": prompt,
            "launchMode": launch_mode,
            "permissionMode": permission_mode,
            "agentAssignmentMode": agent_mode,
            "agentId": agent_id,
            "agentLabel": agent_label,
            "antigravityProjectId": ag_project_id,
            "antigravityModel": ag_model,
        }

    @staticmethod
    def _folder(cwd: str) -> str:
        try:
            path = Path(cwd).resolve(strict=True)
            if not re.match(r"^[A-Za-z]:[\\/]", str(path)) or not path.is_dir():
                raise ValueError("not a local folder")
        except (OSError, RuntimeError, ValueError) as exc:
            raise AppError(422, "validation", "Choose an existing local drive working folder") from exc
        return str(path)

    def _infer_repository(self, c: sqlite3.Connection, target_kind: str, target_id: str) -> str | None:
        if target_kind == "step":
            rows = c.execute(
                "SELECT sr.repository_id, COALESCE(p.base_checkout_path,'') AS base_checkout_path "
                "FROM step_repositories sr "
                "JOIN repositories r ON r.id=sr.repository_id "
                "LEFT JOIN repository_slot_policies p ON p.repository_id=r.id "
                "WHERE sr.step_id=? AND r.archived=0 AND r.merged_into IS NULL "
                "ORDER BY sr.position ASC, sr.repository_id ASC",
                (target_id,),
            ).fetchall()
            if len(rows) == 1 and rows[0]["base_checkout_path"]:
                return str(rows[0]["repository_id"])
            return None
        linked = linked_repositories(c, "item", [target_id]).get(target_id, [])
        if len(linked) != 1:
            return None
        rid = linked[0]
        pol = c.execute(
            "SELECT base_checkout_path FROM repository_slot_policies WHERE repository_id=?",
            (rid,),
        ).fetchone()
        if pol is not None and pol["base_checkout_path"]:
            return rid
        return None

    def _resolve_target(self, c: sqlite3.Connection, target_kind: str, target_id: str) -> dict[str, Any]:
        if target_kind == "step":
            ctx = step_context(c, target_id, require_active=True)
            return {
                "kind": "step",
                "id": ctx["id"],
                "title": ctx["title"],
                "roadmapId": ctx["roadmapId"],
                "repoIds": list(ctx["repositoryIds"]),
                "ctx": ctx,
            }
        item = get_item(c, target_id, active=True)
        return {
            "kind": "item",
            "id": item["id"],
            "title": item["title"],
            "roadmapId": item["roadmap_id"],
            "repoIds": linked_repositories(c, "item", [item["id"]]).get(item["id"], []),
            "ctx": None,
        }

    def _link_chat_for_target(
        self,
        c: sqlite3.Connection,
        actor: dict[str, Any],
        target: dict[str, Any],
        *,
        provider: str,
        session_id: str,
        model: str,
        repo_id: str | None = None,
        title_override: str | None = None,
    ) -> dict[str, Any]:
        owner_type = "roadmap" if target["kind"] == "step" else "item"
        owner_id = target["roadmapId"] if target["kind"] == "step" else target["id"]
        repo_ids = sorted(set(target.get("repoIds") or []) | ({repo_id} if repo_id else set()))
        step_ids = [target["id"]] if target["kind"] == "step" else []
        existing = c.execute(
            "SELECT id,revision,model FROM agent_chats WHERE owner_type=? AND owner_id=? AND chat_id=? AND archived=0 "
            "ORDER BY created_at ASC, id ASC LIMIT 1",
            (owner_type, owner_id, session_id),
        ).fetchone()
        if existing is not None:
            cur_steps = [
                r[0]
                for r in c.execute(
                    "SELECT step_id FROM chat_steps WHERE chat_id=? ORDER BY created_at ASC, step_id ASC",
                    (existing["id"],),
                )
            ]
            cur_repos = linked_repositories(c, "chat", [existing["id"]]).get(existing["id"], [])
            merged_steps = [*cur_steps, *(s for s in step_ids if s not in cur_steps)]
            merged_repos = sorted(set(cur_repos) | set(repo_ids))
            update_payload: dict[str, Any] = {
                "id": existing["id"],
                "revision": int(existing["revision"]),
                "repositoryIds": merged_repos,
            }
            if owner_type == "roadmap" and merged_steps != cur_steps:
                update_payload["stepIds"] = merged_steps
            if model and not existing["model"]:
                update_payload["model"] = model
            return self.work.apply(c, actor, "chat.update", update_payload)
        payload: dict[str, Any] = {
            "ownerType": owner_type,
            "ownerId": owner_id,
            "chatId": session_id,
            "title": (title_override or _chat_title(provider, target["title"]))[:1000],
            "provider": provider,
            "model": model,
            "repositoryIds": repo_ids,
        }
        if owner_type == "roadmap":
            payload["stepIds"] = step_ids
        return self.work.apply(c, actor, "chat.create", payload)

    def _provision_identity_if_needed(
        self,
        c: sqlite3.Connection,
        actor: dict[str, Any],
        *,
        agent_mode: str,
        agent_id: str | None,
        agent_label: str | None,
        provider: str,
        target_title: str,
        chat_id: str | None = None,
        directory: str | None = None,
    ) -> dict[str, Any] | None:
        if agent_mode == "none":
            return None
        if agent_mode == "new":
            label = agent_label or f"{provider.title()} — {target_title[:60]}"
            slug_hint = f"{provider}-{target_title[:36]}"
            record = provision_new_identity(
                c,
                actor,
                data_dir=self.data_dir,
                port=self.port,
                label=label,
                slug_hint=slug_hint,
                chat_id=chat_id,
                directory=directory,
            )
        else:
            assert agent_id is not None
            record = continue_existing_identity(
                c,
                actor,
                data_dir=self.data_dir,
                port=self.port,
                agent_id=agent_id,
                new_chat_id=chat_id,
                directory=directory,
            )
        if provider == "codex":
            # Codex runs the agent's commands in its sandbox, which cannot read the owner-only token store.
            self._grant_token_to_sandbox(record.get("slug"))
        return record

    def _grant_token_to_sandbox(self, slug: Any) -> bool:
        """Let Codex's sandbox read this identity's token file. The slug can come from a token file's
        contents, so only a valid agent name ever becomes a path."""
        if not isinstance(slug, str) or not AGENT_NAME_RE.fullmatch(slug):
            return False
        return grant_sandbox_read(token_store_dir(self.data_dir, self.port) / f"{slug}.json")

    def _live_session_state(self, provider: str, session_id: str | None) -> str | None:
        if not session_id:
            return None
        if self.transcripts is not None:
            summary = self.transcripts.summary(session_id)
            if summary.get("found") and summary.get("state") in {"working", "waiting", "idle"}:
                return str(summary["state"])
        if provider == "antigravity" and self.transcripts is not None:
            brain_root = (
                self.transcripts.roots.antigravity_brain[0]
                if self.transcripts.roots.antigravity_brain
                else None
            )
            state = antigravity_sessions.session_state(session_id, brain_root=brain_root)
            if state == "working":
                return "working"
            if state == "idle":
                return "idle"
        return None

    def _is_bg_alive(self, identity: str) -> bool:
        with self.lock:
            proc = self.bg_processes.get(identity)
            if proc is not None and proc.poll() is None:
                return True
            worker = self.workers.get(identity)
            return worker is not None and worker.is_alive()

    def _reconcile_running_dispatch(self, c: sqlite3.Connection, dq: sqlite3.Row) -> sqlite3.Row:
        if dq["status"] != "running":
            return dq
        identity = dq["id"]
        provider = dq["provider"]
        if provider in {"claude", "codex"}:
            if dq["process_token"] == self.token and self._is_bg_alive(identity):
                return dq
            # Server restarted or process exited without final update: reconcile via transcript.
            state = self._live_session_state(provider, dq["session_id"])
            if state == "working":
                return dq
            new_status = "ready" if dq["session_id"] else "stopped"
            msg = (
                "Background run finished or detached. View transcript or open in app."
                if dq["session_id"]
                else "Background run was interrupted before creating a session."
            )
            c.execute(
                "UPDATE dispatch_queue SET status=?,message=?,updated_at=?,revision=revision+1 WHERE id=? AND status='running'",
                (new_status, msg, now(), identity),
            )
            refreshed = c.execute("SELECT * FROM dispatch_queue WHERE id=?", (identity,)).fetchone()
            return refreshed if refreshed is not None else dq
        if provider == "antigravity" and dq["session_id"] and self.transcripts is not None:
            brain_root = (
                self.transcripts.roots.antigravity_brain[0]
                if self.transcripts.roots.antigravity_brain
                else None
            )
            ag_state = antigravity_sessions.session_state(dq["session_id"], brain_root=brain_root)
            if ag_state == "ended":
                c.execute(
                    "UPDATE dispatch_queue SET status='ready',message=?,updated_at=?,revision=revision+1 "
                    "WHERE id=? AND status='running'",
                    ("Antigravity conversation finished. View transcript or pair a continuation.", now(), identity),
                )
                refreshed = c.execute("SELECT * FROM dispatch_queue WHERE id=?", (identity,)).fetchone()
                return refreshed if refreshed is not None else dq
        return dq

    def _dispatch_record(self, c: sqlite3.Connection, dq: sqlite3.Row) -> dict[str, Any]:
        lease = c.execute("SELECT * FROM repository_leases WHERE id=?", (dq["lease_id"],)).fetchone()
        repo = c.execute("SELECT id,name FROM repositories WHERE id=?", (dq["repository_id"],)).fetchone()
        item = c.execute("SELECT id,title FROM work_items WHERE id=?", (dq["item_id"],)).fetchone() if dq["item_id"] else None
        step = (
            c.execute("SELECT id,roadmap_id,title FROM steps WHERE id=?", (dq["step_id"],)).fetchone()
            if dq["step_id"]
            else None
        )
        pol = policy_record(c, dq["repository_id"])
        summary = repository_slot_summaries(c, [dq["repository_id"]]).get(dq["repository_id"], {})
        queue_position: int | None = None
        if lease is not None and lease["state"] == "queued":
            rows = c.execute(
                "SELECT id FROM repository_leases WHERE repository_id=? AND state='queued' "
                "ORDER BY CASE priority WHEN 'incident' THEN 0 WHEN 'wave' THEN 1 WHEN 'pr_fixup' THEN 2 ELSE 3 END, queue_seq ASC",
                (dq["repository_id"],),
            ).fetchall()
            queue_position = next((idx for idx, r in enumerate(rows, 1) if r["id"] == lease["id"]), None)
        chat: dict[str, Any] | None = None
        if dq["chat_record_id"]:
            chat_row = c.execute("SELECT * FROM agent_chats WHERE id=?", (dq["chat_record_id"],)).fetchone()
            if chat_row is not None:
                steps = [r[0] for r in c.execute("SELECT step_id FROM chat_steps WHERE chat_id=? ORDER BY created_at,step_id", (chat_row["id"],))]
                repos = linked_repositories(c, "chat", [chat_row["id"]]).get(chat_row["id"], [])
                chat = {
                    "id": chat_row["id"], "ownerType": chat_row["owner_type"], "ownerId": chat_row["owner_id"],
                    "chatId": chat_row["chat_id"], "title": chat_row["title"], "createdDate": chat_row["created_date"],
                    "archived": bool(chat_row["archived"]), "revision": int(chat_row["revision"]),
                    "createdAt": chat_row["created_at"], "updatedAt": chat_row["updated_at"],
                    "provider": chat_row["provider"], "model": chat_row["model"],
                    "repos": json.loads(chat_row["repos"]), "stepIds": steps, "repositoryIds": repos,
                }
        repo_name = repo["name"] if repo else dq["repository_id"]
        item_title = item["title"] if item else None
        step_title = step["title"] if step else None
        roadmap_id = step["roadmap_id"] if step else None
        target_kind = "step" if dq["step_id"] else "item"
        target_id = dq["step_id"] or dq["item_id"] or ""
        target_title = step_title or item_title or target_id
        worktree_path = lease["worktree_path"] if lease else ""
        branch = (lease["branch"] if lease and lease["branch"] else dq["requested_branch"])
        slot_index = lease["slot_index"] if lease else None
        receipt = self._dispatch_receipt(c, dq["id"])
        agent_id = dq["agent_id"]
        agent_label: str | None = None
        agent_slug: str | None = receipt.get("agentSlug")
        if agent_id:
            arow = c.execute("SELECT label FROM communication_agents WHERE id=?", (agent_id,)).fetchone()
            if arow is not None:
                agent_label = arow["label"]
            if not agent_slug:
                agent_slug = find_agent_slug(self.data_dir, self.port, agent_id)
        copyable_prompt: str | None = None
        if dq["status"] == "ready_manual" and lease is not None:
            header = _slot_header(
                repo_name=repo_name,
                repo_id=dq["repository_id"],
                slot_index=slot_index,
                max_slots=pol["maxActiveLeases"],
                worktree_path=worktree_path,
                branch=branch,
                lease_id=lease["id"],
                revision=int(lease["revision"]),
            )
            copyable_prompt = _antigravity_brief(
                target_id,
                target_title,
                dq["prompt"],
                header,
                target_kind=target_kind,
                agent_slug=agent_slug,
                worklog_port=self.port,
                data_dir=self.data_dir,
            )
        session_state = self._live_session_state(dq["provider"], dq["session_id"])
        can_stop = dq["status"] == "running" and (
            dq["provider"] in {"claude", "codex"} or bool(dq["background_handle"])
        )
        can_open_in_app = bool(dq["session_id"]) and dq["provider"] in {"claude", "codex"}
        return {
            "launch": {
                "id": dq["id"],
                "provider": dq["provider"],
                "status": dq["status"],
                "chat": chat,
                "message": dq["message"],
                "sessionId": dq["session_id"],
                "dispatchId": dq["id"],
                "stepId": dq["step_id"],
                "roadmapId": roadmap_id,
                "launchMode": dq["launch_mode"] or "prepare",
                "permissionMode": dq["permission_mode"] or "",
                "backgroundHandle": dq["background_handle"] or "",
                "agentId": agent_id,
                "agentLabel": agent_label,
                "agentSlug": agent_slug,
                "sessionState": session_state,
                "cliAttachCommand": cli_attach_command(dq["provider"], dq["session_id"]),
                "canStop": can_stop,
                "canOpenInApp": can_open_in_app,
                "repositoryId": dq["repository_id"],
                "repositoryName": repo_name,
                "leaseId": dq["lease_id"],
                "slotIndex": slot_index,
                "worktreePath": worktree_path,
                "branch": branch,
                "queuePosition": queue_position,
                "activeHolders": summary.get("activeLeases", []),
                "copyablePrompt": copyable_prompt,
                **receipt.get("requestedOptions", {}),
            },
            "item": {
                "id": dq["id"],
                "itemId": dq["item_id"],
                "itemTitle": item_title,
                "stepId": dq["step_id"],
                "roadmapId": roadmap_id,
                "stepTitle": step_title,
                "repositoryId": dq["repository_id"],
                "repositoryName": repo_name,
                "leaseId": dq["lease_id"],
                "provider": dq["provider"],
                "launchMode": dq["launch_mode"] or "prepare",
                "permissionMode": dq["permission_mode"] or "",
                "agentId": agent_id,
                "backgroundHandle": dq["background_handle"] or "",
                "requestedBranch": dq["requested_branch"],
                "branch": branch,
                "slotIndex": slot_index,
                "worktreePath": worktree_path,
                "queuePosition": queue_position,
                "status": dq["status"],
                "sessionId": dq["session_id"],
                "chatRecordId": dq["chat_record_id"],
                "model": dq["model"],
                "message": dq["message"],
                "copyablePrompt": copyable_prompt,
                "revision": int(dq["revision"]),
                "createdAt": dq["created_at"],
                "updatedAt": dq["updated_at"],
            },
        }

    def start(self, item_id: str, payload: dict, actor: dict, key: str | None) -> dict:
        return self._start_target(
            "item", item_id, payload, actor, key,
            default_launch_mode="prepare",
            default_agent_mode="none",
        )

    def start_step(self, step_id: str, payload: dict, actor: dict, key: str | None) -> dict:
        return self._start_target(
            "step", step_id, payload, actor, key,
            default_launch_mode="background",
            default_agent_mode="new",
        )

    def _start_target(
        self,
        target_kind: str,
        target_id: str,
        payload: dict,
        actor: dict,
        key: str | None,
        *,
        default_launch_mode: str,
        default_agent_mode: str,
    ) -> dict:
        namespace = self._namespace(actor)
        if not key:
            raise AppError(428, "idempotency", "An Idempotency-Key is required for this command")
        if not 8 <= len(key) <= 200:
            raise AppError(422, "idempotency", "Use an idempotency key between 8 and 200 characters")
        validated = self._validate(
            payload,
            default_launch_mode=default_launch_mode,
            default_agent_mode=default_agent_mode,
        )
        provider = validated["provider"]
        repository_id = validated["repositoryId"]
        cwd = validated["cwd"]
        requested_options = self._requested_options(provider, payload)
        identity = hashlib.sha256(key.encode()).hexdigest()
        digest_key = "item" if target_kind == "item" else "step"
        digest = hashlib.sha256(json.dumps({digest_key: target_id, "payload": payload}, sort_keys=True).encode()).hexdigest()
        with self.lock:
            with self.db.read() as c:
                row = c.execute("SELECT request_hash FROM receipts WHERE actor_id=? AND key=?",
                                (namespace, identity)).fetchone()
            if row is not None:
                if row["request_hash"] != digest:
                    raise AppError(409, "idempotency_conflict", "This key was already used for a different session request")
                return self.get(identity, actor)

            if validated["agentAssignmentMode"] == "continue":
                with self.db.read() as c:
                    if c.execute("SELECT 1 FROM communication_agents WHERE id=?", (validated["agentId"],)).fetchone() is None:
                        raise AppError(404, "not_found", "Agent identity not found")

            # Decide whether this launch uses repo-slot admission queueing or raw cwd / direct bridge.
            effective_repo = repository_id
            if effective_repo is None and cwd is None and self.leases is not None:
                with self.db.read() as c:
                    effective_repo = self._infer_repository(c, target_kind, target_id)

            if effective_repo is not None and self.leases is not None:
                return self._start_dispatched(
                    identity, namespace, digest, target_kind, target_id, effective_repo,
                    validated, requested_options, actor,
                )

            # Raw-cwd launch path (or Antigravity direct bridge / manual brief without a repository).
            if provider == "antigravity":
                folder = self._folder(cwd) if cwd else ""
                return self._start_raw_antigravity(
                    identity, namespace, digest, target_kind, target_id, folder, validated, actor,
                )

            if cwd is None:
                raise AppError(422, "validation", "Choose a repository or an absolute local drive working folder")
            if len(self.workers) >= 2:
                raise AppError(429, "session_limit", "Two chats are being prepared. Wait for one to finish.")
            folder = self._folder(cwd)
            if provider == "claude" and validated["launchMode"] == "prepare":
                require_claude_settings(folder, requested_options)
            with self.db.transaction() as c:
                target = self._resolve_target(c, target_kind, target_id)
                result = {
                    "id": identity,
                    "provider": provider,
                    "status": "starting",
                    "chat": None,
                    "sessionId": None,
                    "stepId": target["id"] if target_kind == "step" else None,
                    "roadmapId": target["roadmapId"] if target_kind == "step" else None,
                    "launchMode": validated["launchMode"],
                    "permissionMode": validated["permissionMode"],
                    "worktreePath": folder,
                    "message": (
                        "Starting background session…"
                        if validated["launchMode"] == "background"
                        else "Preparing a linked desktop chat…"
                    ),
                    **requested_options,
                }
                record: dict[str, Any] = {
                    "kind": "session-launch",
                    "processToken": self.token,
                    "cwd": folder,
                    "targetKind": target_kind,
                    "itemId": target["id"] if target_kind == "item" else None,
                    "stepId": target["id"] if target_kind == "step" else None,
                    "roadmapId": target["roadmapId"] if target_kind == "step" else None,
                    "itemTitle": target["title"],
                    "launchMode": validated["launchMode"],
                    "permissionMode": validated["permissionMode"],
                    "agentAssignmentMode": validated["agentAssignmentMode"],
                    "agentId": validated["agentId"],
                    "agentLabel": validated["agentLabel"],
                    "result": result,
                }
                c.execute("INSERT INTO receipts(actor_id,key,request_hash,response_json,created_at) VALUES(?,?,?,?,?)",
                          (namespace, identity, digest, json.dumps(record), now()))
            job = _LaunchJob(
                self,
                identity,
                dict(actor),
                provider,
                target["id"],
                target["title"],
                folder,
                validated["prompt"],
                requested_options,
                _prepare_session,
                target_kind=target_kind,
                roadmap_id=target["roadmapId"],
                launch_mode=validated["launchMode"],
                permission_mode=validated["permissionMode"],
                agent_info={
                    "mode": validated["agentAssignmentMode"],
                    "agentId": validated["agentId"],
                    "agentLabel": validated["agentLabel"],
                },
            )
            worker = threading.Thread(target=self._run_launch, args=(job,), name="worklog-session-prepare", daemon=True)
            self.workers[identity] = worker
            try:
                worker.start()
            except Exception:
                self.workers.pop(identity, None)
                self._state(identity, actor, "failed", "Preparation could not be started. No provider session was requested.")
            return self.get(identity, actor)

    def _start_raw_antigravity(
        self,
        identity: str,
        namespace: str,
        digest: str,
        target_kind: str,
        target_id: str,
        folder: str,
        validated: dict[str, Any],
        actor: dict[str, Any],
    ) -> dict[str, Any]:
        with self.db.transaction() as c:
            target = self._resolve_target(c, target_kind, target_id)
            agent_rec = self._provision_identity_if_needed(
                c,
                actor,
                agent_mode=validated["agentAssignmentMode"],
                agent_id=validated["agentId"],
                agent_label=validated["agentLabel"],
                provider="antigravity",
                target_title=target["title"],
                directory=folder or None,
            )
            project_map = antigravity_bridge.get_project_map(c)

        agent_id = agent_rec["agentId"] if agent_rec else None
        agent_label = agent_rec["label"] if agent_rec else None
        agent_slug = agent_rec["slug"] if agent_rec else None
        target_prefix = (
            f"Worklog step {target['id']}: {target['title']}"
            if target_kind == "step"
            else f"Worklog item {target['id']}: {target['title']}"
        )
        folder_line = f"Folder: {folder}" if folder else ""
        brief = _antigravity_brief(
            target["id"],
            target["title"],
            validated["prompt"],
            folder_line,
            target_kind=target_kind,
            agent_slug=agent_slug,
            worklog_port=self.port,
            data_dir=self.data_dir,
        )

        bridge_result: dict[str, str] | None = None
        fallback_reason = ""
        if validated["launchMode"] == "background" and antigravity_bridge.load_bridge_config(self.data_dir) is not None:
            project_id = validated["antigravityProjectId"]
            if not project_id and target.get("repoIds"):
                for rid in target["repoIds"]:
                    if rid in project_map:
                        project_id = project_map[rid]
                        break
            try:
                full_prompt = compose_background_prompt(
                    target_label=target_prefix,
                    user_prompt=validated["prompt"],
                    slot_header=folder_line,
                    agent_slug=agent_slug,
                    step_id=target["id"] if target_kind == "step" else None,
                    item_id=target["id"] if target_kind == "item" else None,
                    worklog_port=self.port,
                    data_dir=self.data_dir,
                )
                bridge_result = antigravity_bridge.create_conversation(
                    self.data_dir,
                    title=_chat_title("antigravity", target["title"]),
                    prompt=full_prompt,
                    project_id=project_id,
                    model=validated["antigravityModel"],
                    tags=["worklog", target_kind],
                )
            except antigravity_bridge.BridgeUnavailableError as exc:
                fallback_reason = str(exc)

        with self.db.transaction() as c:
            chat_rec: dict[str, Any] | None = None
            if bridge_result is not None:
                conv_id = bridge_result["conversationId"]
                chat_rec = self._link_chat_for_target(
                    c,
                    actor,
                    target,
                    provider="antigravity",
                    session_id=conv_id,
                    model=bridge_result.get("model", ""),
                )
                if agent_rec is not None:
                    bind_identity_chat(
                        c,
                        actor,
                        agent_id=agent_rec["agentId"],
                        credential_id=agent_rec["credentialId"],
                        chat_id=conv_id,
                        directory=folder or None,
                        previous_chat_id=agent_rec.get("previousChatId"),
                        data_dir=self.data_dir,
                        port=self.port,
                        slug=agent_slug,
                    )
                result = {
                    "id": identity,
                    "provider": "antigravity",
                    "status": "running",
                    "chat": chat_rec,
                    "sessionId": conv_id,
                    "stepId": target["id"] if target_kind == "step" else None,
                    "roadmapId": target["roadmapId"] if target_kind == "step" else None,
                    "launchMode": "background",
                    "permissionMode": "",
                    "backgroundHandle": f"ag:{conv_id}",
                    "agentId": agent_id,
                    "agentLabel": agent_label,
                    "agentSlug": agent_slug,
                    "worktreePath": folder or None,
                    "canStop": False,
                    "canOpenInApp": False,
                    "message": "Started Antigravity conversation via local bridge.",
                }
            else:
                msg = (
                    f"Antigravity bridge unavailable ({fallback_reason}). Copy the brief below into Antigravity and pair the session."
                    if fallback_reason
                    else "Copy the brief below into your Antigravity session."
                )
                result = {
                    "id": identity,
                    "provider": "antigravity",
                    "status": "ready_manual",
                    "chat": None,
                    "sessionId": None,
                    "stepId": target["id"] if target_kind == "step" else None,
                    "roadmapId": target["roadmapId"] if target_kind == "step" else None,
                    "launchMode": validated["launchMode"],
                    "permissionMode": "",
                    "agentId": agent_id,
                    "agentLabel": agent_label,
                    "agentSlug": agent_slug,
                    "worktreePath": folder or None,
                    "copyablePrompt": brief,
                    "canStop": False,
                    "canOpenInApp": False,
                    "message": msg,
                }
            record = {
                "kind": "session-launch",
                "processToken": self.token,
                "cwd": folder,
                "targetKind": target_kind,
                "itemId": target["id"] if target_kind == "item" else None,
                "stepId": target["id"] if target_kind == "step" else None,
                "roadmapId": target["roadmapId"] if target_kind == "step" else None,
                "itemTitle": target["title"],
                "launchMode": validated["launchMode"],
                "agentId": agent_id,
                "agentSlug": agent_slug,
                "result": result,
            }
            c.execute(
                "INSERT INTO receipts(actor_id,key,request_hash,response_json,created_at) VALUES(?,?,?,?,?)",
                (namespace, identity, digest, json.dumps(record), now()),
            )
        return result

    def _start_dispatched(
        self,
        identity: str,
        namespace: str,
        digest: str,
        target_kind: str,
        target_id: str,
        repo_id: str,
        validated: dict[str, Any],
        requested_options: dict[str, str],
        actor: dict,
    ) -> dict:
        assert self.leases is not None
        self.leases.sweep()
        provider = validated["provider"]
        cwd = validated["cwd"]
        branch = validated["branch"]
        mode = validated["mode"]
        priority = validated["priority"]
        prompt = validated["prompt"]
        launch_mode = validated["launchMode"]
        permission_mode = validated["permissionMode"]
        fallback_cwd = self._folder(cwd) if cwd else ""
        with self.db.read() as c:
            pol = policy_record(c, repo_id)
        if not pol["baseCheckoutPath"] and not fallback_cwd and provider in {"codex", "claude"}:
            raise AppError(
                422,
                "validation",
                "Configure baseCheckoutPath on this repository or provide a local working folder",
                {"cwd": "required"},
            )
        if provider == "claude" and launch_mode == "prepare" and not pol["baseCheckoutPath"]:
            require_claude_settings(fallback_cwd, requested_options)
        stamp = now()
        with self.db.transaction() as c:
            target = self._resolve_target(c, target_kind, target_id)
            lease = self.leases.acquire_for_dispatch(
                c,
                actor,
                repo_id=repo_id,
                provider=provider,
                holder_label=f"{provider.title()}: {target['title'][:80]}",
                branch=branch,
                mode=mode,
                priority=priority,
                reason=f"Worklog dispatch for {target['title'][:120]}",
            )
            if lease["state"] == "queued":
                dq_status = "queued"
                msg = f"Queued at #{lease['queuePosition']} for {lease['repositoryName']}. No provider process started."
            else:
                dq_status = "provisioning"
                msg = f"Slot {lease['slotIndex']} reserved for {lease['repositoryName']}; provisioning worktree…"
            c.execute(
                "INSERT INTO dispatch_queue(id,item_id,step_id,repository_id,lease_id,provider,"
                "launch_mode,permission_mode,agent_id,background_handle,requested_branch,prompt,"
                "status,session_id,chat_record_id,model,message,process_token,revision,created_at,updated_at) "
                "VALUES(?,?,?,?,?,?,?,?,NULL,'',?,?,?,NULL,NULL,'',?,?,1,?,?)",
                (
                    identity,
                    target["id"] if target_kind == "item" else None,
                    target["id"] if target_kind == "step" else None,
                    repo_id,
                    lease["id"],
                    provider,
                    launch_mode,
                    permission_mode,
                    branch,
                    prompt,
                    dq_status,
                    msg,
                    self.token,
                    stamp,
                    stamp,
                ),
            )
            receipt_record = {
                "kind": "dispatch-launch",
                "dispatchId": identity,
                "cwd": fallback_cwd,
                "targetKind": target_kind,
                "itemId": target["id"] if target_kind == "item" else None,
                "stepId": target["id"] if target_kind == "step" else None,
                "roadmapId": target["roadmapId"] if target_kind == "step" else None,
                "itemTitle": target["title"],
                "requestedOptions": requested_options,
                "agentAssignmentMode": validated["agentAssignmentMode"],
                "agentId": validated["agentId"],
                "agentLabel": validated["agentLabel"],
                "antigravityProjectId": validated["antigravityProjectId"],
                "antigravityModel": validated["antigravityModel"],
            }
            c.execute("INSERT INTO receipts(actor_id,key,request_hash,response_json,created_at) VALUES(?,?,?,?,?)",
                      (namespace, identity, digest, json.dumps(receipt_record), stamp))
        self.leases.write_snapshot()

        if lease["state"] == "queued":
            return self.get(identity, actor)

        if provider == "antigravity":
            return self._finish_antigravity_dispatch(identity, lease["id"], branch, actor)

        self._spawn_dispatch_worker(identity, dict(actor), auto_open=(launch_mode == "prepare"))
        return self.get(identity, actor)

    def _update_dispatch_receipt(self, c: sqlite3.Connection, dispatch_id: str, updates: dict[str, Any]) -> None:
        row = c.execute(
            "SELECT response_json FROM receipts WHERE actor_id=? AND key=?",
            (RECEIPT_PREFIX + "local-user", dispatch_id),
        ).fetchone()
        if row is None:
            return
        data = json.loads(row["response_json"])
        data.update(updates)
        c.execute(
            "UPDATE receipts SET response_json=? WHERE actor_id=? AND key=?",
            (json.dumps(data), RECEIPT_PREFIX + "local-user", dispatch_id),
        )

    def _finish_antigravity_dispatch(
        self,
        dispatch_id: str,
        lease_id: str,
        branch: str,
        actor: dict,
    ) -> dict:
        assert self.leases is not None
        try:
            activated = self.leases.activate_dispatch_lease(lease_id, actor, requested_branch=branch)
            with self.db.transaction() as c:
                dq = c.execute("SELECT * FROM dispatch_queue WHERE id=?", (dispatch_id,)).fetchone()
                if dq is None:
                    return self.get(dispatch_id, actor)
                target_kind = "step" if dq["step_id"] else "item"
                target_id = dq["step_id"] or dq["item_id"]
                target = self._resolve_target(c, target_kind, target_id)
                pol = policy_record(c, dq["repository_id"])
                receipt = self._dispatch_receipt(c, dispatch_id)
                agent_rec = self._provision_identity_if_needed(
                    c,
                    actor,
                    agent_mode=str(receipt.get("agentAssignmentMode") or "none"),
                    agent_id=receipt.get("agentId"),
                    agent_label=receipt.get("agentLabel"),
                    provider="antigravity",
                    target_title=target["title"],
                    directory=activated["worktreePath"] or receipt.get("cwd") or None,
                )
                agent_id = agent_rec["agentId"] if agent_rec else None
                agent_slug = agent_rec["slug"] if agent_rec else None
                if agent_rec is not None:
                    c.execute(
                        "UPDATE dispatch_queue SET agent_id=?,updated_at=?,revision=revision+1 WHERE id=?",
                        (agent_id, now(), dispatch_id),
                    )
                    self._update_dispatch_receipt(c, dispatch_id, {"agentSlug": agent_slug})
                project_map = antigravity_bridge.get_project_map(c)

            header = _slot_header(
                repo_name=activated["repositoryName"],
                repo_id=dq["repository_id"],
                slot_index=activated["slotIndex"],
                max_slots=pol["maxActiveLeases"],
                worktree_path=activated["worktreePath"],
                branch=activated["branch"],
                lease_id=activated["id"],
                revision=activated["revision"],
            )
            bridge_result: dict[str, str] | None = None
            fallback_reason = ""
            if dq["launch_mode"] == "background" and antigravity_bridge.load_bridge_config(self.data_dir) is not None:
                project_id = str(receipt.get("antigravityProjectId") or "") or project_map.get(dq["repository_id"], "")
                target_prefix = (
                    f"Worklog step {target['id']}: {target['title']}"
                    if target_kind == "step"
                    else f"Worklog item {target['id']}: {target['title']}"
                )
                full_prompt = compose_background_prompt(
                    target_label=target_prefix,
                    user_prompt=dq["prompt"],
                    slot_header=header,
                    agent_slug=agent_slug,
                    step_id=target["id"] if target_kind == "step" else None,
                    item_id=target["id"] if target_kind == "item" else None,
                    worklog_port=self.port,
                    data_dir=self.data_dir,
                )
                try:
                    bridge_result = antigravity_bridge.create_conversation(
                        self.data_dir,
                        title=_chat_title("antigravity", target["title"]),
                        prompt=full_prompt,
                        project_id=project_id,
                        model=str(receipt.get("antigravityModel") or ""),
                        tags=["worklog", target_kind],
                    )
                except antigravity_bridge.BridgeUnavailableError as exc:
                    fallback_reason = str(exc)

            if bridge_result is not None:
                conv_id = bridge_result["conversationId"]
                self.leases.bind_dispatch_chat(
                    lease_id,
                    conv_id,
                    agent_id=agent_id,
                    credential_id=agent_rec["credentialId"] if agent_rec else None,
                )
                with self.db.transaction() as c:
                    chat_rec = self._link_chat_for_target(
                        c,
                        actor,
                        target,
                        provider="antigravity",
                        session_id=conv_id,
                        model=bridge_result.get("model", ""),
                        repo_id=dq["repository_id"],
                    )
                    if agent_rec is not None:
                        bind_identity_chat(
                            c,
                            actor,
                            agent_id=agent_rec["agentId"],
                            credential_id=agent_rec["credentialId"],
                            chat_id=conv_id,
                            directory=activated["worktreePath"] or None,
                            previous_chat_id=agent_rec.get("previousChatId"),
                            data_dir=self.data_dir,
                            port=self.port,
                            slug=agent_slug,
                        )
                    c.execute(
                        "UPDATE dispatch_queue SET status='running',session_id=?,chat_record_id=?,model=?,"
                        "background_handle=?,message=?,updated_at=?,revision=revision+1 WHERE id=?",
                        (
                            conv_id,
                            chat_rec["id"],
                            bridge_result.get("model", ""),
                            f"ag:{conv_id}",
                            f"Slot {activated['slotIndex']} active; started Antigravity conversation via local bridge.",
                            now(),
                            dispatch_id,
                        ),
                    )
            else:
                if agent_rec is not None:
                    self.leases.bind_dispatch_chat(
                        lease_id,
                        "",
                        agent_id=agent_id,
                        credential_id=agent_rec["credentialId"],
                    )
                msg = (
                    f"Slot {activated['slotIndex']} ready for Antigravity (bridge unavailable: {fallback_reason}). "
                    "Copy the slot brief into Antigravity and pair the session."
                    if fallback_reason
                    else f"Slot {activated['slotIndex']} ready for Antigravity. Copy the slot brief into your session."
                )
                with self.db.transaction() as c:
                    c.execute(
                        "UPDATE dispatch_queue SET status='ready_manual',message=?,updated_at=?,revision=revision+1 WHERE id=?",
                        (msg, now(), dispatch_id),
                    )
        except Exception as exc:
            logger.warning("Antigravity slot provisioning failed (%s)", type(exc).__name__)
            self.leases.cancel_dispatch_lease(lease_id, actor, reason="provision_failed")
            with self.db.transaction() as c:
                c.execute(
                    "UPDATE dispatch_queue SET status='failed',message=?,updated_at=?,revision=revision+1 WHERE id=?",
                    ("Slot provisioning failed; check the repository base checkout and retry.", now(), dispatch_id),
                )
        return self.get(dispatch_id, actor)

    def _spawn_dispatch_worker(
        self,
        dispatch_id: str,
        actor: dict,
        *,
        auto_open: bool,
    ) -> bool:
        with self.lock:
            if dispatch_id in self.workers or len(self.workers) >= 2:
                return False
            worker = threading.Thread(
                target=self._run_dispatch_worker,
                args=(dispatch_id, actor, auto_open),
                name="worklog-dispatch-prepare",
                daemon=True,
            )
            self.workers[dispatch_id] = worker
            try:
                worker.start()
            except Exception:
                self.workers.pop(dispatch_id, None)
                return False
            return True

    def _watch_claude_background(
        self,
        identity: str,
        process: subprocess.Popen[bytes],
        prompt_bytes: bytes,
        *,
        is_dispatch: bool,
        actor: dict[str, Any],
    ) -> None:
        try:
            stdout, _stderr = process.communicate(input=prompt_bytes)
            rc = process.returncode
            model = ""
            if stdout:
                try:
                    parsed = json.loads(stdout.decode("utf-8-sig", errors="replace"))
                    if isinstance(parsed, dict):
                        model = _clean_model(parsed.get("model"))
                except ValueError:
                    pass
            with self.lock:
                was_stopped = identity in self.stopping
            if was_stopped:
                return
            status = "ready" if rc == 0 else "failed"
            msg = (
                "Background run finished. View transcript or open in app to continue."
                if rc == 0
                else "Background run exited with an error. View transcript or open in app to inspect."
            )
            if is_dispatch:
                with self.db.transaction() as c:
                    cur = c.execute("SELECT status,chat_record_id,model FROM dispatch_queue WHERE id=?", (identity,)).fetchone()
                    if cur is not None and cur["status"] == "running":
                        new_model = model or cur["model"]
                        c.execute(
                            "UPDATE dispatch_queue SET status=?,model=?,message=?,updated_at=?,revision=revision+1 WHERE id=?",
                            (status, new_model, msg, now(), identity),
                        )
                        if new_model and cur["chat_record_id"]:
                            c.execute(
                                "UPDATE agent_chats SET model=? WHERE id=? AND model=''",
                                (new_model, cur["chat_record_id"]),
                            )
            else:
                with self.lock, self.db.transaction() as c:
                    record = self._load(c, identity, actor)
                    if record["result"].get("status") == "running":
                        record["result"].update(status=status, message=msg, canStop=False)
                        if model:
                            record["model"] = model
                        self._save(c, identity, actor, record)
        except Exception:
            logger.warning("Claude background watcher failed", exc_info=True)
        finally:
            with _ACTIVE_LOCK:
                _ACTIVE_PROCESSES.discard(process)
            with self.lock:
                self.bg_processes.pop(identity, None)
                self.bg_watchers.pop(identity, None)
                self.stopping.discard(identity)

    def _watch_codex_background(
        self,
        identity: str,
        process: subprocess.Popen[bytes],
        prompt_bytes: bytes,
        *,
        is_dispatch: bool,
        actor: dict[str, Any],
        target: dict[str, Any],
        folder: str,
        repo_id: str | None,
        lease_id: str | None,
        agent_rec: dict[str, Any] | None,
    ) -> None:
        linked_session_id: str | None = None
        model = ""
        try:
            if process.stdin is not None:
                try:
                    process.stdin.write(prompt_bytes)
                    process.stdin.flush()
                except OSError:
                    pass
                finally:
                    try:
                        process.stdin.close()
                    except OSError:
                        pass

            if process.stdout is not None:
                for raw_line in process.stdout:
                    line = raw_line.decode("utf-8-sig", errors="replace").strip()
                    if not line:
                        continue
                    try:
                        evt = json.loads(line)
                    except ValueError:
                        continue
                    if not isinstance(evt, dict):
                        continue
                    found_tid = _extract_codex_thread_id(evt)
                    if found_tid and linked_session_id is None:
                        linked_session_id = found_tid
                        self._bind_codex_bg_session(
                            identity,
                            found_tid,
                            model,
                            is_dispatch=is_dispatch,
                            actor=actor,
                            target=target,
                            folder=folder,
                            repo_id=repo_id,
                            lease_id=lease_id,
                            agent_rec=agent_rec,
                        )
                    found_model = _extract_codex_model(evt)
                    if found_model and not model:
                        model = found_model
                        if is_dispatch:
                            with self.db.transaction() as c:
                                c.execute(
                                    "UPDATE dispatch_queue SET model=?,updated_at=? WHERE id=? AND model=''",
                                    (model, now(), identity),
                                )
                                dq_row = c.execute("SELECT chat_record_id FROM dispatch_queue WHERE id=?", (identity,)).fetchone()
                                if dq_row is not None and dq_row["chat_record_id"]:
                                    c.execute(
                                        "UPDATE agent_chats SET model=? WHERE id=? AND model=''",
                                        (model, dq_row["chat_record_id"]),
                                    )
            if process.stderr is not None:
                try:
                    process.stderr.read()
                except OSError:
                    pass
            rc = process.wait()
            with self.lock:
                was_stopped = identity in self.stopping
            if was_stopped:
                return
            status = "ready" if rc == 0 else "failed"
            msg = (
                "Background run finished. View transcript or open in app to continue."
                if rc == 0
                else "Background run exited with an error. View transcript or open in app to inspect."
            )
            if is_dispatch:
                with self.db.transaction() as c:
                    cur = c.execute("SELECT status FROM dispatch_queue WHERE id=?", (identity,)).fetchone()
                    if cur is not None and cur["status"] == "running":
                        c.execute(
                            "UPDATE dispatch_queue SET status=?,message=?,updated_at=?,revision=revision+1 WHERE id=?",
                            (status, msg, now(), identity),
                        )
            else:
                with self.lock, self.db.transaction() as c:
                    record = self._load(c, identity, actor)
                    if record["result"].get("status") == "running":
                        record["result"].update(status=status, message=msg, canStop=False)
                        if model:
                            record["model"] = model
                        self._save(c, identity, actor, record)
        except Exception:
            logger.warning("Codex background watcher failed", exc_info=True)
        finally:
            with _ACTIVE_LOCK:
                _ACTIVE_PROCESSES.discard(process)
            with self.lock:
                self.bg_processes.pop(identity, None)
                self.bg_watchers.pop(identity, None)
                self.stopping.discard(identity)

    def _bind_codex_bg_session(
        self,
        identity: str,
        session_id: str,
        model: str,
        *,
        is_dispatch: bool,
        actor: dict[str, Any],
        target: dict[str, Any],
        folder: str,
        repo_id: str | None,
        lease_id: str | None,
        agent_rec: dict[str, Any] | None,
    ) -> None:
        if lease_id and self.leases is not None:
            self.leases.bind_dispatch_chat(
                lease_id,
                session_id,
                agent_id=agent_rec["agentId"] if agent_rec else None,
                credential_id=agent_rec["credentialId"] if agent_rec else None,
            )
        with self.db.transaction() as c:
            chat_rec = self._link_chat_for_target(
                c,
                actor,
                target,
                provider="codex",
                session_id=session_id,
                model=model,
                repo_id=repo_id,
            )
            if agent_rec is not None:
                bind_identity_chat(
                    c,
                    actor,
                    agent_id=agent_rec["agentId"],
                    credential_id=agent_rec["credentialId"],
                    chat_id=session_id,
                    directory=folder,
                    previous_chat_id=agent_rec.get("previousChatId"),
                    data_dir=self.data_dir,
                    port=self.port,
                    slug=agent_rec.get("slug"),
                )
            if is_dispatch:
                c.execute(
                    "UPDATE dispatch_queue SET session_id=?,chat_record_id=?,model=CASE WHEN model='' THEN ? ELSE model END,"
                    "message=?,updated_at=?,revision=revision+1 WHERE id=?",
                    (
                        session_id,
                        chat_rec["id"],
                        model,
                        "Running Codex in background. View live transcript or stop to hand off to desktop.",
                        now(),
                        identity,
                    ),
                )
            else:
                record = self._load(c, identity, actor)
                record["result"].update(
                    sessionId=session_id,
                    chat=chat_rec,
                    cliAttachCommand=cli_attach_command("codex", session_id),
                    canOpenInApp=True,
                    message="Running Codex in background. View live transcript or stop to hand off to desktop.",
                )
                self._save(c, identity, actor, record)
        if agent_rec is not None:
            # Binding the chat rewrote the token file, and a replaced file loses the grant made at launch.
            # This runs on the first thread.started, before the agent's first command.
            self._grant_token_to_sandbox(agent_rec.get("slug"))

    def _launch_background_provider(
        self,
        *,
        identity: str,
        provider: str,
        permission_mode: str,
        requested_options: dict[str, str],
        actor: dict[str, Any],
        target: dict[str, Any],
        folder: str,
        user_prompt: str,
        slot_header: str,
        repo_id: str | None,
        lease_id: str | None,
        agent_mode: str,
        agent_id: str | None,
        agent_label: str | None,
        is_dispatch: bool,
    ) -> None:
        target_prefix = (
            f"Worklog step {target['id']}: {target['title']}"
            if target["kind"] == "step"
            else f"Worklog item {target['id']}: {target['title']}"
        )
        if provider == "claude":
            session_id = str(uuid.uuid4())
            with self.db.transaction() as c:
                agent_rec = self._provision_identity_if_needed(
                    c,
                    actor,
                    agent_mode=agent_mode,
                    agent_id=agent_id,
                    agent_label=agent_label,
                    provider="claude",
                    target_title=target["title"],
                    chat_id=session_id,
                    directory=folder,
                )
                chat_rec = self._link_chat_for_target(
                    c,
                    actor,
                    target,
                    provider="claude",
                    session_id=session_id,
                    model=requested_options.get("requestedModel", ""),
                    repo_id=repo_id,
                )
            agent_slug = agent_rec["slug"] if agent_rec else None
            full_prompt = compose_background_prompt(
                target_label=target_prefix,
                user_prompt=user_prompt,
                slot_header=slot_header,
                agent_slug=agent_slug,
                step_id=target["id"] if target["kind"] == "step" else None,
                item_id=target["id"] if target["kind"] == "item" else None,
                worklog_port=self.port,
                data_dir=self.data_dir,
            )
            command = _build_claude_background_command(
                session_id,
                _chat_title("claude", target["title"]),
                permission_mode,
                requested_options,
            )
            process = _spawn_background_process(
                command, cwd=folder, env=_child_environment("claude", data_dir=self.data_dir, port=self.port))
            handle = f"pid:{process.pid}"
            if lease_id and self.leases is not None:
                self.leases.bind_dispatch_chat(
                    lease_id,
                    session_id,
                    agent_id=agent_rec["agentId"] if agent_rec else None,
                    credential_id=agent_rec["credentialId"] if agent_rec else None,
                )
            with self.db.transaction() as c:
                if is_dispatch:
                    if agent_slug:
                        self._update_dispatch_receipt(c, identity, {"agentSlug": agent_slug})
                    c.execute(
                        "UPDATE dispatch_queue SET status='running',session_id=?,chat_record_id=?,agent_id=?,"
                        "background_handle=?,process_token=?,message=?,updated_at=?,revision=revision+1 WHERE id=?",
                        (
                            session_id,
                            chat_rec["id"],
                            agent_rec["agentId"] if agent_rec else None,
                            handle,
                            self.token,
                            "Running Claude in background. View live transcript or stop to hand off to desktop.",
                            now(),
                            identity,
                        ),
                    )
                else:
                    record = self._load(c, identity, actor)
                    record["agentId"] = agent_rec["agentId"] if agent_rec else None
                    record["agentSlug"] = agent_slug
                    record["result"].update(
                        status="running",
                        sessionId=session_id,
                        chat=chat_rec,
                        backgroundHandle=handle,
                        agentId=agent_rec["agentId"] if agent_rec else None,
                        agentLabel=agent_rec["label"] if agent_rec else None,
                        agentSlug=agent_slug,
                        cliAttachCommand=cli_attach_command("claude", session_id),
                        canStop=True,
                        canOpenInApp=True,
                        message="Running Claude in background. View live transcript or stop to hand off to desktop.",
                    )
                    self._save(c, identity, actor, record)
            watcher = threading.Thread(
                target=self._watch_claude_background,
                args=(identity, process, full_prompt.encode("utf-8")),
                kwargs={"is_dispatch": is_dispatch, "actor": actor},
                name="worklog-claude-bg",
                daemon=True,
            )
            with self.lock:
                self.bg_processes[identity] = process
                self.bg_watchers[identity] = watcher
            watcher.start()
            return

        if provider == "codex":
            with self.db.transaction() as c:
                agent_rec = self._provision_identity_if_needed(
                    c,
                    actor,
                    agent_mode=agent_mode,
                    agent_id=agent_id,
                    agent_label=agent_label,
                    provider="codex",
                    target_title=target["title"],
                    chat_id=None,
                    directory=folder,
                )
            agent_slug = agent_rec["slug"] if agent_rec else None
            full_prompt = compose_background_prompt(
                target_label=target_prefix,
                user_prompt=user_prompt,
                slot_header=slot_header,
                agent_slug=agent_slug,
                step_id=target["id"] if target["kind"] == "step" else None,
                item_id=target["id"] if target["kind"] == "item" else None,
                worklog_port=self.port,
                data_dir=self.data_dir,
            )
            codex_env = _child_environment("codex", data_dir=self.data_dir, port=self.port)
            command = _build_codex_background_command(
                permission_mode,
                requested_options,
                env=codex_env,
                allow_non_git=not bool(lease_id),
            )
            process = _spawn_background_process(command, cwd=folder, env=codex_env)
            handle = f"pid:{process.pid}"
            if lease_id and self.leases is not None and agent_rec is not None:
                self.leases.bind_dispatch_chat(
                    lease_id,
                    "",
                    agent_id=agent_rec["agentId"],
                    credential_id=agent_rec["credentialId"],
                )
            with self.db.transaction() as c:
                if is_dispatch:
                    if agent_slug:
                        self._update_dispatch_receipt(c, identity, {"agentSlug": agent_slug})
                    c.execute(
                        "UPDATE dispatch_queue SET status='running',agent_id=?,background_handle=?,"
                        "process_token=?,message=?,updated_at=?,revision=revision+1 WHERE id=?",
                        (
                            agent_rec["agentId"] if agent_rec else None,
                            handle,
                            self.token,
                            "Starting Codex in background; linking session…",
                            now(),
                            identity,
                        ),
                    )
                else:
                    record = self._load(c, identity, actor)
                    record["agentId"] = agent_rec["agentId"] if agent_rec else None
                    record["agentSlug"] = agent_slug
                    record["result"].update(
                        status="running",
                        backgroundHandle=handle,
                        agentId=agent_rec["agentId"] if agent_rec else None,
                        agentLabel=agent_rec["label"] if agent_rec else None,
                        agentSlug=agent_slug,
                        canStop=True,
                        canOpenInApp=False,
                        message="Starting Codex in background; linking session…",
                    )
                    self._save(c, identity, actor, record)
            watcher = threading.Thread(
                target=self._watch_codex_background,
                args=(identity, process, full_prompt.encode("utf-8")),
                kwargs={
                    "is_dispatch": is_dispatch,
                    "actor": actor,
                    "target": target,
                    "folder": folder,
                    "repo_id": repo_id,
                    "lease_id": lease_id,
                    "agent_rec": agent_rec,
                },
                name="worklog-codex-bg",
                daemon=True,
            )
            with self.lock:
                self.bg_processes[identity] = process
                self.bg_watchers[identity] = watcher
            watcher.start()
            return

        raise _ProviderFailure("Unsupported background provider")

    def _run_dispatch_worker(
        self,
        dispatch_id: str,
        actor: dict,
        auto_open: bool,
    ) -> None:
        assert self.leases is not None
        lease_id = ""
        session_saved = False
        try:
            with self.db.read() as c:
                dq = c.execute("SELECT * FROM dispatch_queue WHERE id=?", (dispatch_id,)).fetchone()
                if dq is None or dq["status"] in {"cancelled", "ready", "ready_manual", "running", "stopped"}:
                    return
                lease_id = dq["lease_id"]
                target_kind = "step" if dq["step_id"] else "item"
                target_id = dq["step_id"] or dq["item_id"]
                target = self._resolve_target(c, target_kind, target_id)
                pol = policy_record(c, dq["repository_id"])
                provider = dq["provider"]
                branch = dq["requested_branch"]
                prompt = dq["prompt"]
                repo_id = dq["repository_id"]
                launch_mode = dq["launch_mode"] or "prepare"
                permission_mode = dq["permission_mode"] or ""
                receipt = self._dispatch_receipt(c, dispatch_id)

            activated = self.leases.activate_dispatch_lease(lease_id, actor, requested_branch=branch)
            folder = activated["worktreePath"] or receipt.get("cwd", "")
            if not folder:
                raise RuntimeError("No working folder available for dispatch")
            requested_options = receipt.get("requestedOptions", {})
            if provider == "claude" and requested_options:
                if activated["worktreePath"]:
                    self.leases.prepare_claude_settings(lease_id, folder, requested_options)
                elif launch_mode == "prepare":
                    require_claude_settings(folder, requested_options)

            header = _slot_header(
                repo_name=activated["repositoryName"],
                repo_id=repo_id,
                slot_index=activated["slotIndex"],
                max_slots=pol["maxActiveLeases"],
                worktree_path=activated["worktreePath"],
                branch=activated["branch"],
                lease_id=activated["id"],
                revision=activated["revision"],
            )

            if launch_mode == "background":
                session_saved = True  # Once spawned, lease stays active for the background session.
                self._launch_background_provider(
                    identity=dispatch_id,
                    provider=provider,
                    permission_mode=permission_mode,
                    requested_options=requested_options,
                    actor=actor,
                    target=target,
                    folder=folder,
                    user_prompt=prompt,
                    slot_header=header,
                    repo_id=repo_id,
                    lease_id=lease_id,
                    agent_mode=str(receipt.get("agentAssignmentMode") or "none"),
                    agent_id=receipt.get("agentId"),
                    agent_label=receipt.get("agentLabel"),
                    is_dispatch=True,
                )
                return

            with self.db.transaction() as c:
                c.execute(
                    "UPDATE dispatch_queue SET status='preparing',process_token=?,message=?,updated_at=?,revision=revision+1 WHERE id=?",
                    (self.token, "Preparing a linked desktop chat in read-only mode…", now(), dispatch_id),
                )
            chat_id, model = _prepare_session(
                provider,
                folder,
                _initialization_prompt(target["id"], target["title"], prompt, header, target_kind=target_kind),
                requested_options,
            )
            safe_id = _safe_session_id(chat_id)
            clean_model = _clean_model(model)
            session_saved = True
            with self.db.transaction() as c:
                agent_rec = self._provision_identity_if_needed(
                    c,
                    actor,
                    agent_mode=str(receipt.get("agentAssignmentMode") or "none"),
                    agent_id=receipt.get("agentId"),
                    agent_label=receipt.get("agentLabel"),
                    provider=provider,
                    target_title=target["title"],
                    chat_id=safe_id,
                    directory=folder,
                )
                if agent_rec is not None:
                    self._update_dispatch_receipt(c, dispatch_id, {"agentSlug": agent_rec["slug"]})
                    c.execute(
                        "UPDATE dispatch_queue SET agent_id=? WHERE id=?",
                        (agent_rec["agentId"], dispatch_id),
                    )
            self.leases.bind_dispatch_chat(
                lease_id,
                safe_id,
                agent_id=agent_rec["agentId"] if agent_rec else None,
                credential_id=agent_rec["credentialId"] if agent_rec else None,
            )
            with self.db.transaction() as c:
                c.execute(
                    "UPDATE dispatch_queue SET session_id=?,model=?,updated_at=?,revision=revision+1 WHERE id=?",
                    (safe_id, clean_model, now(), dispatch_id),
                )
            with self.db.transaction() as c:
                dq_now = c.execute("SELECT * FROM dispatch_queue WHERE id=?", (dispatch_id,)).fetchone()
                if dq_now is not None and not dq_now["chat_record_id"]:
                    chat_rec = self._link_chat_for_target(
                        c,
                        actor,
                        target,
                        provider=provider,
                        session_id=safe_id,
                        model=clean_model,
                        repo_id=repo_id,
                    )
                    c.execute(
                        "UPDATE dispatch_queue SET chat_record_id=?,updated_at=?,revision=revision+1 WHERE id=?",
                        (chat_rec["id"], now(), dispatch_id),
                    )
            if auto_open:
                self._verify_desktop_settings(provider, folder, requested_options,
                                              lease_id if activated["worktreePath"] else None)
                _open_desktop(provider, folder, safe_id)
                ready_msg = "Chat prepared in slot and linked. Open request sent. Send Continue in the desktop app to begin work."
            else:
                ready_msg = "Promoted and prepared in read-only mode. Click Open in app and send Continue to begin work."
            with self.db.transaction() as c:
                c.execute(
                    "UPDATE dispatch_queue SET status='ready',message=?,updated_at=?,revision=revision+1 WHERE id=?",
                    (ready_msg, now(), dispatch_id),
                )
        except Exception as exc:
            logger.warning("Dispatched session preparation/handoff failed (%s)", type(exc).__name__)
            if lease_id and not session_saved:
                try:
                    self.leases.cancel_dispatch_lease(lease_id, actor, reason="dispatch_failed")
                except Exception:
                    logger.warning("Failed to release lease after dispatch error", exc_info=True)
            with self.db.transaction() as c:
                dq_now = c.execute("SELECT session_id,chat_record_id,launch_mode FROM dispatch_queue WHERE id=?", (dispatch_id,)).fetchone()
                if isinstance(exc, AppError) and exc.code == "claude_settings":
                    msg = exc.message
                elif dq_now is not None and dq_now["chat_record_id"]:
                    msg = "The linked chat could not be opened. Use Open in app to retry this same chat."
                elif dq_now is not None and dq_now["session_id"]:
                    msg = "The provider chat is saved, but its Worklog link could not be saved. Retry opening this session."
                elif isinstance(exc, FileNotFoundError):
                    msg = "The provider CLI could not be found. Check its installation before starting another session."
                else:
                    msg = "Preparation could not be confirmed. It was not retried; check repository slot status before retrying."
                c.execute(
                    "UPDATE dispatch_queue SET status='failed',message=?,updated_at=?,revision=revision+1 WHERE id=?",
                    (msg, now(), dispatch_id),
                )
        finally:
            with self.lock:
                self.workers.pop(dispatch_id, None)
            # If another promoted dispatch was waiting on the 2-worker prep cap, pick it up now.
            self.drain_promoted()

    def drain_promoted(self) -> int:
        """Auto-prepare or start promoted queued dispatches whose lease is now offered/active."""
        if self.leases is None:
            return 0
        started = 0
        with self.db.read() as c:
            rows = c.execute(
                "SELECT dq.id,dq.lease_id,dq.provider,dq.requested_branch,dq.status,dq.launch_mode "
                "FROM dispatch_queue dq JOIN repository_leases l ON l.id=dq.lease_id "
                "WHERE dq.status IN ('queued','provisioning') AND l.state IN ('offered','active') "
                "ORDER BY dq.created_at ASC, dq.id ASC"
            ).fetchall()
        actor = {"id": "local-user", "label": "You", "kind": "human"}
        for row in rows:
            with self.lock:
                if row["id"] in self.workers:
                    continue
                if row["provider"] != "antigravity" and len(self.workers) >= 2:
                    break
            if row["provider"] == "antigravity":
                with self.db.transaction() as c:
                    cur = c.execute("SELECT status FROM dispatch_queue WHERE id=?", (row["id"],)).fetchone()
                    if cur is None or cur["status"] not in {"queued", "provisioning"}:
                        continue
                    c.execute(
                        "UPDATE dispatch_queue SET status='provisioning',process_token=?,message=?,updated_at=?,revision=revision+1 WHERE id=?",
                        (self.token, "Slot granted; provisioning worktree…", now(), row["id"]),
                    )
                self._finish_antigravity_dispatch(row["id"], row["lease_id"], row["requested_branch"], actor)
                started += 1
            else:
                with self.lock:
                    if row["id"] in self.workers:
                        continue
                    if len(self.workers) >= 2:
                        break
                    with self.db.transaction() as c:
                        cur = c.execute("SELECT status FROM dispatch_queue WHERE id=?", (row["id"],)).fetchone()
                        if cur is None or cur["status"] not in {"queued", "provisioning"}:
                            continue
                        c.execute(
                            "UPDATE dispatch_queue SET status='provisioning',process_token=?,message=?,updated_at=?,revision=revision+1 WHERE id=?",
                            (self.token, "Slot granted; provisioning worktree…", now(), row["id"]),
                        )
                    if self._spawn_dispatch_worker(row["id"], actor, auto_open=False):
                        started += 1
        return started

    def list_dispatch_queue(
        self,
        *,
        repository_id: str | None = None,
        item_id: str | None = None,
        step_id: str | None = None,
        status: str | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> dict[str, Any]:
        with self.db.read() as c:
            where = ["1=1"]
            args: list[Any] = []
            if repository_id:
                where.append("repository_id=?")
                args.append(repository_id)
            if item_id:
                where.append("item_id=?")
                args.append(item_id)
            if step_id:
                where.append("step_id=?")
                args.append(step_id)
            if status:
                where.append("status=?")
                args.append(status)
            sql = "SELECT * FROM dispatch_queue WHERE " + " AND ".join(where) + " ORDER BY created_at DESC, id DESC"
            total = int(c.execute("SELECT COUNT(*) FROM (" + sql + ")", args).fetchone()[0])
            rows = c.execute(sql + " LIMIT ? OFFSET ?", [*args, limit, offset]).fetchall()
            return {
                "items": [self._dispatch_record(c, r)["item"] for r in rows],
                "total": total,
                "limit": limit,
                "offset": offset,
            }

    def cancel_dispatch(self, dispatch_id: str, actor: dict, reason: str = "") -> dict[str, Any]:
        self._namespace(actor)
        with self.db.read() as c:
            dq = c.execute("SELECT * FROM dispatch_queue WHERE id=?", (dispatch_id,)).fetchone()
            if dq is None:
                raise AppError(404, "not_found", "Queued dispatch not found")
            if dq["status"] in {"cancelled", "ready", "ready_manual"}:
                raise AppError(409, "conflict", f"Dispatch is already {dq['status']}")
            lease_id = dq["lease_id"]
        if dq["status"] == "running":
            self._terminate_bg_process(dispatch_id, dq["background_handle"] or "", "")
        if self.leases is not None:
            self.leases.cancel_dispatch_lease(lease_id, actor, reason=reason or "dispatch_cancelled")
        with self.db.transaction() as c:
            c.execute(
                "UPDATE dispatch_queue SET status='cancelled',message=?,updated_at=?,revision=revision+1 WHERE id=?",
                (reason or "Cancelled by user.", now(), dispatch_id),
            )
            updated = c.execute("SELECT * FROM dispatch_queue WHERE id=?", (dispatch_id,)).fetchone()
            return self._dispatch_record(c, updated)["item"]

    def _terminate_bg_process(self, identity: str, background_handle: str, cwd: str) -> None:
        with self.lock:
            self.stopping.add(identity)
            proc = self.bg_processes.get(identity)
        if proc is not None:
            _kill_owned_tree(proc)
            try:
                proc.wait(timeout=5)
            except (OSError, subprocess.TimeoutExpired):
                try:
                    proc.kill()
                except OSError:
                    pass
            with _ACTIVE_LOCK:
                _ACTIVE_PROCESSES.discard(proc)
            with self.lock:
                self.bg_processes.pop(identity, None)
        elif background_handle.startswith("claude-bg:"):
            _stop_external_claude_bg(background_handle, cwd)

    def stop(
        self,
        identity: str,
        actor: dict,
        *,
        release_lease: bool = False,
        reason: str = "",
    ) -> dict[str, Any]:
        self._namespace(actor)
        with self.db.read() as c:
            dq = c.execute("SELECT * FROM dispatch_queue WHERE id=?", (identity,)).fetchone()
            if dq is not None:
                lease = c.execute("SELECT worktree_path FROM repository_leases WHERE id=?", (dq["lease_id"],)).fetchone()
                folder = lease["worktree_path"] if lease else ""
                handle = dq["background_handle"] or ""
                lease_id = dq["lease_id"]
                cur_status = dq["status"]
            else:
                record = self._load(c, identity, actor)
                folder = record.get("cwd", "")
                handle = str(record["result"].get("backgroundHandle") or "")
                lease_id = ""
                cur_status = str(record["result"].get("status") or "")

        if cur_status not in {"running", "starting", "preparing", "provisioning"}:
            return self.get(identity, actor)

        self._terminate_bg_process(identity, handle, folder)
        stop_msg = (
            reason.strip()
            if reason and reason.strip()
            else "Background run stopped. Session history and checkout slot are preserved; open in app or pair to continue."
        )
        if dq is not None:
            with self.db.transaction() as c:
                c.execute(
                    "UPDATE dispatch_queue SET status='stopped',message=?,updated_at=?,revision=revision+1 WHERE id=?",
                    (stop_msg, now(), identity),
                )
            if release_lease and lease_id and self.leases is not None:
                self.leases.cancel_dispatch_lease(lease_id, actor, reason=reason or "background_stopped")
        else:
            with self.lock, self.db.transaction() as c:
                record = self._load(c, identity, actor)
                record["result"].update(status="stopped", message=stop_msg, canStop=False)
                self._save(c, identity, actor, record)
        return self.get(identity, actor)

    def open_dispatch(
        self,
        dispatch_id: str,
        actor: dict,
        *,
        stop_background: bool = False,
    ) -> dict[str, Any]:
        self._namespace(actor)
        with self.lock:
            with self.db.read() as c:
                dq = c.execute("SELECT * FROM dispatch_queue WHERE id=?", (dispatch_id,)).fetchone()
                if dq is None:
                    raise AppError(404, "not_found", "Dispatch entry not found")
                if dq["provider"] == "antigravity":
                    return self._dispatch_record(c, dq)["launch"]
                if dq["status"] in {"queued", "provisioning", "preparing"} or dispatch_id in self.opening:
                    return self._dispatch_record(c, dq)["launch"]
                if dq["status"] == "running" and self._is_bg_alive(dispatch_id):
                    if not stop_background:
                        raise AppError(
                            409,
                            "conflict",
                            "Background run is still active. Stop it first or confirm Stop & Open in app.",
                        )
                    need_stop = True
                else:
                    need_stop = False
            if need_stop:
                self.stop(dispatch_id, actor, release_lease=False, reason="Stopped to open in desktop app.")

            with self.db.read() as c:
                dq = c.execute("SELECT * FROM dispatch_queue WHERE id=?", (dispatch_id,)).fetchone()
                if dq is None:
                    raise AppError(404, "not_found", "Dispatch entry not found")
                if not dq["session_id"]:
                    raise AppError(409, "session_launch", "No saved provider session is available to reopen")
                lease_id = dq["lease_id"]
                lease = c.execute("SELECT worktree_path FROM repository_leases WHERE id=?", (lease_id,)).fetchone()
                slot_folder = lease["worktree_path"] if lease else ""
                receipt = self._dispatch_receipt(c, dispatch_id)
                folder = slot_folder or receipt.get("cwd", "")
                requested_options = receipt.get("requestedOptions", {})
                provider = dq["provider"]
                session_id = dq["session_id"]
                target_kind = "step" if dq["step_id"] else "item"
                target_id = dq["step_id"] or dq["item_id"]
                repo_id = dq["repository_id"]
                model = dq["model"]
                chat_record_id = dq["chat_record_id"]
            self.opening.add(dispatch_id)
        try:
            self._verify_desktop_settings(provider, folder, requested_options, lease_id if slot_folder else None)
            if not chat_record_id:
                with self.db.transaction() as c:
                    target = self._resolve_target(c, target_kind, target_id)
                    chat_rec = self._link_chat_for_target(
                        c,
                        actor,
                        target,
                        provider=provider,
                        session_id=_safe_session_id(session_id),
                        model=model,
                        repo_id=repo_id,
                    )
                    c.execute(
                        "UPDATE dispatch_queue SET chat_record_id=?,updated_at=?,revision=revision+1 WHERE id=?",
                        (chat_rec["id"], now(), dispatch_id),
                    )
            _open_desktop(provider, folder, session_id)
            with self.db.transaction() as c:
                c.execute(
                    "UPDATE dispatch_queue SET status='ready',message=?,updated_at=?,revision=revision+1 WHERE id=?",
                    ("Chat opened in desktop app. Send Continue to begin work.", now(), dispatch_id),
                )
        except Exception as exc:
            logger.warning("Opening dispatched chat failed (%s)", type(exc).__name__)
            message = (exc.message if isinstance(exc, AppError) and exc.code == "claude_settings" else
                       "The linked chat could not be opened. Use Open in app to retry this same chat.")
            with self.db.transaction() as c:
                c.execute(
                    "UPDATE dispatch_queue SET status='failed',message=?,updated_at=?,revision=revision+1 WHERE id=?",
                    (message, now(), dispatch_id),
                )
        finally:
            with self.lock:
                self.opening.discard(dispatch_id)
        with self.db.read() as c:
            updated = c.execute("SELECT * FROM dispatch_queue WHERE id=?", (dispatch_id,)).fetchone()
            return self._dispatch_record(c, updated)["launch"]

    def get(self, identity: str, actor: dict) -> dict:
        self._namespace(actor)
        with self.lock, self.db.transaction() as c:
            dq = c.execute("SELECT * FROM dispatch_queue WHERE id=?", (identity,)).fetchone()
            if dq is not None:
                worker = self.workers.get(identity)
                alive = identity in self.opening or (worker is not None and worker.is_alive())
                if dq["status"] == "preparing" and (dq["process_token"] != self.token or not alive):
                    c.execute(
                        "UPDATE dispatch_queue SET status='failed',message=?,updated_at=?,revision=revision+1 WHERE id=?",
                        (
                            "Preparation was interrupted. It was not retried. Reopen the saved session if available; "
                            "otherwise check provider history before starting another.",
                            now(),
                            identity,
                        ),
                    )
                    dq = c.execute("SELECT * FROM dispatch_queue WHERE id=?", (identity,)).fetchone()
                elif dq["status"] == "running":
                    dq = self._reconcile_running_dispatch(c, dq)
                return self._dispatch_record(c, dq)["launch"]
            record = self._load(c, identity, actor)
            result = record["result"]
            worker = self.workers.get(identity)
            alive = identity in self.opening or (worker is not None and worker.is_alive())
            if result["status"] == "starting" and (record.get("processToken") != self.token or not alive):
                result.update(status="failed", message="Preparation was interrupted. It was not retried. "
                              "Reopen the saved session if available; otherwise check provider history before starting another.")
                self._save(c, identity, actor, record)
            elif result["status"] == "running":
                provider = result.get("provider", "")
                if provider in {"claude", "codex"} and (record.get("processToken") != self.token or not self._is_bg_alive(identity)):
                    state = self._live_session_state(provider, result.get("sessionId"))
                    if state != "working":
                        result.update(
                            status="ready" if result.get("sessionId") else "stopped",
                            canStop=False,
                            message=(
                                "Background run finished or detached. View transcript or open in app."
                                if result.get("sessionId")
                                else "Background run was interrupted before creating a session."
                            ),
                        )
                        self._save(c, identity, actor, record)
                result["sessionState"] = self._live_session_state(provider, result.get("sessionId"))
                result["canStop"] = result["status"] == "running" and provider in {"claude", "codex"}
            elif result.get("sessionId"):
                result["sessionState"] = self._live_session_state(result.get("provider", ""), result.get("sessionId"))
            return dict(result)

    def _state(self, identity: str, actor: dict, status: str, message: str) -> None:
        with self.lock, self.db.transaction() as c:
            record = self._load(c, identity, actor)
            record["processToken"] = self.token
            record["result"].update(status=status, message=message)
            self._save(c, identity, actor, record)

    def _record_session(self, job: _LaunchJob, chat_id: str, model: str) -> None:
        # Commit the provider ID first. A later local link failure must never discard it.
        with self.lock, self.db.transaction() as c:
            record = self._load(c, job.identity, job.actor)
            record["result"]["sessionId"] = _safe_session_id(chat_id)
            record["model"] = _clean_model(model)
            self._save(c, job.identity, job.actor, record)

    def _link_prepared(self, identity: str, actor: dict) -> dict:
        with self.lock, self.db.transaction() as c:
            record = self._load(c, identity, actor)
            result = record["result"]
            if result["chat"] is None:
                chat_id = _safe_session_id(result.get("sessionId"))
                target_kind = str(record.get("targetKind") or ("step" if record.get("stepId") else "item"))
                target_id = str(record.get("stepId") if target_kind == "step" else record["itemId"])
                target = self._resolve_target(c, target_kind, target_id)
                result["chat"] = self._link_chat_for_target(
                    c,
                    actor,
                    target,
                    provider=result["provider"],
                    session_id=chat_id,
                    model=record.get("model", ""),
                )
                result["cliAttachCommand"] = cli_attach_command(result["provider"], chat_id)
                result["canOpenInApp"] = result["provider"] in {"claude", "codex"}
                self._save(c, identity, actor, record)
            return record

    def _verify_desktop_settings(
        self, provider: str, folder: str, options: dict[str, str], lease_id: str | None = None,
    ) -> None:
        if provider != "claude" or not options:
            return
        if lease_id and self.leases:
            self.leases.require_claude_slot_settings(lease_id, folder, options)
        else:
            require_claude_settings(folder, options)

    def _handoff(self, identity: str, actor: dict) -> None:
        record = self._link_prepared(identity, actor)
        result = record["result"]
        if result["provider"] == "claude":
            options = {key: result[key] for key in ("requestedModel", "reasoningEffort") if key in result}
            require_claude_settings(record["cwd"], options)
        _open_desktop(result["provider"], record["cwd"], result["chat"]["chatId"])
        self._state(identity, actor, "ready", "Chat prepared and linked. Open request sent. "
                    "Send Continue in the desktop app to begin work.")

    def _failure(self, identity: str, actor: dict, exc: Exception) -> None:
        # Never include provider output, prompt text, environment values or exception messages.
        logger.warning("Desktop session preparation/handoff failed (%s)", type(exc).__name__)
        with self.lock, self.db.transaction() as c:
            record = self._load(c, identity, actor)
            result = record["result"]
            if isinstance(exc, AppError) and exc.code == "claude_settings":
                message = exc.message
            elif result.get("sessionId") and result["chat"] is None:
                message = "The provider chat is saved, but its Worklog link could not be saved. Retry linking and opening this session."
            elif result["chat"] is not None:
                message = "The linked chat could not be opened. Use Open in app to retry this same chat."
            elif isinstance(exc, FileNotFoundError):
                message = "The provider CLI could not be found. Check its installation before starting another session."
            else:
                message = "Preparation could not be confirmed. It was not retried; check provider history before starting another session."
            result.update(status="failed", message=message, canStop=False)
            self._save(c, identity, actor, record)

    def _run_launch(self, job: _LaunchJob) -> None:
        try:
            with self.db.read() as c:
                target = self._resolve_target(c, job.target_kind, job.item_id)
            if job.launch_mode == "background":
                agent_info = job.agent_info or {}
                self._launch_background_provider(
                    identity=job.identity,
                    provider=job.provider,
                    permission_mode=job.permission_mode,
                    requested_options=job.requested_options,
                    actor=job.actor,
                    target=target,
                    folder=job.cwd,
                    user_prompt=job.prompt,
                    slot_header="",
                    repo_id=None,
                    lease_id=None,
                    agent_mode=str(agent_info.get("mode") or "none"),
                    agent_id=agent_info.get("agentId"),
                    agent_label=agent_info.get("agentLabel"),
                    is_dispatch=False,
                )
                return
            chat_id, model = job.prepare(
                job.provider,
                job.cwd,
                _initialization_prompt(job.item_id, job.item_title, job.prompt, target_kind=job.target_kind),
                job.requested_options,
            )
            self._record_session(job, chat_id, model)
            if job.agent_info and job.agent_info.get("mode") in {"new", "continue"}:
                with self.db.transaction() as c:
                    agent_rec = self._provision_identity_if_needed(
                        c,
                        job.actor,
                        agent_mode=str(job.agent_info["mode"]),
                        agent_id=job.agent_info.get("agentId"),
                        agent_label=job.agent_info.get("agentLabel"),
                        provider=job.provider,
                        target_title=job.item_title,
                        chat_id=_safe_session_id(chat_id),
                        directory=job.cwd,
                    )
                    if agent_rec is not None:
                        rec = self._load(c, job.identity, job.actor)
                        rec["agentId"] = agent_rec["agentId"]
                        rec["agentSlug"] = agent_rec["slug"]
                        rec["result"].update(
                            agentId=agent_rec["agentId"],
                            agentLabel=agent_rec["label"],
                            agentSlug=agent_rec["slug"],
                        )
                        self._save(c, job.identity, job.actor, rec)
            self._handoff(job.identity, job.actor)
        except Exception as exc:
            try:
                self._failure(job.identity, job.actor, exc)
            except Exception:
                # Once this worker leaves, GET recovers its stranded pending receipt. A database
                # outage must not permanently consume a worker slot or trigger a new provider run.
                logger.error("Could not save session launch failure; its receipt remains recoverable")
        finally:
            with self.lock:
                self.workers.pop(job.identity, None)

    def open(self, identity: str, actor: dict, *, stop_background: bool = False) -> dict:
        with self.db.read() as c:
            if c.execute("SELECT 1 FROM dispatch_queue WHERE id=?", (identity,)).fetchone() is not None:
                return self.open_dispatch(identity, actor, stop_background=stop_background)
        with self.lock:
            result = self.get(identity, actor)
            if result["provider"] == "antigravity":
                return result
            if result["status"] == "running" and self._is_bg_alive(identity):
                if not stop_background:
                    raise AppError(
                        409,
                        "conflict",
                        "Background run is still active. Stop it first or confirm Stop & Open in app.",
                    )
                self.stop(identity, actor, release_lease=False, reason="Stopped to open in desktop app.")
                result = self.get(identity, actor)
            if result["status"] == "starting" or identity in self.opening:
                return result
            if result["chat"] is None and not result.get("sessionId"):
                raise AppError(409, "session_launch", "No saved provider session is available to reopen")
            self.opening.add(identity)
        try:
            self._state(identity, actor, "starting", "Opening the saved session…")
            self._handoff(identity, actor)
        except Exception as exc:
            self._failure(identity, actor, exc)
        finally:
            with self.lock:
                self.opening.discard(identity)
        return self.get(identity, actor)

    def bridge_status(self, actor: dict) -> dict[str, Any]:
        self._namespace(actor)
        with self.db.read() as c:
            project_map = antigravity_bridge.get_project_map(c)
        return antigravity_bridge.probe_bridge(self.data_dir, project_map=project_map)

    def update_bridge(self, payload: dict[str, Any], actor: dict) -> dict[str, Any]:
        self._namespace(actor)
        if payload.get("clear"):
            antigravity_bridge.clear_bridge_config(self.data_dir)
        elif payload.get("address") is not None or payload.get("csrfToken") is not None:
            existing = antigravity_bridge.load_bridge_config(self.data_dir) or {}
            address = payload.get("address") if payload.get("address") is not None else existing.get("address", "")
            csrf = payload.get("csrfToken") if payload.get("csrfToken") is not None else existing.get("csrfToken", "")
            default_proj = (
                payload["defaultProjectId"]
                if payload.get("defaultProjectId") is not None
                else existing.get("defaultProjectId", "")
            )
            default_model = (
                payload["defaultModel"]
                if payload.get("defaultModel") is not None
                else existing.get("defaultModel", "")
            )
            antigravity_bridge.save_bridge_config(
                self.data_dir,
                str(address),
                str(csrf),
                default_project_id=str(default_proj or ""),
                default_model=str(default_model or ""),
            )
        elif payload.get("defaultProjectId") is not None or payload.get("defaultModel") is not None:
            current_cfg = antigravity_bridge.load_bridge_config(self.data_dir)
            if current_cfg is None:
                raise AppError(422, "validation", "Register an Antigravity bridge address and CSRF token first")
            antigravity_bridge.save_bridge_config(
                self.data_dir,
                current_cfg["address"],
                current_cfg["csrfToken"],
                default_project_id=str(
                    payload["defaultProjectId"]
                    if payload.get("defaultProjectId") is not None
                    else current_cfg.get("defaultProjectId", "")
                ),
                default_model=str(
                    payload["defaultModel"]
                    if payload.get("defaultModel") is not None
                    else current_cfg.get("defaultModel", "")
                ),
            )
        with self.db.transaction() as c:
            if payload.get("projectMap") is not None:
                project_map = antigravity_bridge.set_project_map(c, payload["projectMap"])
            else:
                project_map = antigravity_bridge.get_project_map(c)
        return antigravity_bridge.probe_bridge(self.data_dir, project_map=project_map)

    def step_sessions(self, step_id: str, actor: dict) -> dict[str, Any]:
        namespace = self._namespace(actor)
        with self.lock, self.db.transaction() as c:
            ctx = step_context(c, step_id)
            advisories = build_step_advisories(c, ctx)
            default_prompt = build_default_step_prompt(ctx)
            default_repo = self._infer_repository(c, "step", step_id)
            if default_repo is None and ctx["repositoryIds"]:
                default_repo = ctx["repositoryIds"][0]

            # Gather step-linked repositories first, plus other active repositories with slot policies.
            step_repo_set = set(ctx["repositoryIds"])
            all_repo_rows = c.execute(
                "SELECT r.id, r.name, r.wip_cap, "
                "COALESCE(p.base_checkout_path,'') AS base_checkout_path, "
                "COALESCE(p.default_branch,'main') AS default_branch, "
                "COALESCE(p.max_active_leases,2) AS max_active_leases "
                "FROM repositories r "
                "LEFT JOIN repository_slot_policies p ON p.repository_id=r.id "
                "WHERE r.archived=0 AND r.merged_into IS NULL "
                "ORDER BY r.name ASC, r.id ASC"
            ).fetchall()
            repo_ids = [r["id"] for r in all_repo_rows if r["id"] in step_repo_set or r["base_checkout_path"]]
            summaries = repository_slot_summaries(c, repo_ids) if repo_ids else {}
            repo_options: list[dict[str, Any]] = []
            for r in all_repo_rows:
                rid = r["id"]
                if rid not in step_repo_set and not r["base_checkout_path"]:
                    continue
                s = summaries.get(rid, {})
                max_leases = int(r["max_active_leases"])
                active_cnt = int(s.get("activeCount", 0))
                queued_cnt = int(s.get("queuedCount", 0))
                repo_options.append({
                    "id": rid,
                    "name": r["name"],
                    "linkedToStep": rid in step_repo_set,
                    "baseCheckoutPath": r["base_checkout_path"],
                    "defaultBranch": r["default_branch"],
                    "maxActiveLeases": max_leases,
                    "activeLeases": active_cnt,
                    "queuedLeases": queued_cnt,
                    "availableSlots": max(0, max_leases - active_cnt),
                    "wipCap": r["wip_cap"],
                })
            repo_options.sort(key=lambda item: (0 if item["linkedToStep"] else 1, item["name"].lower()))

            # Reconcile and load step dispatches.
            dq_rows = c.execute(
                "SELECT * FROM dispatch_queue WHERE step_id=? ORDER BY created_at DESC, id DESC",
                (step_id,),
            ).fetchall()
            launches: list[dict[str, Any]] = []
            dispatch_by_chat_rec: dict[str, dict[str, Any]] = {}
            dispatch_by_session: dict[str, dict[str, Any]] = {}
            for dq in dq_rows:
                if dq["status"] == "running":
                    dq = self._reconcile_running_dispatch(c, dq)
                launch_view = self._dispatch_record(c, dq)["launch"]
                launches.append(launch_view)
                if dq["chat_record_id"]:
                    dispatch_by_chat_rec[dq["chat_record_id"]] = launch_view
                if dq["session_id"]:
                    dispatch_by_session[dq["session_id"]] = launch_view

            # Also include raw-cwd step receipts (not in dispatch_queue).
            dq_ids = {dq["id"] for dq in dq_rows}
            receipt_rows = c.execute(
                "SELECT key, response_json FROM receipts WHERE actor_id=? "
                "AND json_extract(response_json, '$.stepId')=? ORDER BY created_at DESC, key DESC",
                (namespace, step_id),
            ).fetchall()
            for rrow in receipt_rows:
                if rrow["key"] in dq_ids:
                    continue
                try:
                    rec = json.loads(rrow["response_json"])
                except ValueError:
                    continue
                if rec.get("kind") != "session-launch" or not isinstance(rec.get("result"), dict):
                    continue
                res = dict(rec["result"])
                if res.get("status") == "running" and res.get("provider") in {"claude", "codex"}:
                    if rec.get("processToken") != self.token or not self._is_bg_alive(rrow["key"]):
                        st = self._live_session_state(res.get("provider", ""), res.get("sessionId"))
                        if st != "working":
                            res["status"] = "ready" if res.get("sessionId") else "stopped"
                            res["canStop"] = False
                            rec["result"] = res
                            self._save(c, rrow["key"], actor, rec)
                res["sessionState"] = self._live_session_state(res.get("provider", ""), res.get("sessionId"))
                launches.append(res)
                if isinstance(res.get("chat"), dict) and res["chat"].get("id"):
                    dispatch_by_chat_rec.setdefault(res["chat"]["id"], res)
                if res.get("sessionId"):
                    dispatch_by_session.setdefault(res["sessionId"], res)

            # Linked chats on this step via chat_steps.
            chat_rows = c.execute(
                "SELECT ac.* FROM agent_chats ac JOIN chat_steps cs ON cs.chat_id=ac.id "
                "WHERE cs.step_id=? AND ac.archived=0 ORDER BY ac.updated_at DESC, ac.id DESC",
                (step_id,),
            ).fetchall()
            linked_chats: list[dict[str, Any]] = []
            for crow in chat_rows:
                cid = crow["id"]
                ext_id = crow["chat_id"]
                c_steps = [
                    r[0]
                    for r in c.execute(
                        "SELECT step_id FROM chat_steps WHERE chat_id=? ORDER BY created_at,step_id",
                        (cid,),
                    )
                ]
                c_repos = linked_repositories(c, "chat", [cid]).get(cid, [])
                summary = self.transcripts.summary(ext_id) if self.transcripts is not None else {}
                live_state = summary.get("state") if summary.get("found") and summary.get("state") in {"working", "waiting", "idle"} else None
                last_at = summary.get("lastActivityAt") if summary.get("found") else None
                msg_count = int(summary.get("messageCount", 0)) if summary.get("found") else 0
                dq_match = dispatch_by_chat_rec.get(cid) or dispatch_by_session.get(ext_id)
                lease_row = None
                if dq_match and dq_match.get("leaseId"):
                    lease_row = c.execute(
                        "SELECT id,worktree_path,branch,agent_id FROM repository_leases WHERE id=?",
                        (dq_match["leaseId"],),
                    ).fetchone()
                if lease_row is None:
                    lease_row = c.execute(
                        "SELECT id,worktree_path,branch,agent_id FROM repository_leases "
                        "WHERE chat_id=? AND state IN ('offered','active','expired_dirty') "
                        "ORDER BY last_heartbeat_at DESC LIMIT 1",
                        (ext_id,),
                    ).fetchone()
                agent_id = (dq_match.get("agentId") if dq_match else None) or (lease_row["agent_id"] if lease_row else None)
                if agent_id is None:
                    cred = c.execute(
                        "SELECT agent_id FROM communication_credentials WHERE chat_id=? ORDER BY credential_id DESC LIMIT 1",
                        (ext_id,),
                    ).fetchone()
                    if cred is not None:
                        agent_id = cred["agent_id"]
                agent_label = None
                agent_slug = dq_match.get("agentSlug") if dq_match else None
                if agent_id:
                    arow = c.execute("SELECT label FROM communication_agents WHERE id=?", (agent_id,)).fetchone()
                    if arow is not None:
                        agent_label = arow["label"]
                    if not agent_slug:
                        agent_slug = find_agent_slug(self.data_dir, self.port, agent_id)
                prov = crow["provider"] or (summary.get("source") if summary.get("found") else "") or ""
                linked_chats.append({
                    "id": cid,
                    "ownerType": crow["owner_type"],
                    "ownerId": crow["owner_id"],
                    "chatId": ext_id,
                    "title": crow["title"],
                    "provider": prov,
                    "model": crow["model"] or (summary.get("model") if summary.get("found") else "") or "",
                    "archived": bool(crow["archived"]),
                    "createdAt": crow["created_at"],
                    "updatedAt": crow["updated_at"],
                    "stepIds": c_steps,
                    "repositoryIds": c_repos,
                    "sessionState": live_state,
                    "lastActivityAt": last_at,
                    "messageCount": msg_count,
                    "agentId": agent_id,
                    "agentLabel": agent_label,
                    "agentSlug": agent_slug,
                    "dispatchId": dq_match["id"] if dq_match else None,
                    "dispatchStatus": dq_match["status"] if dq_match else None,
                    "launchMode": dq_match.get("launchMode") if dq_match else None,
                    "leaseId": lease_row["id"] if lease_row else None,
                    "worktreePath": lease_row["worktree_path"] if lease_row else "",
                    "branch": lease_row["branch"] if lease_row else (dq_match.get("branch") or "" if dq_match else ""),
                    "cliAttachCommand": cli_attach_command(prov, ext_id),
                    "canOpenInApp": prov in {"claude", "codex"},
                    "canStop": bool(dq_match and dq_match.get("canStop")),
                })

            available_agents = list_continuable_agents(c, self.data_dir, self.port)
            project_map = antigravity_bridge.get_project_map(c)

        bridge = antigravity_bridge.probe_bridge(self.data_dir, project_map=project_map)
        return {
            "step": {
                "id": ctx["id"],
                "roadmapId": ctx["roadmapId"],
                "roadmapTitle": ctx["roadmapTitle"],
                "title": ctx["title"],
                "status": ctx["status"],
                "outcome": ctx["outcome"],
                "workClass": ctx["workClass"],
                "repositoryIds": ctx["repositoryIds"],
            },
            "defaultPrompt": default_prompt,
            "defaultRepositoryId": default_repo,
            "repositories": repo_options,
            "advisories": advisories,
            "availableAgents": available_agents,
            "antigravityBridge": bridge,
            "launches": launches,
            "linkedChats": linked_chats,
        }

    def pair_step_session(self, step_id: str, payload: dict[str, Any], actor: dict) -> dict[str, Any]:
        self._namespace(actor)
        provider = str(payload.get("provider") or "").strip().lower()
        raw_session_id = str(payload.get("sessionId") or "").strip()
        mode = str(payload.get("mode") or "attach").strip()
        replace_chat_id = payload.get("replaceChatRecordId")
        dispatch_id = payload.get("dispatchId")
        title_override = str(payload.get("title") or "").strip() or None
        transfer_lease = bool(payload.get("transferLease", True))
        agent_mode = str(payload.get("agentAssignmentMode") or "none").strip()
        agent_id_req = payload.get("agentId")
        agent_label_req = payload.get("agentLabel")

        if provider not in {"claude", "codex", "antigravity"}:
            raise AppError(422, "validation", "Choose claude, codex, or antigravity")
        if not _local_session_id_is_valid(raw_session_id):
            raise AppError(422, "validation", "Provide a valid provider session UUID or local_ session identifier",
                           {"sessionId": "invalid"})
        if mode not in {"attach", "replace"}:
            raise AppError(422, "validation", "Choose attach or replace mode", {"mode": "invalid"})
        if agent_mode == "continue" and (not isinstance(agent_id_req, str) or not agent_id_req.strip()):
            raise AppError(422, "validation", "Choose an agent identity to continue", {"agentId": "required"})

        # Resolve canonical session ID, model, cwd, and title from local discovery / transcripts if available.
        canonical_id = raw_session_id
        discovered_model = ""
        discovered_title = ""
        discovered_cwd = ""
        if self.transcripts is not None:
            located = self.transcripts.locate(raw_session_id)
            if located is not None and located[0] == provider and located[1]:
                canonical_id = str(located[1])
            discovered = discover_local_sessions(self.transcripts, provider=provider, limit=200)
            for item in discovered:
                if raw_session_id in {item.get("sessionId"), item.get("hostSessionId")} or canonical_id in {
                    item.get("sessionId"), item.get("hostSessionId"),
                }:
                    if item.get("sessionId"):
                        canonical_id = str(item["sessionId"])
                    discovered_model = _clean_model(item.get("model"))
                    discovered_title = str(item.get("name") or item.get("title") or "").strip()
                    discovered_cwd = str(item.get("cwd") or "").strip()
                    break
            summary = self.transcripts.summary(canonical_id)
            if summary.get("found"):
                if not discovered_model:
                    discovered_model = _clean_model(summary.get("model"))
                if not discovered_title and summary.get("title"):
                    discovered_title = str(summary["title"]).strip()

        lease_transferred = False
        dispatch_view: dict[str, Any] | None = None
        replaced_id: str | None = None
        agent_rec: dict[str, Any] | None = None
        bind_lease_id: str | None = None

        with self.lock, self.db.transaction() as c:
            target = self._resolve_target(c, "step", step_id)
            dq_row = None
            if dispatch_id:
                dq_row = c.execute("SELECT * FROM dispatch_queue WHERE id=?", (dispatch_id,)).fetchone()
                if dq_row is None:
                    raise AppError(404, "not_found", "Dispatch entry not found")
                if dq_row["step_id"] != step_id:
                    raise AppError(409, "conflict", "Dispatch does not belong to this roadmap step")
                if mode == "replace" and not replace_chat_id and dq_row["chat_record_id"]:
                    replace_chat_id = dq_row["chat_record_id"]

            if mode == "replace" and not replace_chat_id:
                raise AppError(422, "validation", "Provide replaceChatRecordId when mode is replace",
                               {"replaceChatRecordId": "required"})

            old_chat = None
            if replace_chat_id:
                old_chat = c.execute("SELECT * FROM agent_chats WHERE id=?", (replace_chat_id,)).fetchone()
                if old_chat is None:
                    raise AppError(404, "not_found", "Chat record to replace was not found")
                if old_chat["owner_type"] != "roadmap" or old_chat["owner_id"] != target["roadmapId"]:
                    raise AppError(409, "conflict", "Chat to replace belongs to another roadmap")
                replaced_id = old_chat["id"]

            repo_id_for_chat = dq_row["repository_id"] if dq_row is not None else None
            effective_title = title_override or (
                f"{provider.title()} — {discovered_title}" if discovered_title else _chat_title(provider, target["title"])
            )
            chat_rec = self._link_chat_for_target(
                c,
                actor,
                target,
                provider=provider,
                session_id=canonical_id,
                model=discovered_model,
                repo_id=repo_id_for_chat,
                title_override=effective_title,
            )

            if old_chat is not None and old_chat["id"] != chat_rec["id"]:
                old_steps = [
                    r[0]
                    for r in c.execute(
                        "SELECT step_id FROM chat_steps WHERE chat_id=? ORDER BY created_at,step_id",
                        (old_chat["id"],),
                    )
                ]
                remaining = [s for s in old_steps if s != step_id]
                if len(remaining) != len(old_steps):
                    self.work.apply(
                        c,
                        actor,
                        "chat.update",
                        {"id": old_chat["id"], "revision": int(old_chat["revision"]), "stepIds": remaining},
                    )
                event(
                    c,
                    actor,
                    "chat.continue",
                    chat_rec["id"],
                    {"id": old_chat["id"], "chatId": old_chat["chat_id"], "provider": old_chat["provider"]},
                    {"id": chat_rec["id"], "chatId": chat_rec["chatId"], "provider": chat_rec["provider"]},
                )
                if transfer_lease:
                    cur = c.execute(
                        "UPDATE repository_leases SET chat_id=?,last_heartbeat_at=?,revision=revision+1 "
                        "WHERE chat_id=? AND state IN ('offered','active','expired_dirty')",
                        (canonical_id, now(), old_chat["chat_id"]),
                    )
                    if cur.rowcount > 0:
                        lease_transferred = True

            agent_rec = self._provision_identity_if_needed(
                c,
                actor,
                agent_mode=agent_mode,
                agent_id=agent_id_req,
                agent_label=agent_label_req,
                provider=provider,
                target_title=target["title"],
                chat_id=canonical_id,
                directory=discovered_cwd or None,
            )

            if dq_row is not None:
                next_status = "ready" if dq_row["status"] in {"ready_manual", "failed", "stopped"} else dq_row["status"]
                c.execute(
                    "UPDATE dispatch_queue SET session_id=?,chat_record_id=?,model=CASE WHEN ?<>'' THEN ? ELSE model END,"
                    "agent_id=COALESCE(?,agent_id),status=?,message=?,updated_at=?,revision=revision+1 WHERE id=?",
                    (
                        canonical_id,
                        chat_rec["id"],
                        discovered_model,
                        discovered_model,
                        agent_rec["agentId"] if agent_rec else None,
                        next_status,
                        "Paired local session to step.",
                        now(),
                        dq_row["id"],
                    ),
                )
                if agent_rec is not None and agent_rec.get("slug"):
                    self._update_dispatch_receipt(c, dq_row["id"], {"agentSlug": agent_rec["slug"]})
                if transfer_lease:
                    bind_lease_id = dq_row["lease_id"]
                updated_dq = c.execute("SELECT * FROM dispatch_queue WHERE id=?", (dq_row["id"],)).fetchone()
                dispatch_view = self._dispatch_record(c, updated_dq)["launch"]

        if bind_lease_id and self.leases is not None:
            self.leases.bind_dispatch_chat(
                bind_lease_id,
                canonical_id,
                agent_id=agent_rec["agentId"] if agent_rec else None,
                credential_id=agent_rec["credentialId"] if agent_rec else None,
            )
            lease_transferred = True
        elif lease_transferred and self.leases is not None:
            self.leases.write_snapshot()

        msg = (
            f"Replaced session on step with {provider.title()} session {canonical_id[:12]}."
            if mode == "replace"
            else f"Linked {provider.title()} session {canonical_id[:12]} to step."
        )
        return {
            "chat": chat_rec,
            "dispatch": dispatch_view,
            "replacedChatRecordId": replaced_id,
            "leaseTransferred": lease_transferred,
            "agentId": agent_rec["agentId"] if agent_rec else None,
            "agentLabel": agent_rec["label"] if agent_rec else None,
            "agentSlug": agent_rec["slug"] if agent_rec else None,
            "message": msg,
        }

    def handoff_brief(self, chat_record_id: str, actor: dict) -> dict[str, Any]:
        self._namespace(actor)
        if self.transcripts is None:
            raise AppError(409, "session_launch", "Transcript reader is unavailable")
        with self.db.read() as c:
            return build_handoff_brief(
                c,
                chat_record_id,
                self.transcripts,
                data_dir=self.data_dir,
                port=self.port,
            )


APPS = {"claude": "Claude", "codex": "Codex"}
LOCAL_FOLDER = re.compile(r"^[A-Za-z]:[\\/]")


def _paste(discussion_id: str, message_id: str, target_id: str, acknowledged: bool) -> str:
    """What the person pastes into the agent's chat: the request by its IDs, and the commands that
    read, acknowledge and answer it. It names nothing an agent wrote, not even a thread's title or a
    sender's label, so no agent's words reach the chat as the person's; reading the request through
    Worklog shows who wrote it, and records that it was seen."""
    steps = [f"Read it: worklog agent --as NAME discussions read {message_id} --message"]
    if not acknowledged:
        steps.append(f"Acknowledge it: worklog agent --as NAME discussions ack {message_id} --target {target_id}")
    steps.append(f"Answer in its thread, or say when you will: worklog agent --as NAME discussions reply {discussion_id} "
                 f"--reply-to {message_id} --text 'YOUR ANSWER'")
    return "\n".join([
        f"A Worklog request waits on you: message {message_id} in thread {discussion_id}. "
        "Deal with it now, as the agent guide says (section 4.1).",
        "NAME is the name you registered with; give it as --as NAME, as in every Worklog command.",
        *(f"{number}. {step}" for number, step in enumerate(steps, 1)),
        "Then check your inbox: worklog agent --as NAME inbox",
    ])


class AgentChats:
    """The person's handoff of a pending request to the agent it waits on (decision R11).

    It opens that agent's own chat in its desktop app, as Open in app does for a launched chat, and
    gives the person a message to paste there. Worklog never types or sends into a chat and never
    resumes one headlessly: Codex refuses `exec resume` while the app has the thread open, a Claude
    desktop session does not show a turn another process appends, and a headless turn would either
    run the agent's tools unattended or run without them. It stores nothing; the person sends."""

    def __init__(self, db: Database, transcripts: TranscriptReader):
        self.db, self.transcripts = db, transcripts
        self.registry = AgentRegistry()
        # Sessions being opened now: a second click while the first handoff runs starts nothing.
        self.lock = threading.Lock()
        self.opening: set[str] = set()

    def _target(self, message_id: str, target_id: str) -> tuple[sqlite3.Row, dict]:
        with self.db.read() as c:
            row = c.execute(
                "SELECT m.discussion_id,r.state,t.kind,t.recipient_id,ro.owner_id AS role_owner,"
                "EXISTS(SELECT 1 FROM discussion_acknowledgements a WHERE a.target_id=t.id) AS acknowledged "
                "FROM discussion_targets t JOIN discussion_requests r ON r.message_id=t.message_id "
                "JOIN discussion_messages m ON m.id=t.message_id "
                "LEFT JOIN discussion_roles ro ON t.kind='role' AND ro.id=t.recipient_id "
                "WHERE t.id=? AND t.message_id=?", (target_id, message_id)).fetchone()
            if row is None:
                raise AppError(404, "not_found", "Request target not found")
            if row["state"] != "pending":
                raise AppError(409, "request_terminal", "This request already has a permanent outcome")
            # A role's slot waits on the agent that owns the role now.
            agent_id = {"agent": row["recipient_id"], "role": row["role_owner"]}.get(row["kind"])
            if not agent_id:
                raise AppError(409, "not_an_agent", "Only an agent's slot, or a role an agent owns, has a chat to open")
            return row, self.registry.profile(c, agent_id)

    @staticmethod
    def _folder(directory: str | None) -> str:
        """The folder a Claude session resumes from: the local drive folder its agent registered from,
        checked as written before it is resolved, so a share or a rootless path is never touched."""
        if not directory or "\0" in directory or not LOCAL_FOLDER.match(directory):
            return ""
        try:
            return SessionLauncher._folder(directory)
        except AppError:
            return ""

    def open(self, message_id: str, target_id: str, actor: dict) -> dict:
        if actor.get("kind") != "human":
            raise AppError(403, "agent_scope", "Only the person opens an agent's chat")
        row, profile = self._target(message_id, target_id)
        label = profile["label"]
        # The chat it registered for, else the one its newest open run reports.
        chat_id = profile["chatId"] or next((run["chatId"] for run in profile["runs"] if run["chatId"]), None)
        result: dict[str, Any] = {
            "messageId": message_id, "targetId": target_id, "agentId": profile["id"], "agentLabel": label,
            "chatId": chat_id, "directory": profile["directory"], "provider": None, "sessionId": None, "opened": False,
            "paste": _paste(row["discussion_id"], message_id, target_id, bool(row["acknowledged"]))}

        def unopened(reason: str) -> dict:
            return {**result, "message": reason + " Paste the message below where it works."}

        if not chat_id:
            return unopened(f"{label} reported no chat, so there is none to open.")
        found = self.transcripts.locate(chat_id)
        if found is None or found[0] not in APPS:
            if found is not None and found[0] == "antigravity":
                return unopened(f"{label}'s chat is an Antigravity conversation; open it in Antigravity Desktop.")
            return unopened(f"Worklog found no Claude or Codex chat with the ID {label} reported on this computer.")
        provider, session = found
        result.update(provider=provider, sessionId=session)
        if self.transcripts.archived(chat_id):
            return unopened(f"{label}'s chat is archived in the {APPS[provider]} app.")
        folder = ""
        if provider == "claude":
            # Claude resumes a session from the folder it works in, which is where the agent registered.
            folder = self._folder(profile["directory"])
            if not folder:
                return unopened(f"Claude resumes a session from its folder, and the folder {label} registered from "
                                "is missing or not a local drive folder.")
        with self.lock:
            if session in self.opening:
                return {**result, "message": f"Worklog is already opening {label}'s chat. Paste the message below into it once it opens."}
            self.opening.add(session)
        try:
            _open_desktop(provider, folder, session)
        except Exception as exc:
            # Never include provider output or exception messages.
            logger.warning("Opening an agent's chat failed (%s)", type(exc).__name__)
            if provider == "claude" and isinstance(exc, FileNotFoundError):
                return unopened("The Claude command line could not be found.")
            return unopened(f"The {APPS[provider]} app did not open the chat.")
        finally:
            with self.lock:
                self.opening.discard(session)
        return {**result, "opened": True,
                "message": f"Asked the {APPS[provider]} app to open {label}'s chat. Paste the message below into it and send it."}
