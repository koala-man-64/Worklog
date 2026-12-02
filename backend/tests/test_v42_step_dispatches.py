"""Schema v42 step-targeted background session dispatches, doctor checks, and lease safeguards."""

from __future__ import annotations

import sqlite3
from contextlib import closing
from datetime import UTC, datetime, timedelta

import pytest
import sealed
from test_repo_execution_schema import to_v41
from test_sealed_schemas import contents
from worklog.db import Database
from worklog.doctor import doctor_database
from worklog.leases import LeaseService
from worklog.migrations import SCHEMA_VERSION, invalidate_restored_presence
from worklog.recovery import validate_database


def _seed_v41_item_dispatch(conn: sqlite3.Connection, stamp: str) -> None:
    conn.execute(
        "INSERT INTO work_items(id,title,description,status,backlog_order,archived,revision,created_at,updated_at) "
        "VALUES(?,?,?,?,?,?,?,?,?)",
        ("item-1", "Ship fix", "", "open", 0, 0, 1, stamp, stamp),
    )
    conn.execute(
        "INSERT INTO repositories(id,name,url,description,archived,revision,created_at,updated_at,remote_identity) "
        "VALUES(?,?,?,?,?,?,?,?,?)",
        ("repo-1", "app", "https://example.com/app.git", "", 0, 1, stamp, stamp, "example.com/app"),
    )
    conn.execute(
        "INSERT INTO repository_leases("
        "id,repository_id,slot_index,worktree_path,branch,mode,state,provider,chat_id,"
        "queue_seq,requested_at,last_heartbeat_at,revision) "
        "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
        ("lease-1", "repo-1", 1, "/tmp/wt1", "fix-branch", "shared", "active", "codex", "chat-ext-1",
         1, stamp, stamp, 1),
    )
    conn.execute(
        "INSERT INTO dispatch_queue("
        "id,item_id,repository_id,lease_id,provider,requested_branch,prompt,status,"
        "session_id,chat_record_id,model,message,process_token,revision,created_at,updated_at) "
        "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        ("dq-1", "item-1", "repo-1", "lease-1", "codex", "fix-branch", "Fix the bug", "ready",
         "chat-ext-1", None, "gpt-5.6", "Prepared.", "tok-1", 2, stamp, stamp),
    )


def test_v41_upgrade_preserves_item_dispatches_and_sets_v42_defaults(tmp_path):
    db_path = tmp_path / "upgrade-v41.sqlite3"
    sealed.build(db_path, 41)
    stamp = "2026-11-28T10:00:00+00:00"
    with closing(sqlite3.connect(db_path)) as conn:
        _seed_v41_item_dispatch(conn, stamp)
        conn.commit()

    before_version, before_shape, _ = contents(db_path)
    assert (before_version, before_shape) == (41, sealed.shape(41))
    validate_database(db_path)

    Database(db_path).initialize()

    after_version, after_shape, _ = contents(db_path)
    assert (after_version, after_shape) == (SCHEMA_VERSION, sealed.current())
    with closing(sqlite3.connect(db_path)) as conn:
        conn.row_factory = sqlite3.Row
        row = conn.execute("SELECT * FROM dispatch_queue WHERE id='dq-1'").fetchone()
        assert row is not None
        assert row["item_id"] == "item-1"
        assert row["step_id"] is None
        assert row["launch_mode"] == "prepare"
        assert row["permission_mode"] == ""
        assert row["agent_id"] is None
        assert row["background_handle"] == ""
        assert row["status"] == "ready"
        assert row["revision"] == 2
        assert conn.execute("PRAGMA foreign_key_check").fetchall() == []
    validate_database(db_path)


def test_v42_dispatch_queue_xor_constraint_and_running_stopped_statuses(tmp_path):
    db_path = tmp_path / "v42-constraints.sqlite3"
    Database(db_path).initialize()
    stamp = "2026-11-28T10:00:00+00:00"
    with closing(sqlite3.connect(db_path)) as conn:
        conn.execute("PRAGMA foreign_keys=ON")
        conn.execute(
            "INSERT INTO work_items(id,title,description,status,backlog_order,archived,revision,created_at,updated_at) "
            "VALUES('item-1','Item','','open',0,0,1,?,?)",
            (stamp, stamp),
        )
        conn.execute(
            "INSERT INTO roadmaps(id,title,overview,revision,archived,created_at,updated_at) "
            "VALUES('rm-1','Roadmap','',1,0,?,?)",
            (stamp, stamp),
        )
        conn.execute(
            "INSERT INTO steps(id,roadmap_id,title,description,parent_id,position,status,revision,retired,outcome,work_class) "
            "VALUES('step-1','rm-1','Step 1','',NULL,0,'open',1,0,'','standard')"
        )
        conn.execute(
            "INSERT INTO repositories(id,name,url,description,archived,revision,created_at,updated_at,remote_identity) "
            "VALUES('repo-1','app','https://example.com/app.git','',0,1,?,?,'example.com/app')",
            (stamp, stamp),
        )
        for idx in (1, 2, 3):
            conn.execute(
                "INSERT INTO repository_leases(id,repository_id,branch,mode,state,queue_seq,requested_at,last_heartbeat_at,revision) "
                "VALUES(?,'repo-1','','shared','queued',?,?,?,1)",
                (f"lease-{idx}", idx, stamp, stamp),
            )
        # Neither item_id nor step_id -> rejected.
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                "INSERT INTO dispatch_queue(id,item_id,step_id,repository_id,lease_id,provider,prompt,status,created_at,updated_at) "
                "VALUES('dq-bad-0',NULL,NULL,'repo-1','lease-1','codex','p','queued',?,?)",
                (stamp, stamp),
            )
        # Both item_id and step_id -> rejected.
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                "INSERT INTO dispatch_queue(id,item_id,step_id,repository_id,lease_id,provider,prompt,status,created_at,updated_at) "
                "VALUES('dq-bad-2','item-1','step-1','repo-1','lease-1','codex','p','queued',?,?)",
                (stamp, stamp),
            )
        # Step-targeted running dispatch -> accepted.
        conn.execute(
            "INSERT INTO dispatch_queue(id,item_id,step_id,repository_id,lease_id,provider,launch_mode,permission_mode,"
            "prompt,status,background_handle,created_at,updated_at) "
            "VALUES('dq-step',NULL,'step-1','repo-1','lease-1','claude','background','acceptEdits','Do step','running','proc:123',?,?)",
            (stamp, stamp),
        )
        conn.commit()

    # to_v41 must refuse while v42 fields are populated.
    with pytest.raises(ValueError, match="step/background dispatch fields must be unused"):
        to_v41(db_path)

    # invalidate_restored_presence marks 'running' dispatches as 'stopped'.
    with closing(sqlite3.connect(db_path)) as conn:
        invalidate_restored_presence(conn, stamp)
        conn.commit()
        status = conn.execute("SELECT status FROM dispatch_queue WHERE id='dq-step'").fetchone()[0]
        assert status == "stopped"


def test_doctor_flags_step_dispatch_without_chat_steps_link(tmp_path):
    db_path = tmp_path / "doctor-step-dq.sqlite3"
    Database(db_path).initialize()
    stamp = "2026-11-28T10:00:00+00:00"
    with closing(sqlite3.connect(db_path)) as conn:
        conn.execute("PRAGMA foreign_keys=ON")
        conn.execute(
            "INSERT INTO roadmaps(id,title,overview,revision,archived,created_at,updated_at) "
            "VALUES('rm-1','Roadmap','',1,0,?,?)",
            (stamp, stamp),
        )
        conn.execute(
            "INSERT INTO steps(id,roadmap_id,title,description,parent_id,position,status,revision,retired,outcome,work_class) "
            "VALUES('step-1','rm-1','Step 1','',NULL,0,'open',1,0,'','standard')"
        )
        conn.execute(
            "INSERT INTO repositories(id,name,url,description,archived,revision,created_at,updated_at,remote_identity) "
            "VALUES('repo-1','app','https://example.com/app.git','',0,1,?,?,'example.com/app')",
            (stamp, stamp),
        )
        conn.execute(
            "INSERT INTO agent_chats(id,owner_type,owner_id,chat_id,title,created_date,created_at,updated_at,provider) "
            "VALUES('chat-rec-1','roadmap','rm-1','ext-1','Step session','2026-11-28',?,?,'codex')",
            (stamp, stamp),
        )
        conn.execute(
            "INSERT INTO repository_leases(id,repository_id,branch,mode,state,queue_seq,requested_at,last_heartbeat_at,revision) "
            "VALUES('lease-1','repo-1','','shared','active',1,?,?,1)",
            (stamp, stamp),
        )
        conn.execute(
            "INSERT INTO dispatch_queue(id,item_id,step_id,repository_id,lease_id,provider,launch_mode,prompt,status,session_id,chat_record_id,created_at,updated_at) "
            "VALUES('dq-step',NULL,'step-1','repo-1','lease-1','codex','background','Do step','running','ext-1','chat-rec-1',?,?)",
            (stamp, stamp),
        )
        conn.commit()

    report = doctor_database(db_path)
    assert not report["ok"]
    assert any("chat_steps" in item["problem"] for item in report["checks"]["leases"]["examples"])

    with closing(sqlite3.connect(db_path)) as conn:
        conn.execute("INSERT INTO chat_steps(chat_id,step_id,created_at) VALUES('chat-rec-1','step-1',?)", (stamp,))
        conn.commit()

    report_after = doctor_database(db_path)
    assert report_after["ok"]


class _StubTranscripts:
    def __init__(self, state: str = "working") -> None:
        self.state = state

    def summary(self, chat_id: str) -> dict[str, object]:
        return {"found": True, "state": self.state, "chatId": chat_id}

    def archived(self, chat_id: str) -> bool:
        return False


def test_lease_sweep_extends_working_background_dispatch_and_honors_stopped_grace(tmp_path):
    db_path = tmp_path / "lease-bg.sqlite3"
    db = Database(db_path)
    db.initialize()
    now_dt = datetime.now(UTC)
    old_stamp = (now_dt - timedelta(minutes=70)).isoformat()
    expired_at = (now_dt - timedelta(minutes=5)).isoformat()
    recent_stopped = (now_dt - timedelta(seconds=60)).isoformat()

    with db.transaction() as c:
        c.execute(
            "INSERT INTO roadmaps(id,title,overview,revision,archived,created_at,updated_at) "
            "VALUES('rm-1','Roadmap','',1,0,?,?)",
            (old_stamp, old_stamp),
        )
        c.execute(
            "INSERT INTO steps(id,roadmap_id,title,description,parent_id,position,status,revision,retired,outcome,work_class) "
            "VALUES('step-1','rm-1','Step 1','',NULL,0,'doing',1,0,'','standard')"
        )
        c.execute(
            "INSERT INTO repositories(id,name,url,description,archived,revision,created_at,updated_at,remote_identity) "
            "VALUES('repo-1','app','https://example.com/app.git','',0,1,?,?,'example.com/app')",
            (old_stamp, old_stamp),
        )
        # Lease 1: running background dispatch, past TTL, but transcript reports working -> auto-renewed!
        c.execute(
            "INSERT INTO repository_leases("
            "id,repository_id,slot_index,worktree_path,branch,mode,state,provider,chat_id,"
            "queue_seq,requested_at,acquired_at,last_heartbeat_at,expires_at,revision) "
            "VALUES('lease-run','repo-1',1,'','step-run','shared','active','codex','ext-run',1,?,?,?,?,1)",
            (old_stamp, old_stamp, old_stamp, expired_at),
        )
        c.execute(
            "INSERT INTO dispatch_queue(id,item_id,step_id,repository_id,lease_id,provider,launch_mode,prompt,status,session_id,created_at,updated_at) "
            "VALUES('dq-run',NULL,'step-1','repo-1','lease-run','codex','background','Do step','running','ext-run',?,?)",
            (old_stamp, old_stamp),
        )
        # Lease 2: stopped background dispatch within 5-minute grace window, dead claude session -> protected!
        c.execute(
            "INSERT INTO repository_leases("
            "id,repository_id,slot_index,worktree_path,branch,mode,state,provider,chat_id,"
            "queue_seq,requested_at,acquired_at,last_heartbeat_at,expires_at,revision) "
            "VALUES('lease-stop','repo-1',2,'','step-stop','shared','active','claude','ext-stop',2,?,?,?,?,1)",
            (old_stamp, old_stamp, old_stamp, (now_dt + timedelta(minutes=30)).isoformat()),
        )
        c.execute(
            "INSERT INTO dispatch_queue(id,item_id,step_id,repository_id,lease_id,provider,launch_mode,prompt,status,session_id,created_at,updated_at) "
            "VALUES('dq-stop',NULL,'step-1','repo-1','lease-stop','claude','background','Do step','stopped','ext-stop',?,?)",
            (old_stamp, recent_stopped),
        )

    mgr = LeaseService(db, _StubTranscripts("working"))  # type: ignore[arg-type]
    mgr._dead_claude_sessions = lambda: {"ext-stop"}  # type: ignore[method-assign]
    counts = mgr.sweep()
    assert counts["expired"] == 0

    with db.connect() as c:
        run_row = c.execute("SELECT state,expires_at FROM repository_leases WHERE id='lease-run'").fetchone()
        stop_row = c.execute("SELECT state FROM repository_leases WHERE id='lease-stop'").fetchone()
        assert run_row["state"] == "active"
        assert datetime.fromisoformat(run_row["expires_at"]) > now_dt
        assert stop_row["state"] == "active"

    # Once stopped_at is older than 5 minutes, dead claude session is reclaimed normally.
    stale_stopped = (now_dt - timedelta(minutes=10)).isoformat()
    with db.transaction() as c:
        c.execute("UPDATE dispatch_queue SET updated_at=? WHERE id='dq-stop'", (stale_stopped,))
    counts2 = mgr.sweep()
    assert counts2["expired"] == 1
    with db.connect() as c:
        assert c.execute("SELECT state,release_reason FROM repository_leases WHERE id='lease-stop'").fetchone()[:2] == (
            "expired",
            "session_dead",
        )
