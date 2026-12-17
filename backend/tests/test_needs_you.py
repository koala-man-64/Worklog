"""What waits on the person is one definition: Live's summary, GET /needs-you and the discussion
list's "waiting" view count the same threads (roadmap step 3.3)."""

from __future__ import annotations

from test_live import agent, days_ago, post, proposes, road, stamp
from test_live import client as client
from worklog.discussions import WAITING, waiting_records, waiting_threads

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


def records(client, **params):
    """Live's needsYou list as (kind, title, who, where, href) rows."""
    items = client.get("/api/v1/live", params=params).json()["needsYou"]
    return [(item["kind"], item["title"], item["who"], item["where"], item["href"]) for item in items]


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

    # Live lists each record it counts, by kind, with where it is answered.
    # The link opens the message that notified the person, not the agent's later aside.
    message: dict[tuple[str, str], str] = {}
    with client.app.state.db.read() as c:
        for row in c.execute("SELECT discussion_id,author_label,id FROM discussion_messages ORDER BY rowid"):
            message.setdefault((row["discussion_id"], row["author_label"]), row["id"])
    listed = records(client)
    assert listed == [
        ("proposal", "waiting", "Agent", None, "#review/waiting"),
        ("question", "Which way?", None, "Delivery", "#roadmaps/road/questions"),
        ("approval", "Ship", "Other", "Quiet", f"#approvals/{approval['id']}"),
        ("answer", "Asked", "Asker", None, f"#discussions/{asked}/{message[(asked, 'Asker')]}"),
        ("answer", "Both", "Asker", None, f"#discussions/{both}/{message[(both, 'Asker')]}"),
        ("answer", "Both", "Other", None, f"#discussions/{both}/{message[(both, 'Other')]}"),
    ]
    kinds = {"proposal": "waitingProposals", "question": "openQuestions", "approval": "pendingApprovals",
             "answer": "agentsAwaitingAnswer"}
    for kind, count in kinds.items():
        assert sum(row[0] == kind for row in listed) == full[count]
    assert [row[0] for row in records(client, roadmapId="road")] == ["proposal", "question", "answer"]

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


def repeats(c, message, times):
    """Post an agent's message again `times` times: a row, an event and a change each, as posting writes them."""
    change = c.execute("SELECT event_id FROM discussion_changes WHERE message_id=?", (message,)).fetchone()
    for number in range(times):
        copy, event = f"{message}-{number}", f"{change['event_id']}-{number}"
        c.execute(
            "INSERT INTO discussion_messages(id,discussion_id,text,author_id,author_label,author_kind,created_at,"
            "automatic) SELECT ?,discussion_id,text,author_id,author_label,author_kind,created_at,automatic "
            "FROM discussion_messages WHERE id=?", (copy, message))
        c.execute(
            "INSERT INTO events(id,entity_id,kind,actor_id,actor_label,actor_kind,created_at,local_date,before_json,"
            "after_json) SELECT ?,?,kind,actor_id,actor_label,actor_kind,created_at,local_date,before_json,after_json "
            "FROM events WHERE id=?", (event, copy, change["event_id"]))
        c.execute(
            "INSERT INTO discussion_changes(event_id,kind,discussion_id,message_id,created_at) "
            "SELECT ?,kind,discussion_id,?,created_at FROM discussion_changes WHERE message_id=?", (event, copy, message))


def test_a_long_thread_is_read_once_not_once_for_each_of_its_messages(client):
    """Every page asks for these counts twice a minute under SQLite's shared lock, and a write gives
    up after three seconds of waiting for it. A long thread, read again for each of its messages,
    once took longer than that to count, and the person's approvals answered "Database is busy".
    SQLite's own step count is the measure: it does not depend on the machine."""
    asker = agent(client, "Asker")
    threads = [opens(client, f"Thread {number}", asker, PERSON) for number in range(40)]
    long = threads[0]
    db = client.app.state.db
    with db.transaction() as c:
        first = c.execute("SELECT id FROM discussion_messages WHERE discussion_id=?", (long,)).fetchone()["id"]
        repeats(c, first, 1200)
        messages = c.execute("SELECT count(*) FROM discussion_messages").fetchone()[0]
    says(client, threads[1], "Answered")

    def steps(read):
        ticks = 0

        def tick():
            nonlocal ticks
            ticks += 1

        with db.read() as c:
            c.set_progress_handler(tick, 100)
            found = read(c)
        return found, ticks * 100

    counted, counting = steps(waiting_threads)
    assert counted == {thread: (0, 1) for thread in threads if thread != threads[1]}
    (approvals, answers), listing = steps(waiting_records)
    assert (approvals, len(answers)) == ([], 39)
    (total,), filtering = steps(lambda c: c.execute(f"SELECT count(*) FROM discussions d WHERE {WAITING}").fetchone())
    assert total == 39
    # A read of each message, its change and its event is some tens of steps a message. Reading a
    # thread again for each of its messages was thousands.
    assert max(counting, listing, filtering) < 400 * messages, (counting, listing, filtering, messages)
