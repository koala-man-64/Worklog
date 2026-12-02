"""Request and response contracts for roadmap todo lists and their items."""

from __future__ import annotations

from pydantic import Field, StrictBool, model_validator

from .models import Command, Expected
from .responses import Answer


class TodoListCreate(Command):
    title: str = Field(min_length=1, max_length=1000)


class TodoListUpdate(Expected):
    title: str = Field(min_length=1, max_length=1000)


class TodoItemCreate(Command):
    text: str = Field(min_length=1, max_length=100_000)


class TodoItemUpdate(Expected):
    text: str | None = Field(default=None, min_length=1, max_length=100_000)
    completed: StrictBool | None = None

    @model_validator(mode="after")
    def has_change(self) -> TodoItemUpdate:
        if "text" in self.model_fields_set and self.text is None:
            raise ValueError("text may not be null")
        if "completed" in self.model_fields_set and self.completed is None:
            raise ValueError("completed must be a boolean")
        if self.text is None and self.completed is None:
            raise ValueError("Provide text and/or completed")
        return self


class TodoItem(Answer):
    id: str
    todoListId: str
    roadmapId: str
    text: str
    archived: bool
    completed: bool
    revision: int
    createdAt: str
    updatedAt: str


class TodoListSummary(Answer):
    id: str
    roadmapId: str
    title: str
    archived: bool
    revision: int
    itemCount: int
    completedCount: int
    createdAt: str
    updatedAt: str


class TodoListDetail(TodoListSummary):
    items: list[TodoItem]


class TodoLists(Answer):
    items: list[TodoListSummary]
    total: int
    limit: int
    offset: int
