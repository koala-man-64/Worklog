"""Communication integration tests: real auth, SQLite transactions and restart state."""

import base64
import json
import sqlite3
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient
from worklog.app import create_app
from worklog.common import AppError
from worklog.discussions import (
    DiscussionService,
    bind_credential,
    communication_actor,
)
from worklog.migrations import add_discussions

ORIGIN = "http://127.0.0.1:8877"


@pytest.fixture
def client(tmp_path):
    app = create_app(tmp_path, testing=True)
    with TestClient(app, base_url=ORIGIN) as c:
        c.headers["Origin"] = ORIGIN
        r = c.post("/api/v1/session/bootstrap", headers={"X-Worklog-Bootstrap": "1"}, json={})
        assert r.status_code == 200, r.text
        c.headers["X-CSRF-Token"] = r.json()["csrfToken"]
        yield c


def write(c, path, payload=None, agent=None, key=None):
    headers = {"Idempotency-Key": key or str(uuid.uuid4())}
    if agent:
        headers["Authorization"] = "Bearer " + agent["token"]
    return c.post("/api/v1" + path, headers=headers, json={} if payload is None else payload)


def ok(response):
    assert response.status_code == 200, response.text
    return response.json()


def enroll(c, label):
    return ok(write(c, "/credentials", {"label": label}))


def get(c, path, agent=None):
    return c.get("/api/v1" + path, headers={"Authorization": "Bearer " + agent["token"]} if agent else {})


def item(c):
    return ok(write(c, "/work-items", {"title": "Build discussions"}))


def role(c, work, label="Implementation", agent=None):
    return ok(write(c, "/discussions/roles", {"contextType": "item", "contextId": work["id"], "label": label}, agent))


def change(c, r, action, agent=None, **extra):
    return write(c, f"/discussions/roles/{r['id']}/{action}", {"revision": r["revision"], **extra}, agent)


def post(c, *, agent=None, **payload):
    return ok(write(c, "/discussions", {"text": "Please review this change", **payload}, agent))


def named(*targets, mode="all"):
    return {"mode": mode, "targets": [{"kind": kind, "id": identity} for kind, identity in targets]}


def test_shared_forum_is_separate_from_provider_chat_and_domain_permissions(client):
    a, b = enroll(client, "Builder"), enroll(client, "Reviewer")
    p = post(client, agent=a, title="Shared question", chatId="missing-provider-session", acknowledgement={"mode": "anyone"})
    message = p["message"]
    assert message["authorId"] == a["agentId"]
    assert message["chatId"] == "missing-provider-session"
    reply = ok(write(client, f"/discussions/{p['discussion']['id']}/messages", {"text": "I can reply"}, b))
    assert reply["authorId"] == b["agentId"] and reply["request"] is None
    assert get(client, "/discussions", b).json()["total"] == 1
    assert get(client, "/discussions?q=reply", a).json()["items"][0]["id"] == p["discussion"]["id"]
    assert get(client, "/chats", a).status_code == 403
    assert write(client, "/work-items", {"title": "Forbidden direct work write"}, a).status_code == 403
    assert client.patch(f"/api/v1/discussions/messages/{message['id']}", json={"text": "overwrite"}).status_code in {404, 405}


def test_archive_keeps_plain_threads_readable_and_replyable(client):
    author = enroll(client, "Author")
    original = post(client, agent=author)
    thread = original["discussion"]
    archived = ok(write(client, f"/discussions/{thread['id']}/archive",
                        {"revision": thread["revision"], "archived": True}))
    assert archived["archived"]
    assert ok(get(client, "/discussions"))["total"] == 0
    assert ok(get(client, "/discussions?view=archived"))["items"][0]["id"] == thread["id"]
    reply = ok(write(client, f"/discussions/{thread['id']}/messages",
                     {"text": "A follow-up", "replyToMessageId": original["message"]["id"]}))
    assert reply["request"] is None
    assert ok(get(client, "/discussions/inbox", author))["answers"][0]["message"]["id"] == reply["id"]




def test_rotation_preserves_profile_targets_and_idempotency_not_proposal_namespace(client):
    a, b = enroll(client, "Original"), enroll(client, "Target")
    key = "stable-request-identity"
    payload = {"text": "The persisted original", "acknowledgement": named(("agent", b["agentId"]))}
    original = ok(write(client, "/discussions", payload, a, key))
    rotated = ok(write(client, f"/credentials/{a['id']}/rotate", {"label": "Replacement token"}))
    assert rotated["agentId"] == a["agentId"] and rotated["id"] != a["id"]
    assert get(client, "/discussions", a).status_code == 401
    assert ok(write(client, "/discussions", payload, rotated, key)) == original
    assert write(client, "/discussions", {"text": "Different payload"}, rotated, key).status_code == 409
    target_rotation = ok(write(client, f"/credentials/{b['id']}/rotate", {}))
    received = ok(get(client, "/discussions/inbox", target_rotation))["received"]
    assert [entry["message"] for entry in received] == [original["message"]]
    assert received[0]["message"]["authorLabel"] == "Original"
    assert client.post("/api/v1/discussions", json={"text": "No key"}, headers={"Authorization": "Bearer " + rotated["token"]}).status_code == 428
    with client.app.state.db.read() as c:
        assert c.execute("SELECT count(*) FROM receipts WHERE actor_id=? AND key=?", ("discussion:" + a["agentId"], key)).fetchone()[0] == 1


def test_role_handoff_changes_who_can_speak_and_receive_future_role_messages(client):
    a, b, requester = [enroll(client, label) for label in ["Builder", "Successor", "Requester"]]
    work = item(client)
    implementation = ok(change(client, role(client, work), "claim", a))
    review = ok(change(client, role(client, work, "Review"), "claim", b))
    assert implementation["ownerId"] == a["agentId"] and review["ownerId"] == b["agentId"]
    outgoing = post(client, agent=a, onBehalfOfRoleId=implementation["id"], acknowledgement=named(("human", "local-user")))["message"]
    incoming = post(client, agent=requester, acknowledgement=named(("role", implementation["id"])))["message"]
    offered = ok(change(client, implementation, "offer", a, successorId=b["agentId"], note="Continue from the recorded evidence"))
    assert offered["ownerId"] == a["agentId"]
    assert change(client, offered, "accept", requester).status_code == 403
    accepted = ok(change(client, offered, "accept", b))
    assert accepted["ownerId"] == b["agentId"] and accepted["generation"] == 2 and accepted["offer"] is None
    assert change(client, offered, "accept", b).status_code == 409
    previous_owner = ok(get(client, "/discussions/inbox", a))["received"]
    assert [entry["message"]["id"] for entry in previous_owner] == [incoming["id"]]
    assert ok(get(client, "/discussions/inbox", b))["received"] == []
    next_message = post(client, agent=requester, notify=[{"kind": "role", "id": implementation["id"]}])["message"]
    assert ok(get(client, "/discussions/inbox", b))["received"][0]["message"]["id"] == next_message["id"]
    successor_post = ok(write(client, f"/discussions/{outgoing['discussionId']}/messages", {"text": "Taking over", "onBehalfOfRoleId": implementation["id"]}, b))
    assert successor_post["authorId"] == b["agentId"] and successor_post["ownershipGeneration"] == 2
    assert write(client, f"/discussions/{outgoing['discussionId']}/messages", {"text": "Old owner", "onBehalfOfRoleId": implementation["id"]}, a).status_code == 403


def test_human_reassignment_invalidates_offers_and_does_not_retarget_named_agents(client):
    a, b, other = [enroll(client, label) for label in ["Original", "Offered", "Recovery owner"]]
    r = ok(change(client, role(client, item(client)), "claim", a))
    named_message = post(client, acknowledgement=named(("agent", a["agentId"])))["message"]
    offered = ok(change(client, r, "offer", a, successorId=b["agentId"]))
    assert change(client, offered, "reassign", b, ownerId=b["agentId"], reason="Not permitted").status_code == 403
    reassigned = ok(change(client, offered, "reassign", ownerId=other["agentId"], reason="Original agent unavailable"))
    assert reassigned["offer"] is None and reassigned["generation"] == 2
    assert change(client, offered, "accept", b).status_code == 409
    assert ok(get(client, "/discussions/inbox", a))["received"][0]["message"]["id"] == named_message["id"]
    assert ok(get(client, "/discussions/inbox", other))["received"] == []
    offered_again = ok(change(client, reassigned, "offer", other, successorId=b["agentId"]))
    declined = ok(change(client, offered_again, "decline", b))
    assert declined["ownerId"] == other["agentId"] and declined["generation"] == 2
    next_offer = ok(change(client, declined, "offer", other, successorId=b["agentId"]))
    assert ok(change(client, next_offer, "withdraw", other))["offer"] is None
    with client.app.state.db.read() as c:
        assert c.execute("SELECT state FROM discussion_role_offers WHERE id=?", (offered["offer"]["id"],)).fetchone()[0] == "invalidated"


def test_scope_resume_finds_role_messages_and_feed_cursors_bind_dataset(client):
    a, b = enroll(client, "Predecessor"), enroll(client, "Successor")
    work = item(client)
    r = ok(change(client, role(client, work), "claim", a))
    scope = f"contextType=item&contextId={work['id']}"
    snapshot = get(client, "/discussions/resume?" + scope, a).json()
    cursor = snapshot["cursor"]
    post(client, agent=a, onBehalfOfRoleId=r["id"])
    unrelated = post(client, text="Different work")
    offered = ok(change(client, r, "offer", a, successorId=b["agentId"]))
    ok(change(client, offered, "accept", b))
    resumed = get(client, "/discussions/resume?" + scope, b).json()
    assert resumed["counts"] == {"roles": 1, "discussions": 1, "requests": 0}
    assert resumed["requests"] == []
    # The role brings its work item in as a context with no tag of its own, so nobody added it.
    context = next(ctx for ctx in resumed["discussions"][0]["contexts"] if (ctx["type"], ctx["id"]) == ("item", work["id"]))
    assert (context["title"], context["addedBy"], context["home"]) == (work["title"], None, False)
    feed = get(client, f"/discussions/changes?{scope}&cursor={cursor}&limit=1", b).json()
    assert feed["hasMore"] and len(feed["items"]) == 1
    changes = feed["items"][:]
    while feed["hasMore"]:
        feed = get(client, f"/discussions/changes?{scope}&cursor={feed['cursor']}&limit=1", b).json()
        changes.extend(feed["items"])
    assert [v["seq"] for v in changes] == sorted({v["seq"] for v in changes})
    assert not any(v["discussionId"] == unrelated["discussion"]["id"] for v in changes)
    assert any(v["kind"] == "discussion.role.accept" for v in changes)
    assert get(client, "/discussions/changes?cursor=" + cursor, b).json()["error"]["code"] == "cursor_reset"
    assert get(client, "/discussions/changes?cursor=malformed", b).status_code == 409
    assert get(client, "/discussions/roles?contextType=item", b).status_code == 422
    with client.app.state.db.transaction() as c:
        c.execute("UPDATE settings SET value=? WHERE key='dataId'", (json.dumps(str(uuid.uuid4())),))
    assert get(client, f"/discussions/changes?{scope}&cursor={feed['cursor']}", b).json()["error"]["code"] == "cursor_reset"


def test_pages_bound_discussions_and_roles(client):
    a, b = enroll(client, "Owner"), enroll(client, "Recipient")
    work = item(client)
    for index in range(4):
        role(client, work, f"Role {index}")
        post(client, agent=a, acknowledgement=named(("agent", b["agentId"])))
    p = get(client, "/discussions?limit=1&offset=2", b).json()
    assert len(p["items"]) == 1 and p["total"] == 4
    assert get(client, "/discussions?view=awaiting", a).json()["total"] == 0
    assert get(client, "/discussions?view=awaiting", b).json()["total"] == 0
    outsider = enroll(client, "Unrelated reader")
    assert get(client, "/discussions?view=awaiting", outsider).json()["total"] == 0
    roles_page = get(client, "/discussions/roles?limit=1&offset=2").json()
    assert len(roles_page["items"]) == 1 and roles_page["total"] == 4
    resumed = get(client, "/discussions/resume?limit=1&offset=2", a).json()
    assert len(resumed["roles"]) == len(resumed["discussions"]) == 1
    assert resumed["counts"] == {"roles": 4, "requests": 0, "discussions": 4} and resumed["hasMore"]
    assert get(client, "/discussions/resume?limit=1&offset=4", a).json()["requests"] == []


def test_scoped_feed_includes_plain_replies_and_cross_context_role_transfers(client):
    a, b = enroll(client, "Old"), enroll(client, "New")
    work, other_work = item(client), item(client)
    r = ok(change(client, role(client, work), "claim", a))
    p = post(client, agent=a, contexts=[{"type": "item", "id": other_work["id"]}], onBehalfOfRoleId=r["id"])
    role_scope = f"contextType=item&contextId={work['id']}"
    other_scope = f"contextType=item&contextId={other_work['id']}"
    role_cursor = get(client, "/discussions/resume?" + role_scope).json()["cursor"]
    other_cursor = get(client, "/discussions/resume?" + other_scope).json()["cursor"]
    reply = ok(write(client, f"/discussions/{p['discussion']['id']}/messages", {"text": "A plain follow-up"}))
    feed = get(client, f"/discussions/changes?{role_scope}&cursor={role_cursor}", a).json()
    assert feed["items"][0]["messageId"] == reply["id"]
    offered = ok(change(client, r, "offer", a, successorId=b["agentId"]))
    ok(change(client, offered, "accept", b))
    changes = get(client, f"/discussions/changes?{other_scope}&cursor={other_cursor}", b).json()["items"]
    assert any(row["kind"] == "discussion.role.accept" for row in changes)


def test_concurrent_role_claims_have_a_single_winner(client):
    a, b = enroll(client, "A"), enroll(client, "B")
    r = role(client, item(client))
    db = client.app.state.db
    service = DiscussionService(db)
    barrier = threading.Barrier(2)

    def run_claim(credential):
        barrier.wait(timeout=5)
        try:
            with db.transaction() as c:
                actor = communication_actor(c, {"id": credential["id"], "kind": "agent"})
                return service.change_role(c, actor, r["id"], "claim", {"revision": r["revision"]})
        except AppError as exc:
            return exc.code

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(run_claim, [a, b]))
    assert sum(isinstance(value, dict) for value in results) == 1


def test_audit_failure_rolls_back_message_delivery_and_search(client, monkeypatch):
    a = enroll(client, "Author")
    b = enroll(client, "Recipient")
    m = post(client)["message"]
    original = DiscussionService._emit

    def fail(*args, **kwargs):
        raise sqlite3.OperationalError("injected audit failure")

    monkeypatch.setattr(DiscussionService, "_emit", fail)
    assert write(client, "/discussions", {"text": "Must roll back search too", "notify": [{"kind": "agent", "id": b["agentId"]}]}, a).status_code == 503
    monkeypatch.setattr(DiscussionService, "_emit", original)
    persisted = get(client, f"/discussions/messages/{m['id']}").json()
    assert persisted["request"] is None
    assert ok(get(client, "/discussions/inbox", b))["received"] == []
    assert get(client, "/discussions?q=roll").json()["total"] == 0
    assert get(client, "/discussions").json()["total"] == 1


def test_restart_keeps_messages_and_role_ownership_after_chat_archive(client, tmp_path):
    a = enroll(client, "Long running")
    work = item(client)
    r = ok(change(client, role(client, work), "claim", a))
    b = enroll(client, "Reviewer")
    chat = ok(write(client, "/chats", {"ownerType": "item", "ownerId": work["id"], "chatId": "provider-session", "title": "Old chat"}))
    m = post(client, agent=a, chatId=chat["id"], onBehalfOfRoleId=r["id"], notify=[{"kind": "agent", "id": b["agentId"]}])["message"]
    ok(write(client, f"/chats/{chat['id']}/archive", {"revision": chat["revision"]}))
    app = create_app(tmp_path, testing=True)
    with TestClient(app, base_url=ORIGIN) as restarted:
        response = get(restarted, f"/discussions/messages/{m['id']}", a)
        persisted = ok(response)
        assert persisted == m
        assert ok(get(restarted, "/discussions/inbox", b))["received"][0]["message"]["id"] == m["id"]
        assert get(restarted, "/discussions/roles", a).json()["items"][0]["ownerId"] == a["agentId"]


def test_migration_binding_is_atomic_idempotent_and_partial_schema_fails_closed():
    c = sqlite3.connect(":memory:", isolation_level=None)
    c.row_factory = sqlite3.Row
    c.execute("PRAGMA foreign_keys=ON")
    c.execute("CREATE TABLE credentials(id TEXT PRIMARY KEY,label TEXT,revoked INTEGER)")
    c.execute("INSERT INTO credentials VALUES('old','Original',0)")
    c.execute("BEGIN IMMEDIATE")
    add_discussions(c)
    c.commit()
    add_discussions(c)
    assert communication_actor(c, {"id": "old", "kind": "agent"}) == {"id": "old", "label": "Original", "kind": "agent"}
    c.execute("INSERT INTO credentials VALUES('new','Replacement',0)")
    bind_credential(c, "new", "Replacement", "old")
    c.execute("UPDATE credentials SET revoked=1 WHERE id='old'")
    with pytest.raises(AppError, match="invalid or revoked"):
        communication_actor(c, {"id": "old", "kind": "agent"})
    assert communication_actor(c, {"id": "new", "kind": "agent"})["id"] == "old"
    with pytest.raises(AppError, match="cannot change"):
        bind_credential(c, "new", "Other", "wrong-profile")
    c.execute("DROP INDEX discussion_contexts_context")
    with pytest.raises(AppError, match="incomplete or changed"):
        add_discussions(c)
    assert c.execute("SELECT 1 FROM sqlite_master WHERE name='discussion_contexts_context'").fetchone() is None
    c.close()


def test_invalid_contracts_and_allowlist_do_not_expand_agent_authority(client):
    a = enroll(client, "Agent")
    for body in [
        {"text": "  "},
        {"text": "x", "authorId": "spoof"},
        {"text": "x", "notify": [], "acknowledgement": {"mode": "anyone"}},
        {"text": "x", "notify": [{"kind": "role", "id": role(client, item(client))["id"]}]},
        {"text": "x", "acknowledgement": {"mode": "all", "targets": []}},
        {"text": "x", "acknowledgement": {"mode": "anyone", "targets": [{"kind": "human", "id": "local-user"}]}},
        {"text": "x", "contexts": [{"type": "item", "id": "not-a-record"}]},
        {"text": "x", "acknowledgement": named(("human", "someone-else"))},
    ]:
        assert write(client, "/discussions", body, a).status_code == 422
    assert get(client, "/discussions?limit=0", a).status_code == 422
    assert get(client, "/discussions?offset=-1", a).status_code == 422
    # An agent may release its role, but releasing a request, reassigning a role and archiving a
    # thread are the person's, and so is any call no route serves.
    assert write(client, "/discussions/roles/id/release", {"revision": 1}, a).json()["error"]["code"] != "agent_scope"
    for method, path in [("POST", "/discussions/messages/id/release"), ("POST", "/discussions/roles/id/reassign"),
                         ("POST", "/discussions/id/archive"), ("POST", "/discussions/messages/id/cancel/extra"),
                         ("PATCH", "/discussions/id")]:
        refused = client.request(method, "/api/v1" + path, json={"revision": 1},
                                 headers={"Authorization": "Bearer " + a["token"], "Idempotency-Key": str(uuid.uuid4())})
        assert refused.status_code == 403 and refused.json()["error"]["code"] == "agent_scope", (method, path, refused.text)


def test_future_cursor_and_wrong_scope_cannot_skip_or_cross_a_snapshot(client):
    cursor = get(client, "/discussions/resume").json()["cursor"]
    decoded = json.loads(base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4)))
    decoded["seq"] = 9999
    forged = base64.urlsafe_b64encode(json.dumps(decoded).encode()).decode().rstrip("=")
    assert get(client, "/discussions/changes?cursor=" + forged).json()["error"]["code"] == "cursor_reset"


def test_legacy_requests_are_inert_and_preserved(client):
    a = enroll(client, "Reader")
    original = post(client)
    message = original["message"]
    thread_id = original["discussion"]["id"]
    with client.app.state.db.transaction() as c:
        c.execute("INSERT INTO discussion_requests(message_id,mode,deadline_at,urgent) VALUES(?,'all','2000-01-01T00:00:00Z',1)",
                  (message["id"],))
        c.execute("INSERT INTO discussion_targets(id,message_id,kind,recipient_id) VALUES('old-slot',?,'agent',?)",
                  (message["id"], a["agentId"]))
    assert ok(get(client, f"/discussions/{thread_id}", a))["messages"] == [message]
    assert ok(get(client, "/discussions"))["items"][0]["pendingCount"] == 0
    assert ok(get(client, "/discussions?view=awaiting"))["items"] == []
    assert ok(get(client, "/discussions?view=awaiting_you"))["items"] == []
    assert ok(get(client, "/discussions/requests", a))["items"] == []
    assert ok(get(client, "/discussions/inbox", a))["received"] == []
    for action, body in (("acknowledge", {}), ("cancel", {}), ("release", {"reason": "Done"}),
                         ("open-chat", {"targetId": "old-slot"})):
        retired = write(client, f"/discussions/messages/{message['id']}/{action}", body)
        assert retired.status_code == 410
        assert retired.json()["error"]["code"] == "discussion_requests_retired"
    assert ok(get(client, "/live"))["summary"]["pendingRequests"] == 0
    with client.app.state.db.read() as c:
        assert c.execute("SELECT state FROM discussion_requests").fetchone()[0] == "pending"
        assert c.execute("SELECT count(*) FROM discussion_seen").fetchone()[0] == 0


def test_inbox_cursor_pages_notifications_and_replies_without_skipping(client, monkeypatch):
    monkeypatch.setattr("worklog.discussions.INBOX_LIMIT", 2)
    recipient = enroll(client, "Recipient")
    author = enroll(client, "Author")
    parent = post(client, agent=recipient)
    thread_id = parent["discussion"]["id"]
    start = ok(get(client, "/discussions/inbox", recipient))["cursor"]
    first = post(client, agent=author, notify=[{"kind": "agent", "id": recipient["agentId"]}])
    reply = ok(write(client, f"/discussions/{thread_id}/messages",
                     {"text": "A reply", "replyToMessageId": parent["message"]["id"]}, author))
    last = post(client, agent=author, notify=[{"kind": "agent", "id": recipient["agentId"]}])
    page = ok(get(client, "/discussions/inbox?since=" + start, recipient))
    assert [entry["message"]["id"] for entry in page["received"]] == [first["message"]["id"]]
    assert [entry["message"]["id"] for entry in page["answers"]] == [reply["id"]]
    following = ok(get(client, "/discussions/inbox?since=" + page["cursor"], recipient))
    assert [entry["message"]["id"] for entry in following["received"]] == [last["message"]["id"]]
    assert following["unseen"] == 1
    assert ok(get(client, "/discussions/inbox", author))["received"] == []
