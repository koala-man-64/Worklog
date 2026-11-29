"""Request contracts for roadmap step blockers."""

from typing import Literal

from pydantic import Field

from .models import Command, Expected


class BlockerOwner(Command):
    kind: Literal["person", "agent"]
    id: str = Field(min_length=1, max_length=200)


class BlockerCreate(Command):
    title: str = Field(min_length=1, max_length=200)
    details: str = Field(default="", max_length=8000)
    owner: BlockerOwner | None = None


class BlockerUpdate(Expected):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    details: str | None = Field(default=None, max_length=8000)
    owner: BlockerOwner | None = None


class BlockerTransition(Expected):
    note: str = Field(min_length=1, max_length=2000)