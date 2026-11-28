"""What each step on the live picture plans: what its work produces, and in which repositories.

Live's own snapshot leaves a step's long text unread (live.UNSHOWN), because it reads every step
and the page polls. These reads cover only the steps the snapshot shows, and cut the text the
same way."""

import sqlite3

from .live import BRIEF, brief

# Well under SQLite's limit on the parameters of one statement.
_CHUNK = 500


def add_step_plans(c: sqlite3.Connection, draft: dict) -> dict:
    """Give each work node of a live draft its outcome and repositoryIds, read in the draft's own
    database snapshot. Only a step has either; a roadmap and a work item get them empty."""
    step_ids = [node["id"] for node in draft["work"] if node["kind"] == "step"]
    outcomes: dict[str, str] = {}
    for start in range(0, len(step_ids), _CHUNK):
        chunk = step_ids[start:start + _CHUNK]
        marks = ",".join("?" * len(chunk))
        for row in c.execute(
            f"SELECT id,substr(outcome,1,{BRIEF * 4}) AS outcome FROM steps WHERE id IN ({marks})",
            chunk,
        ):
            outcomes[row["id"]] = brief(row["outcome"])
    planned: dict[str, list[str]] = {identity: [] for identity in step_ids}
    for row in c.execute("SELECT step_id,repository_id FROM step_repositories"):
        if row["step_id"] in planned:
            planned[row["step_id"]].append(row["repository_id"])
    for node in draft["work"]:
        step = node["kind"] == "step"
        node["outcome"] = outcomes.get(node["id"], "") if step else ""
        node["repositoryIds"] = planned.get(node["id"], []) if step else []
    return draft


def shown_step_plans(answer: dict) -> dict:
    """Keep, in a finished live answer, only the planned repositories the answer shows, in the
    order it shows them: which repositories show is settled after the database snapshot."""
    order = {repository["id"]: index for index, repository in enumerate(answer["repositories"])}
    for node in answer["work"]:
        node["repositoryIds"] = sorted(
            (identity for identity in node["repositoryIds"] if identity in order),
            key=order.__getitem__,
        )
    return answer
