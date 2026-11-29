"""Typed blocker reads, reporting, and lifecycle commands."""

from collections.abc import Callable
from typing import Any

from fastapi import FastAPI, Query, Request

from . import blocker_models as model
from . import blockers
from . import responses as out
from .db import Database


def install_blocker_routes(
    app: FastAPI, db: Database, mutate: Callable[..., dict[str, Any]], apply: Callable[..., dict[str, Any]],
) -> None:
    @app.get("/api/v1/roadmaps/{identity}/blockers", response_model=out.RoadmapBlockers)
    def roadmap_blockers(identity: str) -> dict:
        return db.snapshot(lambda c: blockers.list_for_roadmap(c, identity))

    @app.get("/api/v1/steps/{identity}/blockers", response_model=out.StepBlockers)
    def step_blockers(identity: str) -> dict:
        return db.snapshot(lambda c: blockers.list_for_step(c, identity))

    @app.post("/api/v1/steps/{identity}/blockers", response_model=out.StepBlocker)
    def blocker_report(identity: str, request: Request, body: model.BlockerCreate) -> dict:
        payload = {"stepId": identity, **body.model_dump()}
        return mutate(request, payload, lambda c, actor: blockers.create(c, actor, payload),
                      required_key=True, communication=True)

    @app.get("/api/v1/blockers/{identity}", response_model=out.StepBlocker)
    def blocker_detail(identity: str) -> dict:
        return db.snapshot(lambda c: blockers.get(c, identity))

    @app.get("/api/v1/blockers/{identity}/history", response_model=out.History)
    def blocker_history(
        identity: str, limit: int = Query(100, ge=1, le=200), offset: int = Query(0, ge=0),
    ) -> dict:
        return db.snapshot(lambda c: blockers.history(c, identity, limit, offset))

    @app.patch("/api/v1/blockers/{identity}", response_model=out.StepBlocker)
    def blocker_update(identity: str, request: Request, body: model.BlockerUpdate) -> dict:
        return apply(request, "blocker.update", {"id": identity, **body.model_dump(exclude_unset=True)})

    @app.post("/api/v1/blockers/{identity}/resolve", response_model=out.StepBlocker)
    def blocker_resolve(identity: str, request: Request, body: model.BlockerTransition) -> dict:
        return apply(request, "blocker.resolve", {"id": identity, **body.model_dump()})

    @app.post("/api/v1/blockers/{identity}/reopen", response_model=out.StepBlocker)
    def blocker_reopen(identity: str, request: Request, body: model.BlockerTransition) -> dict:
        return apply(request, "blocker.reopen", {"id": identity, **body.model_dump()})