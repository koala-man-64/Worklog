"""Every test starts from the same environment, whatever the shell running pytest carries, and
every answer a typed route gives in a test is the answer the route built.

A shell set up beside a running Worklog can hold WORKLOG_PORT, WORKLOG_DEV, an agent
token, or a WORKLOG_DATA_DIR that names a real data directory. Each test starts with
none of them, and with WORKLOG_DATA_DIR pointing at a temporary folder of its own, so
code that falls back to the default data directory never reaches real data. A test that
needs one of these variables sets it itself with monkeypatch.

A response model (responses.py, consolidation step 5.3) validates what a route returns and
serializes it again. Pydantic accepts some values it then converts, such as 0 and 1 for a
boolean, so a model could change an answer without failing it. Each test checks every typed
answer against what the route returned, so the whole suite, not only the golden files, holds
typing to today's answers.
"""

from __future__ import annotations

import _thread
import faulthandler
import json
import os
import sys
import threading
from typing import Any

import fastapi.routing
import pytest
from fastapi.encoders import jsonable_encoder

DEFAULT_TEST_TIMEOUT_S = 90.0
# Keep a duplicate of the original stderr file descriptor before pytest enables FD-level capture,
# so a hard timeout abort always prints the nodeid and traceback to CI logs even if os._exit fires.
try:
    _ORIG_STDERR_FD: int | None = os.dup(2)
except OSError:
    _ORIG_STDERR_FD = None


def _test_timeout_seconds() -> float:
    raw = os.environ.get("WORKLOG_TEST_TIMEOUT_S")
    if raw is None or not raw.strip():
        return DEFAULT_TEST_TIMEOUT_S
    value = float(raw)
    return value if value > 0 else 0.0


_ACTIVE_TIMEOUT_FIRED: threading.Event | None = None
_ACTIVE_TIMEOUT_LABEL: str = ""


@pytest.hookimpl(hookwrapper=True)
def pytest_runtest_protocol(item: pytest.Item, nextitem: pytest.Item | None):
    """Bound each backend test so a hang fails promptly instead of burning the CI job timeout."""
    global _ACTIVE_TIMEOUT_FIRED, _ACTIVE_TIMEOUT_LABEL
    timeout = _test_timeout_seconds()
    if timeout <= 0:
        yield
        return
    fired = threading.Event()
    killer_holder: list[threading.Timer] = []
    _ACTIVE_TIMEOUT_FIRED = fired
    _ACTIVE_TIMEOUT_LABEL = f"Test exceeded {timeout:g}s timeout: {item.nodeid}"

    def _abort() -> None:
        fired.set()
        banner = f"\nTIMEOUT: {item.nodeid} exceeded {timeout:g}s\n"
        if _ORIG_STDERR_FD is not None:
            try:
                os.write(_ORIG_STDERR_FD, banner.encode("utf-8", errors="replace"))
                faulthandler.dump_traceback(file=_ORIG_STDERR_FD, all_threads=True)
            except OSError:
                pass
        else:
            out = sys.__stderr__ or sys.stderr
            print(banner, file=out, end="", flush=True)
            faulthandler.dump_traceback(file=out, all_threads=True)
        _thread.interrupt_main()
        # If the main thread is blocked in C/OS I/O (including Windows waits), exit hard.
        killer = threading.Timer(2.0, lambda: os._exit(124))
        killer.daemon = True
        killer_holder.append(killer)
        killer.start()

    timer = threading.Timer(timeout, _abort)
    timer.daemon = True
    timer.start()
    try:
        yield
    finally:
        timer.cancel()
        for killer in killer_holder:
            killer.cancel()
        _ACTIVE_TIMEOUT_FIRED = None
        _ACTIVE_TIMEOUT_LABEL = ""


@pytest.hookimpl(hookwrapper=True)
def pytest_runtest_call(item: pytest.Item):
    """Convert a timeout-triggered KeyboardInterrupt inside a test body into a clean test failure."""
    outcome = yield
    if _ACTIVE_TIMEOUT_FIRED is not None and _ACTIVE_TIMEOUT_FIRED.is_set():
        exc = outcome.excinfo
        if exc is not None and issubclass(exc[0], KeyboardInterrupt):
            outcome.force_exception(TimeoutError(_ACTIVE_TIMEOUT_LABEL))


@pytest.fixture(autouse=True)
def _isolated_environment(monkeypatch: pytest.MonkeyPatch, tmp_path_factory: pytest.TempPathFactory) -> None:
    for name in [key for key in os.environ if key.upper().startswith("WORKLOG_")]:
        monkeypatch.delenv(name)
    monkeypatch.setenv("WORKLOG_DATA_DIR", str(tmp_path_factory.mktemp("default-data-dir")))
    # Nor the user-level WORKLOG_DATA_DIR Windows keeps, which names the person's real data: a test
    # that takes the process's variable away must not fall back to it (locations.locate).
    from worklog import locations

    monkeypatch.setattr(locations, "user_environment_variable", lambda name: None)


class TypedAnswerChanged(AssertionError):
    """A response model gave a route's answer differently from how the route built it."""


def _text(answer: Any) -> str:
    """An answer as JSON text, keys sorted. A route's own answer is JSON already, so json.dumps
    takes it as it is; jsonable_encoder, ten times slower, only takes what JSON can't, such as a
    datetime."""
    try:
        return json.dumps(answer, sort_keys=True, ensure_ascii=False)
    except TypeError:
        return json.dumps(jsonable_encoder(answer), sort_keys=True, ensure_ascii=False)


@pytest.fixture(autouse=True)
def _typed_answers_unchanged(monkeypatch: pytest.MonkeyPatch) -> None:
    original = fastapi.routing.serialize_response

    async def checked(*, field: Any = None, response_content: Any = None, **options: Any) -> Any:
        typed = await original(field=field, response_content=response_content, **options)
        # A route typed only as a dict answers with what it built, so there is nothing to compare.
        if field is not None and field.field_info.annotation is not dict:
            given = json.loads(typed) if isinstance(typed, (bytes, bytearray)) else typed
            # Compared as JSON text, keys sorted: Python holds True equal to 1, and JSON doesn't.
            if _text(given) != _text(response_content):
                route = (options.get("endpoint_ctx") or {}).get("path", "a route")
                raise TypedAnswerChanged(f"The response model of {route} changed its answer")
        return typed

    # FastAPI's request handler looks serialize_response up in its module on each request.
    monkeypatch.setattr(fastapi.routing, "serialize_response", checked)
