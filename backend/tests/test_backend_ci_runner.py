"""Tests for the parallel backend CI runner and per-test timeout guard (step 9.6)."""

from __future__ import annotations

import importlib.util
import os
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
RUNNER_PATH = ROOT / "tools" / "run_backend_tests.py"


def _load_runner():
    spec = importlib.util.spec_from_file_location("run_backend_tests", RUNNER_PATH)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_partition_tests_covers_every_file_once():
    runner = _load_runner()
    files = sorted((ROOT / "backend" / "tests").glob("test_*.py"))
    shards = runner.partition_tests(files, 4)
    assert len(shards) == 4
    flattened = [p for shard in shards for p in shard]
    assert len(flattened) == len(files)
    assert set(flattened) == set(files)
    assert runner.parse_shard("2/4") == (2, 4)


def test_per_test_timeout_aborts_hung_test(tmp_path):
    (tmp_path / "conftest.py").write_text(
        (ROOT / "backend" / "tests" / "conftest.py").read_text(encoding="utf-8"),
        encoding="utf-8",
    )
    hung = tmp_path / "test_hung_sample.py"
    hung.write_text(
        "import time\n\ndef test_hang():\n    time.sleep(30)\n",
        encoding="utf-8",
    )
    env = os.environ.copy()
    env["WORKLOG_TEST_TIMEOUT_S"] = "1"
    env["PYTHONPATH"] = str(ROOT / "backend")
    start = time.perf_counter()
    proc = subprocess.run(
        [sys.executable, "-m", "pytest", "-q", "--noconftest", "-p", "conftest", str(hung)],
        cwd=tmp_path,
        env=env,
        capture_output=True,
        text=True,
    )
    elapsed = time.perf_counter() - start
    # Exits with normal failure (1) or hard timeout (124), never pytest INTERNALERROR (3).
    assert proc.returncode in {1, 124}
    assert elapsed < 10.0, f"Hung test took {elapsed:.1f}s to abort"
    assert "TIMEOUT:" in (proc.stderr + proc.stdout)
