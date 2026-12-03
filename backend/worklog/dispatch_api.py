"""HTTP routes for roadmap repo-lane execution dispatch, repository queues, and proposal guardrails."""

from __future__ import annotations

import json
from collections.abc import Callable
from typing import Any

from fastapi import FastAPI, Request

from . import coordination_models as cm
from . import responses as out
from .common import AppError, event, now
from .coordination import _get as _get_repo
from .db import Database
from .dispatch import DispatchService, dispatch_advisories
from .proposals import ProposalService
from .repository_links import reorder_repository_queue


def _proposal_guardrail_targets(operations: list[dict[str, Any]]) -> tuple[list[str], list[str]]:
    """Collect concrete repository IDs and step IDs touched by a proposal's operations (skipping @names)."""
    repo_ids: list[str] = []
    step_ids: list[str] = []

    def add_repo(value: Any) -> None:
        if isinstance(value, str) and value and not value.startswith("@"):
            repo_ids.append(value)

    def add_step(value: Any) -> None:
        if isinstance(value, str) and value and not value.startswith("@"):
            step_ids.append(value)

    for op in operations:
        if not isinstance(op, dict):
            continue
        action, payload = op.get("action", ""), op.get("payload")
        if not isinstance(payload, dict):
            continue
        if action in {"progress.set", "step.update", "step.split", "step.move"}:
            add_step(payload.get("id") or payload.get("stepId"))
        if action in {"item.create", "item.update"}:
            add_step(payload.get("stepId"))
        for rid in payload.get("repositoryIds") or []:
            add_repo(rid)
        if action == "step.split" and isinstance(payload.get("children"), list):
            for child in payload["children"]:
                if isinstance(child, dict):
                    for rid in child.get("repositoryIds") or []:
                        add_repo(rid)
        if action in {"repository.update", "repository.archive"}:
            add_repo(payload.get("id"))
    return list(dict.fromkeys(repo_ids)), list(dict.fromkeys(step_ids))


def install_dispatch_routes(app: FastAPI, db: Database, mutate: Callable, proposals: ProposalService) -> None:
    dispatch = DispatchService(db)
    read = db.snapshot

    def write(request: Request, body: Any, fn: Callable, *, required_key: bool = True, exclude_unset: bool = False) -> dict:
        return mutate(request, body.model_dump(exclude_unset=exclude_unset), fn, required_key=required_key)

    @app.get("/api/v1/roadmaps/{identity}/dispatch", response_model=out.RoadmapDispatch)
    def roadmap_dispatch(
        identity: str,
        repositoryId: str | None = None,
        includeDone: bool = False,
        includeParked: bool = False,
    ) -> dict:
        return read(lambda c: dispatch.roadmap_dispatch(
            c, identity, repository_id=repositoryId, include_done=includeDone, include_parked=includeParked
        ))

    @app.get("/api/v1/repositories/{identity}/queue", response_model=out.RepositoryQueue)
    def repository_queue(identity: str, includeDone: bool = False, includeParked: bool = False) -> dict:
        return read(lambda c: dispatch.repository_queue(
            c, identity, include_done=includeDone, include_parked=includeParked
        ))

    @app.post("/api/v1/repositories/{identity}/queue/reorder", response_model=out.RepositoryQueue)
    def repository_queue_reorder(identity: str, request: Request, body: cm.RepositoryQueueReorder) -> dict:
        def apply_order(c: Any, actor: dict) -> dict:
            if actor["kind"] != "human":
                raise AppError(403, "forbidden", "Only a person may reorder a repository execution queue")
            repo = _get_repo(c, "repositories", identity)
            if repo["archived"] or repo["merged_into"]:
                raise AppError(409, "conflict", "Archived or merged repositories cannot reorder their queue")
            ordered = reorder_repository_queue(c, identity, body.stepIds)
            event(c, actor, "repository.queue.reorder", identity, None, {"stepIds": ordered, "at": now()})
            return dispatch.repository_queue(c, identity)

        return write(request, body, apply_order, required_key=False)

    @app.get("/api/v1/proposals/{identity}/guardrails", response_model=out.DispatchAdvisories)
    def proposal_guardrails(identity: str, request: Request) -> dict:
        def check(c: Any) -> dict:
            record = proposals.record(c, identity, request.state.actor)
            ops = record["operations"] if isinstance(record["operations"], list) else json.loads(record["operations"])
            repo_ids, step_ids = _proposal_guardrail_targets(ops)
            return dispatch_advisories(c, repo_ids, step_ids)

        return read(check)
