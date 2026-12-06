"""The agent registry gathers what agents already recorded and never records anything itself."""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from worklog.app import create_app

ORIGIN = "http://127.0.0.1:8877"


@pytest.fixture
def client(tmp_path):
    app = create_app(tmp_path, testing=True)
    with TestClient(app, base_url=ORIGIN) as c:
        c.headers["Origin"] = ORIGIN
        response = c.post("/api/v1/session/bootstrap", headers={"X-Worklog-Bootstrap": "1"}, json={})
        c.headers["X-CSRF-Token"] = response.json()["csrfToken"]
        yield c


def write(c, path, payload=None, agent=None, method="POST"):
    headers = {"Idempotency-Key": str(uuid.uuid4())}
    if agent:
        headers["Authorization"] = "Bearer " + agent["token"]
    return c.request(method, "/api/v1" + path, headers=headers, json={} if payload is None else payload)


def get(c, path, agent=None):
    return c.get("/api/v1" + path, headers={"Authorization": "Bearer " + agent["token"]} if agent else {})


def ok(response):
    assert response.status_code == 200, response.text
    return response.json()


def enroll(c, label):
    return ok(write(c, "/credentials", {"label": label}))


def run(c, credential, **extra):
    return ok(write(c, "/agent-runs", {"clientRunKey": str(uuid.uuid4()), "displayName": "Implementation", **extra}, credential))


def ties(detail, kind):
    return {tie["id"]: (tie["via"], tie["current"]) for tie in detail[kind]["items"]}


def test_every_identity_is_listed_with_active_agents_first(client):
    idle = enroll(client, "Idle reviewer")
    builder = enroll(client, "Builder")
    retired = enroll(client, "Retired")
    ok(write(client, f"/credentials/{retired['id']}/revoke"))
    running = run(client, builder, provider="claude")

    listing = ok(get(client, "/agents"))
    assert [a["label"] for a in listing["items"]] == ["Builder", "Idle reviewer", "Retired"]
    busy, quiet, gone = listing["items"]
    assert (busy["openRuns"], busy["runCount"], busy["providers"]) == (1, 1, ["claude"])
    assert busy["lastActivityAt"] == running["createdAt"]
    none = {"items": [], "total": 0}
    assert quiet == {"id": idle["agentId"], "label": "Idle reviewer", "active": True, "createdAt": quiet["createdAt"],
                     "lastActivityAt": None, "providers": [], "openRuns": 0, "runCount": 0, "messageCount": 0,
                     "working": [], "roles": [], "leases": 0, "waitingProposals": 0, "current": False,
                     "avatar": quiet["avatar"], "roadmaps": none, "repositories": none}
    assert quiet["avatar"]
    assert not gone["active"]
    page = ok(get(client, "/agents?limit=1&offset=1"))
    assert (page["total"], [a["label"] for a in page["items"]]) == (3, ["Idle reviewer"])
    assert get(client, "/agents?limit=201").status_code == 422


def test_current_agents_are_recent_hold_a_lease_or_wait_on_a_review_and_the_rest_are_idle(client):
    repository = ok(write(client, "/repositories", {"name": "Worklog"}))
    builder, leaser, proposer = enroll(client, "Builder"), enroll(client, "Leaser"), enroll(client, "Proposer")
    idle, retired = enroll(client, "Idle"), enroll(client, "Retired")
    run(client, builder)
    lease = ok(write(client, "/leases/acquire", {"repositoryId": repository["id"], "branch": "agent/lease",
                                                 "provider": "claude", "reason": "Lease only"}, leaser))
    draft = ok(write(client, "/proposals", {"title": "Rename", "rationale": "", "operations": []}, proposer))
    ok(write(client, f"/credentials/{retired['id']}/revoke"))
    long_ago = (datetime.now(UTC) - timedelta(hours=3)).isoformat()
    with client.app.state.db.transaction() as c:
        # The leaser last did anything 3 hours ago, past the 2-hour window, and still holds its lease.
        c.execute("UPDATE repository_leases SET requested_at=?,offered_at=?,acquired_at=?,last_heartbeat_at=? WHERE id=?",
                  (long_ago, long_ago, long_ago, long_ago, lease["id"]))
        c.execute("UPDATE agent_runs SET created_at=? WHERE agent_id=?", (long_ago, leaser["agentId"]))
        c.execute("UPDATE proposals SET status='submitted' WHERE id=?", (draft["id"],))

    current = ok(get(client, "/agents?current=true"))
    by_label = {a["label"]: a for a in current["items"]}
    assert set(by_label) == {"Builder", "Leaser", "Proposer"}
    assert (by_label["Leaser"]["leases"], by_label["Proposer"]["waitingProposals"]) == (1, 1)
    assert (current["total"], current["currentTotal"], current["idleTotal"]) == (3, 3, 2)
    # Most recently active first; the proposer, which never did anything, by when it was created.
    assert [a["label"] for a in current["items"]] == ["Builder", "Proposer", "Leaser"]
    rest = ok(get(client, "/agents?current=false"))
    assert {a["label"] for a in rest["items"]} == {"Idle", "Retired"}
    assert not any(a["current"] for a in rest["items"])
    assert (rest["total"], rest["currentTotal"], rest["idleTotal"]) == (2, 3, 2)
    # Without `current` the list is as before: everyone, live credentials first, with both counts.
    everyone = ok(get(client, "/agents"))
    assert (everyone["total"], everyone["currentTotal"], everyone["idleTotal"]) == (5, 3, 2)
    assert everyone["items"][-1]["label"] == "Retired"
    assert idle["agentId"] in {a["id"] for a in rest["items"]}


def test_reported_work_ties_the_item_its_roadmap_and_repositories(client):
    roadmap = ok(write(client, "/roadmaps", {"title": "Platform", "steps": [{"title": "API"}]}))
    work = ok(write(client, "/work-items", {"title": "Build the API", "roadmapId": roadmap["id"], "stepId": roadmap["steps"][0]["id"]}))
    repository = ok(write(client, "/repositories", {"name": "Worklog"}))
    builder = enroll(client, "Builder")
    running = run(client, builder)
    reported = ok(write(client, "/participations", {"runId": running["id"], "itemId": work["id"], "description": "Writing routes",
                                                      "contexts": [{"repositoryId": repository["id"], "branch": "claude/api"}]}, builder))

    [current] = ok(get(client, "/agents"))["items"][0]["working"]
    assert (current["item"]["title"], current["roadmap"]["title"], current["runName"]) == ("Build the API", "Platform", "Implementation")
    assert (current["description"], current["contexts"][0]["branch"], current["stale"]) == ("Writing routes", "claude/api", False)
    detail = ok(get(client, f"/agents/{builder['agentId']}"))
    assert ties(detail, "workItems") == {work["id"]: (["participation"], True)}
    assert detail["workItems"]["items"][0]["roadmap"]["title"] == "Platform"
    assert ties(detail, "roadmaps") == {roadmap["id"]: (["participation"], True)}
    assert ties(detail, "repositories") == {repository["id"]: (["participation"], True)}

    with client.app.state.db.transaction() as c:
        c.execute("UPDATE participations SET last_seen_at=?", ((datetime.now(UTC) - timedelta(hours=3)).isoformat(),))
    assert ok(get(client, "/agents"))["items"][0]["working"][0]["stale"]
    ok(write(client, f"/participations/{reported['id']}/release", {"revision": reported["revision"]}, builder))
    detail = ok(get(client, f"/agents/{builder['agentId']}"))
    # Released work stays in the record, no longer current.
    assert ties(detail, "workItems") == {work["id"]: (["participation"], False)}
    assert detail["working"] == []


def test_messages_roles_runs_and_tracked_chats_tie_through_their_contexts(client):
    roadmap = ok(write(client, "/roadmaps", {"title": "Platform", "steps": [{"title": "API"}, {"title": "Web"}]}))
    web = roadmap["steps"][1]["id"]
    work = ok(write(client, "/work-items", {"title": "Unplanned fix"}))
    repository = ok(write(client, "/repositories", {"name": "Worklog"}))
    chat = ok(write(client, "/chats", {"ownerType": "item", "ownerId": work["id"], "chatId": "chat-1", "title": "Fix session",
                                        "provider": "claude", "model": "opus", "repositoryIds": [repository["id"]]}))
    builder, other = enroll(client, "Builder"), enroll(client, "Other")
    ok(write(client, "/discussions", {"text": "Starting on the plan", "title": "Plan", "chatId": "chat-1",
                                       "contexts": [{"type": "roadmap", "id": roadmap["id"]}]}, builder))
    ok(write(client, "/discussions", {"text": "Unrelated", "contexts": [{"type": "item", "id": work["id"]}]}, other))
    role = ok(write(client, "/discussions/roles", {"contextType": "step", "contextId": web, "label": "Review"}))
    ok(write(client, f"/discussions/roles/{role['id']}/claim", {"revision": role["revision"]}, builder))

    detail = ok(get(client, f"/agents/{builder['agentId']}"))
    assert detail["messageCount"] == 1
    assert [(r["label"], r["contextTitle"], r["roadmap"]["title"]) for r in detail["roles"]] == [("Review", "Web", "Platform")]
    assert ties(detail, "roadmaps") == {roadmap["id"]: (["role", "message"], True)}
    assert ties(detail, "chats") == {chat["id"]: (["message"], False)}
    assert detail["chats"]["items"][0] | {"via": None, "lastAt": None, "current": None} == {
        "id": chat["id"], "chatId": "chat-1", "title": "Fix session", "provider": "claude", "model": "opus", "archived": False,
        "ownerType": "item", "ownerId": work["id"], "ownerTitle": "Unplanned fix", "via": None, "lastAt": None, "current": None}
    assert ties(detail, "workItems") == {work["id"]: (["chat"], False)}
    assert ties(detail, "repositories") == {repository["id"]: (["chat"], False)}

    # An open run reporting the tracked chat makes its work current.
    run(client, builder, externalChatId="chat-1")
    detail = ok(get(client, f"/agents/{builder['agentId']}"))
    assert ties(detail, "chats") == {chat["id"]: (["message", "run"], True)}
    assert ties(detail, "workItems") == {work["id"]: (["chat"], True)}
    assert [c["title"] for c in detail["runs"]["items"][0]["chats"]] == ["Fix session"]
    # The other agent's message context never leaks into this record.
    assert ties(ok(get(client, f"/agents/{other['agentId']}")), "workItems") == {work["id"]: (["message"], False)}


def test_each_card_carries_the_roadmaps_and_repositories_its_own_page_lists(client):
    """The list gathers a whole page of agents' ties at once. Each card matches the agent's own page,
    and one agent's ties never reach another's card, even where both wrote in one thread."""
    platform = ok(write(client, "/roadmaps", {"title": "Platform", "steps": [{"title": "API"}]}))
    docs = ok(write(client, "/roadmaps", {"title": "Docs"}))
    api = platform["steps"][0]["id"]
    build = ok(write(client, "/work-items", {"title": "Build the API", "roadmapId": platform["id"], "stepId": api}))
    fix = ok(write(client, "/work-items", {"title": "Unplanned fix"}))
    worklog, parser, site = (ok(write(client, "/repositories", {"name": name})) for name in ("Worklog", "Parser", "Site"))
    ok(write(client, "/chats", {"ownerType": "item", "ownerId": fix["id"], "chatId": "chat-1", "title": "Fix session",
                                "repositoryIds": [site["id"]]}))
    builder, reviewer, idle = (enroll(client, label) for label in ("Builder", "Reviewer", "Idle"))

    # Builder works on the API in Worklog now, and worked in Parser before.
    running = run(client, builder)
    ok(write(client, "/participations", {"runId": running["id"], "itemId": build["id"],
                                         "contexts": [{"repositoryId": worklog["id"]}]}, builder))
    earlier = ok(write(client, "/participations", {"runId": running["id"], "contexts": [{"repositoryId": parser["id"]}]}, builder))
    ok(write(client, f"/participations/{earlier['id']}/release", {"revision": earlier["revision"]}, builder))
    # Both write in one thread on Docs, Builder naming the tracked chat. Reviewer owns a step's review,
    # and its open run reports that chat too.
    thread = ok(write(client, "/discussions", {"title": "Docs", "text": "Drafting", "chatId": "chat-1",
                                               "contexts": [{"type": "roadmap", "id": docs["id"]}]}, builder))
    reply = ok(write(client, f"/discussions/{thread['discussion']['id']}/messages", {"text": "Reviewing"}, reviewer))
    role = ok(write(client, "/discussions/roles", {"contextType": "step", "contextId": api, "label": "Review"}))
    ok(write(client, f"/discussions/roles/{role['id']}/claim", {"revision": role["revision"]}, reviewer))
    watching = run(client, reviewer, externalChatId="chat-1")

    listing = ok(get(client, "/agents"))
    cards = {card["label"]: card for card in listing["items"]}
    for label, card in cards.items():
        page = ok(get(client, f"/agents/{card['id']}"))
        assert (card["avatar"], card["roadmaps"], card["repositories"]) == (page["avatar"], page["roadmaps"], page["repositories"]), label
    assert ties(cards["Builder"], "roadmaps") == {platform["id"]: (["participation"], True), docs["id"]: (["message"], False)}
    assert ties(cards["Builder"], "repositories") == {worklog["id"]: (["participation"], True), parser["id"]: (["participation"], False),
                                                      site["id"]: (["chat"], False)}
    # Current ties come first.
    assert [r["name"] for r in cards["Builder"]["repositories"]["items"]][0] == "Worklog"
    assert ties(cards["Reviewer"], "roadmaps") == {platform["id"]: (["role"], True), docs["id"]: (["message"], False)}
    assert ties(cards["Reviewer"], "repositories") == {site["id"]: (["chat"], True)}
    # Each agent's tie to the thread and to the chat's repository carries its own latest time.
    def last(card, kind, record):
        return next(tie["lastAt"] for tie in card[kind]["items"] if tie["id"] == record["id"])
    assert last(cards["Builder"], "roadmaps", docs) == last(cards["Builder"], "repositories", site) == thread["message"]["createdAt"]
    assert last(cards["Reviewer"], "roadmaps", docs) == reply["createdAt"]
    assert last(cards["Reviewer"], "repositories", site) == watching["createdAt"]
    assert cards["Idle"]["roadmaps"] == cards["Idle"]["repositories"] == {"items": [], "total": 0}
    # A page of the list gathers its own agents' ties alone, and finds the same; past the end there are none.
    assert [ok(get(client, f"/agents?limit=1&offset={n}"))["items"][0] for n in range(3)] == listing["items"]
    assert ok(get(client, "/agents?limit=1&offset=3")) == {"items": [], "total": 3, "limit": 1, "offset": 3,
                                                          "currentTotal": 2, "idleTotal": 1}
    # The profile any agent reads holds none of it: tracked chats, the person's to see, tie these too.
    profile = ok(get(client, f"/discussions/participants/{builder['agentId']}", reviewer))
    assert profile["label"] == "Builder" and not {"roadmaps", "repositories"} & set(profile)


def placed(worker):
    """Each tie as (step, reason, item, chat, role, stale), by title."""
    return {(t["stepId"], t["via"], (t["item"] or {}).get("title"), (t["chat"] or {}).get("title"),
             (t["role"] or {}).get("label"), t["stale"]) for t in worker["ties"]}


def test_a_roadmap_shows_who_works_on_each_of_its_steps_now(client):
    delivery, api, web, old = (str(uuid.uuid4()) for _ in range(4))
    steps = [{"id": delivery, "title": "Delivery"}, {"id": api, "title": "API", "parentId": delivery}, {"id": web, "title": "Web"}]
    roadmap = ok(write(client, "/roadmaps", {"title": "Platform", "steps": [*steps, {"id": old, "title": "Old"}]}))
    elsewhere = ok(write(client, "/roadmaps", {"title": "Elsewhere"}))
    build, chores, legacy = (ok(write(client, "/work-items", {"title": title, "roadmapId": roadmap["id"], "stepId": step}))
                             for title, step in (("Build the API", api), ("Chores", None), ("Legacy", old)))
    unrelated = ok(write(client, "/work-items", {"title": "Unrelated", "roadmapId": elsewhere["id"]}))
    builder, reviewer, sleepy, other = (enroll(client, label) for label in ("Builder", "Reviewer", "Sleepy", "Other"))

    def report(agent, work, **extra):
        return ok(write(client, "/participations", {"runId": run(client, agent, **extra)["id"], "itemId": work["id"]}, agent))
    report(builder, build, externalChatId="chat-1")
    report(builder, build)  # A second run on the same item is the same tie.
    stale = report(builder, chores)
    report(builder, legacy)
    report(other, unrelated)
    asleep = report(sleepy, build)
    released = report(reviewer, chores)
    ok(write(client, f"/participations/{released['id']}/release", {"revision": released["revision"]}, reviewer))
    role = ok(write(client, "/discussions/roles", {"contextType": "step", "contextId": delivery, "label": "Review"}))
    ok(write(client, f"/discussions/roles/{role['id']}/claim", {"revision": role["revision"]}, reviewer))

    def track(chat_id, title, owner=roadmap, owner_type="roadmap", **extra):
        return ok(write(client, "/chats", {"ownerType": owner_type, "ownerId": owner["id"], "chatId": chat_id, "title": title, **extra}))
    track("chat-1", "Builder session", stepIds=[web])
    track("chat-2", "Docs session", stepIds=[api], provider="OpenAI", model="gpt-5.5")
    track("chat-3", "Planning")
    track("chat-4", "Fix session", owner=build, owner_type="item")
    gone = track("chat-5", "Finished", stepIds=[api])
    ok(write(client, f"/chats/{gone['id']}/archive", {"revision": gone["revision"]}))
    # Retiring a step moves its work to the roadmap itself.
    current = ok(get(client, f"/roadmaps/{roadmap['id']}"))
    ok(write(client, f"/roadmaps/{roadmap['id']}/revisions", {"revision": current["revision"], "title": "Platform", "steps": steps}))
    hours_ago = (datetime.now(UTC) - timedelta(hours=3)).isoformat()
    with client.app.state.db.transaction() as c:
        c.executemany("UPDATE participations SET last_seen_at=? WHERE id=?", [(hours_ago, stale["id"]), (hours_ago, asleep["id"])])

    workers = ok(get(client, f"/roadmaps/{roadmap['id']}/agents"))["items"]
    by_label = {w["label"]: w for w in workers}
    assert set(by_label) == {"Builder", "Reviewer", "Sleepy", "Docs session", "Planning", "Fix session"}
    assert placed(by_label["Builder"]) == {(api, "participation", "Build the API", None, None, False),
                                           (None, "participation", "Chores", None, None, True),
                                           (None, "participation", "Legacy", None, None, False),
                                           (web, "chat", None, "Builder session", None, False)}
    assert placed(by_label["Reviewer"]) == {(delivery, "role", None, None, "Review", False)}
    assert placed(by_label["Docs session"]) == {(api, "chat", None, "Docs session", None, False)}
    assert placed(by_label["Planning"]) == {(None, "chat", None, "Planning", None, False)}
    assert placed(by_label["Fix session"]) == {(api, "chat", "Build the API", "Fix session", None, False)}
    builder_view, docs = by_label["Builder"], by_label["Docs session"]
    assert (builder_view["kind"], builder_view["id"], builder_view["avatar"] is not None, builder_view["stale"]) == ("agent", builder["agentId"], True, False)
    assert (docs["kind"], docs["avatar"], docs["provider"], docs["model"]) == ("chat", None, "OpenAI", "gpt-5.5")
    # Agents whose only work went quiet come last.
    assert ([w["label"] for w in workers][-1], workers[-1]["stale"]) == ("Sleepy", True)
    assert not any(w["stale"] for w in workers[:-1])
    assert ok(get(client, f"/roadmaps/{elsewhere['id']}/agents"))["items"][0]["label"] == "Other"


def test_agents_that_finished_and_the_chats_they_reported_leave_the_roadmap(client):
    roadmap = ok(write(client, "/roadmaps", {"title": "Platform", "steps": [{"title": "API"}]}))
    api = roadmap["steps"][0]["id"]
    build = ok(write(client, "/work-items", {"title": "Build the API", "roadmapId": roadmap["id"], "stepId": api}))
    builder, finisher, retired, reviewer = (enroll(client, label) for label in ("Builder", "Finisher", "Retired", "Reviewer"))

    def owns(agent, label):
        role = ok(write(client, "/discussions/roles", {"contextType": "step", "contextId": api, "label": label}))
        ok(write(client, f"/discussions/roles/{role['id']}/claim", {"revision": role["revision"]}, agent))

    def end(agent, running):
        ok(write(client, f"/agent-runs/{running['id']}/end", {"revision": running["revision"]}, agent))

    # Builder is at work in one chat; its run in another ended.
    end(builder, run(client, builder, externalChatId="chat-old"))
    run(client, builder, externalChatId="chat-now")
    # Finisher ended its only run, which releases its work; Retired's revoked credential ends its runs.
    done = run(client, finisher, externalChatId="chat-done")
    ok(write(client, "/participations", {"runId": done["id"], "itemId": build["id"]}, finisher))
    end(finisher, done)
    run(client, retired, externalChatId="chat-retired")
    owns(retired, "Release")
    ok(write(client, f"/credentials/{retired['id']}/revoke"))
    # Reviewer owns a role but has no run open.
    owns(reviewer, "Review")
    titles = {"chat-old": "Old session", "chat-now": "Builder session", "chat-done": "Finished session",
              "chat-retired": "Retired session", "chat-unreported": "Planning"}
    for chat_id, title in titles.items():
        ok(write(client, "/chats", {"ownerType": "roadmap", "ownerId": roadmap["id"], "chatId": chat_id, "title": title, "stepIds": [api]}))

    def workers():
        return {w["label"]: w for w in ok(get(client, f"/roadmaps/{roadmap['id']}/agents"))["items"]}
    # A chat whose runs all ended is finished too; one no run reported still stands for itself.
    assert set(workers()) == {"Builder", "Planning"}
    assert placed(workers()["Builder"]) == {(api, "chat", None, "Builder session", None, False)}
    # An owned role counts again once its owner is at work.
    run(client, reviewer)
    assert placed(workers()["Reviewer"]) == {(api, "role", None, None, "Review", False)}


def test_a_roadmap_lists_every_agent_its_work_ever_tied_to_it_as_their_cards_do(client):
    """The roster outlives the work: finished, archived and revoked work stays. It holds exactly the
    agents whose cards name the roadmap, with the same reasons, and places each on the steps still
    in the plan that its work touched."""
    delivery, api, web, old, far = (str(uuid.uuid4()) for _ in range(5))
    steps = [{"id": delivery, "title": "Delivery"}, {"id": api, "title": "API", "parentId": delivery}, {"id": web, "title": "Web"}]
    roadmap = ok(write(client, "/roadmaps", {"title": "Platform", "steps": [*steps, {"id": old, "title": "Old"}]}))
    elsewhere = ok(write(client, "/roadmaps", {"title": "Elsewhere", "steps": [{"id": far, "title": "Far"}]}))
    build, chores, legacy, docs, moved = (ok(write(client, "/work-items", {"title": title, "roadmapId": roadmap["id"], "stepId": step}))
                                          for title, step in (("Build the API", api), ("Chores", None), ("Legacy", old),
                                                              ("Old docs", web), ("Moved", web)))
    unrelated = ok(write(client, "/work-items", {"title": "Unrelated", "roadmapId": elsewhere["id"]}))
    labels = ("Builder", "Updater", "Finisher", "Archivist", "Retired", "Reviewer", "Owner", "Tester", "Writer", "Chatter",
              "Planner", "Fixer", "Mover", "Other", "Stranger", "Idle")
    agents = {label: enroll(client, label) for label in labels}

    def report(label, work, **extra):
        return ok(write(client, "/participations", {"runId": run(client, agents[label], **extra)["id"], "itemId": work["id"]}, agents[label]))

    def release(label, reported):
        ok(write(client, f"/participations/{reported['id']}/release", {"revision": reported["revision"]}, agents[label]))

    def owns(label, context_type, context_id, title):
        role = ok(write(client, "/discussions/roles", {"contextType": context_type, "contextId": context_id, "label": title}))
        ok(write(client, f"/discussions/roles/{role['id']}/claim", {"revision": role["revision"]}, agents[label]))

    report("Builder", build)
    updating = report("Updater", build)
    ok(write(client, f"/participations/{updating['id']}/updates", {"text": "Routes done"}, agents["Updater"]))
    release("Finisher", report("Finisher", chores))
    report("Archivist", docs)
    ok(write(client, f"/work-items/{docs['id']}/archive", {"revision": docs["revision"]}))
    report("Retired", legacy)
    ok(write(client, f"/credentials/{agents['Retired']['id']}/revoke"))
    owns("Reviewer", "step", delivery, "Review")
    # A role on the roadmap ties no step; one on a work item ties the item's step.
    owns("Owner", "roadmap", roadmap["id"], "Owner")
    owns("Tester", "item", build["id"], "Tests")
    ok(write(client, "/discussions", {"title": "Web plan", "text": "Layout first", "contexts": [{"type": "step", "id": web}]}, agents["Writer"]))
    # A thread on another roadmap's step stays there.
    ok(write(client, "/discussions", {"title": "Far plan", "text": "Elsewhere", "contexts": [{"type": "step", "id": far}]}, agents["Stranger"]))
    for chat_id, title, owner, extra in (("chat-1", "Web session", roadmap, {"stepIds": [web]}), ("chat-2", "Planning", roadmap, {}),
                                         ("chat-3", "Fix session", build, {})):
        ok(write(client, "/chats", {"ownerType": "item" if owner is build else "roadmap", "ownerId": owner["id"],
                                    "chatId": chat_id, "title": title, **extra}))
    run(client, agents["Chatter"], externalChatId="chat-1")
    planning = run(client, agents["Planner"], externalChatId="chat-2")
    ok(write(client, f"/agent-runs/{planning['id']}/end", {"revision": planning["revision"]}, agents["Planner"]))
    run(client, agents["Fixer"], externalChatId="chat-3")
    report("Mover", moved)
    report("Other", unrelated)
    # A work item whose own roadmap disagrees with its step's counts where its step is, as on the cards.
    with client.app.state.db.transaction() as c:
        c.execute("UPDATE work_items SET roadmap_id=? WHERE id=?", (elsewhere["id"], moved["id"]))
    # Retiring a step leaves its work on the roadmap alone.
    current = ok(get(client, f"/roadmaps/{roadmap['id']}"))
    ok(write(client, f"/roadmaps/{roadmap['id']}/revisions", {"revision": current["revision"], "title": "Platform", "steps": steps}))

    roster = ok(get(client, f"/roadmaps/{roadmap['id']}/agents"))["roster"]
    by_label = {agent["label"]: agent for agent in roster["items"]}
    assert roster["total"] == len(roster["items"]) == 13
    on = {label: (agent["active"], agent["via"], agent["current"],
                  {step["stepId"]: (step["via"], step["current"]) for step in agent["steps"]}) for label, agent in by_label.items()}
    assert on == {
        "Builder": (True, ["participation"], True, {api: (["participation"], True)}),
        "Updater": (True, ["participation", "update"], True, {api: (["participation", "update"], True)}),
        "Finisher": (True, ["participation"], False, {}),
        "Archivist": (True, ["participation"], False, {web: (["participation"], False)}),
        "Retired": (False, ["participation"], False, {}),
        "Reviewer": (True, ["role"], True, {delivery: (["role"], True)}),
        "Owner": (True, ["role"], True, {}),
        "Tester": (True, ["role"], True, {api: (["role"], True)}),
        "Writer": (True, ["message"], False, {web: (["message"], False)}),
        "Chatter": (True, ["chat"], True, {web: (["chat"], True)}),
        "Planner": (True, ["chat"], False, {}),
        "Fixer": (True, ["chat"], True, {api: (["chat"], True)}),
        "Mover": (True, ["participation"], True, {web: (["participation"], True)}),
    }
    assert by_label["Builder"]["id"] == agents["Builder"]["agentId"] and by_label["Builder"]["avatar"]
    # Something still open first, then the latest.
    flags = [(agent["current"], agent["lastAt"]) for agent in roster["items"]]
    assert flags == sorted(flags, key=lambda flag: (flag[0], flag[1] or ""), reverse=True)
    # Exactly the agents whose cards name the roadmap, with the reasons and times the cards give.
    for card in ok(get(client, "/agents"))["items"]:
        tie = next((tie for tie in card["roadmaps"]["items"] if tie["id"] == roadmap["id"]), None)
        listed = by_label.get(card["label"])
        assert (tie is None) == (listed is None), card["label"]
        if tie:
            assert (listed["via"], listed["current"], listed["lastAt"]) == (tie["via"], tie["current"], tie["lastAt"]), card["label"]
    there = ok(get(client, f"/roadmaps/{elsewhere['id']}/agents"))["roster"]["items"]
    assert [(agent["label"], agent["steps"][0]["stepId"] if agent["steps"] else None) for agent in there] == [
        ("Other", None), ("Stranger", far)]
    # The first TIE_LIMIT, in the same order, and total counts them all.
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr("worklog.registry.TIE_LIMIT", 3)
        capped = ok(get(client, f"/roadmaps/{roadmap['id']}/agents"))["roster"]
    assert (capped["total"], capped["items"]) == (13, roster["items"][:3])


def test_activity_pages_this_agents_messages_and_updates_newest_first(client):
    repository = ok(write(client, "/repositories", {"name": "Worklog"}))
    builder, other = enroll(client, "Builder"), enroll(client, "Other")
    running = run(client, builder)
    reported = ok(write(client, "/participations", {"runId": running["id"], "contexts": [{"repositoryId": repository["id"]}]}, builder))
    ok(write(client, f"/participations/{reported['id']}/updates", {"kind": "blocker", "text": "x" * 1500}, builder))
    started = ok(write(client, "/discussions", {"text": "Question about the parser", "title": "Parser", "chatId": "chat-9"}, builder))
    ok(write(client, f"/discussions/{started['discussion']['id']}/messages", {"text": "Human reply"}))
    ok(write(client, f"/discussions/{started['discussion']['id']}/messages", {"text": "Thanks"}, builder))
    ok(write(client, "/discussions", {"text": "Not mine"}, other))

    activity = ok(get(client, f"/agents/{builder['agentId']}/activity"))
    assert activity["total"] == 3
    assert [(a["kind"], a["text"][:8]) for a in activity["items"]] == [("message", "Thanks"), ("message", "Question"), ("update", "x" * 8)]
    message = activity["items"][1]
    assert (message["discussionTitle"], message["chatId"], message["chats"], message["truncated"]) == ("Parser", "chat-9", [], False)
    update = ok(get(client, f"/agents/{builder['agentId']}/activity?limit=1&offset=2"))["items"][0]
    assert (update["updateKind"], update["runName"], update["truncated"], len(update["text"])) == ("blocker", "Implementation", True, 1000)
    assert update["contexts"][0]["repositoryName"] == "Worklog"


def test_registry_is_for_the_person_only(client):
    builder = enroll(client, "Builder")
    roadmap = ok(write(client, "/roadmaps", {"title": "Platform"}))
    for path in ("/agents", "/agents/", f"/agents/{builder['agentId']}", f"/agents/{builder['agentId']}/activity",
                 f"/roadmaps/{roadmap['id']}/agents", f"/roadmaps/{roadmap['id']}/agents/"):
        assert get(client, path, builder).status_code == 403, path
    # Agents keep their own coordination reads, and the roadmap itself.
    assert get(client, "/agent-runs", builder).status_code == 200
    assert get(client, f"/roadmaps/{roadmap['id']}", builder).status_code == 200
    assert get(client, "/agents/missing").status_code == 404
    assert get(client, "/agents/missing/activity").status_code == 404
    assert get(client, "/roadmaps/missing/agents").status_code == 404


def test_rotation_keeps_one_identity_and_closing_runs_is_not_agent_activity(client):
    builder = enroll(client, "Builder")
    running = run(client, builder)
    rotated = ok(write(client, f"/credentials/{builder['id']}/rotate", {}))

    [agent] = ok(get(client, "/agents"))["items"]
    assert (agent["active"], agent["openRuns"], agent["runCount"]) == (True, 0, 1)
    assert agent["lastActivityAt"] == running["createdAt"]
    detail = ok(get(client, f"/agents/{agent['id']}"))
    assert [(c["id"], c["revoked"]) for c in detail["credentials"]] == [(rotated["id"], False), (builder["id"], True)]
    assert detail["runs"]["items"][0]["endReason"] == "credential_rotated"
    run(client, rotated)
    assert ok(get(client, "/agents"))["items"][0]["runCount"] == 2


def test_roadmap_agents_scopes_transcript_archived_checks_to_target_roadmap(client, monkeypatch):
    roadmap_a = ok(write(client, "/roadmaps", {"title": "Roadmap A", "steps": [{"title": "Step A"}]}))
    roadmap_b = ok(write(client, "/roadmaps", {"title": "Roadmap B", "steps": [{"title": "Step B"}]}))
    step_a = roadmap_a["steps"][0]["id"]
    item_a = ok(write(client, "/work-items", {"title": "Item A", "roadmapId": roadmap_a["id"], "stepId": step_a}))
    item_b = ok(write(client, "/work-items", {"title": "Item B", "roadmapId": roadmap_b["id"]}))

    ok(write(client, "/chats", {"ownerType": "roadmap", "ownerId": roadmap_a["id"], "title": "A road chat", "chatId": "chat-a-roadmap"}))
    ok(write(client, "/chats", {"ownerType": "item", "ownerId": item_a["id"], "title": "A item chat", "chatId": "chat-a-item"}))
    ok(write(client, "/chats", {"ownerType": "roadmap", "ownerId": roadmap_b["id"], "title": "B road chat", "chatId": "chat-b-roadmap"}))
    ok(write(client, "/chats", {"ownerType": "item", "ownerId": item_b["id"], "title": "B item chat", "chatId": "chat-b-item"}))

    checked: list[str] = []

    def record_archived(chat_id: str) -> bool:
        checked.append(chat_id)
        return False

    monkeypatch.setattr(client.app.state.transcripts, "archived", record_archived)
    ok(get(client, f"/roadmaps/{roadmap_a['id']}/agents"))
    assert set(checked) == {"chat-a-roadmap", "chat-a-item"}
    assert "chat-b-roadmap" not in checked
    assert "chat-b-item" not in checked


def test_registry_and_owners_include_checkout_leases(client):
    repository = ok(write(client, "/repositories", {"name": "Worklog"}))
    other_repo = ok(write(client, "/repositories", {"name": "QueuedOnly"}))
    builder = enroll(client, "Lease Builder")
    # Acquire an active checkout lease directly without creating a run or participation.
    lease = ok(write(
        client,
        "/leases/acquire",
        {
            "repositoryId": repository["id"],
            "branch": "agent/lease-only-branch",
            "provider": "antigravity",
            "reason": "Direct lease work",
        },
        builder,
    ))
    # Insert a caller_worktree_path on the active lease and a queued-only lease on another repo.
    with client.app.state.db.transaction() as c:
        c.execute(
            "UPDATE repository_leases SET caller_worktree_path=? WHERE id=?",
            ("C:/worktrees/lease-builder", lease["id"]),
        )
        c.execute(
            "INSERT INTO repository_leases(id,repository_id,agent_id,credential_id,run_id,provider,chat_id,holder_label,"
            "slot_index,worktree_path,branch,mode,state,priority,queue_seq,reason,requested_at,offered_at,acquired_at,"
            "last_heartbeat_at,expires_at,released_at,release_reason,rescue_ref,revision) "
            "VALUES('queued-only',?,?,?,?,?,'','Lease Builder',NULL,'','agent/queued','shared','queued','normal',99,"
            "'Waiting',?,NULL,NULL,?,NULL,NULL,NULL,'',1)",
            (other_repo["id"], builder["agentId"], builder["id"], None, "antigravity", lease["requestedAt"], lease["lastHeartbeatAt"]),
        )

    [listed] = ok(get(client, "/agents"))["items"]
    assert listed["id"] == builder["agentId"]
    assert listed["providers"] == ["antigravity"]
    assert listed["lastActivityAt"] == lease["lastHeartbeatAt"]
    assert [(r["id"], r["via"], r["current"]) for r in listed["repositories"]["items"]] == [
        (repository["id"], ["lease"], True),
    ]

    detail = ok(get(client, f"/agents/{builder['agentId']}"))
    assert [(r["id"], r["via"], r["current"]) for r in detail["repositories"]["items"]] == [
        (repository["id"], ["lease"], True),
    ]

    # Owners resolves branch and lease worktree path to the lease-only agent.
    by_branch = ok(client.get("/api/v1/owners", params={"ref": "agent/lease-only-branch"}))
    assert by_branch["agents"][0]["id"] == builder["agentId"]
    assert by_branch["agents"][0]["owner"] is True
    assert by_branch["agents"][0]["relations"][0]["relation"] == "branch"
    assert by_branch["agents"][0]["relations"][0]["current"] is True

    by_path = ok(client.get("/api/v1/owners", params={"ref": "C:/worktrees/lease-builder/src/app.py"}))
    assert by_path["agents"][0]["id"] == builder["agentId"]
    assert by_path["agents"][0]["owner"] is True
    assert by_path["agents"][0]["relations"][0]["relation"] == "checkout"
    assert by_path["agents"][0]["relations"][0]["worktreePath"] == "C:/worktrees/lease-builder"

    # Releasing the lease flips current to False while preserving the historical repository tie.
    ok(write(client, f"/leases/{lease['id']}/release", {"revision": lease["revision"], "reason": "done"}, builder))
    after = ok(get(client, f"/agents/{builder['agentId']}"))
    assert [(r["id"], r["via"], r["current"]) for r in after["repositories"]["items"]] == [
        (repository["id"], ["lease"], False),
    ]
