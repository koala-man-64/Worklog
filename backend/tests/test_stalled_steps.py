"""The calculated stalled mark: a Doing step nothing has moved for a week (agent_activity)."""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime, timedelta

from test_agent_active_status import _age, _agent, _item, _participate, _progress
from test_step_update import client, ok, read, write

__all__ = ["client"]


def _plan(c, *titles, parent=None):
    """A roadmap with one leaf per title, under `parent` when given; returns (roadmap, {title: id})."""
    ids = {title: str(uuid.uuid4()) for title in titles}
    steps = [{"id": ids[t], "title": t, "position": n + 1, **({"parentId": parent[0]} if parent else {})}
             for n, t in enumerate(titles)]
    if parent:
        steps.insert(0, {"id": parent[0], "title": parent[1], "position": 0})
    return ok(write(c, "POST", "/roadmaps", {"title": "Plan", "overview": "", "steps": steps})), ids


def _days_ago(days):
    return (datetime.now(UTC) - timedelta(days=days)).isoformat()


def _age_history(c, step_id, days):
    """Move everything the step's history holds so far to `days` ago; returns that moment."""
    at = _days_ago(days)
    with c.app.state.db.transaction() as conn:
        conn.execute("UPDATE events SET created_at=? WHERE entity_id=?", (at, step_id))
    return at


def _stalled(c, road):
    return {s["id"]: s["stalledSince"] for s in ok(read(c, f"/roadmaps/{road['id']}?includeDone=true"))["steps"]}


def test_a_doing_step_reads_as_stalled_once_nothing_has_moved_it_for_a_week(client):
    road, ids = _plan(client, "Old", "Recent", "Fresh")
    for title in ids:
        _progress(client, ids[title], "doing")
    since = _age_history(client, ids["Old"], 8)
    _age_history(client, ids["Recent"], 6)

    assert _stalled(client, road) == {ids["Old"]: since, ids["Recent"]: None, ids["Fresh"]: None}
    # The step's own read and the outline agents read say the same.
    assert ok(read(client, f"/steps/{ids['Old']}"))["stalledSince"] == since
    assert ok(read(client, f"/steps/{ids['Fresh']}"))["stalledSince"] is None
    outline = {s["id"]: s["stalledSince"] for s in ok(read(client, f"/roadmaps/{road['id']}/outline"))["steps"]}
    assert outline == {ids["Old"]: since, ids["Recent"]: None, ids["Fresh"]: None}


def test_rewording_a_step_does_not_move_it_and_a_change_of_status_does(client):
    road, ids = _plan(client, "Leaf")
    step = ids["Leaf"]
    _progress(client, step, "doing")
    since = _age_history(client, step, 30)

    current = ok(read(client, f"/steps/{step}"))
    ok(write(client, "PATCH", f"/steps/{step}", {"revision": current["revision"], "title": "Leaf, reworded"}))
    assert _stalled(client, road)[step] == since

    _progress(client, step, "open")
    assert _stalled(client, road)[step] is None  # Open is not in progress, so it cannot stall
    _progress(client, step, "doing")
    assert _stalled(client, road)[step] is None  # taken up again just now


def test_an_agents_report_on_the_step_or_on_its_work_moves_it(client):
    road, ids = _plan(client, "Direct", "Via item", "Long quiet")
    for title in ids:
        _progress(client, ids[title], "doing")
        _age_history(client, ids[title], 20)
    agent, run = _agent(client)
    item = _item(client, "Item on a step", stepId=ids["Via item"])
    direct = _participate(client, agent, run, step=ids["Direct"])
    via = _participate(client, agent, run, item=item["id"])
    quiet = _participate(client, agent, run, step=ids["Long quiet"])

    # Reported within two hours, the first two show Active, which is never stalled.
    shown = {s["id"]: s for s in ok(read(client, f"/roadmaps/{road['id']}"))["steps"]}
    assert all(shown[ids[t]]["agentActive"] and shown[ids[t]]["stalledSince"] is None for t in ("Direct", "Via item"))

    # Three days on they are no longer Active, and not stalled either: the reports are within the week.
    _age(client, direct["id"], 72)
    _age(client, via["id"], 72)
    # A report older than the week is when the step last moved, being later than its status change.
    _age(client, quiet["id"], 24 * 9)
    shown = {s["id"]: s for s in ok(read(client, f"/roadmaps/{road['id']}"))["steps"]}
    assert all(not shown[ids[t]]["agentActive"] and shown[ids[t]]["stalledSince"] is None for t in ("Direct", "Via item"))
    stalled = datetime.fromisoformat(shown[ids["Long quiet"]]["stalledSince"])
    assert timedelta(days=8, hours=23) < datetime.now(UTC) - stalled < timedelta(days=9, hours=1)


def test_only_a_doing_leaf_in_the_plan_stalls(client):
    phase = str(uuid.uuid4())
    road, ids = _plan(client, "Doing", "Open", "Blocked", "Done", "Parked", "Retired", parent=(phase, "Phase"))
    _progress(client, ids["Doing"], "doing")
    _progress(client, ids["Retired"], "doing")
    for title in ("Blocked", "Done", "Parked"):
        _progress(client, ids[title], title.lower())
    for step in (phase, *ids.values()):
        _age_history(client, step, 40)
    # Retire one of the two Doing leaves by saving the plan without it.
    current = ok(read(client, f"/roadmaps/{road['id']}?includeDone=true&includeParked=true&includeText=true"))
    kept = [{k: s[k] for k in ("id", "title", "description", "parentId", "position", "outcome", "workClass", "repositoryIds")}
            for s in current["steps"] if s["id"] != ids["Retired"]]
    ok(write(client, "POST", f"/roadmaps/{road['id']}/revisions",
             {"revision": current["revision"], "title": "Plan", "overview": "", "steps": kept}))

    steps = {s["id"]: s for s in ok(read(
        client, f"/roadmaps/{road['id']}?includeDone=true&includeParked=true&includeRetired=true"))["steps"]}
    assert steps[phase]["stalledSince"] is None  # a parent's status is derived, so its leaves say it
    assert steps[ids["Retired"]]["retired"] is True
    assert {title: steps[ids[title]]["stalledSince"] is not None for title in ids} == {
        "Doing": True, "Open": False, "Blocked": False, "Done": False, "Parked": False, "Retired": False}
    assert ok(read(client, f"/steps/{ids['Retired']}"))["stalledSince"] is None


def test_stalled_is_never_stored_in_history_or_saved_versions(client):
    road, ids = _plan(client, "Leaf")
    step = ids["Leaf"]
    _progress(client, step, "doing")
    _age_history(client, step, 10)
    current = ok(read(client, f"/roadmaps/{road['id']}"))
    assert current["steps"][0]["stalledSince"] is not None
    ok(write(client, "POST", f"/roadmaps/{road['id']}/revisions", {
        "revision": current["revision"], "title": "Plan", "overview": "changed",
        "steps": [{"id": step, "title": "Leaf", "position": 0}]}))
    with client.app.state.db.read() as conn:
        snapshots = [r[0] for r in conn.execute("SELECT snapshot FROM roadmap_versions")]
        events = [(r[0] or "") + (r[1] or "") for r in conn.execute("SELECT before_json,after_json FROM events")]
    assert snapshots and all("stalledSince" not in json.loads(s)["steps"][0] for s in snapshots)
    assert not any("stalledSince" in e for e in events)
