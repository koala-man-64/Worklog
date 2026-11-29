"""Read-only discovery of local Claude Code, Codex, and Antigravity sessions on this machine.

Used by GET /api/v1/local-sessions so the person can inspect active or recent sessions across all
three providers and attach or pair any of them with a Worklog roadmap step or work item.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import threading
import time
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from . import active_sessions, antigravity_sessions
from .transcripts import NAME_LIMIT, TranscriptReader, modified, one_line, string

_BG_CACHE_SECONDS = 5.0
_BG_TIMEOUT_SECONDS = 3.0
_BG_LOCK = threading.Lock()
_BG_CACHE: tuple[float, list[dict[str, Any]]] | None = None
_STATUS_ORDER = {"waiting": 0, "working": 1, "idle": 2}
_VALID_PROVIDERS = frozenset({"claude", "codex", "antigravity"})


def _iso_epoch_ms(value: Any) -> str | None:
    if isinstance(value, bool) or not isinstance(value, int) or not 0 < value < 10**14:
        return None
    return datetime.fromtimestamp(value / 1000, UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _iso_mtime(epoch_s: float) -> str | None:
    if epoch_s <= 0:
        return None
    return datetime.fromtimestamp(epoch_s, UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _folder_tail(path: str) -> str:
    cleaned = path.rstrip("\\/")
    if not cleaned:
        return ""
    for sep in ("\\", "/"):
        if sep in cleaned:
            cleaned = cleaned.rsplit(sep, 1)[-1]
    return cleaned


def _claude_executable() -> str | None:
    for candidate in (shutil.which("claude.exe"), shutil.which("claude")):
        if candidate and Path(candidate).suffix.lower() not in {".cmd", ".bat", ".ps1"}:
            return candidate
    return None


def list_claude_agents(*, force_refresh: bool = False) -> list[dict[str, Any]]:
    """Query `claude agents --json` (cached briefly) to discover background & interactive sessions."""
    global _BG_CACHE
    now_mono = time.monotonic()
    with _BG_LOCK:
        if not force_refresh and _BG_CACHE is not None and now_mono - _BG_CACHE[0] < _BG_CACHE_SECONDS:
            return list(_BG_CACHE[1])
    exe = _claude_executable()
    if not exe:
        return []
    options: dict[str, Any] = {
        "stdin": subprocess.DEVNULL,
        "stdout": subprocess.PIPE,
        "stderr": subprocess.PIPE,
        "timeout": _BG_TIMEOUT_SECONDS,
        "check": False,
        "shell": False,
        "close_fds": True,
    }
    if os.name == "nt":
        options["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        completed = subprocess.run([exe, "agents", "--json"], **options)
        if completed.returncode != 0:
            rows: list[dict[str, Any]] = []
        else:
            parsed = json.loads((completed.stdout or b"").decode("utf-8-sig", errors="replace"))
            rows = [entry for entry in parsed if isinstance(entry, dict)] if isinstance(parsed, list) else []
    except (OSError, subprocess.SubprocessError, ValueError):
        rows = []
    with _BG_LOCK:
        _BG_CACHE = (time.monotonic(), rows)
    return list(rows)


def _discover_claude(
    transcripts: TranscriptReader,
    *,
    running_fn: Callable[[], list[dict[str, Any]]] | None = None,
    bg_fn: Callable[[], list[dict[str, Any]]] | None = None,
) -> list[dict[str, Any]]:
    by_session: dict[str, dict[str, Any]] = {}
    running = (
        running_fn()
        if running_fn is not None
        else active_sessions.running_sessions(transcripts.roots.claude_sessions)
    )
    for item in running:
        sid = string(item.get("sessionId")).strip().lower()
        if not sid:
            continue
        title, model = transcripts.headline(sid)
        host = item.get("hostSessionId")
        cwd = string(item.get("cwd"))
        name = (
            string(item.get("name"))
            or title
            or transcripts.label(host or "")
            or _folder_tail(cwd)
            or "Claude Code session"
        )
        by_session[sid] = {
            "provider": "claude",
            "sessionId": sid,
            "hostSessionId": host,
            "backgroundHandle": None,
            "name": one_line(name, NAME_LIMIT),
            "cwd": cwd,
            "entrypoint": string(item.get("entrypoint")) or "cli",
            "kind": string(item.get("kind")) or "interactive",
            "status": item.get("status") if item.get("status") in _STATUS_ORDER else "idle",
            "waitingFor": string(item.get("waitingFor")),
            "startedAt": item.get("startedAt"),
            "statusAt": item.get("statusAt"),
            "model": model,
        }

    agents_rows = bg_fn() if bg_fn is not None else (list_claude_agents() if transcripts.roots.claude_sessions else [])
    for entry in agents_rows:
        sid = string(entry.get("sessionId")).strip().lower()
        if not sid:
            continue
        kind = string(entry.get("kind")) or "background"
        handle = one_line(entry.get("id"), 64) if kind == "background" else None
        raw_state = string(entry.get("state") or entry.get("status")).lower()
        if raw_state in {"blocked", "waiting"}:
            status = "waiting"
            waiting_for = "permission or input"
        elif raw_state in {"busy", "running", "working"}:
            status = "working"
            waiting_for = ""
        else:
            status = "idle"
            waiting_for = ""
        existing = by_session.get(sid)
        if existing is not None:
            if handle:
                existing["backgroundHandle"] = handle
                existing["kind"] = kind
            if _STATUS_ORDER[status] < _STATUS_ORDER[existing["status"]]:
                existing["status"] = status
                if waiting_for:
                    existing["waitingFor"] = waiting_for
            continue
        title, model = transcripts.headline(sid)
        cwd = string(entry.get("cwd"))
        name = string(entry.get("name")) or title or _folder_tail(cwd) or "Claude Code session"
        started_at = _iso_epoch_ms(entry.get("startedAt"))
        by_session[sid] = {
            "provider": "claude",
            "sessionId": sid,
            "hostSessionId": None,
            "backgroundHandle": handle,
            "name": one_line(name, NAME_LIMIT),
            "cwd": cwd,
            "entrypoint": "claude-bg" if kind == "background" else "cli",
            "kind": kind,
            "status": status,
            "waitingFor": waiting_for,
            "startedAt": started_at,
            "statusAt": started_at,
            "model": model,
        }
    return list(by_session.values())


def _discover_codex(transcripts: TranscriptReader, limit: int) -> list[dict[str, Any]]:
    rollouts = transcripts.codex_rollouts()
    # Skip archived rollouts and sort newest by mtime before reading summaries.
    candidates: list[tuple[float, str, Path, Path]] = []
    for ident, (path, home) in rollouts.items():
        if path.parent.name == "archived_sessions":
            continue
        mtime = modified(path)
        if mtime <= 0:
            continue
        candidates.append((mtime, ident, path, home))
    candidates.sort(key=lambda row: row[0], reverse=True)
    results: list[dict[str, Any]] = []
    for mtime, ident, path, home in candidates[:limit]:
        meta = transcripts.codex_meta_for(path)
        # Skip Codex subagent threads; pair only top-level threads.
        if meta.get("parent_thread_id"):
            continue
        summary = transcripts.summary(ident)
        main = summary["threads"][0] if summary.get("threads") else {}
        cwd = string(meta.get("cwd"))
        title = transcripts.codex_title(home, ident) or string(main.get("title")) or _folder_tail(cwd) or f"Codex {ident[:8]}"
        status = "working" if summary.get("state") == "working" else "idle"
        last_at = summary.get("lastActivityAt") or _iso_mtime(mtime)
        results.append({
            "provider": "codex",
            "sessionId": ident,
            "hostSessionId": None,
            "backgroundHandle": None,
            "name": one_line(title, NAME_LIMIT),
            "cwd": cwd,
            "entrypoint": "codex",
            "kind": "thread",
            "status": status,
            "waitingFor": "",
            "startedAt": None,
            "statusAt": last_at,
            "model": string(main.get("model")),
        })
    return results


def _discover_antigravity(transcripts: TranscriptReader, limit: int) -> list[dict[str, Any]]:
    brain_map = transcripts.antigravity_transcripts()
    candidates: list[tuple[float, str, Path]] = []
    for ident, path in brain_map.items():
        mtime = modified(path)
        if mtime <= 0:
            continue
        candidates.append((mtime, ident, path))
    candidates.sort(key=lambda row: row[0], reverse=True)
    results: list[dict[str, Any]] = []
    for mtime, ident, path in candidates[:limit]:
        brain_root = path.parents[3]
        ag_liveness = antigravity_sessions.session_state(ident, brain_root=brain_root)
        if ag_liveness in {"missing", "ended"}:
            continue
        summary = transcripts.summary(ident)
        main = summary["threads"][0] if summary.get("threads") else {}
        title = string(main.get("title")) or f"Antigravity {ident[:8]}"
        status = "working" if (ag_liveness == "working" or summary.get("state") == "working") else "idle"
        last_at = summary.get("lastActivityAt") or _iso_mtime(mtime)
        results.append({
            "provider": "antigravity",
            "sessionId": ident,
            "hostSessionId": None,
            "backgroundHandle": None,
            "name": one_line(title, NAME_LIMIT),
            "cwd": "",
            "entrypoint": "antigravity",
            "kind": "conversation",
            "status": status,
            "waitingFor": "",
            "startedAt": None,
            "statusAt": last_at,
            "model": string(main.get("model")),
        })
    return results


def discover_local_sessions(
    transcripts: TranscriptReader,
    *,
    provider: str | None = None,
    limit: int = 50,
    claude_running_fn: Callable[[], list[dict[str, Any]]] | None = None,
    claude_bg_fn: Callable[[], list[dict[str, Any]]] | None = None,
) -> list[dict[str, Any]]:
    """Return active/recent local sessions across providers, waiting first, then working, then newest."""
    chosen = {provider} if provider in _VALID_PROVIDERS else set(_VALID_PROVIDERS)
    found: list[dict[str, Any]] = []
    if "claude" in chosen:
        found.extend(_discover_claude(transcripts, running_fn=claude_running_fn, bg_fn=claude_bg_fn))
    if "codex" in chosen:
        found.extend(_discover_codex(transcripts, limit=limit))
    if "antigravity" in chosen:
        found.extend(_discover_antigravity(transcripts, limit=limit))
    found.sort(key=lambda s: (s.get("statusAt") or s.get("startedAt") or ""), reverse=True)
    found.sort(key=lambda s: _STATUS_ORDER.get(str(s.get("status")), 2))
    return found[:limit]
