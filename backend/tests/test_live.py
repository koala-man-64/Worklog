"""The live workflow is one deterministic, person-only read across the existing v31 tables."""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from worklog import live_api, proposal_targets
from worklog.app import create_app

ORIGIN = "http://127.0.0.1:8877"
INSERT_MESSAGE = (
    "INSERT INTO discussion_messages(id,discussion_id,text,author_id,author_label,author_kind,created_at,chat_id,"
    "on_behalf_of_role_id,ownership_generation) VALUES(?,?,?,?,?,?,?,?,?,?)"
)


@pytest.fixture
def client(tmp_path):
    app = create_app(tmp_path, testing=True)
    with TestClient(app, base_url=ORIGIN) as found:
        found.headers["Origin"] = ORIGIN
        bootstrap = found.post(
            "/api/v1/session/bootstrap", headers={"X-Worklog-Bootstrap": "1"}, json={}
        )
        found.headers["X-CSRF-Token"] = bootstrap.json()["csrfToken"]
        yield found


def post(client, path, payload, token=None):
    headers = {"Idempotency-Key": str(uuid.uuid4())}
    if token:
        headers["Authorization"] = "Bearer " + token
    response = client.post("/api/v1" + path, json=payload, headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


def agent(client, label):
    return post(client, "/credentials", {"label": label})


def stamp():
    return datetime.now(UTC).isoformat()


def days_ago(days):
    return (datetime.now(UTC) - timedelta(days=days)).isoformat()


def reports(c, issued, key, item, at, *, repository=None, released=False):
    """A run and its participation on `item`, both last touched `at`: open, or, with `released`,
    ended and released then."""
    done = at if released else None
    c.execute(
        "INSERT INTO agent_runs VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
        (
            f"{key}-run",
            issued["agentId"],
            issued["id"],
            f"{key}-run",
            key,
            "codex",
            None,
            1,
            at,
            at,
            done,
            "finished" if released else None,
        ),
    )
    c.execute(
        "INSERT INTO participations VALUES(?,?,?,?,?,?,?,?,?,?,?)",
        (
            f"{key}-part",
            f"{key}-run",
            item,
            "",
            1,
            at,
            at,
            at,
            done,
            "finished" if released else None,
            None,
        ),
    )
    if repository:
        c.execute(
            "INSERT INTO participation_contexts VALUES(?,?,?,?,?,?)",
            (f"{key}-part", 0, repository, "", "", "main"),
        )


def asks(c, message, discussion, author, targets, at):
    """A plain discussion message (retired acknowledgement tables were dropped in v46)."""
    c.execute(
        INSERT_MESSAGE,
        (
            message,
            discussion,
            "Please acknowledge",
            author["agentId"] if author else "local-user",
            (author.get("label") or "Agent") if author else "You",
            "agent" if author else "human",
            at,
            None,
            None,
            None,
        ),
    )


def base_graph(client):
    at = stamp()
    first, second = agent(client, "Agent A"), agent(client, "Agent B")
    with client.app.state.db.transaction() as c:
        c.execute(
            "INSERT INTO roadmaps(id,title,overview,revision,archived,created_at,updated_at,parent_id) VALUES(?,?,?,?,?,?,?,?)",
            ("road", "Delivery", "", 1, 0, at, at, None),
        )
        c.execute(
            "INSERT INTO steps VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            ("step", "road", "Build", "", None, 0, "doing", 1, 0, "", ""),
        )
        c.execute(
            "INSERT INTO work_items VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            ("item", "Implement live view", "", "doing", None, "step", 1, 0, 1, at, at, "road"),
        )
        c.execute(
            "INSERT INTO repositories(id,name,url,created_at,updated_at) VALUES(?,?,?,?,?)",
            ("repo", "Worklog", "https://example.test/worklog", at, at),
        )
        c.execute("INSERT INTO item_repositories VALUES(?,?,?)", ("item", "repo", at))
        for number, issued in enumerate((first, second), 1):
            run_id, participation_id = f"run-{number}", f"part-{number}"
            c.execute(
                "INSERT INTO agent_runs VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                (
                    run_id,
                    issued["agentId"],
                    issued["id"],
                    run_id,
                    f"Run {number}",
                    "codex",
                    None,
                    1,
                    at,
                    at,
                    None,
                    None,
                ),
            )
            c.execute(
                "INSERT INTO participations VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                (
                    participation_id,
                    run_id,
                    "item",
                    f"Agent {number} implementation",
                    1,
                    at,
                    at,
                    at,
                    None,
                    None,
                    None,
                ),
            )
            c.execute(
                "INSERT INTO participation_contexts VALUES(?,?,?,?,?,?)",
                (
                    participation_id,
                    0,
                    "repo",
                    "C:/worklog",
                    f"C:/worktree/{number}",
                    f"agent-{number}",
                ),
            )
    return first, second


def test_live_graph_wires_work_agents_repositories_edges_lanes_and_summary(client):
    first, second = base_graph(client)
    answer = client.get("/api/v1/live").json()

    assert [(node["kind"], node["id"]) for node in answer["work"]] == [
        ("roadmap", "road"),
        ("step", "step"),
        ("item", "item"),
    ]
    assert {node["id"] for node in answer["agents"]} == {first["agentId"], second["agentId"]}
    repository = answer["repositories"][0]
    assert repository["id"] == "repo"
    assert repository["overlapCount"] == 2
    assert repository["branches"] == ["agent-1", "agent-2"]
    assert {(edge["agentId"], edge["workId"]) for edge in answer["workEdges"]} >= {
        (first["agentId"], "item"),
        (second["agentId"], "item"),
    }
    assert {(edge["agentId"], edge["repositoryId"]) for edge in answer["repoEdges"]} == {
        (first["agentId"], "repo"),
        (second["agentId"], "repo"),
    }
    assert len(answer["lanes"]) == 2
    assert {
        key: answer["summary"][key]
        for key in ("activeAgents", "activeWorkItems", "activeSteps", "activeRepos", "repoOverlaps")
    } == {
        "activeAgents": 2,
        "activeWorkItems": 1,
        "activeSteps": 1,
        "activeRepos": 1,
        "repoOverlaps": 1,
    }


def test_live_communication_edges_pulses_sponsorship_and_waiting_proposal(client):
    first, second = base_graph(client)
    launcher = agent(client, "Launcher")
    at = stamp()
    with client.app.state.db.transaction() as c:
        # Agent A registered itself with the credential issued in Settings, as self-registering
        # agents all do, and then registered Agent B: only the second is a subagent.
        c.execute(
            "UPDATE communication_credentials SET registered_by=?,registered_by_label=? WHERE credential_id=?",
            (launcher["agentId"], "Launcher", first["id"]),
        )
        c.execute(
            "UPDATE communication_credentials SET registered_by=?,registered_by_label=? WHERE credential_id=?",
            (first["agentId"], "Agent A", second["id"]),
        )
        c.execute(
            "INSERT INTO discussions VALUES(?,?,?,?,?,?,?)",
            ("discussion", "Coordination", 0, 1, at, at, None),
        )
        c.execute(
            "INSERT INTO discussion_contexts VALUES(?,?,?,?,?,?,?)",
            ("discussion", "item", "item", 0, "local-user", "human", at),
        )
        c.execute(
            INSERT_MESSAGE,
            (
                "message",
                "discussion",
                "Please acknowledge",
                first["agentId"],
                "Agent A",
                "agent",
                at,
                None,
                None,
                None,
            ),
        )
        c.execute(
            "INSERT INTO discussion_roles VALUES(?,?,?,?,?,?,?,?,?,?)",
            (
                "role",
                "item",
                "item",
                "Implementation",
                "implementation",
                second["agentId"],
                1,
                1,
                at,
                at,
            ),
        )
        c.execute(
            INSERT_MESSAGE,
            (
                "role-message",
                "discussion",
                "Role owner ack",
                first["agentId"],
                "Agent A",
                "agent",
                at,
                None,
                None,
                None,
            ),
        )
        c.execute(
            "INSERT INTO discussion_role_offers VALUES(?,?,?,?,?,?,?,?,?)",
            (
                "offer",
                "role",
                second["agentId"],
                first["agentId"],
                1,
                "Please take over",
                "pending",
                at,
                None,
            ),
        )
        c.execute(
            "INSERT INTO discussions VALUES(?,?,?,?,?,?,?)",
            ("untagged", "Open coordination", 0, 1, at, at, None),
        )
        c.execute(
            INSERT_MESSAGE,
            (
                "thread-agent",
                "untagged",
                "I have the change",
                first["agentId"],
                "Agent A",
                "agent",
                at,
                None,
                None,
                None,
            ),
        )
        c.execute(
            INSERT_MESSAGE,
            (
                "thread-human",
                "untagged",
                "Proceed",
                "local-user",
                "You",
                "human",
                stamp(),
                None,
                None,
                None,
            ),
        )
        operations = json.dumps(
            [
                {"action": "item.update", "payload": {"id": "item", "title": "Revised"}},
                {"action": "roadmap.update", "payload": {"id": "road", "title": "Revised"}},
            ]
        )
        c.execute(
            "INSERT INTO proposals VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                "proposal",
                "Approve live work",
                "",
                "submitted",
                2,
                first["agentId"],
                "Agent A",
                "agent",
                operations,
                None,
                at,
                at,
                at,
                0,
                "",
            ),
        )

    pending = client.get("/api/v1/live").json()
    assert all(edge["kind"] != "ack_request" for edge in pending["commEdges"])
    assert any(edge["kind"] == "role_offer" for edge in pending["commEdges"])
    assert any(
        edge["kind"] == "shared_thread" and edge["discussionId"] == "untagged"
        for edge in pending["commEdges"]
    )
    assert any(
        edge["kind"] == "sponsorship"
        and edge["fromId"] == first["agentId"]
        and edge["toId"] == second["agentId"]
        for edge in pending["commEdges"]
    )
    assert any(pulse["kind"] == "message" and pulse["id"] == "message:message" for pulse in pending["pulses"])
    assert any(pulse["kind"] == "role_handoff" for pulse in pending["pulses"])
    item = next(work for work in pending["work"] if work["id"] == "item")
    assert item["waitingProposals"] == 1 and item["needsYou"] is True
    # Role offers and submitted proposals still contribute to the summary.
    assert {
        key: pending["summary"][key]
        for key in ("pendingRequests", "waitingOnAgents", "waitingProposals", "needsYou")
    } == {"pendingRequests": 0, "waitingOnAgents": 1, "waitingProposals": 1, "needsYou": 1}
    everyone = client.get("/api/v1/live", params={"includeIdle": True}).json()
    assert launcher["agentId"] in {node["id"] for node in everyone["agents"]}
    assert [
        (edge["fromId"], edge["toId"])
        for edge in everyone["commEdges"]
        if edge["kind"] == "sponsorship"
    ] == [(first["agentId"], second["agentId"])]
    assert all(edge["kind"] != "ack_request" for edge in everyone["commEdges"])
    assert all(pulse["kind"] != "ack_satisfied" for pulse in everyone["pulses"])


def test_live_scopes_subtree_rejects_unknown_and_controls_idle_agents(client):
    at = stamp()
    active, unrelated, idle, quiet, finished = (
        agent(client, "Scoped"),
        agent(client, "Unrelated"),
        agent(client, "Idle"),
        agent(client, "Quiet"),
        agent(client, "Finished"),
    )
    with client.app.state.db.transaction() as c:
        for identity, title, parent in (
            ("root", "Root", None),
            ("child", "Child", "root"),
            ("other", "Other", None),
        ):
            c.execute(
                "INSERT INTO roadmaps(id,title,overview,revision,archived,created_at,updated_at,parent_id) VALUES(?,?,?,?,?,?,?,?)",
                (identity, title, "", 1, 0, at, at, parent),
            )
        for identity, roadmap in (
            ("root-item", "root"),
            ("child-item", "child"),
            ("other-item", "other"),
        ):
            c.execute(
                "INSERT INTO work_items VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                (identity, identity, "", "doing", None, None, 1, 0, 1, at, at, roadmap),
            )
        c.execute(
            "INSERT INTO repositories(id,name,created_at,updated_at) VALUES(?,?,?,?)",
            ("root-repo", "Root repo", at, at),
        )
        c.execute(
            "INSERT INTO repositories(id,name,created_at,updated_at) VALUES(?,?,?,?)",
            ("other-repo", "Other repo", at, at),
        )
        for number, (issued, item, repository) in enumerate(
            ((active, "child-item", "root-repo"), (unrelated, "other-item", "other-repo")), 1
        ):
            c.execute(
                "INSERT INTO agent_runs VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                (
                    f"scope-run-{number}",
                    issued["agentId"],
                    issued["id"],
                    f"scope-{number}",
                    "Scope",
                    "codex",
                    None,
                    1,
                    at,
                    at,
                    None,
                    None,
                ),
            )
            c.execute(
                "INSERT INTO participations VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                (
                    f"scope-part-{number}",
                    f"scope-run-{number}",
                    item,
                    "",
                    1,
                    at,
                    at,
                    at,
                    None,
                    None,
                    None,
                ),
            )
            c.execute(
                "INSERT INTO participation_contexts VALUES(?,?,?,?,?,?)",
                (f"scope-part-{number}", 0, repository, "", "", "main"),
            )
        # Quiet opened participation on the root's own item three days ago and never came back.
        reports(c, quiet, "quiet", "root-item", days_ago(3))
        # Finished worked on the child's item and released it three days ago.
        reports(c, finished, "finished", "child-item", days_ago(3), released=True)
        # Unrelated, at work on the other roadmap, still has a chat tracked on the root that has
        # sat for three days.
        c.execute(
            "UPDATE communication_credentials SET chat_id=? WHERE credential_id=?",
            ("old-chat", unrelated["id"]),
        )
        c.execute(
            "INSERT INTO agent_chats VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                "old-chat-record",
                "roadmap",
                "root",
                "old-chat",
                "Old chat",
                days_ago(3)[:10],
                0,
                1,
                days_ago(3),
                days_ago(3),
                "codex",
                "",
                "[]",
            ),
        )

    unfiltered = client.get("/api/v1/live").json()
    assert {node["id"] for node in unfiltered["agents"]} == {
        active["agentId"],
        unrelated["agentId"],
    }
    # root-item is in progress, but nobody on the map is at it.
    assert {node["id"] for node in unfiltered["work"]} == {
        "child",
        "child-item",
        "other",
        "other-item",
    }
    with_idle = client.get("/api/v1/live", params={"includeIdle": True}).json()
    assert {idle["agentId"], quiet["agentId"]} <= {node["id"] for node in with_idle["agents"]}
    assert "root-item" in {node["id"] for node in with_idle["work"]}

    scoped = client.get("/api/v1/live", params={"roadmapId": "root"}).json()
    assert {node["id"] for node in scoped["work"]} == {"root", "child", "child-item"}
    # Unrelated is at work, but not here: its only tie to this roadmap is the chat that sat.
    assert {node["id"] for node in scoped["agents"]} == {active["agentId"]}
    assert {node["id"] for node in scoped["repositories"]} == {"root-repo"}
    assert scoped["untrackedSessions"] == []
    # A chosen roadmap narrows the agents to those tied to it and still honours the toggle, which
    # then gives every agent ever tied to it: Finished's released participation is such a tie.
    scoped_idle = client.get(
        "/api/v1/live", params={"roadmapId": "root", "includeIdle": True}
    ).json()
    assert {node["id"]: node["state"] for node in scoped_idle["agents"]} == {
        active["agentId"]: "reporting",
        quiet["agentId"]: "stale",
        unrelated["agentId"]: "reporting",
        finished["agentId"]: "idle",
    }
    assert (finished["agentId"], "child-item") in {
        (edge["agentId"], edge["workId"]) for edge in scoped_idle["workEdges"]
    }
    # The same agents as without a roadmap, less the one tied to nothing in it.
    assert {node["id"] for node in scoped_idle["agents"]} == {
        node["id"] for node in with_idle["agents"]
    } - {idle["agentId"]}
    assert {node["id"] for node in scoped_idle["work"]} == {
        "root",
        "root-item",
        "child",
        "child-item",
    }
    missing = client.get("/api/v1/live", params={"roadmapId": "missing"})
    assert missing.status_code == 404 and missing.json()["error"]["code"] == "not_found"


def test_live_shows_work_for_an_agent_on_the_map_or_a_reason_of_its_own(client):
    at, old = stamp(), days_ago(3)
    chatty = agent(client, "Chatty")
    with client.app.state.db.transaction() as c:
        c.execute(
            "INSERT INTO roadmaps(id,title,overview,revision,archived,created_at,updated_at,parent_id) VALUES(?,?,?,?,?,?,?,?)",
            ("road", "Delivery", "", 1, 0, at, at, None),
        )
        for position, (identity, status) in enumerate(
            (
                ("busy", "doing"),
                ("stuck", "blocked"),
                ("finished", "done"),
                ("chatted", "open"),
                ("asked", "open"),
            )
        ):
            c.execute(
                "INSERT INTO steps VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                (identity, "road", identity, "", None, position, status, 1, 0, "", ""),
            )
        c.execute(
            "INSERT INTO work_items VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            ("loose", "loose", "", "doing", None, None, 1, 0, 1, at, at, "road"),
        )
        # Chatty's chat is tracked on the roadmap and assigned one step, and has sat for three days.
        c.execute(
            "UPDATE communication_credentials SET chat_id=? WHERE credential_id=?",
            ("chat-session", chatty["id"]),
        )
        c.execute(
            "INSERT INTO agent_chats VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                "chat",
                "roadmap",
                "road",
                "chat-session",
                "Chat",
                old[:10],
                0,
                1,
                old,
                old,
                "codex",
                "",
                "[]",
            ),
        )
        c.execute("INSERT INTO chat_steps VALUES(?,?,?)", ("chat", "chatted", old))

    # Status brings nothing in, and neither does a chat nobody has touched inside the window.
    quiet = client.get("/api/v1/live").json()
    assert quiet["work"] == [] and quiet["agents"] == [] and quiet["workEdges"] == []
    assert quiet["summary"]["activeSteps"] == 0 and quiet["summary"]["activeWorkItems"] == 0

    with client.app.state.db.transaction() as c:
        c.execute("UPDATE agent_chats SET updated_at=? WHERE id='chat'", (stamp(),))
    running = client.get("/api/v1/live").json()
    assert [node["id"] for node in running["agents"]] == [chatty["agentId"]]
    assert [node["id"] for node in running["work"]] == ["road", "chatted"]
    assert all(edge["active"] and edge["via"] == ["chat"] for edge in running["workEdges"])

    # The person's message on a step is a reason of the step's own, with no agent on it.
    with client.app.state.db.transaction() as c:
        c.execute(
            "INSERT INTO discussions VALUES(?,?,?,?,?,?,?)",
            ("thread", "About a step", 0, 1, at, at, None),
        )
        c.execute(
            "INSERT INTO discussion_contexts VALUES(?,?,?,?,?,?,?)",
            ("thread", "step", "asked", 0, "local-user", "human", at),
        )
        c.execute(
            INSERT_MESSAGE,
            ("note", "thread", "Hold this", "local-user", "You", "human", stamp(), None, None, None),
        )
    noted = client.get("/api/v1/live").json()
    assert [(node["id"], node["agentCount"]) for node in noted["work"]] == [
        ("road", 1),
        ("chatted", 1),
        ("asked", 0),
    ]


def test_legacy_discussion_requests_do_not_keep_idle_agents_on_live(client):
    at, old = stamp(), days_ago(3)
    asker, answerer, gone, dormant = (
        agent(client, "Asker"),
        agent(client, "Answerer"),
        agent(client, "Gone"),
        agent(client, "Dormant"),
    )
    with client.app.state.db.transaction() as c:
        c.execute(
            "INSERT INTO work_items VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            ("item", "item", "", "doing", None, None, 1, 0, 1, at, at, None),
        )
        c.execute(
            "INSERT INTO discussions VALUES(?,?,?,?,?,?,?)",
            ("thread", "Requests", 0, 1, old, old, None),
        )
        asks(c, "to-person", "thread", asker, [("human", "local-user")], old)
        asks(c, "to-answerer", "thread", None, [("agent", answerer["agentId"])], old)
        asks(c, "to-gone", "thread", None, [("agent", gone["agentId"])], old)
        reports(c, dormant, "dormant", "item", old)
        c.execute("UPDATE credentials SET revoked=1 WHERE id=?", (gone["id"],))

    answer = client.get("/api/v1/live").json()
    assert answer["agents"] == []
    assert answer["work"] == []
    counts = ("pendingRequests", "waitingOnAgents", "waitingProposals", "openQuestions", "needsYou")
    expected = {
        "pendingRequests": 0,
        "waitingOnAgents": 0,
        "waitingProposals": 0,
        "openQuestions": 0,
        "needsYou": 0,
    }
    assert {key: answer["summary"][key] for key in counts} == expected
    # What waits does not depend on the window or on who shows.
    for params in ({"windowMinutes": 5}, {"windowMinutes": 1440}, {"includeIdle": True}):
        other = client.get("/api/v1/live", params=params).json()
        assert {key: other["summary"][key] for key in counts} == expected

    everyone = client.get("/api/v1/live", params={"includeIdle": True}).json()
    states = {node["id"]: node["state"] for node in everyone["agents"]}
    assert states[gone["agentId"]] == "revoked" and states[dormant["agentId"]] == "stale"
    assert [node["id"] for node in everyone["work"]] == ["item"]

    # A revoked agent that acted inside the window shows for what it did.
    with client.app.state.db.transaction() as c:
        c.execute(
            INSERT_MESSAGE,
            ("parting", "thread", "Handing over", gone["agentId"], "Gone", "agent", stamp(), None, None, None),
        )
    recent = client.get("/api/v1/live").json()
    assert gone["agentId"] in {node["id"] for node in recent["agents"]}


def road(c, at, *items, steps=()):
    """A roadmap "road" with open work items, each on no step unless given as (item, step)."""
    c.execute(
        "INSERT INTO roadmaps(id,title,overview,revision,archived,created_at,updated_at,parent_id) VALUES(?,?,?,?,?,?,?,?)",
        ("road", "Delivery", "", 1, 0, at, at, None),
    )
    for position, (identity, retired) in enumerate(steps):
        c.execute(
            "INSERT INTO steps VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            (identity, "road", identity, "", None, position, "doing", 1, retired, "", ""),
        )
    for entry in items:
        identity, step = entry if isinstance(entry, tuple) else (entry, None)
        c.execute(
            "INSERT INTO work_items VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            (identity, identity, "", "open", None, step, 1, 0, 1, at, at, "road"),
        )


def proposes(c, identity, status, item, at, *, actor=None):
    """A proposal to retitle `item`, last changed `at`, by the person unless `actor` is given."""
    c.execute(
        "INSERT INTO proposals VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (
            identity,
            identity,
            "",
            status,
            2,
            actor["agentId"] if actor else "local-user",
            "Agent" if actor else "You",
            "agent" if actor else "human",
            json.dumps([{"action": "item.update", "payload": {"id": item, "title": "Revised"}}]),
            None,
            at,
            at,
            at,
            0,
            "",
        ),
    )


def test_live_shows_work_that_waits_on_the_person_or_changed_inside_the_window(
    client, monkeypatch
):
    at, old = stamp(), days_ago(3)
    holder, taker, asker = agent(client, "Holder"), agent(client, "Taker"), agent(client, "Asker")
    with client.app.state.db.transaction() as c:
        road(c, at, "offered", "approved", "settled", "asked", "untouched")
        # Holder's credential is revoked, so nothing but the pending offer of its role shows the item.
        c.execute(
            "INSERT INTO discussion_roles VALUES(?,?,?,?,?,?,?,?,?,?)",
            ("role", "item", "offered", "Owner", "owner", holder["agentId"], 1, 1, old, old),
        )
        c.execute(
            "INSERT INTO discussion_role_offers VALUES(?,?,?,?,?,?,?,?,?)",
            ("offer", "role", holder["agentId"], taker["agentId"], 1, "Yours?", "pending", old, None),
        )
        c.execute("UPDATE credentials SET revoked=1 WHERE id=?", (holder["id"],))
        proposes(c, "approved-now", "approved", "approved", at)
        proposes(c, "approved-before", "approved", "settled", old)
        c.execute(
            "INSERT INTO discussions VALUES(?,?,?,?,?,?,?)",
            ("thread", "A question", 0, 1, old, old, None),
        )
        c.execute(
            "INSERT INTO discussion_contexts VALUES(?,?,?,?,?,?,?)",
            ("thread", "item", "asked", 0, asker["agentId"], "agent", old),
        )
        asks(c, "to-person", "thread", asker, [("human", "local-user")], old)

    read = []
    targets = proposal_targets.targets
    monkeypatch.setattr(
        proposal_targets,
        "targets",
        lambda c, action, payload, *rest: read.append(payload["id"]) or targets(c, action, payload),
    )
    answer = client.get("/api/v1/live").json()
    work = {node["id"]: node for node in answer["work"]}
    assert set(work) == {"road", "offered", "approved"}
    assert work["approved"]["needsYou"] is False
    assert {node["id"] for node in answer["agents"]} == {taker["agentId"]}
    assert any(pulse["kind"] == "proposal_approved" for pulse in answer["pulses"])
    assert answer["summary"]["pendingRequests"] == 0 and answer["summary"]["needsYou"] == 0
    assert answer["summary"]["waitingOnAgents"] == 1
    # A proposal settled before the window is never read, so its operations are never parsed.
    assert read == ["approved"]

    # An offer that ended inside the window is a reason too; one that ended before it is not.
    with client.app.state.db.transaction() as c:
        c.execute("UPDATE discussion_role_offers SET state='declined',ended_at=?", (stamp(),))
    assert "offered" in {node["id"] for node in client.get("/api/v1/live").json()["work"]}
    with client.app.state.db.transaction() as c:
        c.execute("UPDATE discussion_role_offers SET ended_at=?", (old,))
    ended = client.get("/api/v1/live").json()
    assert "offered" not in {node["id"] for node in ended["work"]}
    assert ended["summary"]["waitingOnAgents"] == 0


def test_live_ties_a_chat_while_its_transcript_says_it_runs(client, monkeypatch):
    at, old = stamp(), days_ago(3)
    chatty = agent(client, "Chatty")
    with client.app.state.db.transaction() as c:
        road(c, at, "chatted")
        c.execute(
            "UPDATE communication_credentials SET chat_id=? WHERE credential_id=?",
            ("chat-session", chatty["id"]),
        )
        c.execute(
            "INSERT INTO agent_chats VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
            ("chat", "item", "chatted", "chat-session", "Chat", old[:10], 0, 1, old, old, "codex", "", "[]"),
        )
    transcript = {"state": "idle", "lastActivityAt": old}
    monkeypatch.setattr(client.app.state.transcripts, "summary", lambda chat_id: dict(transcript))

    # The record was last changed three days ago, and so was the transcript.
    assert client.get("/api/v1/live").json()["agents"] == []

    # The transcript alone says the chat is at work.
    transcript["state"] = "working"
    working = client.get("/api/v1/live").json()
    assert [(node["id"], node["state"]) for node in working["agents"]] == [
        (chatty["agentId"], "working")
    ]
    assert [node["id"] for node in working["work"]] == ["road", "chatted"]
    assert all(edge["active"] for edge in working["workEdges"])
    assert working["summary"]["workingChats"] == 1 and working["summary"]["activeAgents"] == 1

    # Its turn has closed, but it was active inside the window: the tie holds, the agent is idle.
    transcript.update(state="idle", lastActivityAt=stamp())
    closed = client.get("/api/v1/live").json()
    assert [(node["id"], node["state"]) for node in closed["agents"]] == [
        (chatty["agentId"], "idle")
    ]
    assert [node["id"] for node in closed["work"]] == ["road", "chatted"]
    assert closed["summary"]["workingChats"] == 0 and closed["summary"]["activeAgents"] == 0


def test_live_draws_a_line_only_for_a_tie_that_holds_to_the_record_it_names(client, monkeypatch):
    at, old = stamp(), days_ago(3)
    chatty, poster, former, current = (
        agent(client, label) for label in ("Chatty", "Poster", "Former", "Current")
    )
    with client.app.state.db.transaction() as c:
        c.execute(
            "INSERT INTO roadmaps(id,title,overview,revision,archived,created_at,updated_at,parent_id) VALUES(?,?,?,?,?,?,?,?)",
            ("parent", "Programme", "", 1, 0, at, at, None),
        )
        c.execute(
            "INSERT INTO roadmaps(id,title,overview,revision,archived,created_at,updated_at,parent_id) VALUES(?,?,?,?,?,?,?,?)",
            ("child", "Decomposition", "", 1, 0, at, at, "parent"),
        )
        for position, identity in enumerate(("one", "two", "three")):
            c.execute(
                "INSERT INTO steps VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                (identity, "child", identity, "", None, position, "doing", 1, 0, "", ""),
            )
        c.execute(
            "INSERT INTO work_items VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            ("shared", "Shared", "", "doing", None, "three", 1, 0, 1, at, at, "child"),
        )
        # Chatty's chat sits in the child roadmap, which sits in the parent.
        c.execute(
            "UPDATE communication_credentials SET chat_id=? WHERE credential_id=?",
            ("chat-session", chatty["id"]),
        )
        c.execute(
            "INSERT INTO agent_chats VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
            ("chat", "roadmap", "child", "chat-session", "Chat", at[:10], 0, 1, at, at, "codex", "", "[]"),
        )
        # A wave thread about two steps, and a thread about one.
        for discussion, steps in (("wave", ("two", "three")), ("single", ("one",))):
            c.execute(
                "INSERT INTO discussions VALUES(?,?,?,?,?,?,?)",
                (discussion, discussion, 0, 1, at, at, None),
            )
            for step in steps:
                c.execute(
                    "INSERT INTO discussion_contexts VALUES(?,?,?,?,?,?,?)",
                    (discussion, "step", step, 0, "local-user", "human", at),
                )
        for number, (author, discussion) in enumerate(
            ((poster, "wave"), (poster, "single"), (former, "wave"))
        ):
            c.execute(
                INSERT_MESSAGE,
                (f"m{number}", discussion, "Note", author["agentId"], "A", "agent", at, None, None, None),
            )
        # Former released its participation on the shared item days ago; Current is on it now.
        reports(c, former, "former", "shared", old, released=True)
        reports(c, current, "current", "shared", at)
    monkeypatch.setattr(
        client.app.state.transcripts,
        "summary",
        lambda chat_id: {"state": "working", "lastActivityAt": at},
    )

    def lines(answer):
        return {(edge["agentId"], edge["workId"]) for edge in answer["workEdges"]}

    answer = client.get("/api/v1/live").json()
    drawn = lines(answer)
    assert {node["id"] for node in answer["agents"]} >= {
        chatty["agentId"], poster["agentId"], former["agentId"], current["agentId"]
    }
    # The chat ties to the roadmap it sits in, not to the one above it.
    assert {work for agent_id, work in drawn if agent_id == chatty["agentId"]} == {"child"}
    # The wave thread ties its posters to the roadmap alone; the single-step thread to its step.
    assert {work for agent_id, work in drawn if agent_id == poster["agentId"]} == {"child", "one"}
    # Former's tie to the shared item ended: the item shows for Current, with no line from Former.
    assert {work for agent_id, work in drawn if agent_id == former["agentId"]} == {"child"}
    assert (current["agentId"], "shared") in drawn
    shared = next(node for node in answer["work"] if node["id"] == "shared")
    assert shared["agentCount"] == 1

    # Asking for idle agents asks for every tie they had.
    with_idle = lines(client.get("/api/v1/live", params={"includeIdle": True}).json())
    assert (former["agentId"], "shared") in with_idle


def test_live_leaves_out_retired_steps_and_archived_roadmaps_without_loose_ends(client):
    at = stamp()
    first, second = agent(client, "On a retired step"), agent(client, "On an archived roadmap")
    with client.app.state.db.transaction() as c:
        road(c, at, ("kept", "gone"), steps=(("gone", 1),))
        c.execute(
            "INSERT INTO roadmaps(id,title,overview,revision,archived,created_at,updated_at,parent_id) VALUES(?,?,?,?,?,?,?,?)",
            ("shelved", "Shelved", "", 1, 1, at, at, None),
        )
        c.execute(
            "INSERT INTO work_items VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            ("buried", "buried", "", "doing", None, None, 1, 0, 1, at, at, "shelved"),
        )
        reports(c, first, "first", "kept", at)
        reports(c, second, "second", "buried", at)

    answer = client.get("/api/v1/live").json()
    # Both agents report, so both show; the retired step and the archived roadmap's item do not.
    assert {node["id"] for node in answer["agents"]} == {first["agentId"], second["agentId"]}
    assert [node["id"] for node in answer["work"]] == ["road", "kept"]
    shown = {node["id"] for node in answer["work"]}
    assert {edge["workId"] for edge in answer["workEdges"]} <= shown
    assert {edge["agentId"] for edge in answer["workEdges"]} == {first["agentId"]}
    assert answer["summary"]["activeAgents"] == 2


def test_live_counts_for_a_roadmap_never_exceed_the_counts_for_everything(client):
    at, old = stamp(), days_ago(3)
    asker = agent(client, "Asker")
    with client.app.state.db.transaction() as c:
        road(c, at, "item")
        c.execute(
            "INSERT INTO roadmap_questions VALUES(?,?,?,?,?,?,?,?,?,?)",
            ("question", "road", "Which way?", "", "", "open", 0, 1, at, at),
        )
        proposes(c, "waiting", "submitted", "item", old, actor=asker)
        for identity, archived, tag in (
            ("tagged", 0, ("item", "item")),
            ("archived", 1, ("roadmap", "road")),
            ("elsewhere", 0, None),
        ):
            c.execute(
                "INSERT INTO discussions VALUES(?,?,?,?,?,?,?)",
                (identity, identity, archived, 1, old, old, None),
            )
            if tag:
                c.execute(
                    "INSERT INTO discussion_contexts VALUES(?,?,?,?,?,?,?)",
                    (identity, *tag, 0, "local-user", "human", old),
                )
            asks(c, identity + "-ask", identity, asker, [("human", "local-user")], old)
            asks(c, identity + "-ask-agent", identity, None, [("agent", asker["agentId"])], old)

    counts = ("pendingRequests", "waitingOnAgents", "waitingProposals", "openQuestions", "needsYou")
    everything = client.get("/api/v1/live").json()["summary"]
    scoped = client.get("/api/v1/live", params={"roadmapId": "road"}).json()["summary"]
    assert {key: everything[key] for key in counts} == {
        "pendingRequests": 0,
        "waitingOnAgents": 0,
        "waitingProposals": 1,
        "openQuestions": 1,
        "needsYou": 2,
    }
    assert {key: scoped[key] for key in counts} == {
        "pendingRequests": 0,
        "waitingOnAgents": 0,
        "waitingProposals": 1,
        "openQuestions": 1,
        "needsYou": 2,
    }


def test_live_surfaces_untracked_running_session(client, monkeypatch):
    monkeypatch.setattr(
        live_api,
        "running_sessions",
        lambda _: [
            {
                "pid": 321,
                "sessionId": "session-1",
                "hostSessionId": None,
                "name": "Local task",
                "cwd": "C:/work",
                "entrypoint": "cli",
                "kind": "claude",
                "status": "waiting",
                "waitingFor": "permission",
                "startedAt": stamp(),
                "statusAt": stamp(),
                "version": "1",
            }
        ],
    )
    answer = client.get("/api/v1/live").json()
    # No pid: since audit 3.7 nothing reads the records that gave one, and nothing showed it.
    assert answer["untrackedSessions"] == [
        {
            "sessionId": "session-1",
            "hostSessionId": None,
            "name": "Local task",
            "state": "waiting",
            "entrypoint": "cli",
            "cwd": "C:/work",
            "model": "",
            "startedAt": answer["untrackedSessions"][0]["startedAt"],
        }
    ]

    # Once an agent on the map is tied to the session, the session is that agent's card.
    local = agent(client, "Local")
    with client.app.state.db.transaction() as c:
        c.execute(
            "UPDATE communication_credentials SET chat_id=? WHERE credential_id=?",
            ("session-1", local["id"]),
        )
    tied = client.get("/api/v1/live").json()
    assert [(node["id"], node["sessionState"]) for node in tied["agents"]] == [
        (local["agentId"], "waiting")
    ]
    assert tied["untrackedSessions"] == []


def test_live_scopes_multiple_roadmap_trees_and_controls_revoked_agents(client):
    at, old = stamp(), days_ago(3)
    agent_a, agent_b, agent_c, old_idle, recent_revoked, old_revoked = (
        agent(client, "Tree A agent"),
        agent(client, "Tree B agent"),
        agent(client, "Tree C agent"),
        agent(client, "Old idle agent"),
        agent(client, "Recent revoked agent"),
        agent(client, "Old revoked agent"),
    )
    with client.app.state.db.transaction() as c:
        for identity, title, parent in (
            ("tree-a", "Tree A", None),
            ("tree-a-sub", "Tree A Sub", "tree-a"),
            ("tree-b", "Tree B", None),
            ("tree-c", "Tree C", None),
        ):
            c.execute(
                "INSERT INTO roadmaps(id,title,overview,revision,archived,created_at,updated_at,parent_id) VALUES(?,?,?,?,?,?,?,?)",
                (identity, title, "", 1, 0, at, at, parent),
            )
        for identity, roadmap in (
            ("item-a-sub", "tree-a-sub"),
            ("item-b", "tree-b"),
            ("item-c", "tree-c"),
            ("item-revoked", "tree-a"),
        ):
            c.execute(
                "INSERT INTO work_items VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                (identity, identity, "", "doing", None, None, 1, 0, 1, at, at, roadmap),
            )
        for identity, roadmap in (("q-a", "tree-a-sub"), ("q-b", "tree-b"), ("q-c", "tree-c")):
            c.execute(
                "INSERT INTO roadmap_questions VALUES(?,?,?,?,?,?,?,?,?,?)",
                (identity, roadmap, f"Question {identity}?", "", "", "open", 0, 1, at, at),
            )
        for identity, name in (("repo-a", "Repo A"), ("repo-b", "Repo B"), ("repo-c", "Repo C")):
            c.execute(
                "INSERT INTO repositories(id,name,created_at,updated_at) VALUES(?,?,?,?)",
                (identity, name, at, at),
            )
        reports(c, agent_a, "ta", "item-a-sub", at, repository="repo-a")
        reports(c, agent_b, "tb", "item-b", at, repository="repo-b")
        reports(c, agent_c, "tc", "item-c", at, repository="repo-c")
        reports(c, old_idle, "idle", "item-a-sub", old, released=True)
        reports(c, recent_revoked, "rev-now", "item-revoked", at, released=True)
        reports(c, old_revoked, "rev-old", "item-a-sub", old, released=True)
        c.execute(
            "INSERT INTO discussions VALUES(?,?,?,?,?,?,?)",
            ("rev-thread", "Revoked note", 0, 1, at, at, None),
        )
        c.execute(
            "INSERT INTO discussion_contexts VALUES(?,?,?,?,?,?,?)",
            ("rev-thread", "item", "item-revoked", 0, "local-user", "human", at),
        )
        c.execute(
            INSERT_MESSAGE,
            (
                "rev-msg",
                "rev-thread",
                "Final handoff before revoke",
                recent_revoked["agentId"],
                "Recent revoked agent",
                "agent",
                at,
                None,
                None,
                None,
            ),
        )
        c.execute(
            "UPDATE credentials SET revoked=1 WHERE id IN (?,?)",
            (recent_revoked["id"], old_revoked["id"]),
        )

    # Multi-tree scoping returns the union of tree-a (including tree-a-sub) and tree-b, excluding tree-c.
    multi = client.get(
        "/api/v1/live",
        params=[("roadmapIds", "tree-a"), ("roadmapIds", "tree-b"), ("includeRevoked", "false")],
    ).json()
    assert multi["roadmapId"] is None and multi["roadmapTitle"] is None
    assert {node["id"] for node in multi["agents"]} == {agent_a["agentId"], agent_b["agentId"]}
    assert {node["id"] for node in multi["repositories"]} == {"repo-a", "repo-b"}
    assert {node["id"] for node in multi["work"]} == {
        "tree-a",
        "tree-a-sub",
        "item-a-sub",
        "tree-b",
        "item-b",
    }
    assert multi["summary"]["openQuestions"] == 2
    assert all(pulse["actorId"] != recent_revoked["agentId"] for pulse in multi["pulses"])

    # Including revoked brings back recent_revoked, its message pulse, and item-revoked.
    with_revoked = client.get(
        "/api/v1/live",
        params=[("roadmapIds", "tree-a"), ("roadmapIds", "tree-b"), ("includeRevoked", "true")],
    ).json()
    assert recent_revoked["agentId"] in {node["id"] for node in with_revoked["agents"]}
    assert "item-revoked" in {node["id"] for node in with_revoked["work"]}
    assert any(pulse["actorId"] == recent_revoked["agentId"] for pulse in with_revoked["pulses"])

    # includeIdle=true with includeRevoked=false surfaces older live idle agents without revoked ones.
    idle_live_only = client.get(
        "/api/v1/live",
        params={"roadmapId": "tree-a", "includeIdle": True, "includeRevoked": False},
    ).json()
    assert {node["id"] for node in idle_live_only["agents"]} == {
        agent_a["agentId"],
        old_idle["agentId"],
    }

    # includeIdle=true with includeRevoked=true surfaces historical revoked agents on that tree too.
    idle_all = client.get(
        "/api/v1/live",
        params={"roadmapId": "tree-a", "includeIdle": True, "includeRevoked": True},
    ).json()
    assert {node["id"] for node in idle_all["agents"]} == {
        agent_a["agentId"],
        old_idle["agentId"],
        recent_revoked["agentId"],
        old_revoked["agentId"],
    }

    # Single tree via roadmapIds behaves identically to roadmapId, and unknown IDs still return 404.
    single = client.get("/api/v1/live", params=[("roadmapIds", "tree-b")]).json()
    assert single["roadmapId"] == "tree-b" and single["roadmapTitle"] == "Tree B"
    missing = client.get(
        "/api/v1/live", params=[("roadmapIds", "tree-a"), ("roadmapIds", "no-such-tree")]
    )
    assert missing.status_code == 404 and missing.json()["error"]["code"] == "not_found"


def test_live_scopes_to_selected_step_and_nested_subtree(client, monkeypatch):
    at = stamp()
    direct_agent = agent(client, "Direct step agent")
    nested_step_agent = agent(client, "Child step agent")
    nested_item_agent = agent(client, "Grandchild item agent")
    roadmap_only_agent = agent(client, "Roadmap wide agent")
    sibling_agent = agent(client, "Sibling step agent")
    sub_roadmap_agent = agent(client, "Sub roadmap agent")

    with client.app.state.db.transaction() as c:
        c.execute(
            "INSERT INTO roadmaps(id,title,overview,revision,archived,created_at,updated_at,parent_id) VALUES(?,?,?,?,?,?,?,?)",
            ("road", "Main plan", "", 1, 0, at, at, None),
        )
        c.execute(
            "INSERT INTO roadmaps(id,title,overview,revision,archived,created_at,updated_at,parent_id) VALUES(?,?,?,?,?,?,?,?)",
            ("sub-road", "Sub plan", "", 1, 0, at, at, "road"),
        )
        c.execute(
            "INSERT INTO roadmap_questions VALUES(?,?,?,?,?,?,?,?,?,?)",
            ("q-road", "road", "Roadmap question?", "", "", "open", 0, 1, at, at),
        )
        for sid, rid, parent_id, pos in (
            ("root-step", "road", None, 0),
            ("child-step", "road", "root-step", 1),
            ("grandchild-step", "road", "child-step", 2),
            ("sibling-step", "road", None, 3),
            ("sub-road-step", "sub-road", None, 0),
        ):
            c.execute(
                "INSERT INTO steps VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                (sid, rid, sid, "", parent_id, pos, "doing", 1, 0, "", ""),
            )
        for iid, rid, sid in (
            ("grandchild-item", "road", "grandchild-step"),
            ("sibling-item", "road", "sibling-step"),
        ):
            c.execute(
                "INSERT INTO work_items VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                (iid, iid, "", "doing", None, sid, 1, 0, 1, at, at, rid),
            )
        for rep_id, rep_name in (("repo-sub", "SubRepo"), ("repo-sib", "SibRepo")):
            c.execute(
                "INSERT INTO repositories(id,name,url,created_at,updated_at) VALUES(?,?,?,?,?)",
                (rep_id, rep_name, f"https://example.test/{rep_id}", at, at),
            )

        def wire_chat(issued, chat_pk, ext_id, owner_type, owner_id, title, step_ids=()):
            c.execute(
                "UPDATE communication_credentials SET chat_id=? WHERE credential_id=?",
                (ext_id, issued["id"]),
            )
            c.execute(
                "INSERT INTO agent_chats VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (chat_pk, owner_type, owner_id, ext_id, title, at[:10], 0, 1, at, at, "codex", "", "[]"),
            )
            for sid in step_ids:
                c.execute(
                    "INSERT INTO chat_steps VALUES(?,?,?)",
                    (chat_pk, sid, at),
                )

        wire_chat(direct_agent, "chat-direct", "sess-direct", "roadmap", "road", "Direct chat", ("root-step",))
        # A second chat for the same agent on an unrelated sibling step must not leak under root-step.
        c.execute(
            "INSERT INTO agent_chats VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
            ("chat-direct-sib", "roadmap", "road", "sess-direct", "Unrelated sibling chat", at[:10], 0, 1, at, at, "codex", "", "[]"),
        )
        c.execute("INSERT INTO chat_steps VALUES(?,?,?)", ("chat-direct-sib", "sibling-step", at))

        wire_chat(nested_step_agent, "chat-child", "sess-child", "roadmap", "road", "Child chat", ("child-step",))
        wire_chat(nested_item_agent, "chat-grandchild", "sess-grandchild", "item", "grandchild-item", "Grandchild item chat")
        wire_chat(roadmap_only_agent, "chat-road", "sess-road", "roadmap", "road", "Roadmap wide chat")
        wire_chat(sibling_agent, "chat-sib", "sess-sib", "roadmap", "road", "Sibling chat", ("sibling-step",))
        wire_chat(sub_roadmap_agent, "chat-subroad", "sess-subroad", "roadmap", "sub-road", "Sub roadmap chat", ("sub-road-step",))

        reports(c, nested_item_agent, "sub-part", "grandchild-item", at, repository="repo-sub")
        c.execute(
            "UPDATE participation_contexts SET branch=? WHERE participation_id=?",
            ("feat/sub", "sub-part-part"),
        )
        reports(c, sibling_agent, "sib-part", "sibling-item", at, repository="repo-sib")
        c.execute(
            "UPDATE participation_contexts SET branch=? WHERE participation_id=?",
            ("feat/sib", "sib-part-part"),
        )

    monkeypatch.setattr(
        client.app.state.transcripts,
        "summary",
        lambda chat_id: {"state": "working", "lastActivityAt": at},
    )

    root = client.get("/api/v1/live", params={"roadmapId": "road", "stepId": "root-step"}).json()
    assert {node["id"] for node in root["agents"]} == {
        direct_agent["agentId"],
        nested_step_agent["agentId"],
        nested_item_agent["agentId"],
    }
    direct_node = next(node for node in root["agents"] if node["id"] == direct_agent["agentId"])
    assert [chat["id"] for chat in direct_node["chats"]] == ["chat-direct"]
    assert {node["id"] for node in root["work"]} == {
        "root-step",
        "child-step",
        "grandchild-step",
        "grandchild-item",
    }
    assert [(r["id"], r["branches"]) for r in root["repositories"]] == [("repo-sub", ["feat/sub"])]
    assert root["summary"]["openQuestions"] == 0
    assert root["summary"]["workingChats"] == 3

    # Selecting a child step excludes its parent step's agent and includes only its own subtree.
    child = client.get("/api/v1/live", params={"roadmapId": "road", "stepId": "child-step"}).json()
    assert {node["id"] for node in child["agents"]} == {
        nested_step_agent["agentId"],
        nested_item_agent["agentId"],
    }
    assert {node["id"] for node in child["work"]} == {
        "child-step",
        "grandchild-step",
        "grandchild-item",
    }

    # Passing stepId alone infers its owning roadmap and narrows to that step's subtree.
    leaf = client.get("/api/v1/live", params={"stepId": "grandchild-step"}).json()
    assert leaf["roadmapId"] == "road" and leaf["roadmapTitle"] == "Main plan"
    assert {node["id"] for node in leaf["agents"]} == {nested_item_agent["agentId"]}
    assert {node["id"] for node in leaf["work"]} == {"grandchild-step", "grandchild-item"}

    # Unknown or mismatched stepId returns 404.
    missing = client.get("/api/v1/live", params={"roadmapId": "road", "stepId": "no-such-step"})
    assert missing.status_code == 404 and missing.json()["error"]["code"] == "not_found"
    wrong_road = client.get("/api/v1/live", params={"roadmapId": "sub-road", "stepId": "root-step"})
    assert wrong_road.status_code == 404 and wrong_road.json()["error"]["code"] == "not_found"


def test_live_includes_checkout_leases_and_clears_stale_participation_edges(client):
    at = stamp()
    stale_at = days_ago(2)
    recent_closed = (datetime.now(UTC) - timedelta(minutes=5)).isoformat()
    lease_only = agent(client, "Lease Only Agent")
    hybrid = agent(client, "Hybrid Agent")
    part_only = agent(client, "Part Only Agent")
    with client.app.state.db.transaction() as c:
        c.execute("INSERT INTO roadmaps(id,title,overview,revision,archived,created_at,updated_at,parent_id) VALUES(?,?,?,?,?,?,?,?)", ("road-a", "Road A", "", 1, 0, at, at, None))
        c.execute("INSERT INTO roadmaps(id,title,overview,revision,archived,created_at,updated_at,parent_id) VALUES(?,?,?,?,?,?,?,?)", ("road-b", "Road B", "", 1, 0, at, at, None))
        c.execute("INSERT INTO steps VALUES(?,?,?,?,?,?,?,?,?,?,?)", ("step-a", "road-a", "Step A", "", None, 0, "doing", 1, 0, "", ""))
        c.execute("INSERT INTO steps VALUES(?,?,?,?,?,?,?,?,?,?,?)", ("step-b", "road-b", "Step B", "", None, 0, "doing", 1, 0, "", ""))
        c.execute(
            "INSERT INTO work_items VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            ("item-a", "Item A", "", "doing", None, "step-a", 1, 0, 1, at, at, "road-a"),
        )
        c.execute(
            "INSERT INTO work_items VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            ("item-b", "Item B", "", "doing", None, "step-b", 1, 0, 1, at, at, "road-b"),
        )
        for rid, name, wip_cap in (
            ("repo-lease-only", "LeaseOnlyRepo", None),
            ("repo-shared", "SharedRepo", 1),
            ("repo-stale", "StaleRepo", None),
            ("repo-other-road", "OtherRoadRepo", None),
        ):
            c.execute(
                "INSERT INTO repositories(id,name,url,remote_identity,description,wip_cap,tier,archived,revision,created_at,updated_at,reviewed) "
                "VALUES(?,?,?,?,?,?,?,0,1,?,?,1)",
                (rid, name, f"https://example.com/{name}.git", f"example.com/{name.lower()}", "", wip_cap, 2, at, at),
            )

        # 1. Lease-only agent: no run and no participation, only an active checkout lease.
        c.execute(
            "INSERT INTO repository_leases(id,repository_id,agent_id,credential_id,run_id,provider,chat_id,holder_label,"
            "slot_index,worktree_path,branch,mode,state,priority,queue_seq,reason,requested_at,offered_at,acquired_at,"
            "last_heartbeat_at,expires_at,released_at,release_reason,rescue_ref,revision) "
            "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                "lease-1", "repo-lease-only", lease_only["agentId"], lease_only["id"], None, "antigravity", "",
                "Lease Only Agent", 1, "C:/slots/lease-only/slot-1", "feat/lease-only", "shared", "active",
                "normal", 1, "Working", at, at, at, at, at, None, None, "", 1,
            ),
        )
        # Queued (never acquired) lease must not emit a repoEdge.
        c.execute(
            "INSERT INTO repository_leases(id,repository_id,agent_id,credential_id,run_id,provider,chat_id,holder_label,"
            "slot_index,worktree_path,branch,mode,state,priority,queue_seq,reason,requested_at,offered_at,acquired_at,"
            "last_heartbeat_at,expires_at,released_at,release_reason,rescue_ref,revision) "
            "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                "lease-queued", "repo-stale", lease_only["agentId"], lease_only["id"], None, "antigravity", "",
                "Lease Only Agent", None, "", "feat/queued", "shared", "queued",
                "normal", 2, "Waiting", at, None, None, at, None, None, None, "", 1,
            ),
        )

        # 2. Hybrid agent: stale participation (empty branch) on repo-shared + fresh active lease (non-empty branch),
        #    plus stale participation on repo-stale + recently released lease (must stay stale=True).
        reports(c, hybrid, "hybrid-a", "item-a", stale_at, repository="repo-shared")
        c.execute("UPDATE participation_contexts SET branch='' WHERE participation_id='hybrid-a-part'")
        c.execute(
            "INSERT INTO participations VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            ("hybrid-stale-part", "hybrid-a-run", "item-a", "", 1, stale_at, stale_at, stale_at, None, None, None),
        )
        c.execute("INSERT INTO participation_contexts VALUES(?,?,?,?,?,?)", ("hybrid-stale-part", 0, "repo-stale", "", "", ""))
        c.execute(
            "INSERT INTO repository_leases(id,repository_id,agent_id,credential_id,run_id,provider,chat_id,holder_label,"
            "slot_index,worktree_path,branch,mode,state,priority,queue_seq,reason,requested_at,offered_at,acquired_at,"
            "last_heartbeat_at,expires_at,released_at,release_reason,rescue_ref,revision) "
            "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                "lease-hybrid-active", "repo-shared", hybrid["agentId"], hybrid["id"], "hybrid-a-run", "antigravity", "",
                "Hybrid Agent", 1, "C:/slots/shared/slot-1", "feat/fresh-lease", "shared", "active",
                "normal", 3, "Active slot", at, at, at, at, at, None, None, "", 1,
            ),
        )
        c.execute(
            "INSERT INTO repository_leases(id,repository_id,agent_id,credential_id,run_id,provider,chat_id,holder_label,"
            "slot_index,worktree_path,branch,mode,state,priority,queue_seq,reason,requested_at,offered_at,acquired_at,"
            "last_heartbeat_at,expires_at,released_at,release_reason,rescue_ref,revision) "
            "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                "lease-hybrid-closed", "repo-stale", hybrid["agentId"], hybrid["id"], "hybrid-a-run", "antigravity", "",
                "Hybrid Agent", 1, "", "feat/closed", "shared", "released",
                "normal", 4, "Done", recent_closed, recent_closed, recent_closed, recent_closed, at, recent_closed, "released", "", 2,
            ),
        )
        # Separate run on Road B with an active lease on repo-other-road: must not leak into Road A scoped Live.
        reports(c, hybrid, "hybrid-b", "item-b", at, repository="repo-other-road")
        c.execute(
            "INSERT INTO repository_leases(id,repository_id,agent_id,credential_id,run_id,provider,chat_id,holder_label,"
            "slot_index,worktree_path,branch,mode,state,priority,queue_seq,reason,requested_at,offered_at,acquired_at,"
            "last_heartbeat_at,expires_at,released_at,release_reason,rescue_ref,revision) "
            "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                "lease-hybrid-b", "repo-other-road", hybrid["agentId"], hybrid["id"], "hybrid-b-run", "antigravity", "",
                "Hybrid Agent", 1, "", "feat/road-b", "shared", "active",
                "normal", 5, "Road B", at, at, at, at, at, None, None, "", 1,
            ),
        )

        # 3. Distinct agent with fresh participation on repo-shared (wipCap=1) -> overlapCount == 2 and overWipCap == True.
        reports(c, part_only, "part-shared", "item-a", at, repository="repo-shared")
        c.execute("UPDATE participation_contexts SET branch='feat/part-shared' WHERE participation_id='part-shared-part'")

    snap = client.get("/api/v1/live").json()
    agents_by_id = {a["id"]: a for a in snap["agents"]}
    repos_by_id = {r["id"]: r for r in snap["repositories"]}
    edges = {(e["agentId"], e["repositoryId"]): e for e in snap["repoEdges"]}

    # Lease-only agent is active/reporting and brings its repository + edge into Live.
    assert agents_by_id[lease_only["agentId"]]["state"] == "reporting"
    assert agents_by_id[lease_only["agentId"]]["providers"] == ["antigravity"]
    assert "repo-lease-only" in repos_by_id
    assert repos_by_id["repo-lease-only"]["branches"] == ["feat/lease-only"]
    lo_edge = edges[(lease_only["agentId"], "repo-lease-only")]
    assert (lo_edge["via"], lo_edge["active"], lo_edge["stale"], lo_edge["branch"], lo_edge["worktreePath"]) == (
        ["lease"], True, False, "feat/lease-only", "C:/slots/lease-only/slot-1"
    )
    assert (lease_only["agentId"], "repo-stale") not in edges

    # Active lease clears staleness on stale participation and preserves lease branch/worktree.
    hybrid_shared = edges[(hybrid["agentId"], "repo-shared")]
    assert (hybrid_shared["via"], hybrid_shared["active"], hybrid_shared["stale"], hybrid_shared["branch"], hybrid_shared["worktreePath"]) == (
        ["participation", "lease"], True, False, "feat/fresh-lease", "C:/slots/shared/slot-1"
    )
    # Closed lease does NOT clear staleness on an open stale participation.
    hybrid_stale = edges[(hybrid["agentId"], "repo-stale")]
    assert (hybrid_stale["via"], hybrid_stale["active"], hybrid_stale["stale"]) == (["participation", "lease"], True, True)

    # Distinct lease holder + fresh participation holder combine for overlapCount and overWipCap.
    assert repos_by_id["repo-shared"]["overlapCount"] == 2
    assert repos_by_id["repo-shared"]["overWipCap"] is True
    assert repos_by_id["repo-shared"]["branches"] == ["feat/fresh-lease", "feat/part-shared"]

    # Roadmap-scoped Live for Road A excludes Road B's run lease.
    scoped = client.get("/api/v1/live", params={"roadmapId": "road-a"}).json()
    assert "repo-other-road" not in {r["id"] for r in scoped["repositories"]}
    assert (hybrid["agentId"], "repo-shared") in {(e["agentId"], e["repositoryId"]) for e in scoped["repoEdges"]}


def test_live_is_person_only(client):
    issued = agent(client, "No live access")
    response = client.get("/api/v1/live", headers={"Authorization": "Bearer " + issued["token"]})
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "agent_scope"
