"""Run the backend pytest suite across balanced parallel shards with isolated temp dirs.

GitHub's windows-latest runner has 4 vCPUs and previously spent 25-28 minutes running ~1,800
backend tests sequentially against a 30-minute timeout. Sharding by test file across worker
subprocesses cuts wall-clock runtime ~3-4x without adding external test-runner dependencies.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TESTS_DIR = ROOT / "backend" / "tests"

# Measured approximate weights (seconds) for the heaviest modules so LPT bin-packing keeps shards
# closely balanced; unlisted files fall back to file size.
KNOWN_WEIGHTS: dict[str, float] = {
    "test_bind_worktree.py": 64.0,
    "test_bind_attestation.py": 60.0,
    "test_sealed_schemas.py": 46.0,
    "test_leases.py": 43.0,
    "test_compaction.py": 31.0,
    "test_git_activity.py": 29.0,
    "test_caller_worktree_validation.py": 29.0,
    "test_route_policy.py": 28.0,
    "test_boards.py": 23.0,
    "test_proposal_history.py": 22.0,
    "test_start_job.py": 22.0,
    "test_robustness.py": 21.0,
    "test_coordination.py": 20.0,
    "test_api.py": 18.0,
    "test_registration_directory.py": 17.0,
    "test_golden_responses.py": 16.0,
    "test_operations.py": 16.0,
}


def file_weight(path: Path) -> float:
    return KNOWN_WEIGHTS.get(path.name, max(1.0, path.stat().st_size / 2000.0))


def partition_tests(files: list[Path], workers: int) -> list[list[Path]]:
    """Longest-processing-time-first bin packing across `workers` non-empty shards."""
    count = max(1, min(workers, len(files)))
    buckets: list[list[Path]] = [[] for _ in range(count)]
    loads = [0.0] * count
    for path in sorted(files, key=lambda p: (-file_weight(p), p.name)):
        index = min(range(count), key=lambda i: (loads[i], len(buckets[i]), i))
        buckets[index].append(path)
        loads[index] += file_weight(path)
    return [sorted(bucket, key=lambda p: p.name) for bucket in buckets if bucket]


def parse_shard(spec: str) -> tuple[int, int]:
    """Parse 'K/N' (1-based shard index and total shard count)."""
    parts = spec.split("/")
    if len(parts) != 2 or not parts[0].isdigit() or not parts[1].isdigit():
        raise argparse.ArgumentTypeError("Shard must be formatted as K/N (for example 1/4)")
    index, total = int(parts[0]), int(parts[1])
    if total < 1 or index < 1 or index > total:
        raise argparse.ArgumentTypeError(f"Shard {index}/{total} is out of range")
    return index, total


def _run_shard(
    index: int,
    files: list[Path],
    extra_args: list[str],
    timeout_s: float,
    *,
    stream: bool = False,
) -> tuple[int, float, int, str, str]:
    basetemp = Path(tempfile.mkdtemp(prefix=f"worklog-pytest-shard-{index}-"))
    env = os.environ.copy()
    env.setdefault("WORKLOG_TEST_TIMEOUT_S", str(timeout_s))
    cmd = [
        sys.executable,
        "-m",
        "pytest",
        "-q",
        f"--basetemp={basetemp}",
        *extra_args,
        *[str(f.relative_to(ROOT)) for f in files],
    ]
    start = time.perf_counter()
    try:
        if stream:
            proc = subprocess.run(cmd, cwd=ROOT, env=env)
            elapsed = time.perf_counter() - start
            return index, elapsed, proc.returncode, "", ""
        proc = subprocess.run(cmd, cwd=ROOT, env=env, capture_output=True, text=True)
        elapsed = time.perf_counter() - start
        return index, elapsed, proc.returncode, proc.stdout, proc.stderr
    finally:
        shutil.rmtree(basetemp, ignore_errors=True)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run backend pytest in parallel file shards.")
    parser.add_argument("--workers", type=int, default=min(4, max(1, os.cpu_count() or 2)))
    parser.add_argument("--shard", type=parse_shard, default=None, help="Run a single K/N shard (for CI matrix jobs).")
    parser.add_argument("--test-timeout", type=float, default=90.0)
    args, extra = parser.parse_known_args(argv)

    files = sorted(TESTS_DIR.glob("test_*.py"))
    if not files:
        print("No backend test files found.", file=sys.stderr)
        return 1

    if args.shard is not None:
        shard_index, shard_total = args.shard
        shards = partition_tests(files, shard_total)
        if shard_index > len(shards):
            print(f"Shard {shard_index}/{shard_total} has no test files.", flush=True)
            return 0
        chosen = shards[shard_index - 1]
        print(
            f"Running backend shard {shard_index}/{shard_total} "
            f"({len(chosen)}/{len(files)} test files, per-test timeout {args.test_timeout:g}s)...",
            flush=True,
        )
        _, elapsed, rc, _, _ = _run_shard(shard_index, chosen, extra, args.test_timeout, stream=True)
        print(f"Shard {shard_index}/{shard_total} finished with rc={rc} in {elapsed:.1f}s", flush=True)
        return rc

    shards = partition_tests(files, args.workers)
    print(f"Running {len(files)} backend test files across {len(shards)} shards (per-test timeout {args.test_timeout:g}s)...", flush=True)

    wall_start = time.perf_counter()
    failures: list[tuple[int, int, str, str]] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=len(shards)) as pool:
        futures = [
            pool.submit(_run_shard, idx, shard, extra, args.test_timeout)
            for idx, shard in enumerate(shards, 1)
        ]
        for fut in concurrent.futures.as_completed(futures):
            idx, elapsed, rc, out, err = fut.result()
            summary = next((line.strip() for line in reversed(out.splitlines()) if line.strip()), "")
            status = "PASS" if rc == 0 else f"FAIL (rc={rc})"
            print(f"  shard {idx}/{len(shards)}: {status} in {elapsed:.1f}s — {summary}", flush=True)
            if rc != 0:
                failures.append((idx, rc, out, err))

    wall = time.perf_counter() - wall_start
    print(f"Total backend suite wall time: {wall:.1f}s", flush=True)
    if failures:
        for idx, rc, out, err in sorted(failures):
            print(f"\n=== Shard {idx} failed (rc={rc}) ===", file=sys.stderr)
            if out:
                print(out, file=sys.stderr)
            if err:
                print(err, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
