"""Agents register separate identities with tokens they generate, then act as them."""

import hashlib
import io
import secrets
import uuid
import zipfile

import pytest
from fastapi.testclient import TestClient
from worklog import registration
from worklog.app import create_app
from worklog.avatars import AVATARS

ORIGIN = "http://127.0.0.1:8877"


@pytest.fixture
def client(tmp_path):
    app = create_app(tmp_path, testing=True)
    with TestClient(app, base_url=ORIGIN) as c:
        c.headers["Origin"] = ORIGIN
        response = c.post("/api/v1/session/bootstrap", headers={"X-Worklog-Bootstrap": "1"}, json={})
        assert response.status_code == 200
        c.headers["X-CSRF-Token"] = response.json()["csrfToken"]
        yield c


@pytest.fixture
def agent_http(client):
    """What the CLI sends: no browser origin and no session cookie."""
    with TestClient(client.app, base_url=ORIGIN) as anonymous:
        yield anonymous


def write(c, method, path, payload=None, **kwargs):
    headers = {"Idempotency-Key": str(uuid.uuid4()), **kwargs.pop("headers", {})}
    if payload is not None:
        kwargs["json"] = payload
    return c.request(method, "/api/v1" + path, headers=headers, **kwargs)


def bearer(token):
    return {"Authorization": "Bearer " + token}


def issue(c, label="Shared agents"):
    response = write(c, "POST", "/credentials", {"label": label})
    assert response.status_code == 200, response.text
    return response.json()


def chat_of(token):
    """A chat ID per token, so retrying a registration names the same chat."""
    return str(uuid.uuid5(uuid.NAMESPACE_URL, token))


def register(c, sponsor_token, label="Parser fix", token=None, **extra):
    token = token or secrets.token_urlsafe(32)
    payload = {"label": label, "token": token, "chatId": chat_of(token), **extra}
    return c.post("/api/v1/agent-registrations", json=payload, headers=bearer(sponsor_token)), token


def credential_count(c):
    with c.app.state.db.read() as conn:
        return conn.execute("SELECT count(*) FROM credentials").fetchone()[0]


def test_agent_registers_a_separate_identity_and_acts_as_it(client, agent_http):
    sponsor = issue(client)
    with client.app.state.db.read() as conn:
        receipts = conn.execute("SELECT count(*) FROM receipts").fetchone()[0]
    response, token = register(agent_http, sponsor["token"])
    assert response.status_code == 200, response.text
    registered = response.json()
    # Nothing derived from the token lands in a receipt.
    with client.app.state.db.read() as conn:
        assert conn.execute("SELECT count(*) FROM receipts").fetchone()[0] == receipts
    assert registered["label"] == "Parser fix" and registered["avatar"] in AVATARS
    assert registered["agentId"] != sponsor["agentId"]
    assert registered["registeredBy"] == {"id": sponsor["agentId"], "label": "Shared agents"}
    assert "token" not in registered

    # The new token authenticates as the new identity, never as the sponsor.
    me = agent_http.get("/api/v1/discussions/participants", headers=bearer(token)).json()["self"]
    assert me == {"id": registered["agentId"], "label": "Parser fix", "kind": "agent"}
    posted = write(agent_http, "POST", "/discussions", {"title": "Plan", "text": "Starting the parser"}, headers=bearer(token))
    assert posted.status_code == 200, posted.text
    message = posted.json()["message"]
    assert (message["authorId"], message["authorLabel"]) == (registered["agentId"], "Parser fix")
    reply = write(agent_http, "POST", f"/discussions/{posted.json()['discussion']['id']}/messages", {"text": "Shared reply"},
                  headers=bearer(sponsor["token"]))
    assert reply.json()["authorId"] == sponsor["agentId"]
    run = write(agent_http, "POST", "/agent-runs", {"clientRunKey": "chat-a", "displayName": "Parser"}, headers=bearer(token))
    assert run.status_code == 200, run.text
    assert run.json()["agentId"] == registered["agentId"]

    # Only the hash is kept; neither the database nor an export holds the token.
    with client.app.state.db.read() as conn:
        assert conn.execute("SELECT token_hash FROM credentials WHERE id=?", (registered["id"],)).fetchone()[0] == hashlib.sha256(token.encode()).hexdigest()
        assert token not in "\n".join(conn.iterdump())
    archive = zipfile.ZipFile(io.BytesIO(client.get("/api/v1/export").content))
    assert all(token.encode() not in archive.read(name) for name in archive.namelist())

    # The person sees who registered it, beside credentials issued in Settings.
    settings = {c["id"]: c for c in client.get("/api/v1/settings").json()["credentials"]}
    assert settings[registered["id"]]["registeredBy"] == {"id": sponsor["agentId"], "label": "Shared agents"}
    assert settings[registered["id"]]["agentId"] == registered["agentId"]
    assert settings[sponsor["id"]]["registeredBy"] is None
    detail = client.get(f"/api/v1/agents/{registered['agentId']}").json()
    assert [c["registeredBy"] for c in detail["credentials"]] == [{"id": sponsor["agentId"], "label": "Shared agents"}]
    history = client.get("/api/v1/history", params={"entityId": registered["id"], "payloads": "true"}).json()["items"]
    assert [(e["kind"], e["actorId"]) for e in history] == [("credential.register", sponsor["id"])]


def test_registered_identity_keeps_agent_scope(client, agent_http):
    sponsor = issue(client)
    _, token = register(agent_http, sponsor["token"])
    headers = bearer(token)
    assert agent_http.get("/api/v1/settings", headers=headers).status_code == 403
    assert agent_http.get("/api/v1/agents", headers=headers).status_code == 403
    assert write(agent_http, "POST", "/credentials", {"label": "Escalate"}, headers=headers).status_code == 403
    assert write(agent_http, "POST", "/work-items", {"title": "Direct write"}, headers=headers).status_code == 403
    # A registered agent may register another identity in turn, still under the same scope.
    nested, nested_token = register(agent_http, token, "Parser subagent")
    assert nested.status_code == 200, nested.text
    assert nested.json()["registeredBy"]["label"] == "Parser fix"
    assert agent_http.get("/api/v1/settings", headers=bearer(nested_token)).status_code == 403


def test_registration_is_idempotent_by_token_and_refuses_reused_tokens(client, agent_http):
    sponsor = issue(client)
    first, token = register(agent_http, sponsor["token"])
    count = credential_count(client)
    # Retrying an uncertain registration with the same token returns it unchanged.
    again, _ = register(agent_http, sponsor["token"], "Another label", token=token)
    assert again.status_code == 200, again.text
    assert again.json() == first.json()
    assert credential_count(client) == count
    reused, _ = register(agent_http, sponsor["token"], token=sponsor["token"])
    assert reused.status_code == 409 and reused.json()["error"]["code"] == "token_in_use"
    assert write(client, "POST", f"/credentials/{first.json()['id']}/revoke", {}).status_code == 200
    revoked, _ = register(agent_http, sponsor["token"], token=token)
    assert revoked.status_code == 409 and revoked.json()["error"]["code"] == "token_revoked"
    assert credential_count(client) == count


def test_registration_needs_an_active_agent_credential_and_a_valid_request(client, agent_http):
    sponsor = issue(client)
    count = credential_count(client)
    token = secrets.token_urlsafe(32)
    chat = chat_of(token)
    assert agent_http.post("/api/v1/agent-registrations", json={"label": "Nobody", "token": token, "chatId": chat}).status_code == 401
    human = write(client, "POST", "/agent-registrations", {"label": "Person", "token": token, "chatId": chat})
    assert human.status_code == 403 and human.json()["error"]["code"] == "agent_scope"
    assert register(agent_http, secrets.token_urlsafe(32))[0].status_code == 401
    assert agent_http.post("/api/v1/agent-registrations", json={"label": "Browser", "token": token, "chatId": chat},
                           headers={**bearer(sponsor["token"]), "Origin": "http://evil.example"}).status_code == 403
    for invalid in ({"token": "short"}, {"token": "a" * 42 + "!"}, {"token": "a" * 43 + "\n"}, {"token": "a" * 201}, {"label": "   "},
                    {"token": "a" * 43}, {"token": "abcdefghi" * 5}, {"label": " you "}, {"avatar": "not-an-avatar"}, {"extra": True}):
        response = agent_http.post("/api/v1/agent-registrations", json={"label": "Invalid", "token": token, "chatId": chat_of(token), **invalid},
                                   headers=bearer(sponsor["token"]))
        assert response.status_code == 422, (invalid, response.text)
        assert token not in response.text
    taken = client.get("/api/v1/settings").json()["agents"][0]["avatar"]
    clash, _ = register(agent_http, sponsor["token"], avatar=taken)
    assert clash.status_code == 409 and clash.json()["error"]["code"] == "avatar_in_use"
    assert credential_count(client) == count
    chosen = next(name for name in AVATARS if name != taken)
    assert register(agent_http, sponsor["token"], avatar=chosen)[0].json()["avatar"] == chosen
    # Any well-formed random token passes, hexadecimal included.
    assert register(agent_http, sponsor["token"], token=secrets.token_hex(32))[0].status_code == 200
    assert write(client, "POST", f"/credentials/{sponsor['id']}/revoke", {}).status_code == 200
    assert register(agent_http, sponsor["token"])[0].status_code == 401


def test_active_registration_limit_stops_registration_loops(client, agent_http, monkeypatch):
    monkeypatch.setattr(registration, "ACTIVE_LIMIT", 2)
    # Credentials issued in Settings never count against agents.
    sponsor = issue(client)
    issue(client, "Another issued credential")
    first, token = register(agent_http, sponsor["token"])
    assert first.status_code == 200, first.text
    assert register(agent_http, sponsor["token"])[0].status_code == 200
    count = credential_count(client)
    refused, _ = register(agent_http, sponsor["token"])
    assert refused.status_code == 429 and refused.json()["error"]["code"] == "agent_limit"
    assert credential_count(client) == count
    # The person is never refused, and a retired agent frees its place.
    issue(client, "Issued anyway")
    assert agent_http.post("/api/v1/agent-registrations/retire", headers=bearer(token)).status_code == 200
    assert register(agent_http, sponsor["token"])[0].status_code == 200


def test_registered_agent_retires_itself_but_settings_credentials_cannot(client, agent_http):
    sponsor = issue(client)
    registered, token = register(agent_http, sponsor["token"])
    agent = registered.json()
    repository = write(client, "POST", "/repositories", {"name": "Parser"}).json()
    run = write(agent_http, "POST", "/agent-runs", {"clientRunKey": "chat-a", "displayName": "Parser"}, headers=bearer(token)).json()
    participation = write(agent_http, "POST", "/participations", {"runId": run["id"], "contexts": [{"repositoryId": repository["id"]}]},
                          headers=bearer(token)).json()

    assert agent_http.post("/api/v1/agent-registrations/retire", headers=bearer(sponsor["token"])).status_code == 403
    assert agent_http.get("/api/v1/context", headers=bearer(sponsor["token"])).status_code == 200
    assert write(client, "POST", "/agent-registrations/retire", {}).status_code == 403
    retired = agent_http.post("/api/v1/agent-registrations/retire", json={}, headers=bearer(token))
    assert retired.status_code == 200, retired.text
    assert retired.json() == {"id": agent["id"], "agentId": agent["agentId"], "retired": True, "registeredRevoked": 0}
    assert agent_http.get("/api/v1/context", headers=bearer(token)).status_code == 401
    assert agent_http.post("/api/v1/agent-registrations/retire", headers=bearer(token)).status_code == 401

    ended = client.get(f"/api/v1/agent-runs/{run['id']}").json()
    assert ended["endReason"] == "credential_retired"
    assert client.get(f"/api/v1/participations/{participation['id']}").json()["releaseReason"] == "credential_retired"
    assert client.get(f"/api/v1/agents/{agent['agentId']}").json()["active"] is False
    # A retired agent's avatar returns to the pool, as after a revoke.
    catalog = agent_http.get("/api/v1/discussions/avatars", headers=bearer(sponsor["token"])).json()["items"]
    assert {item["name"]: item["available"] for item in catalog}[agent["avatar"]] is True
    history = client.get("/api/v1/history", params={"entityId": agent["id"], "payloads": "true"}).json()["items"]
    assert [e["kind"] for e in history] == ["credential.retire", "credential.register"]


def test_revoking_a_credential_revokes_what_it_registered_but_rotation_keeps_it(client, agent_http):
    sponsor = issue(client)
    other = issue(client, "Independent agent")
    child, child_token = register(agent_http, sponsor["token"], "Parser fix")
    grandchild, grandchild_token = register(agent_http, child_token, "Parser subagent")
    sibling, sibling_token = register(agent_http, sponsor["token"], "Docs")
    unrelated, unrelated_token = register(agent_http, other["token"], "Unrelated")
    run = write(agent_http, "POST", "/agent-runs", {"clientRunKey": "chat-a", "displayName": "Subagent"}, headers=bearer(grandchild_token)).json()
    counts = {c["id"]: c["registeredActive"] for c in client.get("/api/v1/settings").json()["credentials"]}
    assert (counts[sponsor["id"]], counts[child.json()["id"]], counts[other["id"]], counts[unrelated.json()["id"]]) == (3, 1, 1, 0)

    # Rotation keeps the identity, so what it registered keeps working.
    rotated = write(client, "POST", f"/credentials/{sponsor['id']}/rotate", {}).json()
    assert agent_http.get("/api/v1/context", headers=bearer(child_token)).status_code == 200

    revoked = write(client, "POST", f"/credentials/{rotated['id']}/revoke", {})
    assert revoked.json() == {"ok": True, "registeredRevoked": 3}
    for token in (rotated["token"], child_token, grandchild_token, sibling_token):
        assert agent_http.get("/api/v1/context", headers=bearer(token)).status_code == 401
    assert agent_http.get("/api/v1/context", headers=bearer(unrelated_token)).status_code == 200
    assert agent_http.get("/api/v1/context", headers=bearer(other["token"])).status_code == 200
    assert client.get(f"/api/v1/agent-runs/{run['id']}").json()["endReason"] == "credential_revoked"
    history = client.get("/api/v1/history", params={"entityId": grandchild.json()["id"], "payloads": "true"}).json()["items"]
    assert history[0]["kind"] == "credential.revoke" and history[0]["after"]["via"] == rotated["id"]


def test_retiring_also_retires_what_the_agent_registered(client, agent_http):
    sponsor = issue(client)
    child, child_token = register(agent_http, sponsor["token"], "Parser fix")
    _, grandchild_token = register(agent_http, child_token, "Parser subagent")
    _, sibling_token = register(agent_http, sponsor["token"], "Docs")
    retired = agent_http.post("/api/v1/agent-registrations/retire", headers=bearer(child_token))
    assert retired.json()["registeredRevoked"] == 1
    assert agent_http.get("/api/v1/context", headers=bearer(grandchild_token)).status_code == 401
    assert agent_http.get("/api/v1/context", headers=bearer(sibling_token)).status_code == 200
    assert agent_http.get("/api/v1/context", headers=bearer(sponsor["token"])).status_code == 200


def test_daily_registration_limit_bounds_register_and_retire_loops(client, agent_http, monkeypatch):
    monkeypatch.setattr(registration, "DAILY_LIMIT", 3)
    sponsor = issue(client)
    for _ in range(3):
        response, token = register(agent_http, sponsor["token"])
        assert response.status_code == 200, response.text
        assert agent_http.post("/api/v1/agent-registrations/retire", headers=bearer(token)).status_code == 200
    refused, _ = register(agent_http, sponsor["token"])
    assert refused.status_code == 429 and "today" in refused.json()["error"]["message"]


OLD = "2026-11-01T00:00:00+00:00"
CLEANUP_TIME = "2026-11-16T00:00:00+00:00"


def cleanup_agent(agent_http, sponsor_token, label):
    response, token = register(agent_http, sponsor_token, label)
    assert response.status_code == 200, response.text
    return response.json(), token


def test_registration_reclaims_a_slot_after_seven_days_and_keeps_history(client, agent_http, monkeypatch):
    monkeypatch.setattr(registration, "ACTIVE_LIMIT", 2)
    monkeypatch.setattr(registration, "now", lambda: CLEANUP_TIME)
    sponsor = issue(client)
    idle, idle_token = cleanup_agent(agent_http, sponsor["token"], "Never used")
    recent, recent_token = cleanup_agent(agent_http, sponsor["token"], "Almost seven days")
    with client.app.state.db.transaction() as c:
        c.execute("UPDATE credentials SET created_at=? WHERE id=?", ("2026-11-09T00:00:00+00:00", idle["id"]))
        c.execute("UPDATE credentials SET created_at=? WHERE id=?", ("2026-11-09T00:00:01+00:00", recent["id"]))

    # A retry at capacity is still a read of the original registration.
    retry, _ = register(agent_http, sponsor["token"], token=idle_token)
    assert retry.json() == idle
    new, new_token = cleanup_agent(agent_http, sponsor["token"], "New agent")
    assert agent_http.get("/api/v1/context", headers=bearer(idle_token)).status_code == 401
    for token in (recent_token, new_token):
        assert agent_http.get("/api/v1/context", headers=bearer(token)).status_code == 200
    assert register(agent_http, sponsor["token"], token=new_token)[0].json() == new
    assert register(agent_http, sponsor["token"])[0].status_code == 429
    assert credential_count(client) == 4
    history = client.get("/api/v1/history", params={"entityId": idle["id"], "payloads": "true"}).json()["items"]
    assert [e["kind"] for e in history] == ["credential.revoke", "credential.register"]
    assert history[0]["actorKind"] == "system"
    assert history[0]["after"] == {"revoked": True, "reason": "automatic_inactive_cleanup"}


def test_daily_limit_rolls_back_automatic_cleanup(client, agent_http, monkeypatch):
    monkeypatch.setattr(registration, "DAILY_LIMIT", 1)
    monkeypatch.setattr(registration, "now", lambda: CLEANUP_TIME)
    sponsor = issue(client)
    idle, idle_token = cleanup_agent(agent_http, sponsor["token"], "Idle")
    with client.app.state.db.transaction() as c:
        c.execute("UPDATE credentials SET created_at=? WHERE id=?", (OLD, idle["id"]))

    refused, _ = register(agent_http, sponsor["token"])
    assert refused.status_code == 429 and "today" in refused.json()["error"]["message"]
    assert agent_http.get("/api/v1/context", headers=bearer(idle_token)).status_code == 200
    history = client.get("/api/v1/history", params={"entityId": idle["id"]}).json()["items"]
    assert [e["kind"] for e in history] == ["credential.register"]


def test_automatic_cleanup_spares_open_runs_and_the_registering_identity(client, agent_http, monkeypatch):
    monkeypatch.setattr(registration, "now", lambda: CLEANUP_TIME)
    monkeypatch.setattr("worklog.coordination.now", lambda: CLEANUP_TIME)
    sponsor = issue(client)
    parent, parent_token = cleanup_agent(agent_http, sponsor["token"], "Registering agent")
    working, working_token = cleanup_agent(agent_http, sponsor["token"], "Long run")
    idle, _ = cleanup_agent(agent_http, sponsor["token"], "Idle")
    with client.app.state.db.transaction() as c:
        c.execute("UPDATE credentials SET created_at=?", (OLD,))
    preview = client.get("/api/v1/credentials/inactive").json()
    assert {row["id"] for row in preview["items"]} == {parent["id"], working["id"], idle["id"]}
    run = write(agent_http, "POST", "/agent-runs", {"clientRunKey": "long", "displayName": "Still working"},
                headers=bearer(working_token)).raise_for_status().json()
    with client.app.state.db.transaction() as c:
        c.execute("UPDATE agent_runs SET created_at=?,updated_at=? WHERE id=?", (OLD, OLD, run["id"]))

    # Even below the cap, each fresh registration checks current state. A second pass is harmless.
    cleanup_agent(agent_http, parent_token, "First child")
    assert client.get(f"/api/v1/agent-runs/{run['id']}").json()["endedAt"] is None
    write(agent_http, "POST", f"/agent-runs/{run['id']}/end", {"revision": run["revision"]},
          headers=bearer(working_token)).raise_for_status()
    cleanup_agent(agent_http, parent_token, "Second child")
    assert agent_http.get("/api/v1/context", headers=bearer(working_token)).status_code == 200
    history = client.get("/api/v1/history", params={"entityId": idle["id"]}).json()["items"]
    assert [e["kind"] for e in history].count("credential.revoke") == 1


def test_inactive_preview_protects_current_activity_and_commitments(client, agent_http, monkeypatch):
    monkeypatch.setattr(registration, "now", lambda: CLEANUP_TIME)
    sponsor = issue(client)
    holder, holder_token = cleanup_agent(agent_http, sponsor["token"], "Sponsor with a child")
    child, _ = cleanup_agent(agent_http, holder_token, "Inactive child")
    submitted, submitted_token = cleanup_agent(agent_http, sponsor["token"], "Submitted")
    fresh, fresh_token = cleanup_agent(agent_http, sponsor["token"], "Participation")
    messenger, messenger_token = cleanup_agent(agent_http, sponsor["token"], "Message")
    draft, draft_token = cleanup_agent(agent_http, sponsor["token"], "Draft")
    enrolled, _ = cleanup_agent(agent_http, sponsor["token"], "Active enrollment")
    rotated, _ = cleanup_agent(agent_http, sponsor["token"], "Rotated by the person")
    replacement = write(client, "POST", f"/credentials/{rotated['id']}/rotate", {}).raise_for_status().json()
    disabled, _ = cleanup_agent(agent_http, sponsor["token"], "Disabled enrollment")
    leases = [cleanup_agent(agent_http, sponsor["token"], state)[0] for state in ("active", "offered", "queued")]

    repo = write(client, "POST", "/repositories", {"name": "Cleanup tests"}).json()
    run = write(agent_http, "POST", "/agent-runs", {"clientRunKey": "fresh", "displayName": "Fresh participation"},
                headers=bearer(fresh_token)).json()
    participation = write(agent_http, "POST", "/participations",
                          {"runId": run["id"], "contexts": [{"repositoryId": repo["id"]}]},
                          headers=bearer(fresh_token)).json()
    proposal_body = {"title": "Cleanup fixture", "rationale": "Inactive eligibility", "operations": [
        {"action": "item.create", "payload": {"title": "Proposed fixture"}}]}
    pending = write(agent_http, "POST", "/proposals", proposal_body, headers=bearer(submitted_token)).raise_for_status().json()
    submitted_result = write(agent_http, "POST", f"/proposals/{pending['id']}/submit",
                             {"revision": pending["revision"]}, headers=bearer(submitted_token))
    assert submitted_result.status_code == 200, submitted_result.text
    draft_result = write(agent_http, "POST", "/proposals", proposal_body, headers=bearer(draft_token))
    assert draft_result.status_code == 200, draft_result.text
    message = write(agent_http, "POST", "/discussions", {"title": "Cleanup", "text": "Still here"},
                    headers=bearer(messenger_token)).json()["message"]

    with client.app.state.db.transaction() as c:
        c.execute("UPDATE credentials SET created_at=?", (OLD,))
        c.execute("UPDATE agent_runs SET created_at=?,updated_at=? WHERE id=?", (OLD, OLD, run["id"]))
        c.execute("UPDATE participations SET last_seen_at=? WHERE id=?", (CLEANUP_TIME, participation["id"]))
        c.execute("UPDATE proposals SET created_at=?,updated_at=? WHERE id=?", (OLD, OLD, pending["id"]))
        c.execute("UPDATE events SET created_at=? WHERE entity_id=?", (OLD, pending["id"]))
        c.execute("UPDATE proposals SET created_at=?,updated_at=? WHERE id=?",
                  (CLEANUP_TIME, CLEANUP_TIME, draft_result.json()["id"]))
        c.execute("UPDATE discussion_messages SET created_at=? WHERE id=?", (CLEANUP_TIME, message["id"]))
        for agent, disabled_at in ((enrolled, None), (disabled, OLD)):
            c.execute("INSERT INTO push_enrollments(id,credential_id,provider,chat_id,created_at,updated_at,disabled_at)"
                      " VALUES(?,?,'codex',?,?,?,?)",
                      (str(uuid.uuid4()), agent["id"], agent["chatId"], OLD, OLD, disabled_at))
        for seq, agent in enumerate(leases, 1):
            c.execute("INSERT INTO repository_leases(id,repository_id,agent_id,credential_id,state,queue_seq,"
                      "requested_at,last_heartbeat_at) VALUES(?,?,?,?,?,?,?,?)",
                      (str(uuid.uuid4()), repo["id"], agent["agentId"], agent["id"], agent["label"], seq, OLD, OLD))

    preview = client.get("/api/v1/credentials/inactive")
    assert preview.status_code == 200, preview.text
    result = preview.json()
    assert (result["days"], result["activeCount"], result["activeLimit"]) == (7, 11, 200)
    assert {row["id"] for row in result["items"]} == {child["id"], disabled["id"]}
    assert client.get("/api/v1/credentials/inactive?days=30").json()["items"] == []
    assert client.get("/api/v1/credentials/inactive?days=0").status_code == 422
    assert agent_http.get("/api/v1/credentials/inactive", headers=bearer(holder_token)).status_code == 403
    assert write(agent_http, "POST", "/credentials/revoke-inactive", {"credentialIds": [child["id"]]},
                 headers=bearer(holder_token)).status_code == 403
    assert replacement["agentId"] == rotated["agentId"]
    assert replacement["id"] not in {row["id"] for row in result["items"]}

    # The parent is protected by its active child for the whole pass, even as the child retires.
    cleanup_agent(agent_http, sponsor["token"], "Trigger cleanup")
    with client.app.state.db.read() as c:
        revoked = {row[0] for row in c.execute("SELECT id FROM credentials WHERE revoked=1")}
    assert revoked == {rotated["id"], child["id"], disabled["id"]}


def test_inactive_revocation_only_applies_to_confirmed_still_eligible_credentials(client, agent_http, monkeypatch):
    monkeypatch.setattr(registration, "now", lambda: CLEANUP_TIME)
    sponsor = issue(client)
    idle, idle_token = cleanup_agent(agent_http, sponsor["token"], "Idle")
    resumed, resumed_token = cleanup_agent(agent_http, sponsor["token"], "Resumed")
    unselected, unselected_token = cleanup_agent(agent_http, sponsor["token"], "Unselected")
    repo = write(client, "POST", "/repositories", {"name": "Inactive fixture"}).json()
    run = write(agent_http, "POST", "/agent-runs", {"clientRunKey": "old", "displayName": "Idle run"},
                headers=bearer(idle_token)).json()
    participation = write(agent_http, "POST", "/participations",
                          {"runId": run["id"], "contexts": [{"repositoryId": repo["id"]}]},
                          headers=bearer(idle_token)).json()
    with client.app.state.db.transaction() as c:
        c.execute("UPDATE credentials SET created_at=?", (OLD,))
        c.execute("UPDATE agent_runs SET created_at=?,updated_at=? WHERE id=?", (OLD, OLD, run["id"]))
        c.execute("UPDATE participations SET last_seen_at=? WHERE id=?", (OLD, participation["id"]))

    preview = client.get("/api/v1/credentials/inactive").json()
    assert {row["id"] for row in preview["items"]} == {idle["id"], resumed["id"], unselected["id"]}
    write(agent_http, "POST", "/agent-runs", {"clientRunKey": "resume", "displayName": "Started after preview"},
          headers=bearer(resumed_token)).raise_for_status()
    with client.app.state.db.transaction() as c:
        c.execute("UPDATE agent_runs SET created_at=? WHERE agent_id=?", (CLEANUP_TIME, resumed["agentId"]))

    reaped = []
    original_reap = client.app.state.leases.reap_deferred

    def reap_after_commit():
        with client.app.state.db.read() as c:
            reaped.append(c.execute("SELECT revoked FROM credentials WHERE id=?", (idle["id"],)).fetchone()[0])
        return original_reap()

    monkeypatch.setattr(client.app.state.leases, "reap_deferred", reap_after_commit)
    payload = {"credentialIds": [idle["id"], resumed["id"], sponsor["id"]]}
    key = {"Idempotency-Key": str(uuid.uuid4())}
    response = write(client, "POST", "/credentials/revoke-inactive", payload, headers=key)
    assert response.status_code == 200, response.text
    assert response.json() == {"revoked": [next(row for row in preview["items"] if row["id"] == idle["id"])],
                               "activeCount": 2}
    assert reaped == [1]
    assert write(client, "POST", "/credentials/revoke-inactive", payload, headers=key).json() == response.json()
    assert agent_http.get("/api/v1/context", headers=bearer(idle_token)).status_code == 401
    for token in (resumed_token, unselected_token, sponsor["token"]):
        assert agent_http.get("/api/v1/context", headers=bearer(token)).status_code == 200
    assert client.get(f"/api/v1/agent-runs/{run['id']}").json()["endReason"] == "credential_revoked"
    assert client.get(f"/api/v1/participations/{participation['id']}").json()["releaseReason"] == "credential_revoked"
    history = client.get("/api/v1/history", params={"entityId": idle["id"], "payloads": "true"}).json()["items"]
    assert [event["kind"] for event in history].count("credential.revoke") == 1
