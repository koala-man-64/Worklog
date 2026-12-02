"""API and Review behavior for roadmap-owned to-do lists and items."""

import uuid

import pytest
from fastapi.testclient import TestClient
from worklog.app import create_app

ORIGIN = "http://127.0.0.1:8877"


class Actor:
    def __init__(self, client):
        self.client = client

    def call(self, method, path, payload=None, *, expected=200):
        headers = {"Idempotency-Key": str(uuid.uuid4())} if method != "GET" else {}
        kwargs = {"json": payload} if payload is not None else {}
        response = self.client.request(method, "/api/v1" + path, headers=headers, **kwargs)
        assert response.status_code == expected, response.text
        return response.json()


@pytest.fixture
def world(tmp_path):
    app = create_app(tmp_path, testing=True)
    with TestClient(app, base_url=ORIGIN) as person_client:
        person_client.headers["Origin"] = ORIGIN
        bootstrap = person_client.post("/api/v1/session/bootstrap", headers={"X-Worklog-Bootstrap": "1"}, json={})
        assert bootstrap.status_code == 200, bootstrap.text
        person_client.headers["X-CSRF-Token"] = bootstrap.json()["csrfToken"]
        person = Actor(person_client)

        credential = person.call("POST", "/credentials", {"label": "Todo review agent"})
        agent_client = TestClient(app, base_url=ORIGIN)
        agent_client.headers["Authorization"] = "Bearer " + credential["token"]
        agent = Actor(agent_client)
        try:
            yield app, person, agent
        finally:
            agent_client.close()


def create_roadmap(person, title="Plan"):
    return person.call("POST", "/roadmaps", {"title": title})


def create_list(person, roadmap_id, title="Tasks"):
    return person.call("POST", f"/roadmaps/{roadmap_id}/todo-lists", {"title": title})


def create_item(person, list_id, text):
    return person.call("POST", f"/todo-lists/{list_id}/items", {"text": text})


def assert_error(result, code):
    assert result["error"]["code"] == code


def test_lists_are_roadmap_scoped_paginated_and_count_only_active_items(world):
    _, person, _ = world
    first_roadmap = create_roadmap(person, "Parser")
    second_roadmap = create_roadmap(person, "Storage")
    first_list = create_list(person, first_roadmap["id"], "Build")
    second_list = create_list(person, first_roadmap["id"], "Review")
    other_list = create_list(person, second_roadmap["id"], "Independent")

    completed = create_item(person, first_list["id"], "Build the package")
    archived = create_item(person, first_list["id"], "Remove temporary files")
    active = create_item(person, second_list["id"], "Review the diff")
    person.call("PATCH", f"/todo-items/{completed['id']}", {"revision": 1, "completed": True})
    archived = person.call("POST", f"/todo-items/{archived['id']}/archive", {"revision": 1})
    assert archived["archived"] is True

    listed = person.call("GET", f"/roadmaps/{first_roadmap['id']}/todo-lists")
    assert (listed["total"], listed["limit"], listed["offset"]) == (2, 50, 0)
    assert len(listed["items"]) == 2
    page_one = person.call("GET", f"/roadmaps/{first_roadmap['id']}/todo-lists?archived=false&limit=1&offset=0")
    page_two = person.call("GET", f"/roadmaps/{first_roadmap['id']}/todo-lists?limit=1&offset=1")
    assert page_one["total"] == page_two["total"] == 2
    assert len(page_one["items"]) == len(page_two["items"]) == 1
    assert {page_one["items"][0]["id"], page_two["items"][0]["id"]} == {first_list["id"], second_list["id"]}

    summary = next(row for row in listed["items"] if row["id"] == first_list["id"])
    assert {"id", "roadmapId", "title", "archived", "revision", "itemCount", "completedCount"} <= set(summary)
    assert (summary["roadmapId"], summary["revision"], summary["itemCount"], summary["completedCount"]) == (
        first_roadmap["id"], first_list["revision"], 1, 1,
    )
    assert summary["archived"] is False

    detail = person.call("GET", f"/todo-lists/{first_list['id']}")
    assert set(detail) == set(summary) | {"items"}
    by_id = {item["id"]: item for item in detail["items"]}
    assert set(by_id) == {completed["id"], archived["id"]}
    assert by_id[completed["id"]]["completed"] is True
    assert by_id[archived["id"]]["archived"] is True
    assert {
        "id", "todoListId", "roadmapId", "text", "completed", "archived", "revision",
    } <= set(by_id[archived["id"]])
    assert by_id[archived["id"]]["todoListId"] == first_list["id"]
    assert by_id[archived["id"]]["roadmapId"] == first_roadmap["id"]

    other = person.call("GET", f"/roadmaps/{second_roadmap['id']}/todo-lists")
    assert [row["id"] for row in other["items"]] == [other_list["id"]]
    assert active["todoListId"] == second_list["id"]


def test_mutations_use_independent_revisions_and_archived_records_are_read_only(world):
    _, person, _ = world
    roadmap = create_roadmap(person)
    todo_list = create_list(person, roadmap["id"])
    item = create_item(person, todo_list["id"], "Draft the checklist")

    renamed = person.call("PATCH", f"/todo-lists/{todo_list['id']}", {
        "revision": todo_list["revision"], "title": "Release checklist",
    })
    assert renamed["revision"] == todo_list["revision"] + 1
    stale_list = person.call("PATCH", f"/todo-lists/{todo_list['id']}", {
        "revision": todo_list["revision"], "title": "Stale title",
    }, expected=409)
    assert_error(stale_list, "conflict")

    edited = person.call("PATCH", f"/todo-items/{item['id']}", {
        "revision": item["revision"], "text": "Draft and check the release list",
    })
    assert (edited["revision"], edited["completed"]) == (item["revision"] + 1, False)
    current_list = person.call("GET", f"/todo-lists/{todo_list['id']}")
    assert current_list["revision"] == renamed["revision"]

    completed = person.call("PATCH", f"/todo-items/{item['id']}", {
        "revision": edited["revision"], "text": edited["text"], "completed": True,
    })
    reopened_item = person.call("PATCH", f"/todo-items/{item['id']}", {
        "revision": completed["revision"], "completed": False,
    })
    assert (completed["completed"], reopened_item["completed"]) == (True, False)
    assert reopened_item["revision"] == completed["revision"] + 1

    archived_list = person.call("POST", f"/todo-lists/{todo_list['id']}/archive", {
        "revision": renamed["revision"],
    })
    assert archived_list["archived"] is True
    assert person.call("GET", f"/todo-lists/{todo_list['id']}")["archived"] is True
    archived_listing = person.call("GET", f"/roadmaps/{roadmap['id']}/todo-lists?archived=true")
    assert archived_listing["total"] == 1
    assert archived_listing["items"][0]["id"] == todo_list["id"]
    assert_error(person.call("PATCH", f"/todo-lists/{todo_list['id']}", {
        "revision": archived_list["revision"], "title": "Blocked while archived",
    }, expected=409), "conflict")
    assert_error(person.call("POST", f"/todo-lists/{todo_list['id']}/items", {
        "text": "Blocked while archived",
    }, expected=409), "conflict")
    assert_error(person.call("PATCH", f"/todo-items/{item['id']}", {
        "revision": reopened_item["revision"], "completed": True,
    }, expected=409), "conflict")

    recovered_list = person.call("POST", f"/todo-lists/{todo_list['id']}/recover", {
        "revision": archived_list["revision"],
    })
    assert recovered_list["archived"] is False
    archived_item = person.call("POST", f"/todo-items/{item['id']}/archive", {
        "revision": reopened_item["revision"],
    })
    assert archived_item["archived"] is True
    assert_error(person.call("PATCH", f"/todo-items/{item['id']}", {
        "revision": archived_item["revision"], "text": "Blocked while archived",
    }, expected=409), "conflict")
    recovered_item = person.call("POST", f"/todo-items/{item['id']}/recover", {
        "revision": archived_item["revision"],
    })
    assert recovered_item["archived"] is False
    assert recovered_item["revision"] == archived_item["revision"] + 1

    archived_roadmap = person.call("POST", f"/roadmaps/{roadmap['id']}/archive", {
        "revision": roadmap["revision"],
    })
    assert archived_roadmap["archived"] is True
    assert person.call("GET", f"/roadmaps/{roadmap['id']}")["archived"] is True
    assert person.call("GET", f"/todo-lists/{todo_list['id']}")["title"] == "Release checklist"
    assert_error(person.call("POST", f"/roadmaps/{roadmap['id']}/todo-lists", {
        "title": "No changes on archived roadmaps",
    }, expected=409), "conflict")
    assert_error(person.call("PATCH", f"/todo-lists/{todo_list['id']}", {
        "revision": recovered_list["revision"], "title": "No changes on archived roadmaps",
    }, expected=409), "conflict")
    assert_error(person.call("POST", f"/todo-lists/{todo_list['id']}/items", {
        "text": "No changes on archived roadmaps",
    }, expected=409), "conflict")
    assert_error(person.call("PATCH", f"/todo-items/{item['id']}", {
        "revision": recovered_item["revision"], "completed": True,
    }, expected=409), "conflict")
    assert person.call("GET", f"/todo-items/{item['id']}")["completed"] is False


def test_reads_require_authentication_and_agents_cannot_write_todo_records(world):
    app, person, agent = world
    roadmap = create_roadmap(person)
    todo_list = create_list(person, roadmap["id"])
    item = create_item(person, todo_list["id"], "Human-owned change")

    with TestClient(app, base_url=ORIGIN) as anonymous:
        response = anonymous.get(f"/api/v1/todo-lists/{todo_list['id']}")
        assert response.status_code == 401, response.text

    assert agent.call("GET", f"/roadmaps/{roadmap['id']}/todo-lists")["items"][0]["id"] == todo_list["id"]
    assert agent.call("GET", f"/todo-lists/{todo_list['id']}")["items"][0]["id"] == item["id"]
    assert agent.call("GET", f"/todo-items/{item['id']}")["text"] == item["text"]

    writes = [
        ("POST", f"/roadmaps/{roadmap['id']}/todo-lists", {"title": "Direct agent create"}),
        ("PATCH", f"/todo-lists/{todo_list['id']}", {"revision": 1, "title": "Direct agent edit"}),
        ("POST", f"/todo-lists/{todo_list['id']}/items", {"text": "Direct agent item"}),
        ("PATCH", f"/todo-items/{item['id']}", {"revision": 1, "completed": True}),
        ("POST", f"/todo-lists/{todo_list['id']}/archive", {"revision": 1}),
        ("POST", f"/todo-lists/{todo_list['id']}/recover", {"revision": 1}),
        ("POST", f"/todo-items/{item['id']}/archive", {"revision": 1}),
        ("POST", f"/todo-items/{item['id']}/recover", {"revision": 1}),
    ]
    for method, path, payload in writes:
        assert_error(agent.call(method, path, payload, expected=403), "agent_scope")
    assert person.call("GET", f"/todo-items/{item['id']}")["completed"] is False


def test_review_applies_a_named_list_and_child_item_in_one_proposal(world):
    _, person, agent = world
    roadmap = create_roadmap(person, "Runbooks")
    person.call("PATCH", "/settings", {"requireProposalApproval": True})
    operations = [
        {"action": "todo_list.create", "payload": {
            "id": "@release", "roadmapId": roadmap["id"], "title": "Release tasks",
        }},
        {"action": "todo_item.create", "payload": {
            "id": "@runbook", "todoListId": "@release", "text": "Write the runbook",
        }},
    ]
    proposal = agent.call("POST", "/proposals", {
        "title": "Prepare release checklist", "rationale": "Propose one roadmap list and its first item",
        "operations": operations,
    })
    submitted = agent.call("POST", f"/proposals/{proposal['id']}/submit", {
        "revision": proposal["revision"],
    })
    assert submitted["status"] == "submitted"
    assert person.call("GET", f"/roadmaps/{roadmap['id']}/todo-lists")["total"] == 0

    approved = person.call("POST", f"/proposals/{proposal['id']}/approve", {
        "revision": submitted["revision"],
    })
    assert approved["status"] == "approved"
    listing = person.call("GET", f"/roadmaps/{roadmap['id']}/todo-lists")
    [summary] = listing["items"]
    assert summary["title"] == "Release tasks"
    detail = person.call("GET", f"/todo-lists/{summary['id']}")
    [created] = detail["items"]
    assert created["text"] == "Write the runbook"
    assert created["todoListId"] == detail["id"] == summary["id"]
    assert created["roadmapId"] == roadmap["id"]
    assert (created["completed"], created["archived"], created["revision"]) == (False, False, 1)


def test_stale_item_revision_rolls_back_proposed_list_and_item_and_preview_has_context(world):
    _, person, agent = world
    roadmap = create_roadmap(person, "Planning")
    existing_list = create_list(person, roadmap["id"], "Existing tasks")
    existing_item = create_item(person, existing_list["id"], "Original text")
    person.call("PATCH", "/settings", {"requireProposalApproval": True})

    operations = [
        {"action": "todo_list.create", "payload": {
            "id": "@new-list", "roadmapId": roadmap["id"], "title": "Proposed list",
        }},
        {"action": "todo_item.create", "payload": {
            "id": "@new-item", "todoListId": "@new-list", "text": "Proposed child",
        }},
        {"action": "todo_item.update", "payload": {
            "id": existing_item["id"], "revision": existing_item["revision"],
            "text": "Proposed text", "completed": True,
        }},
    ]
    proposal = agent.call("POST", "/proposals", {
        "title": "Prepare another list", "rationale": "Keep the creation and item update atomic",
        "operations": operations,
    })
    preview_path = f"/proposals/{proposal['id']}/current"
    preview = agent.call("GET", preview_path)
    update_preview = preview["operations"][2]
    assert update_preview["target"]["type"] == "todo_item"
    assert update_preview["target"]["id"] == existing_item["id"]
    assert update_preview["current"]["text"] == "Original text"
    assert update_preview["current"]["completed"] is False
    assert update_preview["currentRevision"] == existing_item["revision"]
    assert update_preview["conflict"] is False
    assert {(record["type"], record["id"]) for record in update_preview["related"]} == {
        ("todo_list", existing_list["id"]), ("roadmap", roadmap["id"]),
    }
    assert agent.call("GET", f"/proposals/{proposal['id']}")["operations"][2]["payload"]["completed"] is True

    submitted = agent.call("POST", f"/proposals/{proposal['id']}/submit", {
        "revision": proposal["revision"],
    })
    concurrent = person.call("PATCH", f"/todo-items/{existing_item['id']}", {
        "revision": existing_item["revision"], "text": "Concurrent human text",
    })
    refreshed = agent.call("GET", preview_path)
    update_preview = refreshed["operations"][2]
    assert update_preview["current"]["text"] == "Concurrent human text"
    assert update_preview["current"]["completed"] is False
    assert update_preview["currentRevision"] == concurrent["revision"]
    assert update_preview["conflict"] is True

    rejected = person.call("POST", f"/proposals/{proposal['id']}/approve", {
        "revision": submitted["revision"],
    }, expected=409)
    assert_error(rejected, "conflict")
    assert person.call("GET", f"/proposals/{proposal['id']}")["status"] == "submitted"
    listing = person.call("GET", f"/roadmaps/{roadmap['id']}/todo-lists")
    assert listing["total"] == 1
    assert listing["items"][0]["id"] == existing_list["id"]
    unchanged = person.call("GET", f"/todo-items/{existing_item['id']}")
    assert (unchanged["text"], unchanged["completed"], unchanged["revision"]) == (
        "Concurrent human text", False, concurrent["revision"],
    )

def test_review_can_edit_two_items_independently(world):
    _, person, agent = world
    roadmap = create_roadmap(person, "Independent tasks")
    todo_list = create_list(person, roadmap["id"], "Two work items")
    first = create_item(person, todo_list["id"], "First original")
    second = create_item(person, todo_list["id"], "Second original")
    person.call("PATCH", "/settings", {"requireProposalApproval": True})
    proposal = agent.call("POST", "/proposals", {
        "title": "Update separate work", "rationale": "Each item owns its revision",
        "operations": [
            {"action": "todo_item.update", "payload": {
                "id": first["id"], "revision": first["revision"], "text": "First revised", "completed": True,
            }},
            {"action": "todo_item.update", "payload": {
                "id": second["id"], "revision": second["revision"], "text": "Second revised", "completed": True,
            }},
        ],
    })
    submitted = agent.call("POST", f"/proposals/{proposal['id']}/submit", {"revision": proposal["revision"]})
    approved = person.call("POST", f"/proposals/{proposal['id']}/approve", {"revision": submitted["revision"]})
    assert approved["status"] == "approved"

    changed_first = person.call("GET", f"/todo-items/{first['id']}")
    changed_second = person.call("GET", f"/todo-items/{second['id']}")
    assert (changed_first["text"], changed_first["completed"], changed_first["revision"]) == (
        "First revised", True, first["revision"] + 1,
    )
    assert (changed_second["text"], changed_second["completed"], changed_second["revision"]) == (
        "Second revised", True, second["revision"] + 1,
    )
    assert person.call("GET", f"/todo-lists/{todo_list['id']}")["revision"] == todo_list["revision"]