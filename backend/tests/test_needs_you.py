"""What waits on the person is one definition: Live's summary, GET /needs-you and the discussion
list's "waiting" view count the same threads (roadmap step 3.3)."""

from __future__ import annotations

from test_live import agent, days_ago, post, proposes, road, stamp
from test_live import client as client

PERSON = [{"kind": "human", "id": "local-user"}]
COUNTS = ("waitingProposals", "openQuestions", "pendingApprovals", "agentsAwaitingAnswer", "needsYou")


def says(client, discussion, text, who=None, notify=None):
    payload = {"text": text, **({"notify": notify} if notify is not None else {})}
    return post(client, f"/discussions/{discussion}/messages", payload, who["token"] if who else None)


def opens(client, title, who, notify=None, contexts=()):
    payload = {"title": title, "text": "Opening", "contexts": list(contexts)}
    if notify is not None:
        payload["notify"] = notify
    return post(client, "/discussions", payload, who["token"])["discussion"]["id"]


def summary(client, **params):
    live = client.get("/api/v1/live", params=params).json()["summary"]
    return {key: live[key] for key in COUNTS}


def waiting(client, **params):
    found = client.get("/api/v1/discussions", params={"view": "waiting", **params}).json()
    return {item["id"] for item in found["items"]}, found["total"]


def test_each_kind_counts_once_and_a_reply_or_decision_takes_it_away(client):
    asker, other = agent(client, "Asker"), agent(client, "Other")
    with client.app.state.db.transaction() as c:
        road(c, stamp(), "item")
        c.execute(
            "INSERT INTO roadmap_questions VALUES(?,?,?,?,?,?,?,?,?,?)",
            ("question", "road", "Which way?", "", "", "open", 0, 1, stamp(), stamp()),
        )
        proposes(c, "waiting", "submitted", "item", days_ago(1), actor=asker)
    none = dict.fromkeys(COUNTS, 0) | {"waitingProposals": 1, "openQuestions": 1, "needsYou": 2}
    assert client.get("/api/v1/needs-you").json() == none
    assert summary(client) == none
    assert waiting(client) == (set(), 0)

    # An agent that notified the person waits; one that wrote without notifying does not.
    asked = opens(client, "Asked", asker, PERSON, [{"type": "roadmap", "id": "road"}])
    quiet = opens(client, "Quiet", other)
    # Two agents waiting in one thread are two agents; a later message that notifies nobody does
    # not answer them.
    both = opens(client, "Both", asker, PERSON)
    says(client, both, "Me too", other, PERSON)
    says(client, both, "Talking among ourselves", asker)
    approval = post(
        client, f"/discussions/{quiet}/approvals", {"title": "Ship", "scope": "Only this."}, other["token"]
    )
    archived = opens(client, "Archived", asker, PERSON)
    with client.app.state.db.transaction() as c:
        c.execute("UPDATE discussions SET archived=1 WHERE id=?", (archived,))

    full = {"waitingProposals": 1, "openQuestions": 1, "pendingApprovals": 1,
            "agentsAwaitingAnswer": 3, "needsYou": 6}
    assert client.get("/api/v1/needs-you").json() == full
    assert summary(client) == full
    assert waiting(client) == ({asked, quiet, both}, 3)
    # A chosen roadmap counts only the threads within it.
    assert summary(client, roadmapId="road") == full | {"pendingApprovals": 0, "agentsAwaitingAnswer": 1,
                                                        "needsYou": 3}
    assert waiting(client, roadmapId="road") == ({asked}, 1)

    # The person's reply answers every agent before it; an agent asking again waits again.
    says(client, both, "Answered")
    says(client, asked, "Answered")
    assert client.get("/api/v1/needs-you").json()["agentsAwaitingAnswer"] == 0
    says(client, asked, "One more thing", asker, PERSON)
    assert client.get("/api/v1/needs-you").json()["agentsAwaitingAnswer"] == 1

    decided = {"revision": approval["revision"], "outcome": "approved"}
    post(client, f"/approvals/{approval['id']}/decision", decided)
    after = client.get("/api/v1/needs-you").json()
    assert after == full | {"pendingApprovals": 0, "agentsAwaitingAnswer": 1, "needsYou": 3}
    assert summary(client) == after
    assert waiting(client) == ({asked}, 1)


def test_an_automatic_notice_is_not_the_persons_answer(client):
    asker = agent(client, "Asker")
    asked = opens(client, "Asked", asker, PERSON)
    with client.app.state.db.transaction() as c:
        c.execute(
            "INSERT INTO discussion_messages(id,discussion_id,text,author_id,author_label,author_kind,created_at,"
            "automatic) VALUES('notice',?,'Plan changed','local-user','You','human',?,1)",
            (asked, stamp()),
        )
    assert client.get("/api/v1/needs-you").json()["agentsAwaitingAnswer"] == 1


def test_needs_you_is_the_persons_alone(client):
    asker = agent(client, "Asker")
    response = client.get("/api/v1/needs-you", headers={"Authorization": "Bearer " + asker["token"]})
    assert response.status_code == 403
