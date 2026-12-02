"""Resolve tracked chats to their local provider sessions."""

from __future__ import annotations

import json

from worklog.transcripts import TranscriptReader, TranscriptRoots

CODEX_THREAD = "0190f4c2-7a5e-7d31-9b8a-3c6e2f1d4a07"
ARCHIVED_THREAD = "2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d"
CLAUDE_DESKTOP = "local_9d3b1c2e-5f4a-4e8b-a7c6-1b2d3e4f5a6b"
CLAUDE_SESSION = "5b0e7a51-2c4d-4f6e-8a9b-0c1d2e3f4a5b"
BROKEN_DESKTOP = "local_6c5d4e3f-2a1b-4c9d-8e7f-0a1b2c3d4e5f"
NOWHERE_THREAD = "7d1c2b3a-4e5f-4a6b-8c7d-9e0f1a2b3c4d"
SECRET = "Revert PR 4849 and post the rollback plan"


def roots(tmp_path):
    """A Codex thread and an archived one; a Claude desktop session with the Claude Code session it runs,
    and a desktop record that names no session."""
    def rollout(folder, ident):
        path = tmp_path / "codex" / folder / f"rollout-2026-11-20T08-00-00-{ident}.jsonl"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({"type": "session_meta", "payload": {"id": ident, "session_id": ident}}) + "\n", encoding="utf-8")

    rollout("sessions/2026/11/20", CODEX_THREAD)
    rollout("archived_sessions", ARCHIVED_THREAD)
    transcript = tmp_path / "claude" / "projects" / "C--Projects-docs" / f"{CLAUDE_SESSION}.jsonl"
    transcript.parent.mkdir(parents=True)
    transcript.write_text(json.dumps({"type": "user", "sessionId": CLAUDE_SESSION}) + "\n", encoding="utf-8")
    records = tmp_path / "desktop" / "claude_x" / "claude-code-sessions" / "acct" / "org"
    records.mkdir(parents=True)
    (records / f"{CLAUDE_DESKTOP}.json").write_text(json.dumps({"sessionId": CLAUDE_DESKTOP, "cliSessionId": CLAUDE_SESSION,
                                                                "title": "Docs"}), encoding="utf-8")
    (records / f"{BROKEN_DESKTOP}.json").write_text(json.dumps({"sessionId": BROKEN_DESKTOP, "cliSessionId": "not-a-session"}),
                                                    encoding="utf-8")
    return TranscriptRoots((tmp_path / "claude" / "projects",), (tmp_path / "desktop",), (tmp_path / "codex",))


def test_locate_names_the_tool_and_the_session_a_chat_opens_by(tmp_path):
    reader = TranscriptReader(roots(tmp_path))
    assert reader.locate(CODEX_THREAD) == ("codex", CODEX_THREAD)
    assert reader.locate(CODEX_THREAD.upper()) == ("codex", CODEX_THREAD)
    assert reader.locate(ARCHIVED_THREAD) == ("codex", ARCHIVED_THREAD)
    assert reader.locate(CLAUDE_DESKTOP) == ("claude", CLAUDE_SESSION)
    assert reader.locate(CLAUDE_SESSION) == ("claude", CLAUDE_SESSION)
    for missing in (BROKEN_DESKTOP, NOWHERE_THREAD, "local_" + NOWHERE_THREAD, "codex-7", ""):
        assert reader.locate(missing) is None, missing
