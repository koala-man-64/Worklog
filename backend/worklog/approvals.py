"""Explicit discussion approvals. Scope is immutable and a decision only records the person's choice."""

import sqlite3
from typing import Literal

from . import support
from .common import AppError, event, now, require_revision, text, uid
from .discussion_models import ApprovalCreate, ApprovalFromQuestion


def _record(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "discussionId": row["discussion_id"],
        "title": row["title"],
        "scope": row["scope"],
        "sourceQuestionId": row["source_question_id"],
        "sourceQuestionRevision": row["source_question_revision"],
        "requestedBy": {"id": row["requested_by_id"], "label": row["requested_by_label"],
                        "kind": row["requested_by_kind"]},
        "requestedAt": row["requested_at"],
        "status": row["status"],
        "revision": row["revision"],
        "decidedBy": ({"id": row["decided_by_id"], "label": row["decided_by_label"], "kind": "human"}
                      if row["decided_at"] is not None else None),
        "decidedAt": row["decided_at"],
    }


def get(c: sqlite3.Connection, identity: str) -> dict:
    row = c.execute("SELECT * FROM discussion_approvals WHERE id=?", (identity,)).fetchone()
    if row is None:
        raise AppError(404, "not_found", "Approval request not found")
    return _record(row)


def _check_discussion(c: sqlite3.Connection, discussion_id: str) -> None:
    if c.execute("SELECT 1 FROM discussions WHERE id=?", (discussion_id,)).fetchone() is None:
        raise AppError(404, "not_found", "Discussion not found")


def for_discussion(c: sqlite3.Connection, discussion_id: str, limit: int, offset: int) -> dict:
    _check_discussion(c, discussion_id)
    total = c.execute("SELECT count(*) FROM discussion_approvals WHERE discussion_id=?", (discussion_id,)).fetchone()[0]
    rows = c.execute(
        "SELECT * FROM discussion_approvals WHERE discussion_id=? ORDER BY status <> 'pending', requested_at DESC, id DESC "
        "LIMIT ? OFFSET ?", (discussion_id, limit, offset),
    )
    return {"items": [_record(row) for row in rows], "total": total, "limit": limit, "offset": offset}


def create(c: sqlite3.Connection, actor: dict, discussion_id: str,
           body: ApprovalCreate | ApprovalFromQuestion) -> dict:
    _check_discussion(c, discussion_id)
    question_id, question_revision = None, None
    if isinstance(body, ApprovalFromQuestion):
        question_id, question_revision = body.questionId, body.questionRevision
        prior = c.execute("SELECT id FROM discussion_approvals WHERE source_question_id=?", (question_id,)).fetchone()
        if prior:
            raise AppError(409, "question_reissued", "This question was already reissued as an approval request",
                           {"approvalId": prior["id"]})
        question = c.execute("SELECT * FROM roadmap_questions WHERE id=?", (question_id,)).fetchone()
        require_revision(question, question_revision)
        if question["archived"] or question["status"] != "open" or question["answer"]:
            raise AppError(409, "question_not_pending", "Only an open, unanswered question can be reissued")
        title, scope = question["title"], question["details"]
        if not scope.strip():
            raise AppError(422, "validation", "The question must describe the scope of the approval")
        support.apply(c, actor, "question.archive", {"id": question_id, "revision": question_revision})
    else:
        title = text(body.title, "title", required=True, limit=1000)
        scope = text(body.scope, "scope", limit=100_000)
        if not scope.strip():
            raise AppError(422, "validation", "Describe the scope of the approval", {"scope": "required"})
    identity, stamp = uid(), now()
    c.execute(
        "INSERT INTO discussion_approvals(id,discussion_id,title,scope,source_question_id,source_question_revision,"
        "requested_by_id,requested_by_label,requested_by_kind,requested_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
        (identity, discussion_id, title, scope, question_id, question_revision,
         actor["id"], actor["label"], actor["kind"], stamp),
    )
    after = get(c, identity)
    event(c, actor, "approval.request", identity, None, after, at=stamp)
    return after


def decide(c: sqlite3.Connection, actor: dict, identity: str, revision: int,
           outcome: Literal["approved", "rejected"]) -> dict:
    if actor["kind"] != "human":
        raise AppError(403, "agent_scope", "Only the person can decide an approval request")
    before = get(c, identity)
    if before["status"] != "pending":
        raise AppError(409, "already_decided", "This approval request already has a decision")
    require_revision(before, revision)
    stamp = now()
    c.execute(
        "UPDATE discussion_approvals SET status=?, revision=revision+1, decided_by_id=?, decided_by_label=?, decided_at=? "
        "WHERE id=?", (outcome, actor["id"], actor["label"], stamp, identity),
    )
    after = get(c, identity)
    event(c, actor, "approval." + outcome, identity, before, after, at=stamp)
    return after
