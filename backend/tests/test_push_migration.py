"""The v36 push, v37 dependency, and v38 lease schemas preserve pre-existing records."""

from __future__ import annotations

import sqlite3
from contextlib import closing

import sealed
from test_sealed_schemas import contents
from worklog.db import Database
from worklog.migrations import SCHEMA_VERSION

V36_TABLES = ("push_enrollments", "push_subscriptions", "push_deliveries")
V37_TABLES = ("dependencies",)


def test_v35_and_populated_v36_upgrades_preserve_existing_records(tmp_path):
    path = tmp_path / "v35.sqlite3"
    sealed.build(path, 35)
    with closing(sqlite3.connect(path)) as conn:
        conn.execute(
            "INSERT INTO work_items(id,title,backlog_order,created_at,updated_at) "
            "VALUES ('item','Existing work',0,'2026-01-01','2026-01-01')"
        )
        conn.execute(
            "INSERT INTO credentials(id,label,token_hash,created_at) VALUES ('credential','Agent','hash','2026-01-01')"
        )
        conn.execute(
            "INSERT INTO communication_agents(id,label,created_at,avatar) "
            "VALUES ('agent','Agent','2026-01-01','red-visor-antenna')"
        )
        conn.execute(
            "INSERT INTO communication_credentials(credential_id,agent_id,registered_by_label,chat_id,directory) "
            "VALUES ('credential','agent','Agent','chat-1','C:/work')"
        )
        conn.execute(
            "INSERT INTO agent_chats(id,owner_type,owner_id,chat_id,title,created_date,"
            "created_at,updated_at,provider,model,repos) "
            "VALUES ('chat-record','item','item','chat-1','Existing chat',"
            "'2026-01-01','2026-01-01','2026-01-01','codex','model','[]')"
        )
        conn.execute(
            "INSERT INTO agent_runs(id,agent_id,credential_id,client_run_key,display_name,"
            "provider,external_chat_id,created_at,updated_at) "
            "VALUES ('run','agent','credential','run-key','Existing run','codex','chat-1','2026-01-01','2026-01-01')"
        )
        conn.execute(
            "INSERT INTO events(id,entity_id,kind,actor_id,actor_label,actor_kind,"
            "created_at,local_date,before_json,after_json) "
            "VALUES ('event','item','work_item.created','agent','Agent','agent','2026-01-01','2026-01-01','{}','{}')"
        )
        conn.execute(
            "INSERT INTO discussions(id,title,created_at,updated_at) "
            "VALUES ('discussion','Existing discussion','2026-01-01','2026-01-01')"
        )
        conn.execute(
            "INSERT INTO discussion_messages(id,discussion_id,text,author_id,author_label,author_kind,created_at) "
            "VALUES ('message','discussion','Existing message','agent','Agent','agent','2026-01-01')"
        )
        conn.commit()

    before_version, before_shape, before_rows = contents(path)
    assert before_version == 35
    assert before_shape == sealed.shape(35)

    Database(path).initialize()

    after_version, after_shape, after_rows = contents(path)
    assert after_version == SCHEMA_VERSION
    assert after_shape == sealed.current()
    from test_repo_execution_schema import V46_DROPPED_TABLES

    for table, rows in before_rows.items():
        if table in V46_DROPPED_TABLES:
            assert rows == []
        elif table == "discussion_messages":
            assert [row[:-2] for row in after_rows[table]] == rows
            assert [row[-2:] for row in after_rows[table]] == [(None, 0)] * len(rows)  # unlinked (v36), not automatic (v50)
        elif table == "roadmaps":
            assert [row[:-1] for row in after_rows[table]] == rows
        else:
            assert after_rows[table] == rows, table
    for table in (*V36_TABLES, *V37_TABLES):
        assert after_rows[table] == []
    for table in ("deliverables", "deliverable_steps", "deliverable_acceptances", "step_blockers", "note_tags",
                  "roadmap_todo_lists", "roadmap_todo_items", "boards_states", "discussion_approvals", "reminders", "roadmap_risks", "diagrams", "diagram_versions", "diagram_refs", "repository_sections"):
        assert after_rows[table] == []

    # Populate records introduced in T-26's v36, then project the empty v38 fields and v37 table
    # away. The normal startup upgrade must preserve v36 records byte-for-byte.
    stamp = "2026-11-26T00:00:00+00:00"
    with closing(sqlite3.connect(path)) as conn:
        conn.execute(
            "INSERT INTO discussion_messages(id,discussion_id,text,author_id,author_label,author_kind,created_at,reply_to_message_id) "
            "VALUES('reply','discussion','Reply','agent','Agent','agent',?,'message')", (stamp,)
        )
        conn.execute(
            "INSERT INTO push_enrollments(id,credential_id,provider,chat_id,created_at,updated_at) "
            "VALUES('enrollment','credential','codex','chat-1',?,?)", (stamp, stamp)
        )
        conn.execute(
            "INSERT INTO push_subscriptions(id,enrollment_id,subject_type,subject_id,created_at,updated_at) "
            "VALUES('watch','enrollment','run','run',?,?)", (stamp, stamp)
        )
        conn.execute(
            "INSERT INTO push_deliveries(id,enrollment_id,source_event_id,kind,subject_type,subject_id,discussion_id,message_id,state,created_at,updated_at) "
            "VALUES('delivery','enrollment','event','discussion.ask','discussion','discussion','discussion','message','pending',?,?)",
            (stamp, stamp),
        )
        assert conn.execute("SELECT count(*) FROM dependencies").fetchone()[0] == 0
        conn.commit()

    from test_repo_execution_schema import to_v36

    to_v36(path)
    v36_version, v36_shape, v36_rows = contents(path)
    assert v36_version == 36
    assert v36_shape == sealed.shape(36)
    Database(path).initialize()
    upgraded_version, upgraded_shape, upgraded_rows = contents(path)
    assert upgraded_version == SCHEMA_VERSION
    assert upgraded_shape == sealed.current()
    for table, rows in v36_rows.items():
        if table in V46_DROPPED_TABLES:
            assert rows == []
        elif table == "discussion_messages":  # v50 adds the automatic flag, 0 for these
            assert upgraded_rows[table] == [(*row, 0) for row in rows]
        elif table == "roadmaps":  # v51 adds sibling position
            assert [row[:-1] for row in upgraded_rows[table]] == rows
        else:
            assert upgraded_rows[table] == rows, table
    assert upgraded_rows["dependencies"] == []
    for table in ("deliverables", "deliverable_steps", "deliverable_acceptances", "step_blockers", "note_tags",
                  "roadmap_todo_lists", "roadmap_todo_items", "boards_states", "discussion_approvals", "reminders", "roadmap_risks", "diagrams", "diagram_versions", "diagram_refs", "repository_sections"):
        assert upgraded_rows[table] == []
