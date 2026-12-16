"""Azure Boards owns the delivery status of linked work items (schema v46).

`worklog boards sync` reads each linked Boards item and makes the work item done exactly when
Boards closed it. These tests reach no network: the Azure reader takes a stand-in.
"""

import json
import sqlite3
import threading
from contextlib import closing
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest
import sealed
from test_sealed_schemas import contents
from test_step_update import client, ok, read, write
from worklog import boards, boards_azure, cli
from worklog.db import Database
from worklog.migrations import SCHEMA_VERSION
from worklog.recovery import validate_database

__all__ = ["client"]

LINK = "https://dev.azure.com/acme/Delivery/_workitems/edit/{}"
ORGANIZATION = "https://dev.azure.com/acme"
SECRET = "azure-token-that-must-never-print"


def item(c, title, boards_id=None, status="open"):
    created = ok(write(c, "POST", "/work-items", {"title": title, **({"adoUrl": LINK.format(boards_id)} if boards_id else {})}))
    if status != "open":
        created = ok(write(c, "PATCH", f"/work-items/{created['id']}", {"revision": created["revision"], "status": status}))
    return created


CATEGORY = {"New": "Proposed", "Active": "InProgress", "Resolved": "Resolved", "Closed": "Completed", "Removed": "Removed"}


def state(record, boards_id, name, **more):
    return {"itemId": record["id"], "boardsId": boards_id, "state": name, "category": CATEGORY[name],
            "workItemType": "User Story", "changedAt": "2026-12-01T10:00:00Z", **more}


def mirror(path):
    with closing(sqlite3.connect(path)) as conn:
        return conn.execute("SELECT item_id,boards_id,state,closed FROM boards_states ORDER BY boards_id").fetchall()


# --- The link -------------------------------------------------------------------------------------

@pytest.mark.parametrize(("url", "expected"), [
    ("https://dev.azure.com/acme/Delivery/_workitems/edit/4051", (ORGANIZATION, 4051)),
    ("https://dev.azure.com/acme/Delivery/_workitems/edit/4051/", (ORGANIZATION, 4051)),
    ("https://dev.azure.com/acme/Delivery/_workitems/edit/4051?view=full#comments", (ORGANIZATION, 4051)),
    ("https://dev.azure.com/acme/_workitems/edit/7", (ORGANIZATION, 7)),
    ("  https://DEV.azure.com/acme/Delivery%20Team/_workitems/edit/9 ", (ORGANIZATION, 9)),
    ("https://acme.visualstudio.com/Delivery/_workitems/edit/12", ("https://acme.visualstudio.com", 12)),
])
def test_a_boards_link_names_its_organization_and_item(url, expected):
    link = boards.parse_link(url)
    assert link is not None and (link.organization, link.boards_id) == expected


@pytest.mark.parametrize("url", [
    None, "", "not a url",
    "http://dev.azure.com/acme/Delivery/_workitems/edit/4051",            # the token never goes over plain HTTP
    "https://dev.azure.com.evil.example/acme/Delivery/_workitems/edit/1",  # nor to any other host
    "https://evil.example/dev.azure.com/acme/_workitems/edit/1",
    "https://user:secret@dev.azure.com/acme/Delivery/_workitems/edit/1",
    "https://dev.azure.com:8443/acme/Delivery/_workitems/edit/1",
    "https://dev.azure.com/ac me/Delivery/_workitems/edit/1",
    "https://dev.azure.com/acme/Delivery/_workitems/edit/0",
    "https://dev.azure.com/acme/Delivery/_workitems/edit/99999999999",
    "https://dev.azure.com/acme/Delivery/_workitems/edit/12x",
    "https://dev.azure.com/acme/Delivery/_git/repo/pullrequest/51",
    "https://dev.azure.com/acme/Delivery/_boards/board/t/Team/Stories",
    "https://a.b.visualstudio.com/Delivery/_workitems/edit/1",
    "https://github.com/acme/repo/issues/4",
])
def test_any_other_address_is_no_boards_link(url):
    assert boards.parse_link(url) is None


@pytest.mark.parametrize(("status", "category", "wanted"), [
    ("open", "Completed", "done"), ("doing", "Completed", "done"), ("blocked", "Completed", "done"),
    ("waiting", "Removed", "done"), ("done", "Completed", "done"),
    ("done", "InProgress", "doing"), ("done", "Resolved", "doing"), ("done", "Proposed", "open"),
    ("open", "InProgress", "open"), ("waiting", "InProgress", "waiting"), ("blocked", "Proposed", "blocked"),
    ("doing", "Resolved", "doing"),
])
def test_done_follows_boards_and_every_other_status_stays_worklogs(status, category, wanted):
    assert boards.wanted_status(status, category) == wanted


@pytest.mark.parametrize(("address", "allowed"), [
    ("https://dev.azure.com/acme", True), ("https://acme.visualstudio.com", True),
    ("https://dev.azure.com/acme/Delivery", False), ("http://dev.azure.com/acme", False),
    ("https://dev.azure.com.evil.example/acme", False), ("https://a.b.visualstudio.com", False),
    ("https://evil.example", False), ("http://127.0.0.1:8080", False), ("", False),
])
def test_only_an_organization_address_may_take_a_token(address, allowed):
    assert boards.is_organization(address) is allowed


# --- The upgrade and its rollback -----------------------------------------------------------------

def test_v45_upgrade_adds_an_empty_boards_table_and_changes_no_record(tmp_path):
    path = tmp_path / "worklog.sqlite3"
    sealed.build(path, 45)
    stamp = "2026-12-02T12:00:00+00:00"
    with closing(sqlite3.connect(path)) as conn:
        conn.execute("INSERT INTO work_items(id,title,status,ado_url,backlog_order,created_at,updated_at) VALUES(?,?,?,?,?,?,?)",
                     ("old-item", "Old item", "doing", LINK.format(4051), 1, stamp, stamp))
        conn.commit()
    before_version, before_shape, before = contents(path)
    assert (before_version, before_shape) == (45, sealed.shape(45))

    Database(path).initialize()

    version, shape, after = contents(path)
    assert (version, shape) == (SCHEMA_VERSION, sealed.current())
    assert after.pop("boards_states") == []
    assert after.pop("discussion_approvals") == []
    assert after.pop("reminders") == []
    assert after.pop("roadmap_risks") == []
    for table in ("diagrams", "diagram_versions", "diagram_refs", "repository_sections"):
        assert after.pop(table) == []
    from test_repo_execution_schema import V47_DROPPED_TABLES
    assert after == {t: r for t, r in before.items() if t not in V47_DROPPED_TABLES}
    with closing(sqlite3.connect(path)) as conn:
        assert conn.execute("PRAGMA foreign_key_check").fetchall() == []
    validate_database(path)


def test_the_documented_rollback_returns_a_v46_database_to_the_sealed_v45_shape(tmp_path):
    # docs/UPGRADING.md: drop the one table v46 added and set the version back. No other record
    # depends on it, so the result is a database the v45 release opens.
    path = tmp_path / "worklog.sqlite3"
    sealed.build(path, 46)
    with closing(sqlite3.connect(path)) as conn:
        conn.execute("DROP TABLE boards_states")
        conn.execute("PRAGMA user_version=45")
        conn.commit()
    version, shape, _ = contents(path)
    assert (version, shape) == (45, sealed.shape(45))
    validate_database(path, require_current=False)


# --- Applying what the sync read ------------------------------------------------------------------

def test_sync_records_each_state_and_makes_done_follow_boards(client):
    closed = item(client, "Closed in Boards", 101, "doing")
    reopened = item(client, "Reopened in Boards", 102, "done")
    fresh = item(client, "New in Boards", 103, "done")
    agreeing = item(client, "Active in both", 104, "waiting")
    unlinked = item(client, "No link", None, "open")

    result = boards.apply_states(Database(client.db_path), [
        state(closed, 101, "Closed"), state(reopened, 102, "Active"), state(fresh, 103, "New"), state(agreeing, 104, "Active"),
    ], fetched_at="2026-12-02T18:00:00+00:00")

    assert result["recorded"] == 4 and result["skipped"] == [] and result["dryRun"] is False
    assert [(change["boardsId"], change["from"], change["to"]) for change in result["changed"]] == [
        (101, "doing", "done"), (102, "done", "doing"), (103, "done", "open")]
    assert mirror(client.db_path) == [(closed["id"], 101, "Closed", 1), (reopened["id"], 102, "Active", 0),
                                      (fresh["id"], 103, "New", 0), (agreeing["id"], 104, "Active", 0)]

    after = ok(read(client, f"/work-items/{closed['id']}"))
    assert after["status"] == "done" and after["revision"] == closed["revision"] + 1
    assert after["boards"] == {"id": 101, "state": "Closed", "workItemType": "User Story", "closed": True,
                               "changedAt": "2026-12-01T10:00:00Z", "fetchedAt": "2026-12-02T18:00:00+00:00"}
    assert ok(read(client, f"/work-items/{reopened['id']}"))["status"] == "doing"
    assert ok(read(client, f"/work-items/{fresh['id']}"))["status"] == "open"
    # A status Boards has no word for is left alone, and so is the item's revision.
    same = ok(read(client, f"/work-items/{agreeing['id']}"))
    assert (same["status"], same["revision"], same["boards"]["state"]) == ("waiting", agreeing["revision"], "Active")
    assert ok(read(client, f"/work-items/{unlinked['id']}"))["boards"] is None
    # The history says Boards made the change, not the person.
    latest = ok(read(client, f"/history?entityId={closed['id']}"))["items"][0]
    assert (latest["kind"], latest["actorLabel"]) == ("item.update", "Azure Boards")


def test_a_second_sync_with_the_same_states_changes_nothing_more(client):
    record = item(client, "Closed in Boards", 101, "doing")
    db = Database(client.db_path)
    boards.apply_states(db, [state(record, 101, "Closed")])
    revision = ok(read(client, f"/work-items/{record['id']}"))["revision"]

    again = boards.apply_states(db, [state(record, 101, "Closed")], fetched_at="2099-01-01T00:00:00+00:00")

    assert again["changed"] == [] and again["recorded"] == 1
    after = ok(read(client, f"/work-items/{record['id']}"))
    assert (after["revision"], after["boards"]["fetchedAt"]) == (revision, "2099-01-01T00:00:00+00:00")


def test_a_manual_done_is_put_back_while_boards_keeps_the_item_open(client):
    record = item(client, "Still active in Boards", 101, "doing")
    db = Database(client.db_path)
    boards.apply_states(db, [state(record, 101, "Active")])
    current = ok(read(client, f"/work-items/{record['id']}"))
    ok(write(client, "PATCH", f"/work-items/{record['id']}", {"revision": current["revision"], "status": "done"}))

    result = boards.apply_states(db, [state(record, 101, "Active")])

    assert [(change["from"], change["to"]) for change in result["changed"]] == [("done", "doing")]
    assert ok(read(client, f"/work-items/{record['id']}"))["status"] == "doing"


def test_a_dry_run_reports_the_change_and_writes_nothing(client):
    record = item(client, "Closed in Boards", 101, "doing")

    result = boards.apply_states(Database(client.db_path), [state(record, 101, "Closed")], dry_run=True)

    assert result["dryRun"] is True and [(change["from"], change["to"]) for change in result["changed"]] == [("doing", "done")]
    assert mirror(client.db_path) == []
    after = ok(read(client, f"/work-items/{record['id']}"))
    assert (after["status"], after["revision"], after["boards"]) == ("doing", record["revision"], None)


def test_sync_skips_an_item_that_is_archived_or_links_elsewhere_now(client):
    archived = item(client, "Archived since", 101, "doing")
    ok(write(client, "POST", f"/work-items/{archived['id']}/archive", {"revision": archived["revision"]}))
    relinked = item(client, "Links to 999 now", 999, "doing")

    result = boards.apply_states(Database(client.db_path), [
        state(archived, 101, "Closed"), state(relinked, 102, "Closed"), state({"id": "no-such-item"}, 103, "Closed")])

    assert result["recorded"] == 0 and result["changed"] == []
    assert sorted(skip["boardsId"] for skip in result["skipped"]) == [101, 102, 103]
    assert mirror(client.db_path) == []
    assert ok(read(client, f"/work-items/{relinked['id']}"))["status"] == "doing"


@pytest.mark.parametrize("bad", [
    {"state": ""}, {"state": "   "}, {"state": None}, {"state": "x" * 201}, {"boardsId": 0}, {"boardsId": True},
    {"boardsId": "101"}, {"itemId": ""}, {"workItemType": 7}, {"category": None}, {"category": "Closed"},
])
def test_one_unusable_state_stops_the_whole_sync(client, bad):
    good = item(client, "Closed in Boards", 101, "doing")
    other = item(client, "Other", 102, "doing")

    with pytest.raises(ValueError):
        boards.apply_states(Database(client.db_path), [state(good, 101, "Closed"), {**state(other, 102, "Closed"), **bad}])

    assert mirror(client.db_path) == []
    assert ok(read(client, f"/work-items/{good['id']}"))["status"] == "doing"


def test_a_custom_state_is_read_by_its_category_and_never_by_its_name(client):
    accepted = item(client, "Accepted in a custom process", 101, "done")
    cancelled = item(client, "Cancelled in a custom process", 102, "doing")
    triage = item(client, "In a state named Done that is not final", 103, "done")

    result = boards.apply_states(Database(client.db_path), [
        {**state(accepted, 101, "Closed"), "state": "Accepted", "category": "Completed"},
        {**state(cancelled, 102, "Closed"), "state": "Cancelled", "category": "Removed"},
        {**state(triage, 103, "Closed"), "state": "Done", "category": "InProgress"},
    ])

    assert [(change["boardsState"], change["from"], change["to"]) for change in result["changed"]] == [
        ("Cancelled", "doing", "done"), ("Done", "done", "doing")]
    assert ok(read(client, f"/work-items/{accepted['id']}"))["status"] == "done"
    assert mirror(client.db_path) == [(accepted["id"], 101, "Accepted", 1), (cancelled["id"], 102, "Cancelled", 1),
                                      (triage["id"], 103, "Done", 0)]


def test_one_work_item_that_cannot_change_never_holds_back_the_others(client, monkeypatch):
    first = item(client, "First", 101, "doing")
    broken = item(client, "Cannot be changed", 102, "doing")
    last = item(client, "Last", 103, "doing")
    real = boards.Items.apply

    def apply(self, c, actor, action, p):
        if p["id"] == broken["id"]:
            # After a write of its own, so only the savepoint can undo it.
            c.execute("UPDATE work_items SET title='half-written' WHERE id=?", (p["id"],))
            raise boards.AppError(422, "validation", "Title is too long")
        return real(self, c, actor, action, p)

    monkeypatch.setattr(boards.Items, "apply", apply)

    result = boards.apply_states(Database(client.db_path), [
        state(first, 101, "Closed"), state(broken, 102, "Closed"), state(last, 103, "Closed")])

    assert result["recorded"] == 2 and [change["boardsId"] for change in result["changed"]] == [101, 103]
    assert result["failed"] == [{"itemId": broken["id"], "title": "Cannot be changed", "boardsId": 102, "reason": "Title is too long"}]
    # The failed item is exactly as it was: no state recorded, no half-written change.
    assert mirror(client.db_path) == [(first["id"], 101, "Closed", 1), (last["id"], 103, "Closed", 1)]
    untouched = ok(read(client, f"/work-items/{broken['id']}"))
    assert (untouched["title"], untouched["status"], untouched["revision"], untouched["boards"]) == (
        "Cannot be changed", "doing", broken["revision"], None)
    assert ok(read(client, f"/work-items/{last['id']}"))["status"] == "done"


def test_a_sync_that_read_azure_earlier_never_overwrites_a_later_one(client):
    record = item(client, "Closed while a slow sync ran", 101, "doing")
    db = Database(client.db_path)
    boards.apply_states(db, [state(record, 101, "Closed")], fetched_at="2026-12-02T18:05:00+00:00")

    stale = boards.apply_states(db, [state(record, 101, "Active")], fetched_at="2026-12-02T18:00:00+00:00")

    assert stale["recorded"] == 0 and stale["changed"] == [] and "later" in stale["skipped"][0]["reason"]
    after = ok(read(client, f"/work-items/{record['id']}"))
    assert (after["status"], after["boards"]["state"], after["boards"]["fetchedAt"]) == ("done", "Closed", "2026-12-02T18:05:00+00:00")


def test_a_busy_database_fails_the_sync_and_writes_nothing(client):
    record = item(client, "Closed in Boards", 101, "doing")
    db = Database(client.db_path)
    with closing(sqlite3.connect(client.db_path)) as holder:
        holder.execute("BEGIN IMMEDIATE")
        with pytest.raises(boards.AppError) as raised:
            boards.apply_states(db, [state(record, 101, "Closed")])
        holder.rollback()
    assert raised.value.code == "database_busy"
    assert mirror(client.db_path) == [] and ok(read(client, f"/work-items/{record['id']}"))["status"] == "doing"


def test_two_states_for_one_work_item_are_refused(client):
    record = item(client, "Closed in Boards", 101, "doing")
    with pytest.raises(ValueError, match="more than one"):
        boards.apply_states(Database(client.db_path), [state(record, 101, "Closed"), state(record, 101, "Active")])
    assert mirror(client.db_path) == []


def test_changing_or_clearing_the_link_forgets_the_state_read_for_the_old_one(client):
    relinked = item(client, "Relinked", 101, "doing")
    cleared = item(client, "Cleared", 102, "doing")
    retitled = item(client, "Retitled", 103, "doing")
    boards.apply_states(Database(client.db_path), [
        state(relinked, 101, "Active"), state(cleared, 102, "Active"), state(retitled, 103, "Active")])

    ok(write(client, "PATCH", f"/work-items/{relinked['id']}", {"revision": relinked["revision"], "adoUrl": LINK.format(555)}))
    ok(write(client, "PATCH", f"/work-items/{cleared['id']}", {"revision": cleared["revision"], "adoUrl": None}))
    ok(write(client, "PATCH", f"/work-items/{retitled['id']}", {"revision": retitled["revision"], "title": "Renamed"}))

    assert ok(read(client, f"/work-items/{relinked['id']}"))["boards"] is None
    assert ok(read(client, f"/work-items/{cleared['id']}"))["boards"] is None
    assert ok(read(client, f"/work-items/{retitled['id']}"))["boards"]["state"] == "Active"


def test_targets_are_the_unarchived_items_whose_link_names_a_boards_item(client):
    linked = item(client, "Linked", 101)
    item(client, "No link")
    elsewhere = ok(write(client, "POST", "/work-items", {"title": "Wiki", "adoUrl": "https://dev.azure.com/acme/Delivery/_wiki/wikis/Home"}))
    archived = item(client, "Archived", 102)
    ok(write(client, "POST", f"/work-items/{archived['id']}/archive", {"revision": archived["revision"]}))

    assert elsewhere["adoUrl"]
    assert boards.targets(Database(client.db_path)) == [
        {"itemId": linked["id"], "title": "Linked", "status": "open", "organization": ORGANIZATION, "boardsId": 101}]


# --- Reading Azure --------------------------------------------------------------------------------

STATES = {"value": [{"name": "New", "category": "Proposed"}, {"name": "Active", "category": "InProgress"},
                    {"name": "Accepted", "category": "Completed"}]}


def work_item(identity, name="Active", kind="Task", project="Delivery Team"):
    return {"id": identity, "fields": {"System.State": name, "System.WorkItemType": kind, "System.TeamProject": project,
                                       "System.ChangedDate": "2026-12-01T00:00:00Z"}}


def test_fetch_asks_in_batches_reads_each_types_categories_once_and_leaves_out_what_azure_omits():
    calls = []

    def send(url, token, body):
        calls.append((url, token, body))
        if body is None:
            return STATES
        return {"count": len(body["ids"]), "value": [
            None if identity == 3 else work_item(identity, "Accepted" if identity == 5 else "Active",
                                                 "User Story" if identity % 2 else "Task")
            for identity in body["ids"]]}

    found = boards_azure.fetch_states(ORGANIZATION, [*range(1, 252), 5, 5], SECRET, send=send)

    posts = [(url, body) for url, _, body in calls if body is not None]
    gets = sorted(url for url, _, body in calls if body is None)
    assert [len(body["ids"]) for _, body in posts] == [200, 51]
    assert all(url == ORGANIZATION + "/_apis/wit/workitemsbatch?api-version=7.1" for url, _ in posts)
    assert all(token == SECRET for _, token, _ in calls)
    assert posts[0][1]["errorPolicy"] == "Omit" and "System.State" in posts[0][1]["fields"]
    # One read of the states per project and type, with both names escaped into the path.
    assert gets == [ORGANIZATION + "/Delivery%20Team/_apis/wit/workitemtypes/Task/states?api-version=7.1",
                    ORGANIZATION + "/Delivery%20Team/_apis/wit/workitemtypes/User%20Story/states?api-version=7.1"]
    assert sorted(found) == [identity for identity in range(1, 252) if identity != 3]
    assert found[4] == {"state": "Active", "category": "InProgress", "workItemType": "Task", "changedAt": "2026-12-01T00:00:00Z"}
    assert found[5] == {"state": "Accepted", "category": "Completed", "workItemType": "User Story",
                        "changedAt": "2026-12-01T00:00:00Z"}


@pytest.mark.parametrize("answer", [
    None, [], {}, {"value": "none"}, {"value": [{"id": 1}]}, {"value": [{"id": 1, "fields": {}}]},
    {"value": [work_item(1, " ")]}, {"value": [work_item(2)]}, {"value": [{**work_item(1), "id": True}]}, {"value": ["Active"]},
    {"value": [work_item(1, kind="")]}, {"value": [work_item(1, project=None)]},
])
def test_an_unexpected_work_item_answer_is_an_error_and_never_an_empty_result(answer):
    with pytest.raises(RuntimeError):
        boards_azure.fetch_states(ORGANIZATION, [1], SECRET, send=lambda url, token, body: STATES if body is None else answer)


@pytest.mark.parametrize("states", [
    None, {}, {"value": []}, {"value": [{"name": "Active"}]}, {"value": [{"name": "Active", "category": "Started"}]},
    {"value": [{"name": "New", "category": "Proposed"}]},  # the item's own state is not among its type's
])
def test_a_state_whose_category_azure_does_not_give_is_an_error_and_never_a_guess(states):
    with pytest.raises(RuntimeError):
        boards_azure.fetch_states(ORGANIZATION, [1], SECRET,
                                  send=lambda url, token, body: states if body is None else {"value": [work_item(1)]})


@pytest.mark.parametrize("address", ["http://127.0.0.1:8080", "https://evil.example/acme", "https://dev.azure.com/acme/x"])
def test_fetch_sends_no_token_to_anything_but_an_organization_address(address):
    with pytest.raises(RuntimeError, match="no token was sent"):
        boards_azure.fetch_states(address, [1], SECRET, send=lambda *_: pytest.fail("A request was sent"))


class _Done:
    def __init__(self, returncode, stdout):
        self.returncode, self.stdout, self.stderr = returncode, stdout, "az: secret detail"


@pytest.mark.parametrize(("returncode", "stdout"), [(1, ""), (0, ""), (0, "  \n"), (0, "two tokens"), (1, "token")])
def test_no_usable_azure_sign_in_is_an_error_that_says_what_to_do(monkeypatch, returncode, stdout):
    monkeypatch.setattr(boards_azure.shutil, "which", lambda _: "C:/Program Files/az/az.cmd")
    monkeypatch.setattr(boards_azure.subprocess, "run", lambda *_, **__: _Done(returncode, stdout))
    with pytest.raises(RuntimeError, match="az login") as raised:
        boards_azure.azure_cli_token()
    assert "secret detail" not in str(raised.value)


def test_the_azure_cli_token_is_read_from_a_fixed_command(monkeypatch):
    ran = []

    def run(command, **options):
        ran.append((command, options))
        return _Done(0, SECRET + "\n")

    monkeypatch.setattr(boards_azure.shutil, "which", lambda _: "C:/Program Files/az/az.cmd")
    monkeypatch.setattr(boards_azure.subprocess, "run", run)

    assert boards_azure.azure_cli_token() == SECRET
    command, options = ran[0]
    assert command[1:] == ["account", "get-access-token", "--resource", boards_azure.AZURE_DEVOPS_RESOURCE,
                           "--query", "accessToken", "--output", "tsv"]
    assert "shell" not in options and options["timeout"] == 120


def test_a_missing_or_stalled_azure_cli_is_an_error(monkeypatch):
    monkeypatch.setattr(boards_azure.shutil, "which", lambda _: None)
    with pytest.raises(RuntimeError, match="not installed"):
        boards_azure.azure_cli_token()

    def stall(*_, **__):
        raise boards_azure.subprocess.TimeoutExpired("az", 120)

    monkeypatch.setattr(boards_azure.shutil, "which", lambda _: "C:/Program Files/az/az.cmd")
    monkeypatch.setattr(boards_azure.subprocess, "run", stall)
    with pytest.raises(RuntimeError, match="TimeoutExpired"):
        boards_azure.azure_cli_token()


def test_an_az_in_the_current_directory_is_never_run(monkeypatch, tmp_path):
    planted = tmp_path / "az.cmd"
    planted.write_text("@echo planted", encoding="ascii")
    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(boards_azure.shutil, "which", lambda _: str(planted))
    monkeypatch.setattr(boards_azure.subprocess, "run", lambda *_, **__: pytest.fail("The planted az was run"))
    with pytest.raises(RuntimeError, match="current directory"):
        boards_azure.azure_cli_token()


class _Handler(BaseHTTPRequestHandler):
    def do_POST(self):  # noqa: N802 - the name http.server calls
        self.rfile.read(int(self.headers.get("Content-Length", 0)))
        self.server.seen.append(self.headers.get("Authorization"))
        if self.path == "/redirect":
            self.send_response(302)
            self.send_header("Location", f"http://127.0.0.1:{self.server.server_port}/json")
            self.end_headers()
        elif self.path == "/signin":
            self.send_response(203)
            self.send_header("Content-Type", "text/html")
            self.end_headers()
            self.wfile.write(b"<html>Sign in</html>")
        elif self.path == "/cut":
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", "500")
            self.end_headers()
            self.wfile.write(b'{"value"')
        elif self.path == "/denied":
            self.send_response(401)
            self.end_headers()
        else:
            body = json.dumps({"value": []}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    def do_GET(self):  # noqa: N802 - the name http.server calls
        self.do_POST()

    def log_message(self, *_):
        pass


@pytest.fixture
def azure():
    server = HTTPServer(("127.0.0.1", 0), _Handler)
    server.seen = []
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield server, f"http://127.0.0.1:{server.server_port}"
    finally:
        server.shutdown()
        server.server_close()
        thread.join()


def test_the_token_goes_to_one_request_and_never_follows_a_redirect(azure):
    server, base = azure
    assert boards_azure.send_json(base + "/json", SECRET, {"ids": [1]}) == {"value": []}
    with pytest.raises(RuntimeError, match="HTTP 302"):
        boards_azure.send_json(base + "/redirect", SECRET, {"ids": [1]})
    assert boards_azure.send_json(base + "/json", SECRET) == {"value": []}
    # One request each: the redirect's target never saw the token.
    assert server.seen == ["Bearer " + SECRET] * 3


@pytest.mark.parametrize(("path", "message"), [("/signin", "HTTP 203"), ("/denied", "HTTP 401"), ("/cut", "unreadable answer")])
def test_a_refused_token_is_an_error_that_names_no_secret(azure, path, message):
    _, base = azure
    with pytest.raises(RuntimeError, match=message) as raised:
        boards_azure.send_json(base + path, SECRET, {"ids": [1]})
    assert SECRET not in str(raised.value)


def test_an_unreachable_azure_is_an_error():
    with pytest.raises(RuntimeError, match="could not be reached"):
        boards_azure.send_json("http://127.0.0.1:9/json", SECRET, {"ids": [1]})


# --- The command ----------------------------------------------------------------------------------

@pytest.fixture
def signed_in(monkeypatch):
    monkeypatch.setattr(boards_azure, "azure_cli_token", lambda: SECRET)


def sync(client, capsys, *more):
    code = cli.main(["--data-dir", str(client.db_path.parent), "boards", "sync", *more])
    captured = capsys.readouterr()
    assert SECRET not in captured.out + captured.err
    return code, captured


def test_boards_sync_reads_azure_and_applies_it(client, capsys, signed_in, monkeypatch):
    closed = item(client, "Closed in Boards", 101, "doing")
    missing = item(client, "Deleted in Boards", 102, "doing")
    asked = []

    def fetch(organization, ids, token):
        asked.append((organization, sorted(ids), token))
        return {101: {"state": "Closed", "category": "Completed", "workItemType": "Bug", "changedAt": "2026-12-01T00:00:00Z"}}

    monkeypatch.setattr(boards_azure, "fetch_states", fetch)

    code, captured = sync(client, capsys)

    assert code == 0 and asked == [(ORGANIZATION, [101, 102], SECRET)]
    result = json.loads(captured.out)
    assert (result["linked"], result["recorded"], result["dryRun"]) == (2, 1, False)
    assert [(change["itemId"], change["to"]) for change in result["changed"]] == [(closed["id"], "done")]
    # An item Azure did not return is reported and left exactly as it was.
    assert [(gone["itemId"], gone["boardsId"]) for gone in result["notFound"]] == [(missing["id"], 102)]
    assert ok(read(client, f"/work-items/{closed['id']}"))["status"] == "done"
    after = ok(read(client, f"/work-items/{missing['id']}"))
    assert (after["status"], after["boards"]) == ("doing", None)


def test_boards_sync_dry_run_writes_nothing(client, capsys, signed_in, monkeypatch):
    record = item(client, "Closed in Boards", 101, "doing")
    monkeypatch.setattr(boards_azure, "fetch_states", lambda *_: {101: {"state": "Closed", "category": "Completed", "workItemType": "", "changedAt": ""}})

    code, captured = sync(client, capsys, "--dry-run")

    assert code == 0 and json.loads(captured.out)["dryRun"] is True
    assert ok(read(client, f"/work-items/{record['id']}"))["status"] == "doing" and mirror(client.db_path) == []


def test_boards_sync_changes_nothing_when_azure_cannot_be_read(client, capsys, signed_in, monkeypatch):
    record = item(client, "Closed in Boards", 101, "doing")

    def fail(*_):
        raise RuntimeError(f"Azure DevOps answered HTTP 500 for {SECRET}")

    monkeypatch.setattr(boards_azure, "fetch_states", fail)

    code, captured = sync(client, capsys)

    assert code == 1 and captured.out == "" and "HTTP 500" in captured.err and "[redacted]" in captured.err
    assert ok(read(client, f"/work-items/{record['id']}"))["status"] == "doing" and mirror(client.db_path) == []


def test_boards_sync_without_a_sign_in_fails_before_reading_anything(client, capsys, monkeypatch):
    item(client, "Linked", 101)

    def no_token():
        raise RuntimeError("The Azure CLI has no usable sign-in for Azure DevOps; run `az login` and try again")

    monkeypatch.setattr(boards_azure, "azure_cli_token", no_token)
    monkeypatch.setattr(boards_azure, "fetch_states", lambda *_: pytest.fail("Azure was read without a token"))

    code, captured = sync(client, capsys)

    assert code == 1 and "az login" in captured.err


def test_boards_sync_with_no_linked_item_asks_azure_for_nothing(client, capsys, monkeypatch):
    item(client, "No link")
    monkeypatch.setattr(boards_azure, "azure_cli_token", lambda: pytest.fail("A token was requested with nothing to read"))

    code, captured = sync(client, capsys)

    assert code == 0 and json.loads(captured.out) | {"fetchedAt": ""} == {
        "linked": 0, "dryRun": False, "fetchedAt": "", "recorded": 0, "changed": [], "skipped": [], "failed": [],
        "notFound": []}


def test_boards_sync_reports_a_work_item_it_could_not_change_and_fails(client, capsys, signed_in, monkeypatch):
    fine = item(client, "Fine", 101, "doing")
    broken = item(client, "Cannot be changed", 102, "doing")
    closed = {"state": "Closed", "category": "Completed", "workItemType": "Bug", "changedAt": ""}
    monkeypatch.setattr(boards_azure, "fetch_states", lambda *_: {101: closed, 102: closed})
    real = boards.Items.apply

    def apply(self, c, actor, action, p):
        if p["id"] == broken["id"]:
            raise boards.AppError(422, "validation", "Title is too long")
        return real(self, c, actor, action, p)

    monkeypatch.setattr(boards.Items, "apply", apply)

    code, captured = sync(client, capsys)

    result = json.loads(captured.out)
    assert code == 1 and [(failure["itemId"], failure["reason"]) for failure in result["failed"]] == [(broken["id"], "Title is too long")]
    assert ok(read(client, f"/work-items/{fine['id']}"))["status"] == "done"


@pytest.mark.parametrize("marker", [".restore-in-progress.json", ".compact-abc123.sqlite3", ".compact-abc123.sqlite3-journal"])
def test_boards_sync_refuses_while_a_restore_or_compaction_holds_the_data(client, capsys, monkeypatch, marker):
    record = item(client, "Closed in Boards", 101, "doing")
    (client.db_path.parent / marker).write_text("{}", encoding="ascii")
    monkeypatch.setattr(boards_azure, "azure_cli_token", lambda: pytest.fail("Azure was read during a restore or compaction"))

    code, captured = sync(client, capsys)

    assert code == 1 and "changed nothing" in captured.err
    (client.db_path.parent / marker).unlink()
    assert ok(read(client, f"/work-items/{record['id']}"))["status"] == "doing"


def test_boards_sync_stamps_when_azure_was_read_not_when_it_was_written(client, capsys, signed_in, monkeypatch):
    record = item(client, "Closed in Boards", 101, "doing")
    stamps = []

    def fetch(*_):
        stamps.append(boards.now())
        return {101: {"state": "Closed", "category": "Completed", "workItemType": "Bug", "changedAt": ""}}

    monkeypatch.setattr(boards_azure, "fetch_states", fetch)

    code, captured = sync(client, capsys)

    assert code == 0 and json.loads(captured.out)["fetchedAt"] <= stamps[0]
    assert ok(read(client, f"/work-items/{record['id']}"))["boards"]["fetchedAt"] <= stamps[0]


def test_boards_sync_never_upgrades_an_older_database(tmp_path, capsys):
    path = tmp_path / "worklog.sqlite3"
    sealed.build(path, 45)

    code = cli.main(["--data-dir", str(tmp_path), "boards", "sync"])

    assert code == 1 and "schema 45" in capsys.readouterr().err
    version, shape, _ = contents(path)
    assert (version, shape) == (45, sealed.shape(45))
