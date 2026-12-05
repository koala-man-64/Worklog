"""Approval requests use the real session, guard, audit log and transactional write path."""

import json
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

from test_discussions import client as client
from test_discussions import enroll, get, ok, post, write


def test_approval_requires_explicit_human_action_even_with_proposal_auto_approval(client):
    ok(client.patch("/api/v1/settings", json={"requireProposalApproval": False}))
    agent = enroll(client, "Approval requester")
    thread = post(client, agent=agent)["discussion"]["id"]
    path = f"/discussions/{thread}/approvals"
    reviewed = {"title": "Publish the fixture", "scope": "Only **artifact A** at revision 2."}
    pending = ok(write(client, path, reviewed, agent, key="fixture-request"))
    assert pending == ok(write(client, path, reviewed, agent, key="fixture-request"))
    assert pending["status"] == "pending" and pending["decidedBy"] is None and pending["decidedAt"] is None
    assert pending["requestedBy"] == {"kind": "agent", "id": agent["agentId"], "label": agent["label"]}
    direct = f"/approvals/{pending['id']}"
    choice = {"revision": pending["revision"], "outcome": "approved"}
    reply = ok(write(client, f"/discussions/{thread}/messages", {"text": "Approve."}))
    assert reply["text"] == "Approve."
    assert ok(get(client, path, agent))["items"] == [pending]
    assert write(client, direct + "/decision", choice, agent).json()["error"]["code"] == "agent_scope"
    stale = write(client, direct + "/decision", {**choice, "revision": 0})
    assert stale.status_code == 409 and stale.json()["error"]["code"] == "conflict"
    assert ok(get(client, direct)) == pending

    approved = ok(write(client, direct + "/decision", choice, key="fixture-decision"))
    assert approved == ok(write(client, direct + "/decision", choice, key="fixture-decision"))
    assert approved == ok(get(client, direct, agent))
    assert approved["scope"] == reviewed["scope"]
    assert approved["status"] == "approved" and approved["revision"] == pending["revision"] + 1
    assert approved["decidedBy"] == {"kind": "human", "id": "local-user", "label": "You"}
    assert write(client, direct + "/decision", {**choice, "outcome": "rejected"}).status_code == 409

    with client.app.state.db.read() as c:
        rows = c.execute("SELECT kind,actor_kind,actor_id,after_json FROM events WHERE entity_id=? ORDER BY rowid",
                         (pending["id"],)).fetchall()
        assert [(r["kind"], r["actor_kind"]) for r in rows] == [("approval.request", "agent"), ("approval.approved", "human")]
        assert rows[1]["actor_id"] == "local-user"
        assert json.loads(rows[1]["after_json"]) == approved


def test_simultaneous_decisions_record_only_the_winner(client):
    thread = post(client)["discussion"]["id"]
    pending = ok(write(client, f"/discussions/{thread}/approvals", {"title": "Fixture", "scope": "Only one build."}))
    decision_path = f"/approvals/{pending['id']}/decision"
    start = Barrier(2)

    def decide(outcome):
        start.wait(timeout=5)
        return write(client, decision_path, {"revision": pending["revision"], "outcome": outcome})

    with ThreadPoolExecutor(max_workers=2) as pool:
        approve, reject = list(pool.map(decide, ["approved", "rejected"]))
    assert sorted([approve.status_code, reject.status_code]) == [200, 409]
    stored = ok(get(client, f"/approvals/{pending['id']}"))
    assert stored["status"] == ("approved" if approve.status_code == 200 else "rejected")
    with client.app.state.db.read() as c:
        events = c.execute("SELECT kind FROM events WHERE entity_id=? ORDER BY rowid", (pending["id"],)).fetchall()
        assert [row[0] for row in events] == ["approval.request", f"approval.{stored['status']}"]


def test_reissue_copies_exact_question_revision_and_preserves_ordinary_questions(client):
    road = ok(write(client, "/roadmaps", {"title": "Fixture roadmap"}))
    thread = post(client)["discussion"]["id"]
    path = f"/discussions/{thread}/approvals"

    def ask(title):
        return ok(write(client, "/questions", {"roadmapId": road["id"], "title": title, "details": "Only **artifact A**.\n"}))

    question = ask("Pending scope")
    qpath = f"/questions/{question['id']}"
    pending = {"questionId": question["id"], "questionRevision": question["revision"]}
    assert write(client, path, {**pending, "questionRevision": 0}).status_code == 409
    assert ok(get(client, qpath)) == question
    approval = ok(write(client, path, pending, key="fixture-reissue"))
    assert approval == ok(write(client, path, pending, key="fixture-reissue"))
    assert approval["status"] == "pending" and approval["decidedAt"] is None
    assert (approval["title"], approval["scope"]) == (question["title"], question["details"])
    assert (approval["sourceQuestionId"], approval["sourceQuestionRevision"]) == (question["id"], question["revision"])
    archived = ok(get(client, qpath))
    assert archived["archived"] and archived["answer"] == "" and archived["status"] == "open"
    assert write(client, path, pending).json()["error"]["code"] == "question_reissued"
    assert write(client, qpath + "/recover", {"revision": archived["revision"]}).json()["error"]["code"] == "question_reissued"

    ordinary = ask("Ordinary question")
    answered = ok(client.patch(f"/api/v1/questions/{ordinary['id']}",
                               json={"revision": ordinary["revision"], "status": "answered", "answer": "Approved."}))
    assert answered["status"] == "answered" and answered["answer"] == "Approved."
    assert write(client, path, {"questionId": ordinary["id"], "questionRevision": answered["revision"]}).json()[
        "error"]["code"] == "question_not_pending"
    assert ok(get(client, path))["items"] == [approval]
