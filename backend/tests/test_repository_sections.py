"""A repository's reference sections (v55, v57): the article its page opens on."""

import sqlite3
from contextlib import closing

import sealed
from test_coordination import agent, ok, post, repo, request
from test_coordination import client as client
from test_reminder_restoration import worked
from test_repo_execution_schema import to_v54, to_v56
from test_sealed_schemas import contents
from worklog import cli, migrations, recovery, search, session_context
from worklog.db import Database


def read(c, identity):
    return ok(request(c, "GET", "/repositories/" + identity))


def patch(c, record, **fields):
    return request(c, "PATCH", "/repositories/" + record["id"], {"revision": record["revision"], **fields})


def test_sections_are_saved_read_in_their_fixed_order_and_removed_by_empty_text(client):
    made = repo(client, description="The summary")
    assert read(client, made["id"])["sections"] == []
    saved = ok(patch(client, made, sections={
        "gotchas": "Tests need port 8878.",
        "downstream": "Billing dashboard consumes webhook events.",
        "contents": "The API and its page.",
        "upstream": "Reads tenant records from Identity API.",
    }))
    # The write answers as every repository write does; the sections come with the record's own read.
    assert "sections" not in saved and saved["revision"] == made["revision"] + 1
    sections = read(client, made["id"])["sections"]
    assert [(s["section"], s["body"]) for s in sections] == [
        ("contents", "The API and its page."),
        ("upstream", "Reads tenant records from Identity API."),
        ("downstream", "Billing dashboard consumes webhook events."),
        ("gotchas", "Tests need port 8878."),
    ]
    # A section left out of a later write keeps its text and its date.
    again = ok(patch(client, saved, sections={
        "gotchas": "   ",
        "downstream": "",
        "delivery": "CI builds; main deploys.",
        "guardrails": "No schema change without a seal.",
    }))
    after = read(client, made["id"])
    assert [s["section"] for s in after["sections"]] == ["contents", "upstream", "delivery", "guardrails"]
    assert after["sections"][0] == sections[0]
    assert after["sections"][1] == sections[1]
    assert (after["description"], after["revision"]) == ("The summary", again["revision"])


def test_the_list_finds_a_repository_by_its_sections_and_puts_those_named_by_the_words_first(client):
    article = repo(client, "Atlas", url="https://github.com/team/atlas", description="The API.")
    ok(patch(client, article, sections={"gotchas": "Integration tests share one Storage Emulator."}))
    repo(client, "Emulator tools", url="https://github.com/team/tools")
    repo(client, "Zeta", url="https://github.com/team/zeta", description="Unrelated.")

    def names(query):
        return [r["name"] for r in ok(request(client, "GET", "/repositories" + query))["items"]]

    # The section's text finds Atlas, whose name, address and description do not hold the word;
    # the repository the word names comes before it, as a pick list needs.
    assert names("?q=emulator") == ["Emulator tools", "Atlas"]
    assert names("?q=storage%20emulator") == ["Atlas"]
    assert names("?q=carburettor") == []
    # With nothing typed the list runs by name, as before.
    assert names("") == ["Atlas", "Emulator tools", "Zeta"]
    # A section's text that is removed stops finding its repository.
    ok(patch(client, read(client, article["id"]), sections={"gotchas": ""}))
    assert names("?q=emulator") == ["Emulator tools"]


def test_saving_a_sections_text_again_confirms_it_is_still_true(client):
    made = repo(client)
    saved = ok(patch(client, made, sections={"delivery": "CI builds; main deploys."}))
    first = read(client, made["id"])["sections"][0]
    ok(patch(client, saved, sections={"delivery": "CI builds; main deploys."}))
    second = read(client, made["id"])["sections"][0]
    assert second["body"] == first["body"] and second["verifiedAt"] > first["verifiedAt"]


def test_sections_refuse_unknown_names_oversized_text_stale_revisions_and_agents(client):
    made = repo(client)
    assert patch(client, made, sections={"history": "Not a section"}).status_code == 422
    assert patch(client, made, sections={"contents": "x" * 20001}).status_code == 422
    assert patch(client, {**made, "revision": made["revision"] + 1}, sections={"contents": "Late"}).status_code == 409
    credential = agent(client)
    assert request(client, "PATCH", "/repositories/" + made["id"],
                   {"revision": made["revision"], "sections": {"contents": "Mine"}}, credential).status_code == 403
    assert read(client, made["id"])["sections"] == []


def test_a_section_change_is_in_the_repositorys_history(client):
    made = repo(client)
    saved = ok(patch(client, made, sections={"guardrails": "First"}))
    ok(patch(client, saved, sections={"guardrails": "Second"}))
    events = ok(request(client, "GET", f"/history?entityId={made['id']}&payloads=true"))["items"]
    updates = [e for e in events if e["kind"] == "repository.update"]
    assert len(updates) == 2
    latest = max(updates, key=lambda e: e["after"]["revision"])
    assert [s["body"] for s in latest["before"]["sections"]] == ["First"]
    assert [s["body"] for s in latest["after"]["sections"]] == ["Second"]


def test_an_approved_proposal_writes_sections(client):
    made, credential = repo(client), agent(client)
    operation = {"action": "repository.update", "payload": {
        "id": made["id"], "revision": made["revision"], "sections": {"gotchas": "The e2e server serves dist."}}}
    draft = post(client, "/proposals", {"title": "Note a trap", "rationale": "", "operations": [operation]}, credential)
    submitted = post(client, f"/proposals/{draft['id']}/submit", {"revision": draft["revision"]}, credential)
    assert read(client, made["id"])["sections"] == []
    assert post(client, f"/proposals/{draft['id']}/approve", {"revision": submitted["revision"]})["status"] == "approved"
    assert [s["body"] for s in read(client, made["id"])["sections"]] == ["The e2e server serves dist."]


def test_a_merged_record_keeps_its_sections_and_the_survivor_its_own(client):
    source = repo(client, "Old", url="https://github.com/team/old")
    survivor = repo(client, "Kept", url="https://github.com/team/kept")
    source = ok(patch(client, source, sections={"contents": "The old layout."}))
    survivor = ok(patch(client, survivor, sections={"contents": "The kept layout."}))
    post(client, f"/repositories/{source['id']}/merge", {
        "revision": source["revision"], "intoId": survivor["id"], "intoRevision": survivor["revision"]})
    assert [s["body"] for s in read(client, source["id"])["sections"]] == ["The old layout."]
    assert [s["body"] for s in read(client, survivor["id"])["sections"]] == ["The kept layout."]


def test_the_list_and_search_find_a_repository_by_its_upstream_and_downstream_sections(client):
    made = repo(client, "Ledger", url="https://github.com/team/ledger", description="Posting service.")
    saved = ok(patch(client, made, sections={
        "upstream": "Consumes exchange rates from Meridian feed.",
        "downstream": "Publishes settlement events to Treasury portal.",
    }))
    assert [r["name"] for r in ok(request(client, "GET", "/repositories?q=meridian"))["items"]] == ["Ledger"]
    assert [r["name"] for r in ok(request(client, "GET", "/repositories?q=treasury"))["items"]] == ["Ledger"]
    with client.app.state.db.read() as c:
        for word in ("meridian", "treasury"):
            hits = search.global_search(c, word, types=["repository"])["items"]
            assert [(h["type"], h["title"], h["routeId"]) for h in hits] == [("repository", "Ledger", made["id"])]
    ok(patch(client, saved, sections={"upstream": "", "downstream": ""}))
    assert ok(request(client, "GET", "/repositories?q=meridian"))["items"] == []
    assert ok(request(client, "GET", "/repositories?q=treasury"))["items"] == []


def test_a_launched_sessions_prompt_carries_the_guardrails_and_gotchas_and_nothing_else(client):
    made = repo(client)
    db = client.app.state.db
    with db.read() as c:
        assert session_context.repository_reference_block(c, made["id"], "Service") == ""
    ok(patch(client, made, sections={
        "contents": "The API.",
        "upstream": "Identity service.",
        "downstream": "Customer portal.",
        "guardrails": "No business logic here.",
        "gotchas": "x" * (session_context.MAX_REFERENCE_CHARS + 50),
    }))
    with db.read() as c:
        block = session_context.repository_reference_block(c, made["id"], "Service")
        checked = c.execute("SELECT verified_at FROM repository_sections WHERE section='guardrails'").fetchone()[0][:10]
    assert block.startswith("Repository reference for Service (from its Worklog article; follow it):")
    assert f"Guardrails (checked {checked}):\nNo business logic here." in block
    for excluded in ("The API.", "Identity service.", "Customer portal."):
        assert excluded not in block
    # A long section is cut, and says where the rest is.
    assert "x" * session_context.MAX_REFERENCE_CHARS + "...\n" in block
    assert "x" * (session_context.MAX_REFERENCE_CHARS + 1) not in block
    assert f"repositories show {made['id']}" in block


class Reads:
    """An agent client that answers a repository's read, or refuses it."""

    def __init__(self, sections=None, error=None):
        self.sections, self.error, self.asked = sections, error, []

    def request(self, method, route):
        self.asked.append((method, route))
        if self.error:
            raise self.error
        return {"sections": self.sections}


def test_a_granted_lease_comes_with_the_repositorys_guardrails_and_gotchas():
    sections = [{"section": "contents", "body": "The API.", "verifiedAt": "2026-12-16T00:00:00Z"},
                {"section": "upstream", "body": "Identity service.", "verifiedAt": "2026-12-16T00:00:00Z"},
                {"section": "downstream", "body": "Customer portal.", "verifiedAt": "2026-12-16T00:00:00Z"},
                {"section": "guardrails", "body": "No business logic here.", "verifiedAt": "2026-12-16T00:00:00Z"}]
    lease = {"id": "l1", "state": "active", "repositoryId": "r1"}
    reads = Reads(sections)
    assert cli._with_repository_reference(reads, lease) == {**lease, "repositoryReference": {
        "guardrails": {"body": "No business logic here.", "verifiedAt": "2026-12-16T00:00:00Z"}}}
    assert reads.asked == [("GET", "/repositories/r1")]
    # Nothing written adds nothing; a lease still waiting asks nothing.
    assert cli._with_repository_reference(Reads(sections[:3]), lease) == lease
    queued = Reads(sections)
    assert cli._with_repository_reference(queued, {**lease, "state": "queued"}) == {**lease, "state": "queued"}
    assert queued.asked == []
    # The lease stands when the reference cannot be read, and the answer says so.
    failed = cli._with_repository_reference(Reads(error=cli.AgentRequestError("Worklog is not reachable")), lease)
    assert failed["state"] == "active" and "repositoryReference" not in failed
    assert "Could not read" in failed["repositoryReferenceError"]


def test_the_upgrade_from_v54_adds_an_empty_table_and_changes_no_record(tmp_path):
    database, _ = worked(tmp_path / "data")
    to_v54(database)
    recovery.validate_database(database)
    version, signature, before = contents(database)
    assert (version, signature) == (54, sealed.shape(54))
    Database(database).initialize()
    version, signature, after = contents(database)
    assert (version, signature) == (migrations.SCHEMA_VERSION, sealed.current())
    assert after.pop("repository_sections") == [] and "repository_sections" not in before
    assert after == before


def test_the_upgrade_from_v56_keeps_existing_sections_and_allows_upstream_and_downstream(tmp_path):
    database, _ = worked(tmp_path / "data")
    to_v56(database)
    stamp = "2026-12-16T12:00:00+00:00"
    with closing(sqlite3.connect(database)) as conn:
        conn.execute(
            "INSERT INTO repositories(id,name,url,remote_identity,description,archived,revision,created_at,updated_at) "
            "VALUES(?,?,?,?,?,0,1,?,?)",
            ("repo-v56", "Ledger", "https://github.com/team/ledger", "github.com/team/ledger", "", stamp, stamp),
        )
        conn.execute(
            "INSERT INTO repository_sections(rowid,repository_id,section,body,verified_at) VALUES(?,?,?,?,?)",
            (19, "repo-v56", "guardrails", "Keep migrations idempotent.", stamp),
        )
        conn.commit()
    recovery.validate_database(database)
    version, signature, before = contents(database)
    assert (version, signature) == (56, sealed.shape(56))
    Database(database).initialize()
    version, signature, after = contents(database)
    assert (version, signature) == (migrations.SCHEMA_VERSION, sealed.current())
    assert after == before
    with closing(sqlite3.connect(database)) as conn:
        assert conn.execute("SELECT rowid,section,body FROM repository_sections").fetchall() == [
            (19, "guardrails", "Keep migrations idempotent.")
        ]
        conn.execute(
            "INSERT INTO repository_sections(repository_id,section,body,verified_at) VALUES(?,?,?,?)",
            ("repo-v56", "upstream", "Consumes pricing feed.", stamp),
        )
        conn.execute(
            "INSERT INTO repository_sections(repository_id,section,body,verified_at) VALUES(?,?,?,?)",
            ("repo-v56", "downstream", "Feeds settlement jobs.", stamp),
        )
        conn.commit()
