"""Reminders survive a direct v26 upgrade and return empty when upgrading from v51."""

import io
import json
import sqlite3
import uuid
import zipfile
from contextlib import closing

import sealed
from test_chat_label_links import call, session
from test_ownership_reachability import before_v33
from test_sealed_schemas import contents
from worklog import migrations, recovery
from worklog.db import Database
from worklog.doctor import doctor_database

# From version 27 to version 26, with Worklog stopped and after a manual backup: the table and its
# indexes as version 26 had them. docs/UPGRADING.md gave this way back while version 27 was the
# latest; older upgrade tests now build their databases with it.
WAY_BACK = """\
CREATE TABLE reminders(id TEXT PRIMARY KEY,title TEXT NOT NULL,due_date TEXT NOT NULL,due_time TEXT,state TEXT NOT NULL DEFAULT 'open' CHECK(state IN('open','done')),target_type TEXT CHECK(target_type IN('item','ticket','roadmap','person','repository','chat')),target_id TEXT,author_id TEXT NOT NULL,author_label TEXT NOT NULL,author_kind TEXT NOT NULL CHECK(author_kind IN('agent','human')),archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),created_at TEXT NOT NULL,updated_at TEXT NOT NULL,done_at TEXT,notes TEXT NOT NULL DEFAULT '',CHECK((target_type IS NULL)=(target_id IS NULL)));
CREATE INDEX reminders_due ON reminders(archived,state,due_date,due_time);
CREATE INDEX reminders_target ON reminders(target_type,target_id);
PRAGMA user_version=26;
"""
STAMP = "2026-11-01T00:00:00+00:00"


def to_v26(path):
    """Take a current database back to v26 the documented way: to version 27 first."""
    from test_release_removal import to_v27

    to_v27(path)
    with closing(sqlite3.connect(path)) as conn:
        conn.executescript(WAY_BACK)


def worked(data):
    """A current database with a work item, and the item's ID."""
    client = session(data)
    try:
        item = call(client, "POST", "/work-items", {"title": "Ship the release"})
    finally:
        client.__exit__(None, None, None)
    return data / "worklog.sqlite3", item["id"]


def remind(conn, title, notes, *, target=(None, None), archived=0):
    """A reminder as v26 kept it, with the search row and key its service wrote: the notes as the
    row's text, and the reminder as its own owner."""
    identity = str(uuid.uuid4())
    conn.execute("INSERT INTO reminders(id,title,due_date,due_time,target_type,target_id,author_id,author_label,"
                 "author_kind,archived,created_at,updated_at,notes) VALUES(?,?,'2026-11-06','14:25',?,?,'local-user',"
                 "'You','human',?,?,?,?)", (identity, title, *target, archived, STAMP, STAMP, notes))
    doc = conn.execute("INSERT INTO search_index(entity_id,type,title,body,owner_id,archived) VALUES(?,'reminder',?,?,?,?)",
                       (identity, title, notes, identity, archived)).lastrowid
    conn.execute("INSERT INTO search_keys(entity_id,doc,type,owner_id) VALUES(?,?,'reminder',?)", (identity, doc, identity))


def found(path, words):
    with closing(sqlite3.connect(path)) as conn:
        return conn.execute("SELECT count(*) FROM search_index WHERE search_index MATCH ?", (words,)).fetchone()[0]


def test_the_upgrade_keeps_every_legacy_reminder_and_its_search_row(tmp_path):
    database, item = worked(tmp_path / "data")
    to_v26(database)
    # Reminders as v26 kept them, one naming the work item and one archived, and the history one
    # wrote, which stays.
    with closing(sqlite3.connect(database)) as conn:
        remind(conn, "Renew the certificate", "Before Friday", target=("item", item))
        remind(conn, "Call the vendor", "About the invoice", archived=1)
        conn.execute("INSERT INTO events(id,entity_id,kind,actor_id,actor_label,actor_kind,created_at,local_date,"
                     "before_json,after_json) VALUES('reminder-event','r','reminder.create','human','You','human',?,"
                     "'2026-11-01','null',?)", (STAMP, json.dumps({"id": "r", "title": "Renew the certificate"})))
        conn.commit()
    recovery.validate_database(database)
    assert (found(database, "certificate"), found(database, "vendor"), found(database, "release")) == (1, 1, 1)
    _, _, before = contents(database)
    Database(database).initialize()
    version, signature, after = contents(database)
    after = before_v33(after)  # v33 added tables after these
    assert (version, signature) == (migrations.SCHEMA_VERSION, sealed.current())
    assert len(after["reminders"]) == 2
    assert after["search_index"] == before["search_index"]
    assert after["search_keys"] == before["search_keys"]
    assert (found(database, "certificate"), found(database, "vendor"), found(database, "release")) == (1, 1, 1)
    # Released migrations v28 through v30 still remove the empty release, tie and chat message tables.
    dropped = {"releases", "release_contents", "release_checks", "agent_links", "chat_messages", "chat_message_deliveries", "chat_confirmations"}
    assert [before[table] for table in sorted(dropped)] == [[]] * 7
    kept = [table for table in before if table not in dropped and not table.startswith("search_")]
    assert set(after) == set(before) - dropped
    assert {table: after[table] for table in kept} == {table: before[table] for table in kept}
    assert [row[2] for row in after["events"] if row[0] == "reminder-event"] == ["reminder.create"]
    assert doctor_database(database)["ok"] is True
    assert "records/reminders.json" in zipfile.ZipFile(io.BytesIO(recovery.export_database(database))).namelist()
    snapshot, = (tmp_path / "data" / "backups").glob("worklog-pre-migration-*.sqlite3")
    with closing(sqlite3.connect(snapshot)) as conn:
        assert conn.execute("PRAGMA user_version").fetchone()[0] == 26
        assert conn.execute("SELECT count(*) FROM reminders").fetchone()[0] == 2


def test_the_way_back_gives_v26s_exact_shape_and_upgrades_again(tmp_path):
    database, _ = worked(tmp_path / "data")
    to_v26(database)
    recovery.validate_database(database)
    with closing(sqlite3.connect(database)) as conn:
        assert conn.execute("PRAGMA user_version").fetchone()[0] == 26
        assert recovery._schema_signature(conn) == sealed.shape(26)
    Database(database).initialize()
    with closing(sqlite3.connect(database)) as conn:
        assert conn.execute("PRAGMA user_version").fetchone()[0] == migrations.SCHEMA_VERSION
        assert recovery._schema_signature(conn) == sealed.current()


def test_the_upgrade_from_v51_starts_with_an_empty_table(tmp_path):
    from test_repo_execution_schema import to_v51

    database, _ = worked(tmp_path / "data")
    to_v51(database)
    recovery.validate_database(database)
    _, _, before = contents(database)
    Database(database).initialize()
    version, signature, after = contents(database)
    assert (version, signature) == (migrations.SCHEMA_VERSION, sealed.current())
    assert after.pop("reminders") == []
    assert after.pop("roadmap_risks") == []
    for table in ("diagrams", "diagram_versions", "diagram_refs", "repository_sections"):
        assert after.pop(table) == []
    assert after == before
    recovery.validate_database(database)
