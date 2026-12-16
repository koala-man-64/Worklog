"""The v44 upgrade keeps existing file records and bytes when resources start taking files."""

import hashlib
import sqlite3
from contextlib import closing

import sealed
from test_repo_execution_schema import V46_DROPPED_TABLES
from test_sealed_schemas import contents
from worklog.db import Database
from worklog.migrations import SCHEMA_VERSION


def test_v44_upgrade_preserves_attachment_data_and_rowids(tmp_path):
    path = tmp_path / "worklog.sqlite3"
    sealed.build(path, 44)
    stamp = "2026-12-02T12:00:00+00:00"
    data = b"\x00file contents\xff"
    with closing(sqlite3.connect(path)) as conn:
        conn.execute("INSERT INTO work_items(id,title,backlog_order,created_at,updated_at) VALUES(?,?,?,?,?)",
                     ("old-item", "Old item", 1, stamp, stamp))
        conn.execute("INSERT INTO attachments(rowid,id,owner_type,owner_id,name,mime,size,sha256,content,archived,revision,created_at) "
                     "VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                     (27, "old-file", "item", "old-item", "original.bin", "application/octet-stream", len(data),
                      hashlib.sha256(data).hexdigest(), data, 1, 3, stamp))
        conn.commit()

    _, _, old_rows = contents(path)
    Database(path).initialize()

    version, shape, rows = contents(path)
    assert (version, shape) == (SCHEMA_VERSION, sealed.current())
    assert rows.pop("boards_states") == []
    assert rows.pop("discussion_approvals") == []
    assert rows.pop("reminders") == []
    assert rows.pop("roadmap_risks") == []
    for table in ("diagrams", "diagram_versions", "diagram_refs", "repository_sections"):
        assert rows.pop(table) == []
    assert rows == {t: r for t, r in old_rows.items() if t not in V46_DROPPED_TABLES}
    with closing(sqlite3.connect(path)) as conn:
        assert conn.execute("SELECT rowid FROM attachments").fetchall() == [(27,)]
