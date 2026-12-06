"""Returning a proposal to draft or rejecting it may say why (UI roadmap step 1.4, decided 2026-12-05).

The proposal keeps the reason until its next transition and its agent reads it with `proposal show`;
a return quotes it in the notice to its agent, while a rejection still posts none. The history keeps
every reason given. Decided lists come newest decision first (step 1.7)."""

import json
import sqlite3
from contextlib import closing

from test_proposal_notices import client as client  # a fixture
from test_proposal_notices import ok, plan, progress, submit, write


def notice_text(c, proposal_id):
    with closing(sqlite3.connect(c.db_path)) as conn:
        return [text for (text,) in conn.execute(
            "SELECT m.text FROM discussion_messages m JOIN discussions d ON d.id=m.discussion_id "
            "WHERE d.title LIKE 'Proposal returned%' AND m.text LIKE ? ORDER BY m.created_at,m.rowid",
            (f"%{proposal_id}%",))]


def history(c, proposal_id):
    with closing(sqlite3.connect(c.db_path)) as conn:
        return [(kind, json.loads(after).get("decisionReason")) for kind, after in conn.execute(
            "SELECT kind,after_json FROM events WHERE entity_id=? AND kind LIKE 'proposal.%' ORDER BY created_at,rowid",
            (proposal_id,))]


def test_a_rejection_keeps_its_reason_for_the_agent_and_posts_no_notice(client):
    _, ids, agent = plan(client)
    proposal = submit(client, agent, "Start step 0", [progress(ids[0])])
    rejected = ok(write(client, "POST", f"/proposals/{proposal['id']}/reject",
                        {"revision": proposal["revision"], "reason": "  Step 0 waits on the API review.  "}))
    assert rejected["decisionReason"] == "Step 0 waits on the API review."
    # The agent reads it back with its own read: what `proposal show` calls.
    shown = ok(client.get(f"/api/v1/proposals/{proposal['id']}", headers={"Authorization": "Bearer " + agent["token"]}))
    assert shown["decisionReason"] == "Step 0 waits on the API review."
    assert notice_text(client, proposal["id"]) == []
    assert history(client, proposal["id"])[-1] == ("proposal.reject", "Step 0 waits on the API review.")


def test_a_return_quotes_its_reason_and_the_next_submit_clears_it(client):
    _, ids, agent = plan(client)
    proposal = submit(client, agent, "Start step 0", [progress(ids[0])])
    reason = "Split this in two.\nThe second half needs the **new** API."
    reopened = ok(write(client, "POST", f"/proposals/{proposal['id']}/reopen",
                        {"revision": proposal["revision"], "reason": reason}))
    assert reopened["status"] == "draft" and reopened["decisionReason"] == reason
    [text] = notice_text(client, proposal["id"])
    # Quoted after the opening sentence, before the details line that closes every notice.
    assert "\n\nThe reason given:\n\n> Split this in two.\n> The second half needs the **new** API.\n\nDetails: " in text
    again = ok(write(client, "POST", f"/proposals/{proposal['id']}/submit", {"revision": reopened["revision"]}, agent))
    assert again["decisionReason"] == ""
    assert [kind for kind, _ in history(client, proposal["id"])][-2:] == ["proposal.reopen", "proposal.submit"]
    assert history(client, proposal["id"])[-2:] == [("proposal.reopen", reason), ("proposal.submit", None)]


def test_a_return_without_a_reason_reads_as_before(client):
    _, ids, agent = plan(client)
    proposal = submit(client, agent, "Start step 0", [progress(ids[0])])
    reopened = ok(write(client, "POST", f"/proposals/{proposal['id']}/reopen", {"revision": proposal["revision"]}))
    assert reopened["decisionReason"] == ""
    [text] = notice_text(client, proposal["id"])
    assert "reason given" not in text


def test_only_a_return_or_a_rejection_takes_a_reason(client):
    _, ids, agent = plan(client)
    proposal = submit(client, agent, "Start step 0", [progress(ids[0])])
    refused = write(client, "POST", f"/proposals/{proposal['id']}/approve",
                    {"revision": proposal["revision"], "reason": "Looks right"})
    assert refused.status_code == 422, refused.text
    assert refused.json()["error"]["fields"] == {"reason": "Only reopen and reject take a reason"}
    too_long = write(client, "POST", f"/proposals/{proposal['id']}/reject",
                     {"revision": proposal["revision"], "reason": "x" * 4001})
    assert too_long.status_code == 422, too_long.text
    assert ok(client.get(f"/api/v1/proposals/{proposal['id']}"))["status"] == "submitted"


def test_decided_lists_come_newest_decision_first_and_the_queue_oldest_first(client):
    _, ids, agent = plan(client)
    first = submit(client, agent, "First", [progress(ids[0])])
    second = submit(client, agent, "Second", [progress(ids[1])])
    third = submit(client, agent, "Third", [progress(ids[0], "blocked")])
    assert [p["title"] for p in ok(client.get("/api/v1/proposals?status=submitted"))["items"]] == ["First", "Second", "Third"]
    # Rejected in the order second, first, third: the list leads with the latest decision.
    for proposal in (second, first, third):
        ok(write(client, "POST", f"/proposals/{proposal['id']}/reject", {"revision": proposal["revision"]}))
    assert [p["title"] for p in ok(client.get("/api/v1/proposals?status=rejected"))["items"]] == ["Third", "First", "Second"]
