"""Human-initiated Worklog agent identity provisioning and continuation for launched/paired sessions.

Tokens are generated server-side and written strictly to Worklog's local CLI token store
(`<data_dir>/agent-tokens/<port>/<slug>.json`), matching `worklog agent --as <slug>`.
Plaintext tokens are never returned over HTTP, logged, or embedded into prompts.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import secrets
import sqlite3
import subprocess
import tempfile
from pathlib import Path
from typing import Any

from .common import AppError, event, now, shows_as_written, text, uid
from .coordination import close_credential_runs
from .discussions import bind_credential, identity_chat
from .leases import transfer_continued_leases
from .support import continue_chats

AGENT_TOKENS_DIR = "agent-tokens"
AGENT_NAME_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
RESERVED_NAMES = frozenset({"con", "prn", "aux", "nul", *(f"{d}{n}" for d in ("com", "lpt") for n in range(10))})
# The local group Codex's Windows sandbox runs commands as. The token store is owner-only, so a sandboxed
# Codex session cannot read the token of the identity it was launched with unless that one file grants it.
CODEX_SANDBOX_READERS = "CodexSandboxUsers"
_WINDOWS = os.name == "nt"
logger = logging.getLogger("worklog")


def token_store_dir(data_dir: Path, port: int) -> Path:
    return Path(data_dir) / AGENT_TOKENS_DIR / str(port)


def slugify_agent_name(base: str, existing: set[str] | None = None) -> str:
    raw = re.sub(r"[^a-z0-9_-]+", "-", (base or "").lower()).strip("-_")
    if not raw or not raw[0].isalnum():
        raw = "agent"
    raw = raw[:56]
    if raw in RESERVED_NAMES:
        raw = f"wl-{raw}"
    taken = existing or set()
    if raw not in taken and AGENT_NAME_RE.fullmatch(raw):
        return raw
    for idx in range(2, 1000):
        suffix = f"-{idx}"
        candidate = (raw[: 64 - len(suffix)] + suffix).strip("-_")
        if candidate not in taken and candidate not in RESERVED_NAMES and AGENT_NAME_RE.fullmatch(candidate):
            return candidate
    fallback = f"agent-{secrets.token_hex(4)}"
    return fallback


def _existing_slugs(store: Path) -> set[str]:
    if not store.is_dir():
        return set()
    return {p.stem.lower() for p in store.glob("*.json") if p.is_file()}


def find_agent_slug(data_dir: Path, port: int, agent_id: str) -> str | None:
    """Locate the local `--as <slug>` name stored for an agent identity on this instance, if any."""
    store = token_store_dir(data_dir, port)
    if not store.is_dir():
        return None
    for path in sorted(store.glob("*.json")):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if isinstance(data, dict) and data.get("agentId") == agent_id and isinstance(data.get("name"), str):
            return data["name"]
    return None


def write_agent_token_file(
    data_dir: Path,
    port: int,
    slug: str,
    token: str,
    *,
    agent_id: str,
    chat_id: str = "",
) -> Path:
    if not AGENT_NAME_RE.fullmatch(slug) or slug in RESERVED_NAMES:
        raise AppError(422, "validation", "Invalid agent name slug")
    store = token_store_dir(data_dir, port)
    for directory in (store.parent, store):
        directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    target = store / f"{slug}.json"
    payload: dict[str, str] = {"name": slug, "token": token, "agentId": agent_id}
    if chat_id:
        payload["chatId"] = chat_id
    fd, tmp_name = tempfile.mkstemp(dir=store, prefix=".agent-token-", suffix=".tmp")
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
    return target



def grant_sandbox_read(path: Path) -> bool:
    """Let Codex's sandbox read this one token file, on Windows, and say whether it now can.

    Only the file is granted, never the store, so the sandbox reads no other identity's token. The grant
    lasts as long as the file: any rewrite (binding a chat, continuing the identity) replaces it, so the
    caller grants again after one, and retiring deletes it. A failure (no such group, say, when Codex
    never set up its sandbox) leaves the launch to go on without it."""
    # The name may come from a token file's contents; icacls would expand a wildcard in it.
    if not _WINDOWS or path.suffix != ".json" or not AGENT_NAME_RE.fullmatch(path.stem):
        return False
    try:
        done = subprocess.run(["icacls", str(path), "/grant", f"{CODEX_SANDBOX_READERS}:(R)"],
                              capture_output=True, timeout=5, check=False)
    except (OSError, subprocess.SubprocessError) as exc:
        logger.warning("Granting %s read on a launched identity's token failed: %s",
                       CODEX_SANDBOX_READERS, type(exc).__name__)
        return False
    if done.returncode != 0:
        logger.warning("Granting %s read on a launched identity's token failed (icacls exit %s)",
                       CODEX_SANDBOX_READERS, done.returncode)
        return False
    return True


def _safe_directory(directory: str | None) -> str | None:
    if not directory:
        return None
    clean = directory.strip()
    if not clean or len(clean.encode("utf-8")) > 2000 or not shows_as_written(clean):
        return None
    return clean


def list_continuable_agents(conn: sqlite3.Connection, data_dir: Path, port: int) -> list[dict[str, Any]]:
    """Active (non-revoked) agent identities that can be continued from a Roadmap Step launch."""
    rows = conn.execute(
        "SELECT a.id, a.label, a.avatar, a.created_at, "
        "MAX(CASE WHEN cr.revoked=0 THEN 1 ELSE 0 END) AS has_active_cred, "
        "(SELECT count(*) FROM agent_runs r WHERE r.agent_id=a.id AND r.ended_at IS NULL) AS open_runs "
        "FROM communication_agents a "
        "JOIN communication_credentials cc ON cc.agent_id=a.id "
        "JOIN credentials cr ON cr.id=cc.credential_id "
        "GROUP BY a.id "
        "HAVING has_active_cred=1 "
        "ORDER BY a.created_at DESC, a.id ASC"
    ).fetchall()
    result: list[dict[str, Any]] = []
    for row in rows:
        agent_id = row["id"]
        result.append({
            "id": agent_id,
            "label": row["label"],
            "avatar": row["avatar"],
            "chatId": identity_chat(conn, agent_id),
            "slug": find_agent_slug(data_dir, port, agent_id),
            "openRuns": int(row["open_runs"]),
        })
    return result


def provision_new_identity(
    conn: sqlite3.Connection,
    actor: dict[str, Any],
    *,
    data_dir: Path,
    port: int,
    label: str,
    slug_hint: str,
    chat_id: str | None = None,
    directory: str | None = None,
) -> dict[str, Any]:
    """Create a fresh Worklog agent identity + local CLI token file for a launched/paired session."""
    clean_label = text(label, "agentLabel", required=True, limit=200)
    if clean_label.casefold() == "you":
        raise AppError(422, "validation", "Choose another label; You names the person in discussions",
                       {"agentLabel": "invalid"})
    safe_dir = _safe_directory(directory)
    token = secrets.token_urlsafe(32)
    digest = hashlib.sha256(token.encode("utf-8")).hexdigest()
    cred_id = uid()
    conn.execute(
        "INSERT INTO credentials(id,label,token_hash,created_at,revoked) VALUES(?,?,?,?,0)",
        (cred_id, clean_label, digest, now()),
    )
    agent = bind_credential(conn, cred_id, clean_label)
    conn.execute(
        "UPDATE communication_credentials SET registered_by=?,registered_by_label=?,chat_id=?,directory=? "
        "WHERE credential_id=?",
        (actor["id"], actor["label"], chat_id, safe_dir, cred_id),
    )
    store = token_store_dir(data_dir, port)
    slug = slugify_agent_name(slug_hint or clean_label, _existing_slugs(store))
    write_agent_token_file(data_dir, port, slug, token, agent_id=agent["id"], chat_id=chat_id or "")
    event(
        conn,
        actor,
        "credential.register",
        cred_id,
        None,
        {
            "label": clean_label,
            "avatar": agent["avatar"],
            "agentId": agent["id"],
            "registeredBy": {"id": actor["id"], "label": actor["label"]},
            "chatId": chat_id,
            "directory": safe_dir,
        },
    )
    return {
        "agentId": agent["id"],
        "credentialId": cred_id,
        "label": clean_label,
        "slug": slug,
        "avatar": agent["avatar"],
        "previousChatId": None,
        "runsEnded": 0,
    }


def continue_existing_identity(
    conn: sqlite3.Connection,
    actor: dict[str, Any],
    *,
    data_dir: Path,
    port: int,
    agent_id: str,
    new_chat_id: str | None = None,
    directory: str | None = None,
) -> dict[str, Any]:
    """Continue an existing Worklog agent identity into a new session (R3 continuation)."""
    agent_row = conn.execute(
        "SELECT id,label,avatar FROM communication_agents WHERE id=?",
        (agent_id,),
    ).fetchone()
    if agent_row is None:
        raise AppError(404, "not_found", "Agent identity not found")
    previous_chat = identity_chat(conn, agent_id)
    if new_chat_id and previous_chat == new_chat_id:
        # Already bound to this exact chat; keep current active credential if one exists.
        existing_slug = find_agent_slug(data_dir, port, agent_id)
        active = conn.execute(
            "SELECT cr.id FROM credentials cr JOIN communication_credentials cc ON cc.credential_id=cr.id "
            "WHERE cc.agent_id=? AND cr.revoked=0 ORDER BY cr.created_at DESC LIMIT 1",
            (agent_id,),
        ).fetchone()
        if active is not None:
            return {
                "agentId": agent_id,
                "credentialId": active["id"],
                "label": agent_row["label"],
                "slug": existing_slug,
                "avatar": agent_row["avatar"],
                "previousChatId": previous_chat,
                "runsEnded": 0,
            }

    sponsor = conn.execute(
        "SELECT registered_by,registered_by_label FROM communication_credentials "
        "WHERE agent_id=? AND registered_by IS NOT NULL LIMIT 1",
        (agent_id,),
    ).fetchone()
    sponsor_id = sponsor["registered_by"] if sponsor is not None else actor["id"]
    sponsor_label = sponsor["registered_by_label"] if sponsor is not None else actor["label"]
    safe_dir = _safe_directory(directory)
    token = secrets.token_urlsafe(32)
    digest = hashlib.sha256(token.encode("utf-8")).hexdigest()
    cred_id = uid()
    label = agent_row["label"]
    conn.execute(
        "INSERT INTO credentials(id,label,token_hash,created_at,revoked) VALUES(?,?,?,?,0)",
        (cred_id, label, digest, now()),
    )
    bind_credential(conn, cred_id, label, agent_id=agent_id)
    conn.execute(
        "UPDATE communication_credentials SET registered_by=?,registered_by_label=?,chat_id=?,directory=? "
        "WHERE credential_id=?",
        (sponsor_id, sponsor_label, new_chat_id, safe_dir, cred_id),
    )

    if new_chat_id and previous_chat and previous_chat != new_chat_id:
        continue_chats(conn, actor, previous_chat, new_chat_id)

    ended = 0
    for (old_cred,) in conn.execute(
        "SELECT cr.id FROM credentials cr JOIN communication_credentials cc ON cc.credential_id=cr.id "
        "WHERE cc.agent_id=? AND cr.revoked=0 AND cr.id<>?",
        (agent_id, cred_id),
    ).fetchall():
        transfer_continued_leases(conn, agent_id, old_cred, cred_id, new_chat_id or "")
        ended += conn.execute(
            "SELECT count(*) FROM agent_runs WHERE credential_id=? AND ended_at IS NULL",
            (old_cred,),
        ).fetchone()[0]
        close_credential_runs(conn, actor, old_cred, "credential_continued")
        conn.execute("UPDATE credentials SET revoked=1 WHERE id=?", (old_cred,))

    store = token_store_dir(data_dir, port)
    slug = find_agent_slug(data_dir, port, agent_id) or slugify_agent_name(label, _existing_slugs(store))
    write_agent_token_file(data_dir, port, slug, token, agent_id=agent_id, chat_id=new_chat_id or "")
    event(
        conn,
        actor,
        "credential.continue",
        cred_id,
        {"agentId": agent_id, "chatId": previous_chat},
        {
            "agentId": agent_id,
            "label": label,
            "chatId": new_chat_id,
            "directory": safe_dir,
            "registeredBy": {"id": sponsor_id, "label": sponsor_label},
        },
    )
    return {
        "agentId": agent_id,
        "credentialId": cred_id,
        "label": label,
        "slug": slug,
        "avatar": agent_row["avatar"],
        "previousChatId": previous_chat,
        "runsEnded": int(ended),
    }


def bind_identity_chat(
    conn: sqlite3.Connection,
    actor: dict[str, Any],
    *,
    agent_id: str,
    credential_id: str,
    chat_id: str,
    directory: str | None = None,
    previous_chat_id: str | None = None,
    data_dir: Path | None = None,
    port: int = 8877,
    slug: str | None = None,
) -> None:
    """Attach the provider's canonical session ID to a pre-provisioned credential once discovered."""
    safe_dir = _safe_directory(directory)
    if safe_dir is not None:
        conn.execute(
            "UPDATE communication_credentials SET chat_id=?,directory=? WHERE credential_id=?",
            (chat_id, safe_dir, credential_id),
        )
    else:
        conn.execute(
            "UPDATE communication_credentials SET chat_id=? WHERE credential_id=?",
            (chat_id, credential_id),
        )
    conn.execute(
        "UPDATE repository_leases SET chat_id=?,revision=revision+1 "
        "WHERE credential_id=? AND state IN ('queued','offered','active') AND chat_id=''",
        (chat_id, credential_id),
    )
    if previous_chat_id and previous_chat_id != chat_id:
        continue_chats(conn, actor, previous_chat_id, chat_id)
    if data_dir is not None and slug:
        path = token_store_dir(data_dir, port) / f"{slug}.json"
        if path.is_file():
            try:
                stored = json.loads(path.read_text(encoding="utf-8"))
                if isinstance(stored, dict) and stored.get("token"):
                    stored["chatId"] = chat_id
                    fd, tmp_name = tempfile.mkstemp(dir=path.parent, prefix=".agent-token-", suffix=".tmp")
                    tmp_path = Path(tmp_name)
                    try:
                        with os.fdopen(fd, "w", encoding="utf-8") as handle:
                            json.dump(stored, handle)
                            handle.flush()
                            os.fsync(handle.fileno())
                        if os.name != "nt":
                            os.chmod(tmp_path, 0o600)
                        os.replace(tmp_path, path)
                    finally:
                        tmp_path.unlink(missing_ok=True)
            except (OSError, ValueError):
                pass
