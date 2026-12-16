"""A repository's reference sections (v55): the article its page opens on."""

import sealed
from test_coordination import agent, ok, post, repo, request
from test_coordination import client as client
from test_reminder_restoration import worked
from test_repo_execution_schema import to_v54
from test_sealed_schemas import contents
from worklog import migrations, recovery
from worklog.db import Database


def read(c, identity):
    return ok(request(c, "GET", "/repositories/" + identity))


def patch(c, record, **fields):
    return request(c, "PATCH", "/repositories/" + record["id"], {"revision": record["revision"], **fields})


def test_sections_are_saved_read_in_their_fixed_order_and_removed_by_empty_text(client):
    made = repo(client, description="The summary")
    assert read(client, made["id"])["sections"] == []
    saved = ok(patch(client, made, sections={"gotchas": "Tests need port 8878.", "contents": "The API and its page."}))
    # The write answers as every repository write does; the sections come with the record's own read.
    assert "sections" not in saved and saved["revision"] == made["revision"] + 1
    sections = read(client, made["id"])["sections"]
    assert [(s["section"], s["body"]) for s in sections] == [
        ("contents", "The API and its page."), ("gotchas", "Tests need port 8878.")]
    # A section left out of a later write keeps its text and its date.
    again = ok(patch(client, saved, sections={"gotchas": "   ", "guardrails": "No schema change without a seal."}))
    after = read(client, made["id"])
    assert [s["section"] for s in after["sections"]] == ["contents", "guardrails"]
    assert after["sections"][0] == sections[0]
    assert (after["description"], after["revision"]) == ("The summary", again["revision"])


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
