"""Opt-in local bridge to Antigravity's loopback ConversationService.

Worklog never probes or scrapes undocumented process internals. To allow Worklog to launch new
Antigravity conversations directly from Roadmap Steps, the user explicitly registers their
loopback ConversationService endpoint via `worklog antigravity-bridge register` (which reads
ANTIGRAVITY_LS_ADDRESS and ANTIGRAVITY_CSRF_TOKEN from the user's Antigravity shell) or via the
human-only bridge configuration endpoint.

Credentials live only in `<data_dir>/antigravity-bridge.json` (mode 0600 on POSIX) and are never
returned by HTTP APIs. When the bridge is unconfigured, stopped, or its token has rotated, callers
degrade cleanly to Worklog's `ready_manual` slot brief + local session pairing flow.
"""

from __future__ import annotations

import json
import os
import re
import sqlite3
import tempfile
import uuid
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import ProxyHandler, Request, build_opener

from .common import AppError, now, setting

BRIDGE_FILENAME = "antigravity-bridge.json"
PROJECT_MAP_SETTING = "antigravity.projectMap"
_LOOPBACK_HOSTS = frozenset({"127.0.0.1", "localhost", "::1"})
_UUID_RE = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")


class BridgeUnavailableError(RuntimeError):
    """Raised when the local Antigravity ConversationService bridge cannot fulfill a request."""


def bridge_path(data_dir: Path) -> Path:
    return Path(data_dir) / BRIDGE_FILENAME


def validate_loopback_address(address: str) -> str:
    """Validate and normalize a loopback-only host:port address for ConversationService."""
    raw = (address or "").strip()
    if not raw or len(raw) > 200 or any(ch.isspace() or ord(ch) < 32 for ch in raw):
        raise AppError(422, "validation", "Provide a loopback host:port address (for example 127.0.0.1:43123)",
                       {"address": "invalid"})
    candidate = raw if "://" in raw else f"http://{raw}"
    parsed = urlsplit(candidate)
    if parsed.scheme != "http" or parsed.path not in {"", "/"} or parsed.query or parsed.fragment:
        raise AppError(422, "validation", "Antigravity bridge address must be a plain loopback host:port",
                       {"address": "invalid"})
    host = (parsed.hostname or "").lower()
    if host not in _LOOPBACK_HOSTS:
        raise AppError(422, "validation", "Antigravity bridge only allows loopback addresses (127.0.0.1, localhost, ::1)",
                       {"address": "not_loopback"})
    try:
        port = parsed.port
    except ValueError as exc:
        raise AppError(422, "validation", "Antigravity bridge port must be between 1 and 65535",
                       {"address": "invalid_port"}) from exc
    if port is None or not 1 <= port <= 65535:
        raise AppError(422, "validation", "Antigravity bridge port must be between 1 and 65535",
                       {"address": "invalid_port"})
    formatted_host = f"[{host}]" if ":" in host else host
    return f"{formatted_host}:{port}"


def load_bridge_config(data_dir: Path) -> dict[str, Any] | None:
    path = bridge_path(data_dir)
    if not path.is_file():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(data, dict):
        return None
    address = data.get("address")
    csrf = data.get("csrfToken")
    if not isinstance(address, str) or not address or not isinstance(csrf, str) or not csrf:
        return None
    return {
        "address": address,
        "csrfToken": csrf,
        "defaultProjectId": str(data.get("defaultProjectId") or "").strip(),
        "defaultModel": str(data.get("defaultModel") or "").strip(),
        "updatedAt": str(data.get("updatedAt") or ""),
    }


def save_bridge_config(
    data_dir: Path,
    address: str,
    csrf_token: str,
    *,
    default_project_id: str = "",
    default_model: str = "",
) -> dict[str, Any]:
    normalized = validate_loopback_address(address)
    token = (csrf_token or "").strip()
    if not token or len(token) > 1024 or any(ord(ch) < 32 for ch in token):
        raise AppError(422, "validation", "Provide a valid Antigravity CSRF token", {"csrfToken": "invalid"})
    proj = (default_project_id or "").strip()[:200]
    model = (default_model or "").strip()[:200]
    stamp = now()
    payload = {
        "address": normalized,
        "csrfToken": token,
        "defaultProjectId": proj,
        "defaultModel": model,
        "updatedAt": stamp,
    }
    target = bridge_path(data_dir)
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(dir=target.parent, prefix=".ag-bridge-", suffix=".tmp")
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(payload, handle)
            handle.flush()
            os.fsync(handle.fileno())
        if os.name != "nt":
            os.chmod(tmp_path, 0o600)
        os.replace(tmp_path, target)
    finally:
        tmp_path.unlink(missing_ok=True)
    return {
        "address": normalized,
        "defaultProjectId": proj,
        "defaultModel": model,
        "updatedAt": stamp,
    }


def clear_bridge_config(data_dir: Path) -> None:
    bridge_path(data_dir).unlink(missing_ok=True)


def get_project_map(conn: sqlite3.Connection) -> dict[str, str]:
    raw = setting(conn, PROJECT_MAP_SETTING, "{}")
    try:
        parsed = json.loads(raw)
    except (TypeError, ValueError):
        return {}
    if not isinstance(parsed, dict):
        return {}
    return {
        str(k).strip(): str(v).strip()
        for k, v in parsed.items()
        if isinstance(k, str) and isinstance(v, str) and k.strip() and v.strip()
    }


def set_project_map(conn: sqlite3.Connection, mapping: dict[str, str]) -> dict[str, str]:
    cleaned = {
        k.strip(): v.strip()
        for k, v in mapping.items()
        if isinstance(k, str) and isinstance(v, str) and k.strip() and v.strip()
    }
    conn.execute(
        "INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)",
        (PROJECT_MAP_SETTING, json.dumps(cleaned, sort_keys=True)),
    )
    return cleaned


def _rpc_post(address: str, csrf_token: str, method: str, body: dict[str, Any], *, timeout: float) -> dict[str, Any]:
    url = f"http://{address}/product.v1.ConversationService/{method}"
    req = Request(
        url,
        data=json.dumps(body).encode("utf-8"),
        method="POST",
        headers={
            "Content-Type": "application/json",
            "Connect-Protocol-Version": "1",
            "x-antigravity-csrf-token": csrf_token,
        },
    )
    opener = build_opener(ProxyHandler({}))
    try:
        with opener.open(req, timeout=timeout) as resp:
            raw = resp.read(2_000_000)
    except HTTPError as exc:
        raise BridgeUnavailableError(f"Antigravity bridge returned HTTP {exc.code}") from exc
    except (URLError, TimeoutError, OSError) as exc:
        raise BridgeUnavailableError("Antigravity bridge is unreachable") from exc
    try:
        parsed = json.loads(raw.decode("utf-8", errors="replace")) if raw else {}
    except ValueError as exc:
        raise BridgeUnavailableError("Antigravity bridge returned invalid JSON") from exc
    if not isinstance(parsed, dict):
        raise BridgeUnavailableError("Antigravity bridge returned an unexpected response")
    return parsed


def probe_bridge(
    data_dir: Path,
    *,
    project_map: dict[str, str] | None = None,
    timeout: float = 1.5,
) -> dict[str, Any]:
    cfg = load_bridge_config(data_dir)
    pmap = dict(project_map or {})
    if cfg is None:
        return {
            "configured": False,
            "healthy": False,
            "address": None,
            "defaultProjectId": "",
            "defaultModel": "",
            "projectMap": pmap,
            "updatedAt": None,
            "message": "Antigravity bridge is not configured. Run `worklog antigravity-bridge register` from an Antigravity shell to enable direct launches.",
        }
    try:
        _rpc_post(cfg["address"], cfg["csrfToken"], "ListConversations", {}, timeout=timeout)
        healthy = True
        message = f"Connected to Antigravity ConversationService at {cfg['address']}."
    except BridgeUnavailableError as exc:
        healthy = False
        message = f"{exc}. Re-run `worklog antigravity-bridge register` or launch in manual brief mode."
    return {
        "configured": True,
        "healthy": healthy,
        "address": cfg["address"],
        "defaultProjectId": cfg["defaultProjectId"],
        "defaultModel": cfg["defaultModel"],
        "projectMap": pmap,
        "updatedAt": cfg["updatedAt"] or None,
        "message": message,
    }


def _extract_conversation_id(response: dict[str, Any]) -> str:
    candidates: list[Any] = [
        response.get("conversationId"),
        response.get("conversation_id"),
        response.get("id"),
    ]
    conv = response.get("conversation")
    if isinstance(conv, dict):
        candidates.extend([conv.get("conversationId"), conv.get("id")])
    for candidate in candidates:
        if isinstance(candidate, str) and _UUID_RE.fullmatch(candidate.strip()):
            return str(uuid.UUID(candidate.strip()))
    raise BridgeUnavailableError("Antigravity bridge did not return a conversation UUID")


def create_conversation(
    data_dir: Path,
    *,
    title: str,
    prompt: str,
    project_id: str = "",
    model: str = "",
    tags: list[str] | None = None,
    timeout: float = 10.0,
) -> dict[str, str]:
    cfg = load_bridge_config(data_dir)
    if cfg is None:
        raise BridgeUnavailableError("Antigravity bridge is not configured")
    effective_project = (project_id or cfg["defaultProjectId"]).strip()
    effective_model = (model or cfg["defaultModel"]).strip()
    body: dict[str, Any] = {
        "title": title[:200],
        "tags": list(tags or []),
        "prompt": [{"text": prompt}],
    }
    if effective_project:
        body["projectId"] = effective_project
    if effective_model:
        body["model"] = effective_model
    resp = _rpc_post(cfg["address"], cfg["csrfToken"], "CreateConversation", body, timeout=timeout)
    conv_id = _extract_conversation_id(resp)
    return {"conversationId": conv_id, "model": effective_model}
