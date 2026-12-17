"""Repo + Wave dispatch projection, WIP cap fallback, queue ordering, guardrails, and scale (schema v35)."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

from test_step_update import change, client, ok, read, refused, submit, write

__all__ = ["client"]


def _credential(c, label="Bot"):
    return ok(write(c, "POST", "/credentials", {"label": label}))


def _repo(c, name, **extra):
    return ok(write(c, "POST", "/repositories", {"name": name, "url": f"https://github.com/org/{name}", **extra}))


def _roadmap(c, title="Asset Allocation", steps=None):
    return ok(write(c, "POST", "/roadmaps", {"title": title, "overview": "", "steps": steps or []}))


def test_dispatch_wip_caps_work_class_order_and_gate_exemption(client):
    # Repo 1: explicit wipCap=1 (Tier 1)
    r_cp = _repo(client, "control-plane", tier=1, wipCap=1)
    # Repo 2: no wipCap, but v34 slot policy configured with maxActiveLeases=2 (effectiveWipCap=2)
    r_jobs = _repo(client, "jobs", tier=2)
    ok(write(client, "PATCH", f"/repositories/{r_jobs['id']}/slot-policy", {"maxActiveLeases": 2}))
    # Repo 3: neither wipCap nor slot policy -> effectiveWipCap=None
    r_ui = _repo(client, "ui", tier=3)

    p1 = str(uuid.uuid4())
    s_stab, s_crit, s_ref, s_multi, s_gate, s_unassigned, s_parked = [str(uuid.uuid4()) for _ in range(7)]
    rm = _roadmap(client, steps=[
        {"id": p1, "title": "Phase 1: Foundation", "position": 0},
        {"id": s_stab, "title": "Fix crash loop", "parentId": p1, "position": 1,
         "workClass": "stabilization", "repositoryIds": [r_cp["id"]]},
        {"id": s_crit, "title": "Contract DTO adoption", "parentId": p1, "position": 2,
         "workClass": "critical_path", "repositoryIds": [r_cp["id"]]},
        {"id": s_ref, "title": "Cleanup helpers", "parentId": p1, "position": 3,
         "workClass": "refactor", "repositoryIds": [r_cp["id"]]},
        {"id": s_multi, "title": "Cross-repo impl task", "parentId": p1, "position": 4,
         "workClass": "standard", "repositoryIds": [r_cp["id"], r_jobs["id"]]},
        {"id": s_gate, "title": "60-day golden path gate", "parentId": p1, "position": 5,
         "workClass": "gate", "repositoryIds": [r_cp["id"], r_jobs["id"], r_ui["id"]]},
        {"id": s_unassigned, "title": "[ui] Dashboard polish", "parentId": p1, "position": 6},
        {"id": s_parked, "title": "Deferred future work", "parentId": p1, "position": 7,
         "workClass": "standard", "repositoryIds": [r_cp["id"]]},
    ])

    # Mark s_stab and s_crit as doing, s_parked as parked.
    for sid, status in ((s_stab, "doing"), (s_crit, "doing"), (s_parked, "parked")):
        st = ok(read(client, f"/steps/{sid}"))
        ok(write(client, "PATCH", f"/steps/{sid}/progress", {"revision": st["revision"], "status": status}))

    # Static doing leaves with 0 live writers never trigger overWipCap.
    disp_idle = ok(read(client, f"/roadmaps/{rm['id']}/dispatch"))
    assert disp_idle["summary"]["overCapRepos"] == 0
    assert disp_idle["summary"]["parkedLeaves"] == 1
    cp_idle = next(lane for lane in disp_idle["repoLanes"] if lane["repositoryId"] == r_cp["id"])
    assert cp_idle["doingCount"] == 2
    assert cp_idle["activeWriters"] == 0
    assert cp_idle["overWipCap"] is False
    assert cp_idle["parked"] == [] and cp_idle["parkedCount"] == 1

    # Two live writers on control-plane (wipCap=1) DO trigger overWipCap=True.
    sponsor = _credential(client, "Sponsor")
    _writer(client, sponsor, "Writer A", r_cp["id"])
    _writer(client, sponsor, "Writer B", r_cp["id"])

    disp = ok(read(client, f"/roadmaps/{rm['id']}/dispatch"))
    assert disp["summary"]["overCapRepos"] == 1
    assert disp["summary"]["multiRepoLeafCount"] == 1
    assert disp["summary"]["unassignedLeafCount"] == 1

    # Lanes sorted: overWipCap first (control-plane), then tier (jobs=2, ui=3).
    assert [lane["repositoryId"] for lane in disp["repoLanes"]] == [r_cp["id"], r_jobs["id"], r_ui["id"]]
    cp_lane, jobs_lane, ui_lane = disp["repoLanes"]
    assert cp_lane["effectiveWipCap"] == 1
    assert cp_lane["activeWriters"] == 2
    assert cp_lane["overWipCap"] is True
    assert jobs_lane["effectiveWipCap"] == 2
    assert jobs_lane["overWipCap"] is False
    assert ui_lane["effectiveWipCap"] is None

    # Doing order inside control-plane: stabilization first, then critical_path.
    assert [c["id"] for c in cp_lane["doing"]] == [s_stab, s_crit]
    # Queued order: standard (s_multi) -> refactor (s_ref) -> gate (s_gate); parked excluded.
    assert [c["id"] for c in cp_lane["queued"]] == [s_multi, s_ref, s_gate]

    # Gate is exempt from multiRepoLeaves and appears under gates.gateSteps.
    assert [c["id"] for c in disp["multiRepoLeaves"]] == [s_multi]
    assert [c["id"] for c in disp["gates"]["gateSteps"]] == [s_gate]

    # Unassigned leaf gets non-binding suggestion from "[ui]" title prefix.
    assert disp["unassignedLeaves"][0]["id"] == s_unassigned
    assert disp["unassignedLeaves"][0]["suggestedRepoIds"] == [r_ui["id"]]

    # Reorder repository queue explicitly and verify queue endpoint reflects it.
    rm_now = ok(read(client, f"/roadmaps/{rm['id']}"))
    c1 = ok(write(client, "POST", f"/roadmaps/{rm['id']}/steps", {
        "revision": rm_now["revision"], "parentId": p1, "title": "Std A", "workClass": "standard",
        "repositoryIds": [r_jobs["id"]],
    }))
    c2 = ok(write(client, "POST", f"/roadmaps/{rm['id']}/steps", {
        "revision": c1["roadmapRevision"], "parentId": p1, "title": "Std B", "workClass": "standard",
        "repositoryIds": [r_jobs["id"]],
    }))
    q_reordered = ok(write(client, "POST", f"/repositories/{r_jobs['id']}/queue/reorder", {
        "stepIds": [c2["id"], c1["id"]],
    }))
    std_ids = [x["id"] for x in q_reordered["queued"] if x["id"] in {c1["id"], c2["id"]}]
    assert std_ids == [c2["id"], c1["id"]]

    # Agents cannot reorder repository queue directly.
    agent = _credential(client, "Scout")
    refused(write(client, "POST", f"/repositories/{r_jobs['id']}/queue/reorder", {
        "stepIds": [c1["id"], c2["id"]],
    }, agent), 403, "agent_scope")


def test_overlaps_and_proposal_guardrails_surface_execution_warnings(client):
    r1 = _repo(client, "contracts", tier=1, wipCap=1)
    r2 = _repo(client, "service", tier=2, wipCap=1, upstreamIds=[r1["id"]])
    s_in, s_out, s_multi = str(uuid.uuid4()), str(uuid.uuid4()), str(uuid.uuid4())
    _roadmap(client, steps=[
        {"id": s_in, "title": "Primary work", "position": 0, "repositoryIds": [r1["id"]]},
        {"id": s_out, "title": "Parallel work", "position": 1, "repositoryIds": [r1["id"]]},
        {"id": s_multi, "title": "Multi-repo leaf", "position": 2, "repositoryIds": [r1["id"], r2["id"]]},
    ])
    for sid in (s_in, s_out):
        st = ok(read(client, f"/steps/{sid}"))
        ok(write(client, "PATCH", f"/steps/{sid}/progress", {"revision": st["revision"], "status": "doing"}))

    # Two live writers on r1 (wipCap=1) trigger live overWipCap.
    sponsor = _credential(client, "Sponsor")
    _writer(client, sponsor, "Writer 1", r1["id"])
    _writer(client, sponsor, "Writer 2", r1["id"])

    agent = _credential(client, "Proposer")
    # coordination-overlaps includes dispatchAdvisories.
    ov = ok(read(client, f"/coordination-overlaps?repositoryId={r1['id']}&stepId={s_multi}&stepId={s_out}", agent))
    adv = ov["dispatchAdvisories"]
    r1_adv = next(r for r in adv["repositories"] if r["repositoryId"] == r1["id"])
    assert r1_adv["overWipCap"] is True
    assert r1_adv["activeWriters"] == 2
    assert [s["stepId"] for s in adv["multiRepoSteps"]] == [s_multi]

    # Proposal touching s_out and s_multi surfaces identical guardrails at GET /proposals/{id}/guardrails.
    st_out = ok(read(client, f"/steps/{s_out}"))
    st_multi = ok(read(client, f"/steps/{s_multi}"))
    prop = submit(client, agent, "Touch over-cap & multi-repo steps", [
        change("progress.set", id=s_out, revision=st_out["revision"], status="doing"),
        change("step.update", id=s_multi, revision=st_multi["revision"], title="Multi-repo leaf edited"),
    ])
    guard = ok(read(client, f"/proposals/{prop['id']}/guardrails"))
    assert any(r["repositoryId"] == r1["id"] and r["overWipCap"] for r in guard["repositories"])
    assert any(s["stepId"] == s_multi for s in guard["multiRepoSteps"])


def _writer(c, sponsor, label, repository_id):
    """A registered agent with a run and a participation in the repository; returns the participation."""
    token = "tok-" + uuid.uuid4().hex + uuid.uuid4().hex
    chat = f"chat-{uuid.uuid4().hex[:8]}"
    reg = {**ok(write(c, "POST", "/agent-registrations", {"label": label, "chatId": chat, "token": token}, sponsor)),
           "token": token}
    run = ok(write(c, "POST", "/agent-runs", {"clientRunKey": chat, "displayName": label, "externalChatId": chat}, reg))
    return ok(write(c, "POST", "/participations", {
        "runId": run["id"], "description": label, "contexts": [{"repositoryId": repository_id, "branch": f"feat/{chat}"}],
    }, reg))


def test_stale_participations_are_listed_but_do_not_count_as_writers(client):
    repo = _repo(client, "contracts", tier=1, wipCap=1)
    step = str(uuid.uuid4())
    rm = _roadmap(client, steps=[{"id": step, "title": "Schema work", "position": 0, "repositoryIds": [repo["id"]]}])
    sponsor = _credential(client, "Sponsor")
    fresh = _writer(client, sponsor, "Fresh writer", repo["id"])
    left_open = _writer(client, sponsor, "Never released", repo["id"])

    def lane():
        disp = ok(read(client, f"/roadmaps/{rm['id']}/dispatch"))
        return next(x for x in disp["repoLanes"] if x["repositoryId"] == repo["id"]), disp["summary"]

    def advisory():
        ov = ok(read(client, f"/coordination-overlaps?repositoryId={repo['id']}&stepId={step}", sponsor))
        return next(r for r in ov["dispatchAdvisories"]["repositories"] if r["repositoryId"] == repo["id"])

    # Two fresh writers exceed the cap of 1 everywhere the cap is checked.
    current, summary = lane()
    assert (current["activeWriters"], current["overWipCap"], summary["overCapRepos"]) == (2, True, 1)
    assert ok(read(client, f"/repositories/{repo['id']}/queue"))["overWipCap"] is True
    assert advisory()["overWipCap"] is True

    # One participation goes 3 hours without a report and is never released.
    old = (datetime.now(UTC) - timedelta(hours=3)).isoformat()
    with client.app.state.db.transaction() as c:
        c.execute("UPDATE participations SET last_seen_at=? WHERE id=?", (old, left_open["id"]))

    current, summary = lane()
    assert (current["activeWriters"], current["overWipCap"], summary["overCapRepos"]) == (1, False, 0)
    stale_by_id = {p["participationId"]: p["stale"] for p in current["participations"]}
    assert stale_by_id == {fresh["id"]: False, left_open["id"]: True}
    queue = ok(read(client, f"/repositories/{repo['id']}/queue"))
    assert (queue["activeWriters"], queue["overWipCap"]) == (1, False)
    assert (advisory()["activeWriters"], advisory()["overWipCap"]) == (1, False)


def test_dispatch_scale_120_steps_remains_lean_and_bounded_queries(client):
    repos = [_repo(client, f"repo-{i}", tier=(i % 3) + 1, wipCap=1) for i in range(4)]
    phase_id = str(uuid.uuid4())
    steps = [{"id": phase_id, "title": "Large Phase", "position": 0}]
    for i in range(120):
        steps.append({
            "id": str(uuid.uuid4()),
            "title": f"Task {i}",
            "description": "X" * 500,
            "outcome": "Y" * 200,
            "parentId": phase_id,
            "position": i + 1,
            "repositoryIds": [repos[i % 4]["id"]],
        })
    rm = _roadmap(client, title="Large Roadmap", steps=steps)
    disp = ok(read(client, f"/roadmaps/{rm['id']}/dispatch"))
    assert disp["summary"]["totalLeaves"] == 120
    # Lean projection omits prose description/outcome fields from step cards.
    sample_card = disp["repoLanes"][0]["queued"][0]
    assert "description" not in sample_card
    assert "outcome" not in sample_card


def test_the_catalog_list_says_what_is_happening_in_each_repository(client):
    """A row of the list carries its repository's live writers and Doing steps, counted as its own queue
    counts them, so the list can say what is happening without a read for every row."""
    busy = _repo(client, "list-busy")
    quiet = _repo(client, "list-quiet")
    doing, waiting = str(uuid.uuid4()), str(uuid.uuid4())
    _roadmap(client, steps=[
        {"id": doing, "title": "Under way", "position": 0, "repositoryIds": [busy["id"]]},
        {"id": waiting, "title": "Not started", "position": 1, "repositoryIds": [busy["id"]]},
    ])
    step = ok(read(client, f"/steps/{doing}"))
    ok(write(client, "PATCH", f"/steps/{doing}/progress", {"revision": step["revision"], "status": "doing"}))
    sponsor = _credential(client, "List sponsor")
    _writer(client, sponsor, "First writer", busy["id"])
    stale = _writer(client, sponsor, "Gone quiet", busy["id"])
    old = (datetime.now(UTC) - timedelta(hours=3)).isoformat()
    with client.app.state.db.transaction() as c:
        c.execute("UPDATE participations SET last_seen_at=? WHERE id=?", (old, stale["id"]))

    rows = {row["name"]: row for row in ok(read(client, "/repositories?q=list-"))["items"]}
    assert (rows["list-busy"]["activeWriters"], rows["list-busy"]["doingCount"]) == (1, 1)
    assert (rows["list-quiet"]["activeWriters"], rows["list-quiet"]["doingCount"]) == (0, 0)
    # The same numbers its own queue gives.
    queue = ok(read(client, f"/repositories/{busy['id']}/queue"))
    assert (queue["activeWriters"], queue["doingCount"]) == (1, 1)
    # An agent reads the list with the same counts, and the record's own read does not carry them.
    assert ok(read(client, "/repositories?q=list-busy", sponsor))["items"][0]["activeWriters"] == 1
    assert "activeWriters" not in ok(read(client, f"/repositories/{busy['id']}"))
