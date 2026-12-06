"""A waiting proposal's row on Review names what it changes (UI roadmap step 1.7), by the decision
bar's rule: the one record; else the one roadmap all its changes land in; else its first record and
how many others. A record the proposal creates counts as the roadmap it lands in."""

from test_proposal_notices import client as client  # a fixture
from test_proposal_notices import ok, plan, progress, submit, write


def scope_of(c, proposal_id, status="submitted"):
    [row] = [p for p in ok(c.get(f"/api/v1/proposals?status={status}"))["items"] if p["id"] == proposal_id]
    return row["scope"]


def test_one_step_is_named_with_the_roadmap_it_opens_in(client):
    roadmap, ids, agent = plan(client)
    proposal = submit(client, agent, "Start step 0", [progress(ids[0])])
    assert scope_of(client, proposal["id"]) == {
        "record": {"type": "step", "id": ids[0], "title": "Step 0", "roadmapId": roadmap["id"]}, "others": 0}


def test_changes_in_one_roadmap_name_the_roadmap_and_a_new_record_lands_there(client):
    roadmap, ids, agent = plan(client)
    proposal = submit(client, agent, "Start both and note it", [
        progress(ids[0]), progress(ids[1]),
        {"action": "note.create", "payload": {"ownerType": "roadmap", "ownerId": roadmap["id"], "text": "Both started"}},
    ])
    assert scope_of(client, proposal["id"]) == {
        "record": {"type": "roadmap", "id": roadmap["id"], "title": "Plan", "roadmapId": roadmap["id"]}, "others": 0}


def test_changes_past_one_roadmap_name_the_first_record_and_count_the_others(client):
    _, ids, agent = plan(client)
    item = ok(write(client, "POST", "/work-items", {"title": "Parser fix"}))
    proposal = submit(client, agent, "Start and rename", [
        progress(ids[0]),
        {"action": "item.update", "payload": {"id": item["id"], "revision": item["revision"], "title": "Parser fix, again"}},
    ])
    scope = scope_of(client, proposal["id"])
    assert scope["record"]["title"] == "Step 0" and scope["others"] == 1


def test_a_proposal_that_names_no_record_and_a_decided_one_have_none(client):
    _, ids, agent = plan(client)
    created = submit(client, agent, "A new roadmap", [{"action": "roadmap.create", "payload": {"title": "Fresh"}}])
    assert scope_of(client, created["id"]) is None
    decided = submit(client, agent, "Start step 0", [progress(ids[0])])
    ok(write(client, "POST", f"/proposals/{decided['id']}/reject", {"revision": decided["revision"]}))
    assert scope_of(client, decided["id"], "rejected") is None
