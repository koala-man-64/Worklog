"""HTTP routes for roadmap todo lists and items."""

from __future__ import annotations

from collections.abc import Callable

from fastapi import FastAPI, Query, Request

from . import models as m
from . import todo_models as tm
from .todos import TodoService


def install_todo_routes(app: FastAPI, service: TodoService, apply: Callable) -> None:
    @app.get("/api/v1/roadmaps/{identity}/todo-lists", response_model=tm.TodoLists)
    def roadmap_todo_lists(
        identity: str,
        archived: bool = False,
        offset: int = Query(0, ge=0),
        limit: int = Query(50, ge=1, le=200),
    ) -> dict:
        return service.list_for_roadmap(identity, archived=archived, offset=offset, limit=limit)

    @app.post("/api/v1/roadmaps/{identity}/todo-lists", response_model=tm.TodoListDetail)
    def todo_list_create(identity: str, request: Request, body: tm.TodoListCreate) -> dict:
        return apply(
            request,
            "todo_list.create",
            {"roadmapId": identity, **body.model_dump()},
            create=True,
        )

    @app.get("/api/v1/todo-lists/{identity}", response_model=tm.TodoListDetail)
    def todo_list_detail(identity: str) -> dict:
        return service.detail(identity)

    @app.patch("/api/v1/todo-lists/{identity}", response_model=tm.TodoListDetail)
    def todo_list_update(identity: str, request: Request, body: tm.TodoListUpdate) -> dict:
        return apply(request, "todo_list.update", {"id": identity, **body.model_dump()})

    @app.post("/api/v1/todo-lists/{identity}/items", response_model=tm.TodoItem)
    def todo_item_create(identity: str, request: Request, body: tm.TodoItemCreate) -> dict:
        return apply(
            request,
            "todo_item.create",
            {"todoListId": identity, **body.model_dump()},
            create=True,
        )

    @app.get("/api/v1/todo-items/{identity}", response_model=tm.TodoItem)
    def todo_item_detail(identity: str) -> dict:
        return service.item_detail(identity)

    @app.patch("/api/v1/todo-items/{identity}", response_model=tm.TodoItem)
    def todo_item_update(identity: str, request: Request, body: tm.TodoItemUpdate) -> dict:
        return apply(
            request,
            "todo_item.update",
            {"id": identity, **body.model_dump(exclude_unset=True)},
        )

    @app.post("/api/v1/todo-lists/{identity}/archive", response_model=tm.TodoListDetail)
    def todo_list_archive(identity: str, request: Request, body: m.Expected) -> dict:
        return apply(request, "todo_list.archive", {"id": identity, **body.model_dump()})

    @app.post("/api/v1/todo-lists/{identity}/recover", response_model=tm.TodoListDetail)
    def todo_list_recover(identity: str, request: Request, body: m.Expected) -> dict:
        return apply(request, "todo_list.recover", {"id": identity, **body.model_dump()})

    @app.post("/api/v1/todo-items/{identity}/archive", response_model=tm.TodoItem)
    def todo_item_archive(identity: str, request: Request, body: m.Expected) -> dict:
        return apply(request, "todo_item.archive", {"id": identity, **body.model_dump()})

    @app.post("/api/v1/todo-items/{identity}/recover", response_model=tm.TodoItem)
    def todo_item_recover(identity: str, request: Request, body: m.Expected) -> dict:
        return apply(request, "todo_item.recover", {"id": identity, **body.model_dump()})
