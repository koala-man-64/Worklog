"""Durable communication, deliberately independent of work approval and chat liveness.

Each write shares the app's SQLite transaction with its event and notification delivery.
"""

from __future__ import annotations

import base64
import binascii
import builtins
import json
import re
import sqlite3
from collections.abc import Iterable
from typing import Any

from . import record_kinds, search
from .avatars import AVATARS, choose, is_avatar
from .common import (
    LIVE_AGENT,
    AppError,
    event,
    now,
    require_revision,
    rows_in,
    setting,
    text,
    uid,
)
from .tickets import TicketService

# What a discussion can be tagged with (v22), in the order its tags list them. The first three are
# v1's work contexts, which roles keep to.
TAG_KINDS = ("item", "roadmap", "step", "repository", "ticket", "person", "resource", "question", "decision")
ROLE_KINDS = ("item", "roadmap", "step")
TAG_LIMIT = 30
PERSON = {"id": "local-user", "label": "You", "kind": "human"}
# How threads list: pinned ones first, the latest pinned first, then the most recently active.
LISTED = "d.pinned_at IS NULL,d.pinned_at DESC,d.updated_at DESC,d.id"
# What a thread `d` waits on the person for, the one definition Live's summary, the needs-you
# counts and the "waiting" view share: approval requests only the person decides, and the agents
# whose message notified the person with no reply from the person since. An automatic notice is
# signed by the person but is not a reply.
#
# Every page asks for these counts twice a minute, inside a read that holds SQLite's shared lock, and
# a write gives up after three seconds of waiting for that lock. So each of these reads the messages
# once: `replied` holds each thread's latest reply from the person, and a message waits when it comes
# after it. Asking per message whether a reply follows it reads the whole thread again for each one:
# on a long thread that took longer than a write waits, and the writes that arrived meanwhile were
# answered "Database is busy".
#
# An agent's message `m` that notified the person, with no reply from the person after it: the
# joins to its event and to its thread's latest reply, and the condition.
_AWAITING_FROM = (
    "FROM discussion_messages m "
    "JOIN discussion_changes ch ON ch.message_id=m.id AND ch.kind IN('discussion.create','discussion.message') "
    "JOIN events e ON e.id=ch.event_id "
    "LEFT JOIN (SELECT discussion_id,max(rowid) AS at FROM discussion_messages "
    "WHERE author_kind='human' AND automatic=0 GROUP BY discussion_id) replied ON replied.discussion_id=m.discussion_id"
)
_AWAITING_ANSWER = (
    "m.author_kind='agent' AND m.rowid>COALESCE(replied.at,0) "
    f"AND EXISTS(SELECT 1 FROM json_each(e.after_json,'$.notifiedActorIds') WHERE value='{PERSON['id']}')"
)
# Each thread that waits, archived or not, with its pending approvals and the agents awaiting an answer.
_WAITING_THREADS = (
    "SELECT t.id,COALESCE(p.approvals,0) AS approvals,COALESCE(w.agents,0) AS agents,t.archived FROM discussions t "
    "LEFT JOIN (SELECT discussion_id,count(*) AS approvals FROM discussion_approvals WHERE status='pending' "
    "GROUP BY discussion_id) p ON p.discussion_id=t.id "
    f"LEFT JOIN (SELECT m.discussion_id,count(DISTINCT m.author_id) AS agents {_AWAITING_FROM} "
    f"WHERE {_AWAITING_ANSWER} GROUP BY m.discussion_id) w ON w.discussion_id=t.id "
    "WHERE p.approvals>0 OR w.agents>0"
)
# Whether a thread `d` waits. The threads are found once for the whole statement, not once per thread.
WAITING = f"d.id IN(SELECT id FROM ({_WAITING_THREADS}))"


def waiting_threads(c: sqlite3.Connection) -> dict[str, tuple[int, int]]:
    """The open threads that wait on the person, with their pending approvals and the agents
    waiting on an answer. An archived thread waits on nobody."""
    rows = c.execute(f"SELECT id,approvals,agents FROM ({_WAITING_THREADS}) WHERE archived=0")
    return {row["id"]: (int(row["approvals"]), int(row["agents"])) for row in rows}


def waiting_records(c: sqlite3.Connection) -> tuple[list[dict], list[dict]]:
    """What `waiting_threads` counts, one record each, oldest first: the pending approval requests,
    and per thread and agent the agent's latest message the person has not answered."""
    approvals = [
        dict(row)
        for row in c.execute(
            "SELECT a.id,a.title,a.discussion_id,d.title AS discussion_title,a.requested_by_label AS label,"
            "a.requested_at AS at FROM discussion_approvals a JOIN discussions d ON d.id=a.discussion_id "
            "WHERE a.status='pending' AND d.archived=0 ORDER BY a.requested_at,a.id"
        )
    ]
    latest: dict[tuple[str, str], dict] = {}
    for row in c.execute(
        "SELECT m.id,m.discussion_id,d.title AS discussion_title,m.author_id,m.author_label AS label,"
        f"m.created_at AS at {_AWAITING_FROM} JOIN discussions d ON d.id=m.discussion_id "
        f"WHERE d.archived=0 AND {_AWAITING_ANSWER} ORDER BY m.rowid"
    ):
        latest[(row["discussion_id"], row["author_id"])] = dict(row)
    answers = sorted(latest.values(), key=lambda row: (row["at"], row["id"]))
    return approvals, answers


# A repository's own discussion, which Worklog opens as the person when the repository is registered.
# Its first message begins as migrations.REPOSITORY_DISCUSSION_TEXT does and names the repository's ID
# in backticks, which is how the v22 upgrade finds one again after the way back. What agents do here is
# the agent guide's to say.
REPOSITORY_TITLE = "Repository: {name}"
REPOSITORY_TEXT = "Worklog opened this discussion for the repository **{name}** (`{id}`)."
INBOX_LIMIT = 50


def avatars_in_use(conn: sqlite3.Connection, *, exclude: str | None = None) -> list[str]:
    """Avatars agents with a live credential show; a revoked agent's returns to the pool."""
    return [row[0] for row in conn.execute(
        f"SELECT a.avatar FROM communication_agents a WHERE a.avatar IS NOT NULL AND a.id IS NOT ? AND {LIVE_AGENT}",
        (exclude,))]


def pick_avatar(conn: sqlite3.Connection, requested: str | None, *, agent_id: str | None = None) -> str:
    """A requested avatar must be free among active agents; otherwise one is drawn."""
    taken = avatars_in_use(conn, exclude=agent_id)
    if requested is None:
        return choose(taken)
    if not is_avatar(requested):
        raise AppError(422, "validation", "Choose an avatar from the avatar list")
    if requested in taken:
        raise AppError(409, "avatar_in_use", "Another active agent shows that avatar; choose another")
    return requested


def assign_missing_avatars(conn: sqlite3.Connection) -> None:
    """Upgrade backfill: active agents first, spread across every agent's history."""
    taken = [row[0] for row in conn.execute("SELECT avatar FROM communication_agents WHERE avatar IS NOT NULL")]
    # Frozen: every upgrade runs this, so its rule stays the one it shipped with, not LIVE_AGENT's.
    for row in conn.execute("SELECT a.id FROM communication_agents a WHERE a.avatar IS NULL ORDER BY EXISTS(SELECT 1 FROM communication_credentials cc JOIN credentials cr ON cr.id=cc.credential_id WHERE cc.agent_id=a.id AND cr.revoked=0) DESC,a.created_at,a.id").fetchall():
        avatar = choose(taken)
        conn.execute("UPDATE communication_agents SET avatar=? WHERE id=?", (avatar, row[0]))
        taken.append(avatar)


def bind_credential(conn: sqlite3.Connection, credential_id: str, label: str,
                    agent_id: str | None = None, avatar: str | None = None) -> dict:
    """Credential issuance, rotation and agent registration use this; labels never grant identity.

    A new identity gets the requested avatar or a drawn one. Rotation keeps the avatar
    unless another active agent took it while this one was revoked; then it draws anew.
    """
    existing = conn.execute("SELECT a.* FROM communication_agents a JOIN communication_credentials cc ON cc.agent_id=a.id WHERE cc.credential_id=?", (credential_id,)).fetchone()
    if existing is not None:
        if agent_id is not None and existing["id"] != agent_id:
            raise AppError(409, "identity_binding", "A credential cannot change agent identity")
        return dict(existing)
    if not conn.execute("SELECT 1 FROM credentials WHERE id=?", (credential_id,)).fetchone():
        raise AppError(404, "not_found", "Credential not found")
    if agent_id is None:
        agent_id = credential_id
        conn.execute("INSERT INTO communication_agents(id,label,created_at,avatar) VALUES(?,?,?,?)",
                     (agent_id, text(label, "label", required=True, limit=200), now(), pick_avatar(conn, avatar)))
    else:
        profile = conn.execute("SELECT avatar FROM communication_agents WHERE id=?", (agent_id,)).fetchone()
        if profile is None:
            raise AppError(404, "not_found", "Agent profile not found")
        taken = avatars_in_use(conn, exclude=agent_id)
        if profile[0] is None or profile[0] in taken:
            conn.execute("UPDATE communication_agents SET avatar=? WHERE id=?", (choose(taken), agent_id))
    conn.execute("INSERT INTO communication_credentials(credential_id,agent_id) VALUES(?,?)", (credential_id, agent_id))
    return dict(conn.execute("SELECT * FROM communication_agents WHERE id=?", (agent_id,)).fetchone())


def communication_actor(conn: sqlite3.Connection, original_actor: dict) -> dict:
    if original_actor["kind"] == "human":
        return {"id": "local-user", "label": "You", "kind": "human"}
    row = conn.execute("SELECT a.id,a.label FROM communication_agents a JOIN communication_credentials cc ON cc.agent_id=a.id JOIN credentials c ON c.id=cc.credential_id WHERE c.id=? AND c.revoked=0", (original_actor["id"],)).fetchone()
    if row is None:
        raise AppError(401, "authentication", "Credential is invalid or revoked")
    return {"id": row["id"], "label": row["label"], "kind": "agent"}


def proposer_identity(conn: sqlite3.Connection, actor: dict) -> dict:
    """The identity a proposal's change is written as, where a record names its author as the
    stable identity: the agent whose credential wrote the proposal, even if that credential was
    rotated or revoked before the person approved it, or the person as `local-user`. A credential
    no identity holds stays as it is."""
    if actor["kind"] == "human":
        return {"id": "local-user", "label": "You", "kind": "human"}
    row = conn.execute("SELECT a.id,a.label FROM communication_agents a JOIN communication_credentials cc ON cc.agent_id=a.id "
                       "WHERE cc.credential_id=?", (actor["id"],)).fetchone()
    return {"id": row["id"], "label": row["label"], "kind": "agent"} if row else actor


def registered_by(c: sqlite3.Connection, credential_ids: Iterable[str]) -> dict[str, dict]:
    """The registering agent of each credential; ones issued in Settings are absent."""
    rows = rows_in(c, "SELECT credential_id,registered_by,registered_by_label FROM communication_credentials "
                      "WHERE registered_by IS NOT NULL AND credential_id IN ({})", credential_ids)
    return {row[0]: {"id": row[1], "label": row[2]} for row in rows}


def registered_chats(c: sqlite3.Connection, credential_ids: Iterable[str]) -> dict[str, str]:
    """The chat each registered credential's identity works in; ones issued in Settings, or
    registered before registration named a chat, are absent."""
    rows = rows_in(c, "SELECT credential_id,chat_id FROM communication_credentials "
                      "WHERE chat_id IS NOT NULL AND credential_id IN ({})", credential_ids)
    return {row[0]: row[1] for row in rows}


def identity_chat(c: sqlite3.Connection, agent_id: str) -> str | None:
    """The chat an identity works in: the one its newest credential that names a chat registered
    with, a live one first. Rotating the credential in Settings keeps the identity, and so its chat;
    continuing it in another chat (registration.continue_identity) names the new one."""
    row = c.execute("SELECT cc.chat_id FROM communication_credentials cc JOIN credentials cr ON cr.id=cc.credential_id "
                    "WHERE cc.agent_id=? AND cc.chat_id IS NOT NULL ORDER BY cr.revoked,cr.created_at DESC,cr.rowid DESC LIMIT 1",
                    (agent_id,)).fetchone()
    return row[0] if row else None


class DiscussionService:
    def __init__(self, db):
        self.db = db

    @staticmethod
    def _get(c: sqlite3.Connection, table: str, identity: str) -> sqlite3.Row:
        # Table names are internal constants, never input.
        row = c.execute(f"SELECT * FROM {table} WHERE id=?", (identity,)).fetchone()
        if row is None:
            raise AppError(404, "not_found", "Discussion record not found")
        return row

    @staticmethod
    def _tag_id(c: sqlite3.Connection, context_type: str, context_id: str) -> str:
        """A tagged record's own id: a ticket may also be named by its key, T-12, or its number. A key
        that names no ticket stays as it is, as an unknown id of any kind does: a tag of it fails as a
        record that doesn't exist, and a filter by it finds nothing."""
        context_id = text(context_id, "contextId", required=True, limit=500)
        if context_type != "ticket":
            return context_id
        try:
            return str(TicketService.resolve(c, context_id)["id"])
        except AppError as missing:
            if missing.status != 404:
                raise
            return context_id

    @classmethod
    def _scope(cls, c: sqlite3.Connection, context_type: str | None, context_id: str | None,
               kinds: tuple[str, ...] = TAG_KINDS) -> tuple[str, str] | None:
        if context_type is None and context_id is None:
            return None
        if context_type not in kinds or not context_id:
            raise AppError(422, "validation", "Choose both a context type and ID")
        return context_type, cls._tag_id(c, context_type, context_id)

    @classmethod
    def _context(cls, c: sqlite3.Connection, context_type: str, context_id: str) -> str:
        """The id of a record a discussion can be tagged with, which must exist. A merged repository
        answers with the one it was merged into."""
        if context_type not in TAG_KINDS:
            raise AppError(422, "validation", "Choose a kind of record a discussion can be tagged with")
        identity = cls._tag_id(c, context_type, context_id)
        found = record_kinds.rows(c, context_type, [identity])
        if not found:
            raise AppError(422, "validation", "The record to tag does not exist", {"contextId": "not_found"})
        if context_type == "repository" and found[0]["mergedInto"]:
            survivor = c.execute("SELECT name FROM repositories WHERE id=?", (found[0]["mergedInto"],)).fetchone()
            raise AppError(409, "repository_merged", f"{found[0]['title']} was merged into {survivor['name']}; use that repository instead",
                           {"repositoryId": found[0]["mergedInto"]})
        return identity

    @staticmethod
    def _agent(c: sqlite3.Connection, identity: str, *, active: bool = False) -> sqlite3.Row:
        row = c.execute(f"SELECT a.*,{LIVE_AGENT} AS active FROM communication_agents a WHERE a.id=?", (identity,)).fetchone()
        if row is None or (active and not row["active"]):
            raise AppError(422, "validation", "Choose an enrolled agent with an active credential" if active else "Agent profile does not exist")
        return row

    def participants(self, c: sqlite3.Connection, actor: dict) -> dict:
        rows = c.execute(f"SELECT a.id,a.label,a.avatar,{LIVE_AGENT} AS active FROM communication_agents a ORDER BY a.label COLLATE NOCASE,a.id").fetchall()
        return {"items": [{"id": "local-user", "label": "You", "kind": "human", "active": True, "avatar": None},
                          *[{"id": r["id"], "label": r["label"], "kind": "agent", "active": bool(r["active"]), "avatar": r["avatar"]} for r in rows]], "self": actor}

    @staticmethod
    def avatars(c: sqlite3.Connection, actor: dict) -> dict:
        taken = avatars_in_use(c, exclude=actor["id"] if actor["kind"] == "agent" else None)
        own = c.execute("SELECT avatar FROM communication_agents WHERE id=?", (actor["id"],)).fetchone()
        return {"items": [{"name": name, "available": name not in taken} for name in AVATARS],
                "suggested": choose(taken), "current": own["avatar"] if own else None}

    def choose_avatar(self, c: sqlite3.Connection, actor: dict, p: dict) -> dict:
        if actor["kind"] != "agent":
            raise AppError(403, "agent_scope", "Agents choose their own avatar; issue a credential in Settings to choose one for a new agent")
        before = self._agent(c, actor["id"])["avatar"]
        avatar = pick_avatar(c, p["avatar"], agent_id=actor["id"])
        c.execute("UPDATE communication_agents SET avatar=? WHERE id=?", (avatar, actor["id"]))
        event(c, actor, "discussion.avatar", actor["id"], {"avatar": before}, {"avatar": avatar})
        # communication_actor already refused a revoked credential.
        return {**actor, "active": True, "avatar": avatar}

    def role(self, c: sqlite3.Connection, identity: str) -> dict:
        r = self._get(c, "discussion_roles", identity)
        context_table = {"item": "work_items", "roadmap": "roadmaps", "step": "steps"}[r["context_type"]]
        context = c.execute(f"SELECT title FROM {context_table} WHERE id=?", (r["context_id"],)).fetchone()
        owner = self._agent(c, r["owner_id"]) if r["owner_id"] else None
        offer = c.execute("SELECT o.*,a.label AS to_label FROM discussion_role_offers o JOIN communication_agents a ON a.id=o.to_id WHERE role_id=? AND state='pending'", (identity,)).fetchone()
        return {"id": r["id"], "contextType": r["context_type"], "contextId": r["context_id"], "label": r["label"],
                "contextTitle": context["title"] if context else r["context_id"],
                "ownerId": r["owner_id"], "ownerLabel": owner["label"] if owner else None,
                "revision": r["revision"], "generation": r["generation"],
                "offer": {"id": offer["id"], "fromId": offer["from_id"], "toId": offer["to_id"], "toLabel": offer["to_label"], "note": offer["note"]} if offer else None}

    def roles(self, c: sqlite3.Connection, context_type: str | None = None,
              context_id: str | None = None, limit: int = 50, offset: int = 0) -> dict:
        # A role sits on a work item, roadmap or step; any other tag's context holds none.
        scope = self._scope(c, context_type, context_id)
        clause, args = (" WHERE context_type=? AND context_id=?", list(scope)) if scope else ("", [])
        total = c.execute("SELECT count(*) FROM discussion_roles" + clause, args).fetchone()[0]
        ids = c.execute("SELECT id FROM discussion_roles" + clause + " ORDER BY context_type,context_id,label_key,id LIMIT ? OFFSET ?", [*args, limit, offset]).fetchall()
        return {"items": [self.role(c, r["id"]) for r in ids], "total": total, "limit": limit, "offset": offset}

    def create_role(self, c: sqlite3.Connection, actor: dict, p: dict) -> dict:
        if p["contextType"] not in ROLE_KINDS:
            raise AppError(422, "validation", "A role sits on a work item, roadmap or step")
        self._context(c, p["contextType"], p["contextId"])
        label = text(p["label"], "label", required=True, limit=200)
        if c.execute("SELECT 1 FROM discussion_roles WHERE context_type=? AND context_id=? AND label_key=?", (p["contextType"], p["contextId"], label.casefold())).fetchone():
            raise AppError(409, "role_exists", "This work context already has that responsibility role")
        identity, at = uid(), now()
        c.execute("INSERT INTO discussion_roles(id,context_type,context_id,label,label_key,created_at,updated_at) VALUES(?,?,?,?,?,?,?)", (identity, p["contextType"], p["contextId"], label, label.casefold(), at, at))
        result = self.role(c, identity)
        self._emit(c, actor, "discussion.role.create", identity, None, result, role_id=identity)
        return result

    def change_role(self, c: sqlite3.Connection, actor: dict, identity: str,
                    action: str, p: dict) -> dict:
        row = self._get(c, "discussion_roles", identity)
        require_revision(row, p["revision"])
        before = self.role(c, identity)
        owner, generation, at = row["owner_id"], row["generation"], now()
        offer = c.execute("SELECT * FROM discussion_role_offers WHERE role_id=? AND state='pending'", (identity,)).fetchone()
        new_owner = owner
        ownership_change = False
        if action == "reassign":
            self._human(actor)
            text(p.get("reason"), "reason", required=True, limit=2000)
            new_owner = p.get("ownerId")
            if new_owner is not None:
                self._agent(c, new_owner, active=True)
            if new_owner == owner:
                raise AppError(409, "unchanged_owner", "Choose a different owner or release the role")
            ownership_change = True
        else:
            if actor["kind"] != "agent":
                raise AppError(403, "role_authority", "Only an agent may claim or accept an agent role; use human reassignment")
            if action == "claim":
                if owner is not None:
                    raise AppError(409, "role_owned", "This role already has an owner")
                new_owner, ownership_change = actor["id"], True
            elif action in {"release", "offer", "withdraw"}:
                if owner != actor["id"]:
                    raise AppError(403, "role_authority", "Only the current role owner may do that")
                if action == "release":
                    new_owner, ownership_change = None, True
                elif action == "offer":
                    successor = p["successorId"]
                    self._agent(c, successor, active=True)
                    if successor == owner:
                        raise AppError(422, "validation", "Choose another agent for the handoff")
                    if offer is not None:
                        raise AppError(409, "handoff_pending", "Withdraw the pending offer before offering another handoff")
                    c.execute("INSERT INTO discussion_role_offers(id,role_id,from_id,to_id,generation,note,state,created_at) VALUES(?,?,?,?,?,?,'pending',?)", (uid(), identity, owner, successor, generation, text(p.get("note", ""), "note", limit=2000), at))
                else:
                    if offer is None:
                        raise AppError(409, "no_handoff", "There is no pending handoff offer")
                    c.execute("UPDATE discussion_role_offers SET state='withdrawn',ended_at=? WHERE id=?", (at, offer["id"]))
            elif action in {"accept", "decline"}:
                if offer is None:
                    raise AppError(409, "no_handoff", "There is no pending handoff offer")
                if offer["to_id"] != actor["id"]:
                    raise AppError(403, "role_authority", "Only the named successor may respond to this offer")
                if offer["from_id"] != owner or offer["generation"] != generation:
                    raise AppError(409, "stale_handoff", "The role owner changed; this handoff is no longer valid")
                c.execute("UPDATE discussion_role_offers SET state=?,ended_at=? WHERE id=?", ("accepted" if action == "accept" else "declined", at, offer["id"]))
                if action == "accept":
                    new_owner, ownership_change = actor["id"], True
            else:
                raise AppError(422, "validation", "Unknown role action")
        if ownership_change:
            c.execute("UPDATE discussion_role_offers SET state='invalidated',ended_at=? WHERE role_id=? AND state='pending'", (at, identity))
        c.execute("UPDATE discussion_roles SET owner_id=?,generation=?,revision=revision+1,updated_at=? WHERE id=?", (new_owner, generation + int(ownership_change), at, identity))
        result = self.role(c, identity)
        self._emit(c, actor, "discussion.role." + action, identity, before,
                   {**result, **({"reason": p["reason"]} if action == "reassign" else {})}, role_id=identity)
        return result

    @staticmethod
    def _human(actor: dict) -> None:
        if actor["kind"] != "human":
            raise AppError(403, "agent_scope", "Only the person may do that")

    @staticmethod
    def _contexts(c: sqlite3.Connection, discussion_id: str) -> list[dict]:
        rows = c.execute("""SELECT context_type,context_id FROM discussion_contexts WHERE discussion_id=?
            UNION SELECT r.context_type,r.context_id FROM discussion_roles r JOIN discussion_messages m ON m.on_behalf_of_role_id=r.id WHERE m.discussion_id=?
            ORDER BY context_type,context_id""", (discussion_id, discussion_id)).fetchall()
        return [{"type": row[0], "id": row[1]} for row in rows]

    @staticmethod
    def _identities(c: sqlite3.Connection, ids: set[str]) -> dict[str, dict]:
        """The person and the agent identities these ids name, by the labels they have now."""
        found = {"local-user": dict(PERSON)} if "local-user" in ids else {}
        for row in rows_in(c, "SELECT id,label FROM communication_agents WHERE id IN ({})", [i for i in ids if i != "local-user"]):
            found[row["id"]] = {"id": row["id"], "label": row["label"], "kind": "agent"}
        return found

    @staticmethod
    def _described(c: sqlite3.Connection, contexts: builtins.list[dict], tags: dict[tuple[str, str], sqlite3.Row]) -> builtins.list[dict]:
        """Each context with what a reader needs to show it: its record's title and archived state, what
        a page needs to link to it, and, for a tag, who added it and when, and whether it is home. A
        context a role brings in, with no tag of its own, has no `addedBy`."""
        records: dict[tuple[str, str], dict] = {}
        for kind in TAG_KINDS:
            ids = [ctx["id"] for ctx in contexts if ctx["type"] == kind]
            for row in record_kinds.rows(c, kind, ids) if ids else []:
                records[(kind, row["id"])] = record_kinds.summary(row)
        adders = DiscussionService._identities(c, {tag["added_by"] for tag in tags.values()})
        order = {kind: position for position, kind in enumerate(TAG_KINDS)}
        described = []
        for ctx in sorted(contexts, key=lambda ctx: (order.get(ctx["type"], len(order)), ctx["id"])):
            if ctx["type"] not in order:
                # A kind Worklog no longer takes, such as a release tag written behind its back since v28
                # dropped releases (decision R6): reads leave it out, and `worklog doctor` reports it.
                continue
            key = (ctx["type"], ctx["id"])
            tag, details = tags.get(key), {k: v for k, v in records.get(key, {}).items() if k != "id"}
            described.append({"type": ctx["type"], "id": ctx["id"], "title": None, "archived": False, **details,
                              "home": bool(tag["home"]) if tag else False,
                              "addedBy": adders.get(tag["added_by"]) if tag else None,
                              "addedAt": tag["created_at"] if tag else None})
        return described

    def summary(self, c: sqlite3.Connection, identity: str) -> dict:
        r = self._get(c, "discussions", identity)
        tags = {(t["context_type"], t["context_id"]): t
                for t in c.execute("SELECT * FROM discussion_contexts WHERE discussion_id=?", (identity,))}
        contexts = self._described(c, self._contexts(c, identity), tags)
        home = next((ctx for ctx in contexts if ctx["home"]), None)
        repos = [row[0] for row in c.execute("SELECT repo FROM discussion_repos WHERE discussion_id=? ORDER BY repo", (identity,))]
        # A thread Worklog opened itself, such as a notice to a proposal's agent.
        opening = c.execute("SELECT automatic FROM discussion_messages WHERE discussion_id=? ORDER BY rowid LIMIT 1",
                            (identity,)).fetchone()
        return {"id": r["id"], "title": r["title"], "archived": bool(r["archived"]), "revision": r["revision"],
                "automatic": bool(opening and opening[0]),
                "createdAt": r["created_at"], "updatedAt": r["updated_at"],
                "pinned": r["pinned_at"] is not None, "pinnedAt": r["pinned_at"], "contexts": contexts, "repos": repos,
                "pendingCount": 0, "repository": {"id": home["id"], "name": home["title"]} if home else None}

    def create(self, c: sqlite3.Connection, actor: dict, p: dict, *, home: tuple[str, str] | None = None,
               automatic: bool = False) -> dict:
        """Start a thread with its first message. `home` names the tag that makes it a repository's own
        discussion, which only Worklog opens (open_repository_discussion). `automatic` marks a first
        message Worklog wrote itself, such as a notice to a proposal's agent; no request can set it."""
        body = text(p["text"], "text", required=True)
        if p.get("repos"):
            # K8: the labels a discussion already has stay readable, and new ones are refused.
            raise AppError(422, "validation", "Free-text repository labels are retired: tag the discussion with a "
                           "repository from the catalog instead, as a context of type repository", {"repos": "retired"})
        title = text(p.get("title") or body.splitlines()[0][:120], "title", required=True, limit=1000)
        requested = p.get("contexts", [])
        if len(requested) > TAG_LIMIT:
            raise AppError(422, "validation", f"A discussion holds at most {TAG_LIMIT} tags", {"contexts": "limit"})
        contexts = list(dict.fromkeys((ctx["type"], self._context(c, ctx["type"], ctx["id"])) for ctx in requested))
        identity, at = uid(), now()
        c.execute("INSERT INTO discussions(id,title,created_at,updated_at) VALUES(?,?,?,?)", (identity, title, at, at))
        c.executemany("INSERT INTO discussion_contexts(discussion_id,context_type,context_id,home,added_by,added_by_kind,created_at) "
                      "VALUES(?,?,?,?,?,?,?)", [(identity, kind, context_id, int((kind, context_id) == home), actor["id"],
                                                 actor["kind"], at) for kind, context_id in contexts])
        search.put(c, identity, "discussion", title, "", identity, replace=False)
        message = self.post(c, actor, identity, p, first=True, automatic=automatic)
        return {"discussion": self.summary(c, identity), "message": message}

    def post(self, c: sqlite3.Connection, actor: dict, discussion_id: str,
             p: dict, *, first: bool = False, automatic: bool = False) -> dict:
        discussion = self._get(c, "discussions", discussion_id)
        body = text(p["text"], "text", required=True)
        reply_to = p.get("replyToMessageId")
        if reply_to is not None:
            reply_to = text(reply_to, "replyToMessageId", required=True, limit=200)
            parent = c.execute(
                "SELECT 1 FROM discussion_messages WHERE id=? AND discussion_id=?", (reply_to, discussion_id),
            ).fetchone()
            if parent is None:
                raise AppError(422, "validation", "replyToMessageId must name a message in this discussion",
                               {"replyToMessageId": "invalid"})
        recipients = self._notification_recipients(c, actor, p)
        chat = p.get("chatId")
        if chat is not None:
            chat = text(chat, "chatId", required=True, limit=500)
        role_id = p.get("onBehalfOfRoleId")
        generation = None
        if role_id:
            role = self._get(c, "discussion_roles", role_id)
            if actor["kind"] != "agent" or role["owner_id"] != actor["id"]:
                raise AppError(403, "role_authority", "Only the current role owner may speak on its behalf")
            generation = role["generation"]
        identity, at = uid(), now()
        c.execute("INSERT INTO discussion_messages(id,discussion_id,text,author_id,author_label,author_kind,created_at,chat_id,"
                  "on_behalf_of_role_id,ownership_generation,reply_to_message_id,automatic) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                  (identity, discussion_id, body, actor["id"], actor["label"], actor["kind"], at, chat,
                   role_id, generation, reply_to, int(automatic)))
        if not first:
            c.execute("UPDATE discussions SET revision=revision+1,updated_at=? WHERE id=?", (at, discussion_id))
        search.put(c, identity, "discussion_message", discussion["title"], body, discussion_id, bool(discussion["archived"]),
                   replace=False)
        result = self.message(c, identity, actor)
        # Keep addressing in the message event so the inbox and optional push use the same recipients.
        after = {**result, "notifiedActorIds": recipients} if recipients else result
        self._emit(c, actor, "discussion.create" if first else "discussion.message", identity, None, after,
                   discussion_id=discussion_id, message_id=identity)
        return result

    def _notification_recipients(self, c: sqlite3.Connection, actor: dict, p: dict) -> list[str]:
        field = "notify"
        targets = p.get(field)
        if targets is not None and p.get("acknowledgement") is not None:
            raise AppError(422, "validation", "Use notify to select message recipients",
                           {"acknowledgement": "conflict"})
        if targets is None:
            # Older clients use named acknowledgement targets to address messages.
            field = "acknowledgement.targets"
            targets = (p.get("acknowledgement") or {}).get("targets", [])
        recipients: dict[str, None] = {}
        for index, target in enumerate(targets):
            kind, identity = target["kind"], target["id"]
            if (kind, identity) == (actor["kind"], actor["id"]):
                raise AppError(422, "validation", "Choose a recipient other than the author",
                               {f"{field}.{index}.id": "self"})
            if kind == "role":
                identity = self._get(c, "discussion_roles", identity)["owner_id"]
                if identity is None and field == "notify":
                    raise AppError(422, "validation", "Choose a role with an owner",
                                   {f"{field}.{index}.id": "unassigned"})
            elif kind == "agent":
                self._agent(c, identity)
            elif kind != "human" or identity != PERSON["id"]:
                raise AppError(422, "validation", "Unknown discussion recipient")
            if identity and identity != actor["id"]:
                recipients[identity] = None
        return builtins.list(recipients)

    def message(self, c: sqlite3.Connection, identity: str, actor: dict) -> dict:
        m = c.execute("SELECT * FROM discussion_messages WHERE id=?", (identity,)).fetchone()
        if m is None:
            if c.execute("SELECT 1 FROM discussions WHERE id=?", (identity,)).fetchone() is not None:
                raise AppError(
                    404,
                    "not_found",
                    "Message not found; this ID is a discussion thread (omit --message to read the thread)",
                )
            raise AppError(404, "not_found", "Discussion message not found")
        return {"id": m["id"], "discussionId": m["discussion_id"], "text": m["text"],
                "authorId": m["author_id"], "authorLabel": m["author_label"], "authorKind": m["author_kind"],
                "createdAt": m["created_at"], "chatId": m["chat_id"], "onBehalfOfRoleId": m["on_behalf_of_role_id"],
                "ownershipGeneration": m["ownership_generation"], "replyToMessageId": m["reply_to_message_id"],
                "automatic": bool(m["automatic"]), "request": None}

    def _listed(self, c: sqlite3.Connection, actor: dict, message_ids: Iterable[str]) -> builtins.list[dict]:
        """Pair inbox messages with their thread's id and title."""
        result = []
        for identity in message_ids:
            message = self.message(c, identity, actor)
            title = c.execute("SELECT title FROM discussions WHERE id=?", (message["discussionId"],)).fetchone()[0]
            result.append({"discussion": {"id": message["discussionId"], "title": title}, "message": message})
        return result

    def inbox(self, c: sqlite3.Connection, actor: dict, *, since: str | None = None) -> dict:
        """Show directed messages and explicit replies to the caller."""
        seq = self._decode_cursor(c, since, None)
        head = c.execute("SELECT COALESCE(max(seq),0) FROM discussion_changes").fetchone()[0]
        order = "ASC" if since is not None else "DESC"
        rows = c.execute(
            "WITH incoming AS ("
            "SELECT ch.seq,m.id,COALESCE(parent.author_id=?,0) AS reply,"
            "EXISTS(SELECT 1 FROM json_each(e.after_json,'$.notifiedActorIds') WHERE value=?) AS notified "
            "FROM discussion_changes ch JOIN discussion_messages m ON m.id=ch.message_id "
            "JOIN events e ON e.id=ch.event_id "
            "LEFT JOIN discussion_messages parent ON parent.id=m.reply_to_message_id "
            "WHERE ch.seq>? AND ch.kind IN('discussion.create','discussion.message') "
            "AND m.author_id<>?) "
            f"SELECT * FROM incoming WHERE notified OR reply ORDER BY seq {order} LIMIT ?",
            (actor["id"], actor["id"], seq, actor["id"], INBOX_LIMIT + 1),
        ).fetchall()
        through = rows[INBOX_LIMIT - 1]["seq"] if since is not None and len(rows) > INBOX_LIMIT else head
        rows = rows[:INBOX_LIMIT]
        received = self._listed(c, actor, [row["id"] for row in rows if row["notified"] and not row["reply"]])
        answers = self._listed(c, actor, [row["id"] for row in rows if row["reply"]])
        # 'unseen' is the count of incoming messages since the supplied cursor. Initial snapshots
        # list recent messages for context; a wait starts at the snapshot's cursor.
        return {"received": received, "unseen": len(received) if since is not None else 0,
                "answers": answers, "changes": [], "cursor": self._cursor(c, None, through)}

    def archive(self, c: sqlite3.Connection, actor: dict, identity: str, p: dict) -> dict:
        self._human(actor)
        row = self._get(c, "discussions", identity)
        require_revision(row, p["revision"])
        before = self.summary(c, identity)
        c.execute("UPDATE discussions SET archived=?,revision=revision+1,updated_at=? WHERE id=?", (int(p["archived"]), now(), identity))
        search.set_archived(c, ("discussion", "discussion_message"), identity, p["archived"])
        result = self.summary(c, identity)
        self._emit(c, actor, "discussion.archive" if p["archived"] else "discussion.reopen", identity, before, result, discussion_id=identity)
        return result

    def tag(self, c: sqlite3.Connection, actor: dict, identity: str, p: dict) -> dict:
        """Tag a discussion with a record it is about. Anyone may, on any thread, archived ones too; a
        tag it already has changes nothing. A tag is not conversation, so the thread keeps its place
        in the list: its revision moves, and its updated_at does not."""
        self._get(c, "discussions", identity)
        kind = p["type"]
        context_id = self._context(c, kind, p["id"])
        if c.execute("SELECT 1 FROM discussion_contexts WHERE discussion_id=? AND context_type=? AND context_id=?",
                     (identity, kind, context_id)).fetchone():
            return self.summary(c, identity)
        held = c.execute("SELECT count(*) FROM discussion_contexts WHERE discussion_id=?", (identity,)).fetchone()[0]
        if held >= TAG_LIMIT:
            raise AppError(422, "validation", f"A discussion holds at most {TAG_LIMIT} tags; remove one first", {"contexts": "limit"})
        before = self.summary(c, identity)
        c.execute("INSERT INTO discussion_contexts(discussion_id,context_type,context_id,home,added_by,added_by_kind,created_at) "
                  "VALUES(?,?,?,0,?,?,?)", (identity, kind, context_id, actor["id"], actor["kind"], now()))
        c.execute("UPDATE discussions SET revision=revision+1 WHERE id=?", (identity,))
        result = self.summary(c, identity)
        self._emit(c, actor, "discussion.tag", identity, before, result, discussion_id=identity)
        return result

    def untag(self, c: sqlite3.Connection, actor: dict, identity: str, p: dict) -> dict:
        """Take a tag off a discussion. An agent takes off only the tags it added, and the person any but
        a repository's tag on its own discussion, which only a merge moves. A tag the discussion
        doesn't have changes nothing."""
        self._get(c, "discussions", identity)
        kind = p["type"]
        if kind not in TAG_KINDS:
            raise AppError(422, "validation", "Choose a kind of record a discussion can be tagged with")
        context_id = self._tag_id(c, kind, p["id"])
        tag = c.execute("SELECT * FROM discussion_contexts WHERE discussion_id=? AND context_type=? AND context_id=?",
                        (identity, kind, context_id)).fetchone()
        if tag is None:
            return self.summary(c, identity)
        if tag["home"]:
            raise AppError(403, "forbidden", "This is the repository's own discussion, so it keeps that repository's tag",
                           {"contextId": "home"})
        if actor["kind"] == "agent" and tag["added_by"] != actor["id"]:
            raise AppError(403, "forbidden", "An agent takes off only the tags it added", {"contextId": "not_yours"})
        before = self.summary(c, identity)
        c.execute("DELETE FROM discussion_contexts WHERE discussion_id=? AND context_type=? AND context_id=?",
                  (identity, kind, context_id))
        c.execute("UPDATE discussions SET revision=revision+1 WHERE id=?", (identity,))
        result = self.summary(c, identity)
        # The feed of the record it no longer names sees it go.
        self._emit(c, actor, "discussion.untag", identity, before, result, discussion_id=identity, also=[(kind, context_id)])
        return result

    def pin(self, c: sqlite3.Connection, actor: dict, identity: str, p: dict) -> dict:
        """The person pins a discussion, so it lists first wherever it is listed, or unpins it. Like a
        tag, a pin moves the revision and not updated_at."""
        self._human(actor)
        row = self._get(c, "discussions", identity)
        require_revision(row, p["revision"])
        if (row["pinned_at"] is not None) == p["pinned"]:
            return self.summary(c, identity)
        before = self.summary(c, identity)
        c.execute("UPDATE discussions SET pinned_at=?,revision=revision+1 WHERE id=?", (now() if p["pinned"] else None, identity))
        result = self.summary(c, identity)
        self._emit(c, actor, "discussion.pin" if p["pinned"] else "discussion.unpin", identity, before, result, discussion_id=identity)
        return result

    @staticmethod
    def home_discussions(c: sqlite3.Connection, repository_ids: Iterable[str]) -> dict[str, str]:
        """Each repository's own discussion, by repository; one with none is absent."""
        rows = rows_in(c, "SELECT context_id,discussion_id FROM discussion_contexts WHERE context_type='repository' "
                          "AND home=1 AND context_id IN ({})", repository_ids)
        return {row[0]: row[1] for row in rows}

    def open_repository_discussion(self, c: sqlite3.Connection, repository_id: str, name: str) -> dict:
        """Open a repository's own discussion, as the person, as proposal notices are written: one
        tagged with the repository, its tag marked home. A repository that has one keeps it."""
        held = self.home_discussions(c, [repository_id]).get(repository_id)
        if held is not None:
            return self.summary(c, held)
        p = {"title": REPOSITORY_TITLE.format(name=name), "text": REPOSITORY_TEXT.format(name=name, id=repository_id),
             "contexts": [{"type": "repository", "id": repository_id}]}
        return self.create(c, PERSON, p, home=("repository", repository_id))["discussion"]

    def retitle_repository_discussion(self, c: sqlite3.Connection, actor: dict, repository_id: str, name: str) -> None:
        """A renamed repository's own discussion takes its new name, in search too."""
        identity = self.home_discussions(c, [repository_id]).get(repository_id)
        title = REPOSITORY_TITLE.format(name=name)
        if identity is None or self._get(c, "discussions", identity)["title"] == title:
            return
        before = self.summary(c, identity)
        c.execute("UPDATE discussions SET title=?,revision=revision+1 WHERE id=?", (title, identity))
        search.retitle(c, "discussion", identity, title)
        search.retitle(c, "discussion_message", identity, title)
        self._emit(c, actor, "discussion.retitle", identity, before, self.summary(c, identity), discussion_id=identity)

    @staticmethod
    def move_repository_tags(c: sqlite3.Connection, source: str, survivor: str) -> int:
        """A merge moves a repository's tags to the one it was merged into, as it moves other links,
        without changing the revisions of the threads that hold them. The merged repository's own
        discussion becomes one tagged with the survivor, which keeps its own discussion. Returns how
        many tags the merged repository had."""
        moved = c.execute("SELECT count(*) FROM discussion_contexts WHERE context_type='repository' AND context_id=?",
                          (source,)).fetchone()[0]
        c.execute("UPDATE discussion_contexts SET home=0 WHERE context_type='repository' AND context_id=?", (source,))
        # A thread tagged with both keeps its tag of the survivor.
        c.execute("UPDATE OR IGNORE discussion_contexts SET context_id=? WHERE context_type='repository' AND context_id=?",
                  (survivor, source))
        c.execute("DELETE FROM discussion_contexts WHERE context_type='repository' AND context_id=?", (source,))
        return int(moved)

    def read(self, c: sqlite3.Connection, actor: dict, identity: str,
             limit: int = 50, offset: int = 0) -> dict:
        summary = self.summary(c, identity)
        ids = c.execute("SELECT id FROM discussion_messages WHERE discussion_id=? ORDER BY created_at,id LIMIT ? OFFSET ?", (identity, limit, offset)).fetchall()
        total = c.execute("SELECT count(*) FROM discussion_messages WHERE discussion_id=?", (identity,)).fetchone()[0]
        return {"discussion": summary, "messages": [self.message(c, r["id"], actor) for r in ids], "total": total, "limit": limit, "offset": offset}

    @staticmethod
    def _discussion_scope(scope: tuple[str, str] | None) -> tuple[str, list]:
        if scope is None:
            return "1=1", []
        # A role-owned message belongs to its work context even
        # when the original discussion has no explicit context link.
        clause = """(EXISTS(SELECT 1 FROM discussion_contexts dc WHERE dc.discussion_id=d.id AND dc.context_type=? AND dc.context_id=?) OR
            EXISTS(SELECT 1 FROM discussion_messages m JOIN discussion_roles sr ON sr.id=m.on_behalf_of_role_id WHERE m.discussion_id=d.id AND sr.context_type=? AND sr.context_id=?))"""
        return clause, [*scope, *scope]

    @staticmethod
    def _roadmap_scope(roadmap_id: str) -> tuple[str, list]:
        """The threads within a roadmap: those tagged with it, a sub-roadmap of it at any depth, a step
        of one of them or a work item on one of them (a work item's step places it before its own
        roadmap, as on Live), and those a role in one of those contexts wrote in, as
        `_discussion_scope` counts them. Archived sub-roadmaps and retired steps keep their threads.
        An unknown roadmap finds nothing, as an unknown context does."""
        clause = """d.id IN(WITH RECURSIVE tree(id) AS(SELECT id FROM roadmaps WHERE id=?
                UNION SELECT r.id FROM roadmaps r JOIN tree ON r.parent_id=tree.id),
            within(type,id) AS(SELECT 'roadmap',id FROM tree
                UNION ALL SELECT 'step',s.id FROM steps s WHERE s.roadmap_id IN(SELECT id FROM tree)
                UNION ALL SELECT 'item',w.id FROM work_items w
                    WHERE COALESCE((SELECT s.roadmap_id FROM steps s WHERE s.id=w.step_id),w.roadmap_id) IN(SELECT id FROM tree))
            SELECT dc.discussion_id FROM discussion_contexts dc JOIN within ON within.type=dc.context_type AND within.id=dc.context_id
            UNION SELECT m.discussion_id FROM discussion_messages m JOIN discussion_roles sr ON sr.id=m.on_behalf_of_role_id
                JOIN within ON within.type=sr.context_type AND within.id=sr.context_id)"""
        return clause, [text(roadmap_id, "roadmapId", required=True, limit=500)]

    def list(self, c: sqlite3.Connection, actor: dict, *, view: str = "all", q: str = "",
             context_type: str | None = None, context_id: str | None = None,
             roadmap_id: str | None = None,
             repo: str | None = None, pinned: bool | None = None, limit: int = 50, offset: int = 0) -> dict:
        """Pinned threads first, the latest pinned first, then the most recently active. `repo` keeps
        the threads with that free-text label, which no new thread gets (K8). `roadmap_id` keeps the
        threads within that roadmap and the roadmaps under it, for the roadmap's Discussions view."""
        if view not in {"all", "for_you", "waiting", "awaiting", "awaiting_you", "archived"}:
            raise AppError(422, "validation", "Unknown discussion view")
        scope = self._scope(c, context_type, context_id)
        scope_clause, args = self._discussion_scope(scope)
        clauses = [scope_clause]
        if roadmap_id is not None:
            roadmap_clause, roadmap_args = self._roadmap_scope(roadmap_id)
            clauses.append(roadmap_clause)
            args.extend(roadmap_args)
        if pinned is not None:
            clauses.append("d.pinned_at IS NOT NULL" if pinned else "d.pinned_at IS NULL")
        if view in {"awaiting", "awaiting_you"}:
            return {"items": [], "total": 0, "limit": limit, "offset": offset}
        clauses.append("d.archived=?")
        args.append(int(view == "archived"))
        if view == "for_you":
            clauses.append(
                "EXISTS(SELECT 1 FROM discussion_messages m "
                "JOIN events e ON e.entity_id=m.id AND e.kind IN('discussion.create','discussion.message') "
                "LEFT JOIN discussion_messages parent ON parent.id=m.reply_to_message_id "
                "WHERE m.discussion_id=d.id AND m.author_id<>? AND (parent.author_id=? OR "
                "EXISTS(SELECT 1 FROM json_each(e.after_json,'$.notifiedActorIds') WHERE value=?)))"
            )
            args.extend([actor["id"]] * 3)
        if view == "waiting":
            clauses.append(WAITING)
        if repo:
            clauses.append("EXISTS(SELECT 1 FROM discussion_repos dr WHERE dr.discussion_id=d.id AND dr.repo=?)")
            args.append(text(repo, "repo", required=True, limit=500))
        match = search.prefix_match(text(q, "q", limit=2000))
        if match:
            clauses.append("d.id IN(SELECT owner_id FROM search_index WHERE search_index MATCH ? AND type IN('discussion','discussion_message'))")
            args.append(match)
        clause = " AND ".join(clauses)
        total = c.execute("SELECT count(*) FROM discussions d WHERE " + clause, args).fetchone()[0]
        rows = c.execute("SELECT d.id FROM discussions d WHERE " + clause + " ORDER BY " + LISTED + " LIMIT ? OFFSET ?", [*args, limit, offset]).fetchall()
        return {"items": [self.summary(c, r["id"]) for r in rows], "total": total, "limit": limit, "offset": offset}

    def _emit(self, c: sqlite3.Connection, actor: dict, kind: str, identity: str,
              before: Any, after: Any, *, discussion_id: str | None = None,
              message_id: str | None = None, role_id: str | None = None,
              also: Iterable[tuple[str, str]] = ()) -> None:
        recorded = event(c, actor, kind, identity, before, after)
        change = c.execute("INSERT INTO discussion_changes(event_id,kind,discussion_id,message_id,role_id,created_at) VALUES(?,?,?,?,?,?)", (recorded["id"], kind, discussion_id, message_id, role_id, recorded["createdAt"]))
        scopes: set[tuple[str, str]] = set(also)
        if discussion_id:
            scopes.update((ctx["type"], ctx["id"]) for ctx in self._contexts(c, discussion_id))
        if role_id:
            role = self._get(c, "discussion_roles", role_id)
            scopes.add((role["context_type"], role["context_id"]))
            # A work-context feed also sees changes to a role that has spoken in a linked discussion.
            related = c.execute("SELECT DISTINCT discussion_id FROM discussion_messages WHERE on_behalf_of_role_id=?",
                                (role_id,)).fetchall()
            for row in related:
                scopes.update((ctx["type"], ctx["id"]) for ctx in self._contexts(c, row[0]))
        c.executemany("INSERT INTO discussion_change_contexts(seq,context_type,context_id) VALUES(?,?,?)",
                      [(change.lastrowid, *scope) for scope in sorted(scopes)])

    @staticmethod
    def _cursor(c: sqlite3.Connection, scope: tuple[str, str] | None, seq: int) -> str:
        payload = {"dataId": setting(c, "dataId"), "scope": list(scope) if scope else None, "seq": seq}
        return base64.urlsafe_b64encode(json.dumps(payload, separators=(",", ":")).encode()).decode().rstrip("=")

    @staticmethod
    def _decode_cursor(c: sqlite3.Connection, value: str | None,
                       scope: tuple[str, str] | None) -> int:
        if value is None:
            return 0
        try:
            if len(value) > 2000 or not re.fullmatch(r"[A-Za-z0-9_-]+", value):
                raise ValueError()
            decoded = json.loads(base64.urlsafe_b64decode(value + "=" * (-len(value) % 4)))
            seq = decoded["seq"]
            maximum = c.execute("SELECT COALESCE(max(seq),0) FROM discussion_changes").fetchone()[0]
            if (set(decoded) != {"dataId", "scope", "seq"} or type(seq) is not int or seq < 0 or seq > maximum or
                    decoded["dataId"] != setting(c, "dataId") or decoded["scope"] != (list(scope) if scope else None)):
                raise ValueError()
            return seq
        except (ValueError, TypeError, KeyError, binascii.Error, UnicodeDecodeError):
            raise AppError(409, "cursor_reset", "The dataset or feed scope changed; resume from a fresh snapshot") from None

    def changes(self, c: sqlite3.Connection, *, cursor: str | None = None,
                context_type: str | None = None, context_id: str | None = None,
                limit: int = 50) -> dict:
        scope = self._scope(c, context_type, context_id)
        seq = self._decode_cursor(c, cursor, scope)
        clause = "ch.seq>?"
        args: list[Any] = [seq]
        if scope:
            clause += " AND EXISTS(SELECT 1 FROM discussion_change_contexts cc WHERE cc.seq=ch.seq AND cc.context_type=? AND cc.context_id=?)"
            args.extend(scope)
        rows = c.execute("SELECT ch.*,e.actor_id,e.actor_label,e.actor_kind FROM discussion_changes ch JOIN events e ON e.id=ch.event_id WHERE " + clause + " ORDER BY ch.seq LIMIT ?", [*args, limit + 1]).fetchall()
        has_more = len(rows) > limit
        rows = rows[:limit]
        through = rows[-1]["seq"] if has_more else c.execute("SELECT COALESCE(max(seq),0) FROM discussion_changes").fetchone()[0]
        return {"items": [{"seq": r["seq"], "kind": r["kind"], "discussionId": r["discussion_id"], "messageId": r["message_id"], "roleId": r["role_id"],
                           "actorId": r["actor_id"], "actorLabel": r["actor_label"], "actorKind": r["actor_kind"], "createdAt": r["created_at"]} for r in rows],
                "cursor": self._cursor(c, scope, through), "hasMore": has_more}

    def resume(self, c: sqlite3.Connection, actor: dict, *, context_type: str | None = None,
               context_id: str | None = None, limit: int = 50, offset: int = 0) -> dict:
        scope = self._scope(c, context_type, context_id)
        clause, args = self._discussion_scope(scope)
        discussion_count = c.execute("SELECT count(*) FROM discussions d WHERE " + clause, args).fetchone()[0]
        discussions = c.execute("SELECT d.id FROM discussions d WHERE " + clause + " ORDER BY " + LISTED + " LIMIT ? OFFSET ?", [*args, limit, offset]).fetchall()
        roles = self.roles(c, context_type, context_id, limit, offset)
        seq = c.execute("SELECT COALESCE(max(seq),0) FROM discussion_changes").fetchone()[0]
        counts = {"roles": roles["total"], "discussions": discussion_count, "requests": 0}
        return {"roles": roles["items"],
                "discussions": [self.summary(c, r["id"]) for r in discussions],
                "requests": [],
                "cursor": self._cursor(c, scope, seq), "counts": counts, "limit": limit, "offset": offset,
                "hasMore": any(count > offset + limit for count in counts.values())}
