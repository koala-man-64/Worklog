"""Step-targeted background session launches, agent identity binding, stop/reopen, and Antigravity bridge."""

from __future__ import annotations

import io
import json
import shlex
import subprocess
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from worklog import cli
from worklog import session_identities as identities
from worklog import session_launches as sessions
from worklog.app import create_app
from worklog.session_context import build_agent_bootstrap_block
from worklog.transcripts import TranscriptRoots

ORIGIN = "http://127.0.0.1:8877"


def _boot(client: TestClient) -> dict[str, str]:
    client.headers["Origin"] = ORIGIN
    boot = client.post("/api/v1/session/bootstrap", headers={"X-Worklog-Bootstrap": "1"}, json={})
    assert boot.status_code == 200, boot.text
    csrf = boot.json()["csrfToken"]
    client.headers["X-CSRF-Token"] = csrf
    return {"X-CSRF-Token": csrf}


def _headers(key: str | None = None) -> dict[str, str]:
    return {"Idempotency-Key": key or f"key-{uuid.uuid4().hex}"}


def _wait_for(predicate, *, timeout: float = 5.0) -> Any:
    deadline = time.monotonic() + timeout
    last = None
    while time.monotonic() < deadline:
        last = predicate()
        if last:
            return last
        time.sleep(0.05)
    return last


class _FakeProcess:
    """Controllable stand-in for subprocess.Popen in background runner tests."""

    def __init__(
        self,
        *,
        stdout_lines: list[bytes] | None = None,
        stdout_final: bytes = b"",
        returncode: int = 0,
        release_event: threading.Event | None = None,
    ) -> None:
        self.pid = 42424
        self._returncode: int | None = None
        self._final_rc = returncode
        self._release = release_event or threading.Event()
        self.stdin_received = bytearray()
        self.killed = False
        self._stdout_final = stdout_final

        parent = self

        class _Stdin:
            def write(self, data: bytes) -> int:
                parent.stdin_received.extend(data)
                return len(data)

            def flush(self) -> None:
                pass

            def close(self) -> None:
                pass

        class _Stream:
            def __init__(self, lines: list[bytes]) -> None:
                self._lines = list(lines)

            def __iter__(self):
                yield from self._lines
                parent._release.wait(timeout=5.0)

            def read(self) -> bytes:
                return b""

        self.stdin = _Stdin()
        self.stdout = _Stream(stdout_lines or [])
        self.stderr = io.BytesIO(b"")

    def poll(self) -> int | None:
        return self._returncode

    def communicate(self, input: bytes | None = None, timeout: float | None = None) -> tuple[bytes, bytes]:
        if input:
            self.stdin_received.extend(input)
        self._release.wait(timeout=timeout or 5.0)
        if self._returncode is None:
            self._returncode = self._final_rc
        return self._stdout_final, b""

    def wait(self, timeout: float | None = None) -> int:
        self._release.wait(timeout=timeout or 5.0)
        if self._returncode is None:
            self._returncode = self._final_rc
        return self._returncode

    def kill(self) -> None:
        self.killed = True
        self._returncode = -9
        self._release.set()


def _create_roadmap_and_step(client: TestClient) -> tuple[dict, dict]:
    rm = client.post(
        "/api/v1/roadmaps",
        json={
            "title": "Agentic Launch Plan",
            "overview": "Ship roadmap session launches",
            "steps": [
                {
                    "title": "Build background runner",
                    "description": "Launch Codex, Claude, and Antigravity from steps.",
                    "outcome": "Users can start and monitor step sessions.",
                    "workClass": "critical_path",
                }
            ],
        },
        headers=_headers(),
    )
    assert rm.status_code == 200, rm.text
    roadmap = rm.json()
    return roadmap, roadmap["steps"][0]


def test_step_sessions_overview_includes_context_prompt_advisories_and_forbids_agents(tmp_path):
    app = create_app(tmp_path / "data", testing=True, transcript_roots=TranscriptRoots())
    with TestClient(app, base_url=ORIGIN) as client:
        _boot(client)
        roadmap, step = _create_roadmap_and_step(client)

        # Add an open blocker to check advisories & default prompt.
        blocker = client.post(
            f"/api/v1/steps/{step['id']}/blockers",
            json={"title": "Security review needed", "details": "Waiting on sign-off"},
            headers=_headers(),
        )
        assert blocker.status_code == 200, blocker.text

        res = client.get(f"/api/v1/steps/{step['id']}/sessions")
        assert res.status_code == 200, res.text
        data = res.json()
        assert data["step"]["id"] == step["id"]
        assert data["step"]["roadmapId"] == roadmap["id"]
        assert "Build background runner" in data["defaultPrompt"]
        assert "Security review needed" in data["defaultPrompt"]
        assert any(a["kind"] == "open_blockers" for a in data["advisories"])
        assert data["antigravityBridge"]["configured"] is False

        # Agent credentials must be blocked from step sessions, stop, and bridge routes.
        issued = client.post("/api/v1/credentials", json={"label": "Blocked Agent"}, headers=_headers())
        assert issued.status_code == 200
        agent_headers = {"Authorization": f"Bearer {issued.json()['token']}"}
        with TestClient(app, base_url=ORIGIN) as agent:
            assert agent.get(f"/api/v1/steps/{step['id']}/sessions", headers=agent_headers).status_code == 403
            assert agent.post(
                f"/api/v1/steps/{step['id']}/sessions",
                json={"provider": "claude", "prompt": "hi", "cwd": str(tmp_path)},
                headers={**agent_headers, **_headers()},
            ).status_code == 403
            assert agent.get("/api/v1/integrations/antigravity/bridge", headers=agent_headers).status_code == 403


def _identity_commands(prompt: str) -> list[list[str]]:
    """The `worklog ...` commands the identity block tells a launched agent to run, as argv."""
    block = prompt.split("Worklog Agent Identity", 1)[1].split("\n\n", 1)[0]
    return [shlex.split(line.split(": ", 1)[1])[1:] for line in block.splitlines() if ": worklog " in line]


def _assert_identity_resolves(prompt: str, child_env: dict[str, str], slug: str, monkeypatch) -> None:
    """Each command parses with the real CLI and finds the launched identity's token, whether the
    agent's shell has only the launcher's environment or none of it (a session opened in a desktop
    app). conftest leaves no user-level WORKLOG_DATA_DIR, as a sandboxed child may not read one."""
    commands = _identity_commands(prompt)
    assert [c[c.index("--as") + 2] for c in commands] == ["inbox", "step", "runs", "participation"]
    for argv in commands:
        args = cli.parser().parse_args(argv)
        assert args.as_name == slug
        for env in ({}, {"WORKLOG_DATA_DIR": child_env["WORKLOG_DATA_DIR"]}):
            with monkeypatch.context() as m:
                m.delenv("WORKLOG_DATA_DIR", raising=False)
                for name, value in env.items():
                    m.setenv(name, value)
                store = cli._token_store(args, f"http://127.0.0.1:{child_env['WORKLOG_PORT']}")
                assert (store / f"{slug}.json").is_file(), (argv, env)
    # Without the prompt's --data-dir, the launcher's environment alone still finds the token.
    bare = cli.parser().parse_args(["agent", "--as", slug, "inbox"])
    with monkeypatch.context() as m:
        m.setenv("WORKLOG_DATA_DIR", child_env["WORKLOG_DATA_DIR"])
        assert (cli._token_store(bare, "http://127.0.0.1:8877") / f"{slug}.json").is_file()


def test_grant_sandbox_read_grants_one_file_and_reports_failure(tmp_path, monkeypatch):
    token = tmp_path / "agent-x.json"
    calls: list[list[str]] = []

    def fake_run(argv, **options):
        calls.append(argv)
        return subprocess.CompletedProcess(argv, outcome)

    monkeypatch.setattr(identities, "_WINDOWS", True)
    monkeypatch.setattr(identities.subprocess, "run", fake_run)
    outcome = 0
    assert identities.grant_sandbox_read(token) is True
    assert calls == [["icacls", str(token), "/grant", "CodexSandboxUsers:(R)"]]
    outcome = 1332  # icacls: no mapping between account names (Codex never set up its sandbox)
    assert identities.grant_sandbox_read(token) is False
    calls.clear()
    for unsafe in ("*.json", "..json", "a.txt", "Agent.json"):  # never a wildcard or a name outside AGENT_NAME_RE
        assert identities.grant_sandbox_read(tmp_path / unsafe) is False
    assert calls == []
    # The launcher checks the slug before it becomes a path, so `../x` never reaches outside the store.
    launcher = sessions.SessionLauncher.__new__(sessions.SessionLauncher)
    launcher.data_dir, launcher.port = tmp_path, 8877
    outcome = 0
    for slug in ("../x", "a/b", "*", None, ""):
        assert launcher._grant_token_to_sandbox(slug) is False
    assert calls == []
    assert launcher._grant_token_to_sandbox("agent-x") is True
    assert calls == [["icacls", str(tmp_path / "agent-tokens" / "8877" / "agent-x.json"), "/grant", "CodexSandboxUsers:(R)"]]
    calls.clear()

    def missing(argv, **options):
        raise FileNotFoundError("icacls")

    monkeypatch.setattr(identities.subprocess, "run", missing)
    assert identities.grant_sandbox_read(token) is False
    monkeypatch.setattr(identities, "_WINDOWS", False)
    monkeypatch.setattr(identities.subprocess, "run", fake_run)
    calls.clear()
    assert identities.grant_sandbox_read(token) is False and calls == []


def test_item_identity_block_commands_parse(tmp_path):
    block = build_agent_bootstrap_block(agent_slug="agent-x", item_id="item-1", worklog_port=9001, data_dir=tmp_path)
    commands = _identity_commands(block + "\n\n")
    assert [c[c.index("--as") + 2] for c in commands] == ["inbox", "context", "runs", "participation"]
    for argv in commands:
        args = cli.parser().parse_args(argv)
        assert (args.as_name, args.port, Path(args.data_dir)) == ("agent-x", 9001, tmp_path)


def test_claude_step_background_launch_provisions_identity_stops_and_reopens(tmp_path, monkeypatch):
    work_dir = tmp_path / "workspace"
    work_dir.mkdir()
    data_dir = tmp_path / "data"
    release = threading.Event()
    spawned: list[dict[str, Any]] = []
    opened: list[tuple[str, str, str]] = []

    def fake_spawn(command: list[str], *, cwd: str, env: dict[str, str]):
        sid_idx = command.index("--session-id") + 1
        sid = command[sid_idx]
        proc = _FakeProcess(
            stdout_final=json.dumps({"session_id": sid, "model": "claude-opus-4-6"}).encode("utf-8"),
            returncode=0,
            release_event=release,
        )
        spawned.append({"command": command, "cwd": cwd, "env": env, "proc": proc, "session_id": sid})
        return proc

    def fake_kill(proc: Any) -> None:
        proc.kill()

    monkeypatch.setattr(sessions, "_cli_executable", lambda name: f"C:/fake/{name}.exe")
    monkeypatch.setattr(sessions, "_spawn_background_process", fake_spawn)
    monkeypatch.setattr(sessions, "_kill_owned_tree", fake_kill)
    monkeypatch.setattr(sessions, "_open_desktop", lambda provider, cwd, chat_id: opened.append((provider, cwd, chat_id)))
    granted: list[Path] = []
    monkeypatch.setattr(sessions, "grant_sandbox_read", lambda path: granted.append(Path(path)) or True)

    app = create_app(data_dir, testing=True, transcript_roots=TranscriptRoots())
    with TestClient(app, base_url=ORIGIN) as client:
        _boot(client)
        _, step = _create_roadmap_and_step(client)

        started = client.post(
            f"/api/v1/steps/{step['id']}/sessions",
            json={
                "provider": "claude",
                "cwd": str(work_dir),
                "prompt": "Implement the background launcher",
                "launchMode": "background",
                "permissionMode": "acceptEdits",
                "agentAssignmentMode": "new",
                "agentLabel": "Claude Builder",
            },
            headers=_headers("step-claude-bg-1"),
        )
        assert started.status_code == 200, started.text
        launch_id = started.json()["id"]

        running = _wait_for(
            lambda: client.get(f"/api/v1/session-launches/{launch_id}").json() if r_ok(client, launch_id, "running") else None
        )
        assert running is not None
        assert running["status"] == "running"
        assert running["sessionId"] == spawned[0]["session_id"]
        assert running["chat"]["ownerType"] == "roadmap"
        assert step["id"] in running["chat"]["stepIds"]
        assert running["agentId"] is not None
        assert running["agentSlug"]
        assert running["canStop"] is True
        assert "--permission-mode" in spawned[0]["command"]
        assert "acceptEdits" in spawned[0]["command"]

        # Token file written locally for `--as <slug>`, and raw token never leaked into prompt or response.
        token_file = data_dir / "agent-tokens" / "8877" / f"{running['agentSlug']}.json"
        assert token_file.is_file()
        token_data = json.loads(token_file.read_text(encoding="utf-8"))
        assert token_data["agentId"] == running["agentId"]
        raw_token = token_data["token"]
        assert raw_token not in json.dumps(running)
        assert raw_token not in spawned[0]["proc"].stdin_received.decode("utf-8", errors="ignore")
        assert f"--as {running['agentSlug']}" in spawned[0]["proc"].stdin_received.decode("utf-8", errors="ignore")
        child_env = spawned[0]["env"]
        assert child_env["WORKLOG_DATA_DIR"] == str(data_dir)
        assert child_env["WORKLOG_PORT"] == "8877"
        assert "WORKLOG_AGENT_TOKEN" not in child_env
        assert granted == []  # Claude runs the agent's commands as the person; nothing is granted.
        _assert_identity_resolves(spawned[0]["proc"].stdin_received.decode("utf-8"), child_env,
                                  running["agentSlug"], monkeypatch)

        # Opening while still running without stopBackground -> 409 conflict!
        conflict = client.post(f"/api/v1/session-launches/{launch_id}/open", json={})
        assert conflict.status_code == 409

        # Opening with stopBackground=true stops the process cleanly and opens desktop!
        reopened = client.post(f"/api/v1/session-launches/{launch_id}/open", json={"stopBackground": True})
        assert reopened.status_code == 200, reopened.text
        assert spawned[0]["proc"].killed is True
        assert opened == [("claude", str(work_dir.resolve()), spawned[0]["session_id"])]
        assert reopened.json()["status"] == "ready"


def r_ok(client: TestClient, launch_id: str, expected_status: str) -> bool:
    resp = client.get(f"/api/v1/session-launches/{launch_id}")
    return resp.status_code == 200 and resp.json().get("status") == expected_status


def test_codex_step_background_launch_streams_thread_started_and_continues_agent(tmp_path, monkeypatch):
    work_dir = tmp_path / "codex_ws"
    work_dir.mkdir()
    data_dir = tmp_path / "data"
    codex_tid = str(uuid.uuid4())
    release = threading.Event()
    commands: list[list[str]] = []

    def fake_spawn(command: list[str], *, cwd: str, env: dict[str, str]):
        commands.append(command)
        lines = [
            (json.dumps({"type": "thread.started", "thread_id": codex_tid}) + "\n").encode("utf-8"),
            (json.dumps({"type": "turn.started", "model": "gpt-5.6"}) + "\n").encode("utf-8"),
        ]
        return _FakeProcess(stdout_lines=lines, returncode=0, release_event=release)

    # Every replace of a token file and every grant, in order: a replaced file loses its grant.
    touched: list[tuple[str, Path]] = []
    real_replace = identities.os.replace

    def recording_replace(src, dst, *args, **kwargs):
        real_replace(src, dst, *args, **kwargs)
        if "agent-tokens" in str(dst):
            touched.append(("write", Path(dst)))

    def recording_icacls(argv, **options):
        touched.append(("grant", Path(argv[1])))
        return subprocess.CompletedProcess(argv, 0)

    monkeypatch.setattr(sessions, "_codex_executable", lambda: ["C:/fake/codex.exe"])
    monkeypatch.setattr(sessions, "_spawn_background_process", fake_spawn)
    monkeypatch.setattr(identities, "_WINDOWS", True)
    monkeypatch.setattr(identities.os, "replace", recording_replace)
    monkeypatch.setattr(identities.subprocess, "run", recording_icacls)

    app = create_app(data_dir, testing=True, transcript_roots=TranscriptRoots())
    with TestClient(app, base_url=ORIGIN) as client:
        _boot(client)
        _, step = _create_roadmap_and_step(client)

        # Create an existing agent identity to test R3 continuation on launch.
        issued = client.post("/api/v1/credentials", json={"label": "Persistent Codex"}, headers=_headers())
        assert issued.status_code == 200
        old_agent_id = client.get(f"/api/v1/steps/{step['id']}/sessions").json()["availableAgents"][0]["id"]

        started = client.post(
            f"/api/v1/steps/{step['id']}/sessions",
            json={
                "provider": "codex",
                "cwd": str(work_dir),
                "prompt": "Refactor the parser",
                "launchMode": "background",
                "permissionMode": "workspace-write",
                "agentAssignmentMode": "continue",
                "agentId": old_agent_id,
            },
            headers=_headers("step-codex-bg-1"),
        )
        assert started.status_code == 200, started.text
        launch_id = started.json()["id"]

        # Wait until thread.started links sessionId and chat.
        def _has_codex_session() -> dict[str, Any] | None:
            data = client.get(f"/api/v1/session-launches/{launch_id}").json()
            return data if data.get("sessionId") == codex_tid else None

        linked = _wait_for(_has_codex_session)
        assert linked is not None
        assert linked["status"] == "running"
        assert linked["sessionId"] == codex_tid
        assert linked["chat"]["chatId"] == codex_tid
        assert step["id"] in linked["chat"]["stepIds"]
        assert linked["agentId"] == old_agent_id
        # Codex's sandbox may read the continued identity's token file, and no other, and the grant
        # outlasts the rewrite that binding the chat (thread.started) makes.
        token_file = data_dir / "agent-tokens" / "8877" / f"{linked['agentSlug']}.json"
        assert token_file.is_file()
        assert {p for _, p in touched if _ == "grant"} == {token_file}
        assert [e for e, p in touched if p == token_file][-1] == "grant"
        assert ("write", token_file) in touched[touched.index(("grant", token_file)) + 1:]  # rewritten after the first grant
        assert "--sandbox" in commands[0] and "workspace-write" in commands[0]
        assert "--disable" not in commands[0]  # Background run must NOT disable shell_tool!

        # Finish process cleanly -> transitions to ready.
        release.set()
        finished = _wait_for(lambda: r_ok(client, launch_id, "ready"))
        assert finished is True

        # Step sessions view shows the linked chat and launch!
        overview = client.get(f"/api/v1/steps/{step['id']}/sessions").json()
        assert any(c["chatId"] == codex_tid for c in overview["linkedChats"])


def test_antigravity_bridge_launch_and_offline_fallback(tmp_path, monkeypatch):
    data_dir = tmp_path / "data"
    conv_id = str(uuid.uuid4())
    received: list[dict[str, Any]] = []

    class _Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            pass

        def do_POST(self) -> None:
            if self.headers.get("x-antigravity-csrf-token") != "secret-csrf-123":
                self.send_response(403)
                self.end_headers()
                return
            length = int(self.headers.get("Content-Length") or "0")
            body = json.loads(self.rfile.read(length).decode("utf-8")) if length else {}
            received.append({"path": self.path, "body": body})
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            if self.path.endswith("/ListConversations"):
                self.wfile.write(json.dumps({"conversations": []}).encode("utf-8"))
            else:
                self.wfile.write(json.dumps({"conversationId": conv_id}).encode("utf-8"))

    server = HTTPServer(("127.0.0.1", 0), _Handler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        app = create_app(data_dir, testing=True, transcript_roots=TranscriptRoots())
        with TestClient(app, base_url=ORIGIN) as client:
            _boot(client)
            _, step = _create_roadmap_and_step(client)

            # Reject non-loopback address!
            bad = client.post(
                "/api/v1/integrations/antigravity/bridge",
                json={"address": "192.168.1.50:9999", "csrfToken": "secret-csrf-123"},
            )
            assert bad.status_code == 422

            # Register via CLI command using env vars (must redact token from output).
            monkeypatch.setenv("ANTIGRAVITY_LS_ADDRESS", f"127.0.0.1:{port}")
            monkeypatch.setenv("ANTIGRAVITY_CSRF_TOKEN", "secret-csrf-123")
            rc = cli.main(["--data-dir", str(data_dir), "antigravity-bridge", "register", "--project-id", "proj-demo"])
            assert rc == 0

            status = client.get("/api/v1/integrations/antigravity/bridge")
            assert status.status_code == 200
            assert status.json()["configured"] is True
            assert status.json()["healthy"] is True
            assert "secret-csrf-123" not in status.text

            # Launch Antigravity background session -> calls CreateConversation!
            launched = client.post(
                f"/api/v1/steps/{step['id']}/sessions",
                json={
                    "provider": "antigravity",
                    "prompt": "Explore the roadmap step",
                    "launchMode": "background",
                    "agentAssignmentMode": "new",
                },
                headers=_headers("step-ag-bridge-1"),
            )
            assert launched.status_code == 200, launched.text
            body = launched.json()
            assert body["status"] == "running"
            assert body["sessionId"] == conv_id
            assert body["chat"]["provider"] == "antigravity"
            assert step["id"] in body["chat"]["stepIds"]
            assert any(r["path"].endswith("/CreateConversation") and r["body"].get("projectId") == "proj-demo" for r in received)

            # Shut down bridge server -> subsequent launch degrades cleanly to ready_manual!
            server.shutdown()
            fallback = client.post(
                f"/api/v1/steps/{step['id']}/sessions",
                json={
                    "provider": "antigravity",
                    "prompt": "Fallback test",
                    "launchMode": "background",
                    "agentAssignmentMode": "none",
                },
                headers=_headers("step-ag-fallback-1"),
            )
            assert fallback.status_code == 200, fallback.text
            fb = fallback.json()
            assert fb["status"] == "ready_manual"
            assert fb["copyablePrompt"] and "Fallback test" in fb["copyablePrompt"]
    finally:
        server.shutdown()
        server.server_close()
