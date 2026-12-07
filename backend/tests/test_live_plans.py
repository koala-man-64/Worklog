"""The live read says what each step it shows plans: its outcome and its repositories."""

from __future__ import annotations

import test_live
from test_live import agent, reports, stamp
from worklog.live import BRIEF
from worklog.live_plans import add_step_plans, shown_step_plans

client = test_live.client  # the fixture

INSERT_STEP = (
    "INSERT INTO steps(id,roadmap_id,title,description,parent_id,position,status,revision,retired,"
    "outcome,work_class) VALUES(?,?,?,?,?,?,?,?,?,?,?)"
)


def planned_graph(client):
    """A roadmap with two steps. `build` plans three repositories, of which an agent works in two
    (`api` through its work item's participation, `web` through a second checkout) and nobody in
    the third (`quiet`); `ship` plans none and has a long outcome."""
    at = stamp()
    issued = agent(client, "Builder")
    with client.app.state.db.transaction() as c:
        c.execute(
            "INSERT INTO roadmaps(id,title,overview,revision,archived,created_at,updated_at,parent_id) VALUES(?,?,?,?,?,?,?,?)",
            ("road", "Delivery", "", 1, 0, at, at, None),
        )
        c.execute(
            INSERT_STEP,
            ("build", "road", "Build", "", None, 0, "doing", 1, 0, "Agents and steps\n  in one   table", ""),
        )
        c.execute(
            INSERT_STEP,
            ("ship", "road", "Ship", "", None, 1, "doing", 1, 0, "word " * 200, ""),
        )
        c.execute(
            "INSERT INTO work_items VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            ("item", "Implement the table", "", "doing", None, "build", 1, 0, 1, at, at, "road"),
        )
        c.execute(
            "INSERT INTO work_items VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            ("release", "Cut the release", "", "doing", None, "ship", 2, 0, 1, at, at, "road"),
        )
        for identity in ("web", "api", "quiet"):
            c.execute(
                "INSERT INTO repositories(id,name,url,created_at,updated_at) VALUES(?,?,?,?,?)",
                (identity, identity.title(), f"https://example.test/{identity}", at, at),
            )
        for position, identity in enumerate(("quiet", "web", "api")):
            c.execute(
                "INSERT INTO step_repositories(step_id,repository_id,position,created_at) VALUES(?,?,?,?)",
                ("build", identity, position, at),
            )
        reports(c, issued, "one", "item", at, repository="api")
        c.execute(
            "INSERT INTO participation_contexts VALUES(?,?,?,?,?,?)",
            ("one-part", 1, "web", "", "", "main"),
        )
        reports(c, issued, "two", "release", at)
    return issued


def test_live_gives_a_step_its_outcome_and_the_planned_repositories_it_shows(client):
    planned_graph(client)
    answer = client.get("/api/v1/live").json()
    work = {node["id"]: node for node in answer["work"]}
    shown = [repository["id"] for repository in answer["repositories"]]

    assert sorted(shown) == ["api", "web"]
    # One line, as a card or a table cell shows it.
    assert work["build"]["outcome"] == "Agents and steps in one table"
    # Only the repositories on the picture, in the picture's order, not the plan's.
    assert work["build"]["repositoryIds"] == shown
    assert len(work["ship"]["outcome"]) == BRIEF
    assert work["ship"]["outcome"].endswith("…")
    assert work["ship"]["repositoryIds"] == []
    for identity in ("road", "item", "release"):
        assert (work[identity]["outcome"], work[identity]["repositoryIds"]) == ("", [])


def test_step_plans_read_only_the_steps_given_however_many(client):
    at = stamp()
    with client.app.state.db.transaction() as c:
        c.execute(
            "INSERT INTO roadmaps(id,title,overview,revision,archived,created_at,updated_at,parent_id) VALUES(?,?,?,?,?,?,?,?)",
            ("road", "Delivery", "", 1, 0, at, at, None),
        )
        c.execute(
            "INSERT INTO repositories(id,name,url,created_at,updated_at) VALUES(?,?,?,?,?)",
            ("repo", "Repo", "https://example.test/repo", at, at),
        )
        # More than one statement's worth of steps, and one the draft leaves out.
        for number in range(1202):
            c.execute(
                INSERT_STEP,
                (f"s{number}", "road", f"Step {number}", "", None, number, "open", 1, 0, f"Outcome {number}", ""),
            )
        c.execute(
            "INSERT INTO step_repositories(step_id,repository_id,position,created_at) VALUES(?,?,?,?)",
            ("s1200", "repo", 0, at),
        )
        c.execute(
            "INSERT INTO step_repositories(step_id,repository_id,position,created_at) VALUES(?,?,?,?)",
            ("s1201", "repo", 0, at),
        )
    draft = {
        "work": [{"id": "road", "kind": "roadmap"}]
        + [{"id": f"s{number}", "kind": "step"} for number in range(1201)]
    }
    filled = client.app.state.db.snapshot(lambda c: add_step_plans(c, draft))

    assert filled["work"][0] == {"id": "road", "kind": "roadmap", "outcome": "", "repositoryIds": []}
    assert [node["outcome"] for node in filled["work"][1:]] == [f"Outcome {number}" for number in range(1201)]
    assert filled["work"][-1]["repositoryIds"] == ["repo"]
    assert all(node["repositoryIds"] == [] for node in filled["work"][1:-1])


def test_shown_step_plans_follow_the_answers_repositories():
    answer = {
        "repositories": [{"id": "b"}, {"id": "a"}],
        "work": [
            {"id": "step", "repositoryIds": ["a", "gone", "b"]},
            {"id": "item", "repositoryIds": []},
        ],
    }
    assert [node["repositoryIds"] for node in shown_step_plans(answer)["work"]] == [["b", "a"], []]
