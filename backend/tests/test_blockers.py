"""Roadmap blockers through reporting, review, progress, and execution reads."""

import sqlite3
from contextlib import closing
from uuid import uuid4

import sealed
from test_sealed_schemas import contents
from test_step_update import approve, change, client, ok, read, refused, submit, write
from worklog.db import Database
from worklog.migrations import SCHEMA_VERSION

__all__ = ["client"]


def make_roadmap(c):
    repo = ok(write(c, "POST", "/repositories", {"name": "Application"}))
    ids = {name: str(uuid4()) for name in ("phase", "building", "held", "manual", "ready")}
    steps = [
        {
            "id": sid,
            "title": name.title(),
            "parentId": ids["phase"] if name in {"building", "held"} else None,
            "position": pos,
            "repositoryIds": [repo["id"]] if name != "phase" else [],
        }
        for pos, (name, sid) in enumerate(ids.items())
    ]
    plan = ok(write(c, "POST", "/roadmaps", {"title": "Delivery", "steps": steps}))
    return plan["id"], repo["id"], ids


def report(c, step_id, title, **extra):
    return ok(write(c, "POST", f"/steps/{step_id}/blockers", {"title": title, **extra}))


def transition(c, blocker, verb, note):
    return write(c, "POST", f"/blockers/{blocker['id']}/{verb}", {
        "revision": blocker["revision"], "note": note,
    })


def queue_state(c, roadmap_id, repository_id):
    dispatch = ok(read(c, f"/roadmaps/{roadmap_id}/dispatch"))["repoLanes"][0]
    queue = ok(read(c, f"/repositories/{repository_id}/queue"))
    return [
        {name: [card["id"] for card in result[name]] for name in ("queued", "doing", "blocked")}
        for result in (dispatch, queue)
    ]


def test_overlapping_blockers_hold_both_queues_and_preserve_progress(client):
    roadmap, repo, ids = make_roadmap(client)
    for step, status in (("building", "doing"), ("manual", "blocked")):
        ok(write(client, "PATCH", f"/steps/{ids[step]}/progress", {"revision": 1, "status": status}))
    phase = report(client, ids["phase"], "Await release approval")
    direct = report(client, ids["held"], "Await publisher")
    manual = report(client, ids["manual"], "Await configuration")
    assert queue_state(client, roadmap, repo) == [
        {"queued": [ids["ready"]], "doing": [ids["building"]], "blocked": [ids["held"], ids["manual"]]}
    ] * 2

    outline = ok(read(client, f"/roadmaps/{roadmap}/outline"))
    steps = {step["id"]: step for step in outline["steps"]}
    assert steps[ids["held"]]["status"] == "open"
    assert steps[ids["held"]]["blockerSummary"] == {"directOpen": 1, "inheritedOpen": 1, "descendantOpen": 0}
    assert steps[ids["phase"]]["blockerSummary"]["descendantOpen"] == 1
    summary = ok(read(client, f"/roadmaps/{roadmap}/blockers"))
    assert {item["id"] for item in summary["items"]} == {phase["id"], direct["id"], manual["id"]}
    assert summary["summaries"][ids["held"]] == steps[ids["held"]]["blockerSummary"]
    assert ok(read(client, f"/steps/{ids['held']}/blockers")) == {"items": [direct], "inherited": [phase]}

    resolved = ok(transition(client, phase, "resolve", "Release authority confirmed"))
    assert all(ids["held"] in q["blocked"] for q in queue_state(client, roadmap, repo))
    ok(transition(client, direct, "resolve", "Publisher confirmed"))
    ok(transition(client, manual, "resolve", "Configuration arrived"))
    assert queue_state(client, roadmap, repo) == [
        {"queued": [ids["held"], ids["ready"]], "doing": [ids["building"]], "blocked": [ids["manual"]]}
    ] * 2

    reopened = ok(transition(client, resolved, "reopen", "Approval was withdrawn"))
    assert reopened["state"] == "open" and reopened["resolutionNote"] is None
    history = ok(read(client, f"/blockers/{phase['id']}/history"))
    assert [item["kind"] for item in history["items"]] == ["blocker.reopen", "blocker.resolve", "blocker.create"]
    assert history["items"][0]["after"]["reopenNote"] == "Approval was withdrawn"
    assert history["items"][1]["after"]["resolutionNote"] == "Release authority confirmed"
    page = ok(read(client, f"/blockers/{phase['id']}/history?limit=1&offset=1"))
    assert page == {"items": history["items"][1:2], "total": 3}

    completed = ok(write(client, "PATCH", f"/steps/{ids['held']}/progress", {"revision": 1, "status": "done"}))
    assert completed["status"] == "done"
    assert all(ids["held"] not in q["blocked"] for q in queue_state(client, roadmap, repo))


def test_move_and_retirement_follow_the_current_outline(client):
    roadmap, repo, ids = make_roadmap(client)
    phase = report(client, ids["phase"], "Waiting")
    leaf = f"/steps/{ids['held']}"
    assert ok(read(client, leaf + "/blockers"))["inherited"] == [phase]
    ok(write(client, "POST", leaf + "/move", {"revision": 1, "parentId": None, "position": 0}))
    assert ok(read(client, leaf + "/blockers"))["inherited"] == []
    assert all(ids["held"] in q["queued"] for q in queue_state(client, roadmap, repo))

    direct = report(client, ids["held"], "Needs hardware")
    plan = ok(read(client, f"/roadmaps/{roadmap}"))
    keys = ("id", "title", "description", "outcome", "parentId", "position")
    kept = [{k: s[k] for k in keys} for s in plan["steps"] if s["id"] != ids["held"]]
    ok(write(client, "POST", f"/roadmaps/{roadmap}/revisions", {
        "title": plan["title"], "revision": plan["revision"], "steps": kept,
    }))
    assert ok(read(client, leaf + "/blockers")) == {"items": [direct], "inherited": []}
    assert ok(read(client, f"/roadmaps/{roadmap}/blockers"))["items"] == [phase]
    refused(transition(client, direct, "resolve", "Arrived"), 409, "archived")
    assert ok(read(client, f"/blockers/{direct['id']}/history"))["total"] == 1


def test_agent_reports_immediately_and_changes_go_through_review(client):
    roadmap, repo, ids = make_roadmap(client)
    agent = ok(write(client, "POST", "/credentials", {"label": "Reporter"}))
    report_path = f"/api/v1/steps/{ids['held']}/blockers"
    headers = {"Authorization": "Bearer " + agent["token"]}
    payload = {"title": "Waiting for sign-off", "owner": {"kind": "agent", "id": agent["agentId"]}}
    refused(client.post(report_path, headers=headers, json=payload), 428, "idempotency")
    headers["Idempotency-Key"] = "same-report-key"
    record = ok(client.post(report_path, headers=headers, json=payload))
    assert ok(client.post(report_path, headers=headers, json=payload)) == record
    assert record["reportedBy"] == {"kind": "agent", "label": "Reporter", "id": agent["agentId"]}
    assert record["owner"]["id"] == agent["agentId"]
    assert ok(read(client, f"/steps/{ids['held']}/blockers", agent))["items"] == [record]
    assert all(ids["held"] in q["blocked"] for q in queue_state(client, roadmap, repo))
    blocker_path = f"/blockers/{record['id']}"
    # Agents can resolve/reopen blockers directly, while editing blocker metadata stays proposal-gated.
    refused(write(client, "PATCH", blocker_path, {"revision": 1, "title": "Edited"}, agent), 403, "agent_scope")
    direct_resolved = ok(write(client, "POST", blocker_path + "/resolve", {"revision": 1, "note": "Signed"}, agent))
    assert direct_resolved["state"] == "resolved"
    reopened_for_proposal = ok(write(client, "POST", blocker_path + "/reopen", {"revision": direct_resolved["revision"], "note": "Reopen for review test"}, agent))
    assert reopened_for_proposal["state"] == "open"
    base_rev = reopened_for_proposal["revision"]

    stale = submit(client, agent, "Resolve stale", [
        change("blocker.resolve", id=record["id"], revision=base_rev, note="Reviewed"),
    ])
    updated = ok(write(client, "PATCH", blocker_path, {"revision": base_rev, "details": "Updated timing"}))
    refused(approve(client, stale), 409, "conflict")
    refused(transition(client, record, "resolve", "Old revision"), 409, "conflict")
    reviewed = submit(client, agent, "Edit and resolve", [
        change("blocker.update", id=record["id"], revision=updated["revision"], title="Sign-off received", owner=None),
        change("blocker.resolve", id=record["id"], revision=updated["revision"] + 1, note="Rudy signed"),
    ])
    assert ok(read(client, blocker_path))["state"] == "open"
    assert ok(approve(client, reviewed))["status"] == "approved"
    resolved = ok(read(client, blocker_path))
    assert (resolved["state"], resolved["title"], resolved["owner"]) == ("resolved", "Sign-off received", None)
    assert ok(read(client, blocker_path + "/history"))["items"][0]["actorId"] == agent["agentId"]

    ok(write(client, "PATCH", "/settings", {"requireProposalApproval": False}))
    draft = ok(write(client, "POST", "/proposals", {
        "title": "Reopen", "rationale": "", "operations": [
            change("blocker.reopen", id=record["id"], revision=resolved["revision"], note="Review expired"),
        ],
    }, agent))
    applied = ok(write(client, "POST", f"/proposals/{draft['id']}/submit", {"revision": draft["revision"]}, agent))
    assert applied["autoApproved"] and ok(read(client, blocker_path))["state"] == "open"

def test_v40_upgrade_preserves_existing_progress_and_gates(tmp_path):
    path = tmp_path / "worklog.sqlite3"
    sealed.build(path, 40)
    with closing(sqlite3.connect(path)) as conn:
        conn.execute(
            "INSERT INTO roadmaps(id,title,overview,revision,created_at,updated_at) "
            "VALUES ('plan','Release','',7,'2026-11-28','2026-11-28')"
        )
        conn.execute(
            "INSERT INTO steps(id,roadmap_id,title,description,position,status,revision) "
            "VALUES ('step','plan','Publish','',0,'blocked',4)"
        )
        conn.execute(
            "INSERT INTO step_gates(id,step_id,title,created_at,updated_at) "
            "VALUES ('gate','step','Approval','2026-11-28','2026-11-28')"
        )
        conn.commit()
    _, _, before = contents(path)

    Database(path).initialize()

    from test_repo_execution_schema import V46_DROPPED_TABLES

    version, signature, after = contents(path)
    assert (version, signature) == (SCHEMA_VERSION, sealed.current())
    assert after.pop("step_blockers") == []
    assert after.pop("note_tags") == []
    assert after.pop("roadmap_todo_items") == []
    assert after.pop("roadmap_todo_lists") == []
    assert after.pop("boards_states") == []
    assert after.pop("discussion_approvals") == []
    assert after.pop("reminders") == []
    assert after.pop("roadmap_risks") == []
    for table in ("diagrams", "diagram_versions", "diagram_refs", "repository_sections"):
        assert after.pop(table) == []
    # v47 preserves the open gate on the unfinished step as a reference note before dropping step_gates.
    migrated_notes = after.pop("notes")
    assert len(migrated_notes) == 1 and "Approval" in str(migrated_notes[0])
    after.pop("search_index", None)
    after.pop("search_index_content", None)
    after.pop("search_index_data", None)
    after.pop("search_index_docsize", None)
    after.pop("search_index_idx", None)
    after.pop("search_keys", None)
    expected = {
        t: ([(*row, 0) for row in r] if t == "roadmaps" else r)
        for t, r in before.items()
        if t not in V46_DROPPED_TABLES
        and t not in {"notes", "search_index", "search_index_content", "search_index_data",
                      "search_index_docsize", "search_index_idx", "search_keys"}
    }
    assert after == expected
