"""Schema v44 adds empty roadmap todo tables without changing existing records."""

import sqlite3
from contextlib import closing

import pytest
import sealed
from test_repo_execution_schema import V46_DROPPED_TABLES, to_v43
from test_sealed_schemas import contents
from worklog.common import AppError
from worklog.db import Database
from worklog.migrations import SCHEMA_VERSION
from worklog.recovery import validate_database

TODO_TABLES = {"roadmap_todo_lists", "roadmap_todo_items"}
LATER_TABLES = {"boards_states", "discussion_approvals", "reminders", "roadmap_risks", "diagrams", "diagram_versions", "diagram_refs", "repository_sections"}


def test_v43_upgrade_adds_empty_todo_tables_and_preserves_existing_records(tmp_path):
    db_path = tmp_path / "upgrade-v43.sqlite3"
    sealed.build(db_path, 43)
    stamp = "2026-12-02T12:00:00+00:00"
    with closing(sqlite3.connect(db_path)) as conn:
        conn.execute(
            "INSERT INTO roadmaps(id,title,overview,revision,archived,created_at,updated_at,parent_id) "
            "VALUES(?,?,?,?,?,?,?,?)",
            ("roadmap-a", "Plan A", "Overview A", 3, 0, stamp, stamp, None),
        )
        conn.execute(
            "INSERT INTO notes(id,owner_type,owner_id,title,text,archived,revision,created_at,updated_at,kind) "
            "VALUES(?,?,?,?,?,?,?,?,?,?)",
            ("note-a", "roadmap", "roadmap-a", "Context", "Keep this note", 0, 2, stamp, stamp, "context"),
        )
        conn.commit()

    before_version, before_shape, before = contents(db_path)
    assert (before_version, before_shape) == (43, sealed.shape(43))
    validate_database(db_path)

    Database(db_path).initialize()

    after_version, after_shape, after = contents(db_path)
    assert (after_version, after_shape) == (SCHEMA_VERSION, sealed.current())
    assert set(after) - set(before) == TODO_TABLES | LATER_TABLES
    assert all(after[table] == [] for table in TODO_TABLES | LATER_TABLES)
    expected = {
        table: ([(*row, 0) for row in rows] if table == "roadmaps" else rows)
        for table, rows in before.items()
        if table not in V46_DROPPED_TABLES
    }
    assert {table: rows for table, rows in after.items() if table not in TODO_TABLES | LATER_TABLES} == expected
    with closing(sqlite3.connect(db_path)) as conn:
        assert conn.execute("PRAGMA foreign_key_check").fetchall() == []
    validate_database(db_path)


def test_v44_required_todo_tables_are_checked_at_startup_and_recovery(tmp_path):
    db_path = tmp_path / "incomplete-v44.sqlite3"
    Database(db_path).initialize()
    with closing(sqlite3.connect(db_path)) as conn:
        conn.execute("DROP TABLE roadmap_todo_items")
        conn.commit()

    with pytest.raises(AppError, match="Database schema is incomplete"):
        Database(db_path).initialize()
    with pytest.raises(ValueError, match="roadmap_todo_items"):
        validate_database(db_path)


def test_v44_fixture_projection_refuses_to_drop_todo_data(tmp_path):
    db_path = tmp_path / "fixture-v44.sqlite3"
    Database(db_path).initialize()
    stamp = "2026-12-02T12:00:00+00:00"
    with closing(sqlite3.connect(db_path)) as conn:
        conn.execute(
            "INSERT INTO roadmaps(id,title,overview,revision,archived,created_at,updated_at,parent_id) "
            "VALUES(?,?,?,?,?,?,?,?)",
            ("roadmap-a", "Plan A", "", 1, 0, stamp, stamp, None),
        )
        conn.execute(
            "INSERT INTO roadmap_todo_lists(id,roadmap_id,title,position,created_at,updated_at) "
            "VALUES(?,?,?,?,?,?)",
            ("list-a", "roadmap-a", "Checklist", 0, stamp, stamp),
        )
        conn.execute(
            "INSERT INTO roadmap_todo_items(id,todo_list_id,text,position,created_at,updated_at) "
            "VALUES(?,?,?,?,?,?)",
            ("item-a", "list-a", "Keep me", 0, stamp, stamp),
        )
        conn.commit()

    with pytest.raises(ValueError, match="roadmap_todo_lists"):
        to_v43(db_path)
    with closing(sqlite3.connect(db_path)) as conn:
        assert conn.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION
        assert conn.execute("SELECT id FROM roadmap_todo_lists").fetchall() == [("list-a",)]
        assert conn.execute("SELECT id FROM roadmap_todo_items").fetchall() == [("item-a",)]
