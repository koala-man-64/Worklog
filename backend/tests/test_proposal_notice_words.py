"""A notice to a proposal's agent opens in words, with links, and is marked as Worklog's own (UI
roadmap step 2.2); the person's plan edit says which waiting proposals it left stale (step 2.1)."""

import re
import sqlite3
from contextlib import closing

from test_proposal_notices import client as client  # a fixture
from test_proposal_notices import ok, plan, progress, submit, write
from test_repo_execution_schema import to_v49
from worklog import migrations
from worklog.db import Database
from worklog.proposals import _changed_targets

UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")


def notice(c, prefix="Plan changed"):
    """The one notice thread whose title starts with `prefix`, and its opening message."""
    [thread] = [t for t in ok(c.get("/api/v1/discussions?limit=50"))["items"] if t["title"].startswith(prefix)]
    return thread, ok(c.get(f"/api/v1/discussions/{thread['id']}"))["messages"][0]


def shown(markdown):
    """Markdown as the page shows it: each link's text, without its address or escapes."""
    linked = re.sub(r"\[((?:\\.|[^\]\\])*)\]\([^)]*\)", r"\1", markdown)
    return re.sub(r"\\(.)", r"\1", linked)


def test_a_step_edit_names_the_proposals_it_left_stale(client):
    _, ids, agent = plan(client)
    first = submit(client, agent, "Start step 0", [progress(ids[0])])
    second = submit(client, agent, "Finish step 0", [progress(ids[0], "done")])
    saved = ok(write(client, "PATCH", f"/steps/{ids[0]}", {"revision": 1, "title": "Step zero"}))
    assert saved["staleProposals"] == [{"id": first["id"], "title": "Start step 0"},
                                       {"id": second["id"], "title": "Finish step 0"}]
    # Both were told already, so the next edit, which leaves them as stale as they were, names none.
    other = ok(write(client, "PATCH", f"/steps/{ids[1]}/progress", {"revision": 1, "status": "doing"}))
    assert other["staleProposals"] == []


def test_a_notice_opens_in_words_and_is_marked_as_worklogs(client):
    roadmap, ids, agent = plan(client)
    proposal = submit(client, agent, "Start step 0", [progress(ids[0])])
    ok(write(client, "PATCH", f"/steps/{ids[0]}/progress", {"revision": 1, "status": "blocked"}))
    thread, message = notice(client)
    assert thread["automatic"] is True and message["automatic"] is True
    # The person's write posted it, so the person stays its author.
    assert (message["authorId"], message["authorKind"]) == ("local-user", "human")
    first, details = message["text"].split("\n\n")
    assert first == (f"[Step 0](#roadmaps/{roadmap['id']}/{ids[0]}) changed after [Start step 0](#review/{proposal['id']}) "
                     "was written. Reload the plan, reopen or supersede the proposal, and resubmit.")
    assert not UUID.search(shown(first))
    # What the agent needs to act closes it.
    assert details == (f"Details: proposal `{proposal['id']}`; change 1 (progress.set on step `{ids[0]}`): "
                       "expected revision 1, current revision 2.")


def test_a_return_opens_in_words_too(client):
    _, ids, agent = plan(client)
    proposal = submit(client, agent, "Start step 0", [progress(ids[0])])
    ok(write(client, "POST", f"/proposals/{proposal['id']}/reopen", {"revision": proposal["revision"]}))
    thread, message = notice(client, "Proposal returned to draft")
    assert thread["automatic"] is True and message["automatic"] is True
    first, details = message["text"].split("\n\n")
    assert first == (f"[Start step 0](#review/{proposal['id']}) was returned to draft for re-review. "
                     "Reload the current plan, update the draft, and resubmit.")
    assert details == f"Details: proposal `{proposal['id']}`."


def test_titles_written_elsewhere_open_no_link_of_their_own(client):
    _, ids, agent = plan(client)
    proposal = submit(client, agent, "[Settings](#settings) *now*\nfor `real`", [progress(ids[0])])
    ok(write(client, "PATCH", f"/steps/{ids[0]}/progress", {"revision": 1, "status": "blocked"}))
    _, message = notice(client)
    assert f"[\\[Settings\\]\\(#settings\\) \\*now\\* for \\`real\\`](#review/{proposal['id']})" in message["text"]
    assert shown(message["text"].split("\n\n")[0]).startswith("Step 0 changed after [Settings](#settings) *now* for `real` was")


def test_a_notice_names_up_to_three_records_and_counts_the_rest():
    def stale(n):
        return {"targetType": "step", "targetId": f"s{n}", "targetTitle": f"Step {n}", "roadmapId": "r"}

    assert _changed_targets([stale(1), stale(1)]) == "[Step 1](#roadmaps/r/s1)"
    assert _changed_targets([stale(1), stale(2)]) == "[Step 1](#roadmaps/r/s1) and [Step 2](#roadmaps/r/s2)"
    assert _changed_targets([stale(n) for n in (1, 2, 3)]) == (
        "[Step 1](#roadmaps/r/s1), [Step 2](#roadmaps/r/s2) and [Step 3](#roadmaps/r/s3)")
    assert _changed_targets([stale(n) for n in range(1, 6)]).endswith("[Step 3](#roadmaps/r/s3) and 2 other records")
    assert _changed_targets([{"targetType": "roadmap", "targetId": "r", "targetTitle": "Plan", "roadmapId": "r"},
                             {"targetType": "deliverable", "targetId": "d", "targetTitle": "Docs", "roadmapId": "r"}]) == (
        "[Plan](#roadmaps/r) and [Docs](#roadmaps/r)")


def test_the_person_cannot_mark_a_message_automatic(client):
    mine = ok(write(client, "POST", "/discussions", {"title": "Mine", "text": "Hello"}))
    assert mine["discussion"]["automatic"] is False and mine["message"]["automatic"] is False
    assert write(client, "POST", "/discussions", {"title": "Forged", "text": "Hi", "automatic": True}).status_code == 422
    reply = write(client, "POST", f"/discussions/{mine['discussion']['id']}/messages", {"text": "Hi", "automatic": True})
    assert reply.status_code == 422


def test_the_v50_upgrade_marks_the_notices_posted_before_it(client):
    notice_text = "Proposal **Start** (`p-1`) has stale target revision(s) after a plan update: Change 1. Reload the plan."
    old = ok(write(client, "POST", "/discussions", {"title": "Plan changed — re-review proposal: Start", "text": notice_text}))
    ok(write(client, "POST", f"/discussions/{old['discussion']['id']}/messages", {"text": "Proposal **Start** again"}))
    returned = ok(write(client, "POST", "/discussions", {
        "title": "Proposal returned to draft: Start", "text": "Proposal **Start** (`p-1`) was returned to draft for re-review."}))
    # The same title over the person's own words, and a notice's words under another title, are the person's.
    ok(write(client, "POST", "/discussions", {"title": "Plan changed — re-review proposal: mine", "text": "My own words"}))
    ok(write(client, "POST", "/discussions", {"title": "Notes", "text": notice_text}))
    to_v49(client.db_path)
    Database(client.db_path).initialize()
    with closing(sqlite3.connect(client.db_path)) as conn:
        assert conn.execute("PRAGMA user_version").fetchone()[0] == migrations.SCHEMA_VERSION
        marked = conn.execute("SELECT id FROM discussion_messages WHERE automatic=1 ORDER BY rowid").fetchall()
    assert [row[0] for row in marked] == [old["message"]["id"], returned["message"]["id"]]
