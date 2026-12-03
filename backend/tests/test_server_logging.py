"""Tests for timestamped server.log, 5xx route-template logging, and start-time rotation (step 6.1)."""

from __future__ import annotations

import io
import logging
import re
import sqlite3
import uuid
from pathlib import Path

from fastapi.testclient import TestClient
from worklog import cli
from worklog.app import create_app
from worklog.common import AppError

ISO_LINE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z [A-Z]+ [a-zA-Z0-9_.]+: ")


def _bootstrap(client: TestClient) -> dict[str, str]:
    boot = client.post(
        "/api/v1/session/bootstrap",
        headers={"Origin": "http://127.0.0.1:8877", "X-Worklog-Bootstrap": "1"},
        json={},
    )
    assert boot.status_code == 200
    return {
        "Origin": "http://127.0.0.1:8877",
        "X-CSRF-Token": boot.json()["csrfToken"],
        "Idempotency-Key": str(uuid.uuid4()),
    }


def test_iso_formatter_and_uvicorn_log_config_timestamp_worklog_and_uvicorn():
    cfg = cli._uvicorn_log_config()
    assert "uvicorn" in cfg["loggers"]
    assert "uvicorn.error" in cfg["loggers"]
    assert "worklog" in cfg["loggers"]

    formatter = cli._IsoFormatter("%(asctime)s %(levelname)s %(name)s: %(message)s")
    stream = io.StringIO()
    handler = logging.StreamHandler(stream)
    handler.setFormatter(formatter)

    for logger_name in ("uvicorn.error", "worklog"):
        record = logging.LogRecord(
            name=logger_name,
            level=logging.INFO,
            pathname=__file__,
            lineno=1,
            msg="Started server process",
            args=(),
            exc_info=None,
        )
        handler.emit(record)

    lines = stream.getvalue().strip().splitlines()
    assert len(lines) == 2
    for line in lines:
        assert ISO_LINE.match(line), f"Expected ISO timestamp prefix, got: {line!r}"


def test_503_database_busy_logs_single_line_with_route_template_and_no_ids_or_text(
    tmp_path: Path, monkeypatch, caplog,
):
    app = create_app(data_dir=tmp_path, testing=True)
    client = TestClient(app, base_url="http://127.0.0.1:8877")
    headers = _bootstrap(client)

    created = client.post(
        "/api/v1/work-items",
        headers=headers,
        json={"title": "Secret customer roadmap title"},
    )
    assert created.status_code == 200
    item_id = created.json()["id"]

    # 1) SQLite busy inside an app route handler -> single line, route template only, no IDs/text.
    def busy_tx(*_args, **_kwargs):
        raise sqlite3.OperationalError(f"database is locked on {item_id} Secret customer roadmap title")

    monkeypatch.setattr(app.state.db, "transaction", busy_tx)
    with caplog.at_level(logging.ERROR, logger="worklog"):
        caplog.clear()
        resp = client.patch(
            f"/api/v1/work-items/{item_id}",
            headers={**headers, "Idempotency-Key": str(uuid.uuid4())},
            json={"revision": 1, "title": "Another secret text payload"},
        )
    assert resp.status_code == 503
    assert resp.json()["error"]["code"] == "database_busy"
    error_records = [r for r in caplog.records if r.levelno >= logging.ERROR]
    assert len(error_records) == 1
    line = error_records[0].getMessage()
    assert line == "HTTP 503 PATCH /api/v1/work-items/{identity} code=database_busy"
    assert item_id not in line
    assert "Secret" not in line
    assert "Another secret" not in line

    # 2) AppError(503, "database_busy") raised directly -> single line, route template only.
    def app_busy(*_args, **_kwargs):
        raise AppError(503, "database_busy", f"Busy touching {item_id}")

    monkeypatch.setattr(app.state.db, "transaction", app_busy)
    with caplog.at_level(logging.ERROR, logger="worklog"):
        caplog.clear()
        resp = client.patch(
            f"/api/v1/work-items/{item_id}",
            headers={**headers, "Idempotency-Key": str(uuid.uuid4())},
            json={"revision": 1, "title": "More secret text"},
        )
    assert resp.status_code == 503
    error_records = [r for r in caplog.records if r.levelno >= logging.ERROR]
    assert len(error_records) == 1
    assert error_records[0].getMessage() == "HTTP 503 PATCH /api/v1/work-items/{identity} code=database_busy"
    assert item_id not in error_records[0].getMessage()


def test_guard_503_database_busy_logs_route_template_without_ids_or_tokens(
    tmp_path: Path, monkeypatch, caplog,
):
    app = create_app(data_dir=tmp_path, testing=True)
    client = TestClient(app, base_url="http://127.0.0.1:8877")
    headers = _bootstrap(client)
    item = client.post("/api/v1/work-items", headers=headers, json={"title": "Guarded item"}).json()
    item_id = item["id"]

    from worklog import guard

    def locked_credential(_db, _digest):
        raise sqlite3.OperationalError("database is locked")

    monkeypatch.setattr(guard, "find_credential", locked_credential)
    token = "secret_bearer_token_" + "x" * 30
    with caplog.at_level(logging.ERROR, logger="worklog"):
        caplog.clear()
        resp = client.get(
            f"/api/v1/work-items/{item_id}",
            headers={"Authorization": f"Bearer {token}"},
        )
    assert resp.status_code == 503
    assert resp.json()["error"]["code"] == "database_busy"
    error_records = [r for r in caplog.records if r.levelno >= logging.ERROR]
    assert len(error_records) == 1
    line = error_records[0].getMessage()
    assert line == "HTTP 503 GET /api/v1/work-items/{identity} code=database_busy"
    assert item_id not in line
    assert token not in line


def test_start_rotates_oversized_server_log_before_opening(tmp_path: Path, monkeypatch):
    log_path = tmp_path / "server.log"
    oversized = b"old-log-line\n" * 100
    log_path.write_bytes(oversized)
    monkeypatch.setattr(cli, "SERVER_LOG_MAX_BYTES", 200)
    monkeypatch.setattr(cli, "check", lambda _dir, _port: {"running": False})
    monkeypatch.setattr(cli, "served_by", lambda _dir: None)

    class _FakeProcess:
        def poll(self):
            return 0  # Fail fast after opening server.log

    launched_log_sizes: list[int] = []

    def fake_launch(_command, log_handle, _env):
        log_handle.write(b"new-start\n")
        log_handle.flush()
        launched_log_sizes.append(log_path.stat().st_size)
        return _FakeProcess(), None

    monkeypatch.setattr(cli, "_launch_server", fake_launch)
    try:
        cli.start(tmp_path, port=8899)
    except RuntimeError as exc:
        assert "Worklog startup failed" in str(exc)

    rotated = tmp_path / "server.log.1"
    assert rotated.is_file()
    assert rotated.read_bytes() == oversized
    assert log_path.read_bytes() == b"new-start\n"
    assert launched_log_sizes == [len(b"new-start\n")]
