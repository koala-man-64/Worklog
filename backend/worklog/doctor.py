"""Read-only checks of what the schema does not enforce: `worklog doctor` (consolidation step 4.4, B-09).

Startup and restore check SQLite's integrity, foreign keys and the exact schema. Some references the
schema cannot state: a supporting record names its owner by type and id; tags, person links and
applied proposals name records of many kinds; a step names its parent;
and search_keys names the search_index row of each record, with nothing in the schema tying them
(from the review of #96).

The doctor reads a copy of the database, made as a backup is made, so it can run while Worklog does
and changes nothing. It reports each check with how many problems it found and the first EXAMPLES:

- integrity: SQLite's integrity_check and foreign_key_check;
- references: a record that names a type its table never takes, or a record that is gone;
- dependencies: typed dependency endpoints, agent waits with their work context, and cycles in shared prerequisites;
- steps: a step whose parent is gone or on another roadmap;
- trackedChats: one chat tracked twice on the same record;
- searchIndex: FTS5's own integrity check;
- searchKeys: a key with no row, a key and its row that disagree, a row with no key, a key of a type
  the index never holds, and a key for a record that is gone.
"""

from __future__ import annotations

import sqlite3
import tempfile
from contextlib import closing
from pathlib import Path
from typing import Any

from . import search
from .migrations import SCHEMA_VERSION
from .recovery import _readonly, copy_database

EXAMPLES = 5
# The table of each kind of record that other records name by type and id.
TABLES = {"item": "work_items", "roadmap": "roadmaps", "step": "steps", "repository": "repositories",
          "agent": "communication_agents", "deliverable": "deliverables",
          "person": "people", "resource": "resources", "proposal": "proposals", "ticket": "tickets",
          "question": "roadmap_questions", "decision": "roadmap_decisions"}
# What names a record by type and id, with the types each takes: those its CHECK allows (since v23,
# notes and attachments have one too) but for the RETIRED ones, which test_doctor.py keeps equal.
REFERENCES = [
    ("notes", "owner_type", "owner_id", ("item", "roadmap", "step")),
    ("attachments", "owner_type", "owner_id", ("item", "roadmap", "step", "proposal", "repository", "resource")),
    ("web_links", "owner_type", "owner_id", ("item", "roadmap")),
    ("agent_chats", "owner_type", "owner_id", ("item", "roadmap")),
    ("github_refs", "owner_type", "owner_id", ("item", "roadmap")),
    ("proposal_targets", "target_type", "target_id", ("item", "roadmap")),
    ("dependencies", "dependent_type", "dependent_id", ("repository", "step", "item", "ticket", "agent")),
    ("dependencies", "prerequisite_type", "prerequisite_id", ("repository", "step", "item", "ticket", "agent")),
    ("dependencies", "context_type", "context_id", ("repository", "step", "item", "ticket")),
    ("step_gates", "target_type", "target_id", ("step", "deliverable", "ticket", "question")),
    ("person_links", "target_type", "target_id", ("item", "roadmap", "repository")),
    ("discussion_contexts", "context_type", "context_id",
     ("item", "roadmap", "step", "repository", "ticket", "person", "resource", "question", "decision")),
    ("discussion_roles", "context_type", "context_id", ("item", "roadmap", "step")),
]
# Kinds a table's CHECK still allows that Worklog no longer takes (decision R6 in docs/ROADMAPS-RETHINK.md):
# v28 removed every release tag with the releases. Discussion reads leave out one written since, and the
# doctor reports it as a type its table never takes.
RETIRED = {"discussion_contexts": ("release",)}
# The table of each kind of record the search index holds (search.SearchType).
SEARCHED = {"item": "work_items", "step": "steps", "roadmap": "roadmaps", "note": "notes", "attachment": "attachments",
            "link": "web_links", "chat": "agent_chats", "github": "github_refs", "question": "roadmap_questions",
            "decision": "roadmap_decisions", "person": "people", "ticket": "tickets", "ticket_comment": "ticket_comments",
            "discussion": "discussions", "discussion_message": "discussion_messages", "resource": "resources"}


def doctor_database(db_path: Path | str) -> dict[str, Any]:
    """Check a copy of the database at db_path, as the module says; change nothing."""
    source = Path(db_path)
    if not source.is_file():
        raise ValueError("Database file does not exist")
    with tempfile.TemporaryDirectory(prefix="worklog-doctor-") as directory:
        copy = Path(directory) / "copy.sqlite3"
        # The backup API reads one consistent snapshot, as a backup does, in steps so writers are not
        # locked out meanwhile. Unlike a backup, nothing validates the copy: the doctor reports what a
        # validation would refuse.
        with closing(_readonly(source)) as src, closing(sqlite3.connect(copy)) as dest:
            copy_database(src, dest)
        with closing(sqlite3.connect(copy, isolation_level=None)) as conn:
            version = conn.execute("PRAGMA user_version").fetchone()[0]
            if version != SCHEMA_VERSION:
                raise ValueError(f"The database is at schema version {version}: start Worklog once to upgrade it "
                                 f"to version {SCHEMA_VERSION}, then check it")
            checks = {"integrity": _integrity(conn), "references": _references(conn), "dependencies": _dependencies(conn),
                      "stepGates": _step_gates(conn), "steps": _steps(conn),
                      "trackedChats": _tracked_chats(conn), "searchIndex": _search_index(conn),
                      "searchKeys": _search_keys(conn), "leases": _leases(conn), "waves": _waves(conn)}
    return {"ok": not any(check["problems"] for check in checks.values()), "checks": checks}


class _Found:
    """A check's problems: how many, and the first EXAMPLES of them."""

    def __init__(self) -> None:
        self.count = 0
        self.examples: list[Any] = []

    def add(self, example: Any, count: int = 1) -> None:
        self.count += count
        if len(self.examples) < EXAMPLES:
            self.examples.append(example)

    def report(self) -> dict[str, Any]:
        return {"problems": self.count, "examples": self.examples}


def _integrity(conn: sqlite3.Connection) -> dict[str, Any]:
    found = _Found()
    messages = [row[0] for row in conn.execute("PRAGMA integrity_check")]
    if messages != ["ok"]:
        for message in messages:
            found.add(message)
    for table, rowid, parent, _ in conn.execute("PRAGMA foreign_key_check"):
        found.add({"table": table, "rowid": rowid, "references": parent})
    return found.report()


def _references(conn: sqlite3.Connection) -> dict[str, Any]:
    found = _Found()
    for table, kind_column, id_column, kinds in REFERENCES:
        marks = ",".join("?" for _ in kinds)
        for kind, count in conn.execute(
                f"SELECT {kind_column},count(*) FROM {table} WHERE {kind_column} IS NOT NULL "
                f"AND {kind_column} NOT IN ({marks}) GROUP BY {kind_column} ORDER BY {kind_column}", kinds):
            found.add({"table": table, "type": kind, "rows": count, "problem": "a type this table never takes"}, count)
        for kind in kinds:
            for (identity,) in conn.execute(
                    f"SELECT {id_column} FROM {table} r WHERE r.{kind_column}=? AND r.{id_column} IS NOT NULL "
                    f"AND NOT EXISTS (SELECT 1 FROM {TABLES[kind]} o WHERE o.id=r.{id_column}) ORDER BY {id_column}",
                    (kind,)):
                found.add({"table": table, "type": kind, "id": identity, "problem": "the record it names is gone"})
    return found.report()


def _steps(conn: sqlite3.Connection) -> dict[str, Any]:
    found = _Found()
    for step, parent in conn.execute(
            "SELECT s.id,s.parent_id FROM steps s LEFT JOIN steps p ON p.id=s.parent_id "
            "WHERE s.parent_id IS NOT NULL AND (p.id IS NULL OR p.roadmap_id<>s.roadmap_id) ORDER BY s.id"):
        found.add({"step": step, "parent": parent, "problem": "its parent is gone or on another roadmap"})
    return found.report()


def _step_gates(conn: sqlite3.Connection) -> dict[str, Any]:
    """Check step-gate invariants and acyclicity of the combined step-tree + step-gate graph."""
    found = _Found()
    for gate_id, step_id, target_type, target_id in conn.execute(
            "SELECT id,step_id,target_type,target_id FROM step_gates "
            "WHERE (target_type IS NULL)<>(target_id IS NULL) "
            "OR (target_type='step' AND target_id=step_id) ORDER BY id"):
        found.add({"gateId": gate_id, "stepId": step_id, "targetType": target_type, "targetId": target_id,
                   "problem": "invalid step gate target"})
    for gate_id, step_id, status in conn.execute(
            "SELECT id,step_id,status FROM step_gates "
            "WHERE target_type IS NOT NULL AND status NOT IN ('open','waived') ORDER BY id"):
        found.add({"gateId": gate_id, "stepId": step_id, "status": status,
                   "problem": "linked gate stores manual status"})
    # Combined completion-blocking graph: parent -> child (non-retired) and step -> target_step (active, unwaived).
    edges: dict[str, list[tuple[str, str | None]]] = {}
    for step_id, parent_id in conn.execute(
            "SELECT id,parent_id FROM steps WHERE retired=0 AND parent_id IS NOT NULL ORDER BY parent_id,id"):
        edges.setdefault(parent_id, []).append((step_id, None))
    for gate_id, step_id, target_id in conn.execute(
            "SELECT id,step_id,target_id FROM step_gates "
            "WHERE archived=0 AND status<>'waived' AND target_type='step' AND target_id IS NOT NULL "
            "ORDER BY step_id,target_id,id"):
        edges.setdefault(step_id, []).append((target_id, gate_id))
    state: dict[str, int] = {}
    nodes = set(edges)
    nodes.update(target for neighbors in edges.values() for target, _ in neighbors)
    for node in sorted(nodes):
        if state.get(node, 0) != 0:
            continue
        stack: list[tuple[str, int]] = [(node, 0)]
        state[node] = 1
        while stack:
            current, index = stack[-1]
            neighbors = edges.get(current, ())
            if index < len(neighbors):
                stack[-1] = (current, index + 1)
                target, gate_id = neighbors[index]
                if state.get(target, 0) == 1:
                    found.add({"gateId": gate_id, "stepId": current, "targetStepId": target,
                               "problem": "step gate completion cycle"})
                elif state.get(target, 0) == 0:
                    state[target] = 1
                    stack.append((target, 0))
            else:
                state[current] = 2
                stack.pop()
    return found.report()


def _dependencies(conn: sqlite3.Connection) -> dict[str, Any]:
    """Check dependency-specific rules and the active shared-edge graph.

    Polymorphic references are checked by _references. This check covers the context relationship,
    the reporter's typed identity, and the acyclicity rule used when a shared edge is added. Agent
    waits and human-confirmed edges do not participate in that graph.
    """
    found = _Found()
    for identity, dependent_type, context_type, context_id in conn.execute(
            "SELECT id,dependent_type,context_type,context_id FROM dependencies "
            "WHERE (context_type IS NULL)<>(context_id IS NULL) "
            "OR (dependent_type='agent')<>(context_type IS NOT NULL) ORDER BY id"):
        found.add({"dependencyId": identity, "dependentType": dependent_type,
                   "contextType": context_type, "contextId": context_id,
                   "problem": "agent wait and work context do not agree"})
    for identity, agent_id in conn.execute(
            "SELECT d.id,d.reported_by_agent_id FROM dependencies d "
            "WHERE d.reported_by_agent_id IS NOT NULL AND NOT EXISTS "
            "(SELECT 1 FROM communication_agents a WHERE a.id=d.reported_by_agent_id) ORDER BY d.id"):
        found.add({"dependencyId": identity, "agentId": agent_id, "problem": "reporting agent is gone"})

    # The edge direction is dependent -> prerequisite. Only active, unconfirmed shared edges count;
    # an agent wait is a request for action, not a prerequisite in the shared work DAG.
    Key = tuple[str, str]
    edges: dict[Key, list[tuple[Key, str]]] = {}
    for identity, dependent_type, dependent_id, prerequisite_type, prerequisite_id in conn.execute(
            "SELECT id,dependent_type,dependent_id,prerequisite_type,prerequisite_id FROM dependencies "
            "WHERE archived=0 AND confirmed_at IS NULL AND dependent_type<>'agent' "
            "ORDER BY dependent_type,dependent_id,prerequisite_type,prerequisite_id,id"):
        dependent, prerequisite = (dependent_type, dependent_id), (prerequisite_type, prerequisite_id)
        edges.setdefault(dependent, []).append((prerequisite, identity))
    state: dict[Key, int] = {}
    nodes = set(edges)
    nodes.update(prerequisite for neighbors in edges.values() for prerequisite, _ in neighbors)
    for node in sorted(nodes):
        if state.get(node, 0) != 0:
            continue
        stack: list[tuple[Key, int]] = [(node, 0)]
        state[node] = 1
        while stack:
            current, index = stack[-1]
            neighbors = edges.get(current, ())
            if index < len(neighbors):
                stack[-1] = (current, index + 1)
                target, identity = neighbors[index]
                if state.get(target, 0) == 1:
                    found.add({"dependencyId": identity, "dependentType": current[0], "dependentId": current[1],
                               "prerequisiteType": target[0], "prerequisiteId": target[1],
                               "problem": "shared dependency cycle"})
                elif state.get(target, 0) == 0:
                    state[target] = 1
                    stack.append((target, 0))
            else:
                state[current] = 2
                stack.pop()
    return found.report()


def _tracked_chats(conn: sqlite3.Connection) -> dict[str, Any]:
    found = _Found()
    for kind, owner, chat, times in conn.execute(
            "SELECT owner_type,owner_id,chat_id,count(*) FROM agent_chats GROUP BY owner_type,owner_id,chat_id "
            "HAVING count(*)>1 ORDER BY owner_type,owner_id,chat_id"):
        found.add({"ownerType": kind, "ownerId": owner, "chatId": chat, "times": times})
    return found.report()


def _search_index(conn: sqlite3.Connection) -> dict[str, Any]:
    found = _Found()
    # FTS5's check needs a writable connection: the copy's.
    if problem := search.integrity_problem(conn):
        found.add(problem)
    return found.report()


def _search_keys(conn: sqlite3.Connection) -> dict[str, Any]:
    found = _Found()
    for (entity,) in conn.execute("SELECT k.entity_id FROM search_keys k LEFT JOIN search_index s ON s.rowid=k.doc "
                                  "WHERE s.rowid IS NULL ORDER BY k.entity_id"):
        found.add({"entityId": entity, "problem": "its row is gone"})
    for (entity,) in conn.execute("SELECT k.entity_id FROM search_keys k JOIN search_index s ON s.rowid=k.doc "
                                  "WHERE s.entity_id IS NOT k.entity_id OR s.type IS NOT k.type "
                                  "OR s.owner_id IS NOT k.owner_id ORDER BY k.entity_id"):
        found.add({"entityId": entity, "problem": "its row names another record, type or owner"})
    for doc, entity in conn.execute("SELECT s.rowid,s.entity_id FROM search_index s LEFT JOIN search_keys k "
                                    "ON k.doc=s.rowid WHERE k.doc IS NULL ORDER BY s.rowid"):
        found.add({"row": doc, "entityId": entity, "problem": "a row with no key"})
    marks = ",".join("?" for _ in SEARCHED)
    for entity, kind in conn.execute(f"SELECT entity_id,type FROM search_keys WHERE type NOT IN ({marks}) "
                                     "ORDER BY entity_id", tuple(SEARCHED)):
        found.add({"entityId": entity, "type": kind, "problem": "a type the index never holds"})
    for kind, table in SEARCHED.items():
        for (entity,) in conn.execute(f"SELECT k.entity_id FROM search_keys k WHERE k.type=? AND NOT EXISTS "
                                      f"(SELECT 1 FROM {table} o WHERE o.id=k.entity_id) ORDER BY k.entity_id", (kind,)):
            found.add({"entityId": entity, "type": kind, "problem": "its record is gone"})
    return found.report()


def _leases(conn: sqlite3.Connection) -> dict[str, Any]:
    found = _Found()
    # Active/offered leases exceeding the repository's configured slot cap (default 2).
    for repo_id, count, limit in conn.execute(
            "SELECT l.repository_id,count(*) AS held,COALESCE(p.max_active_leases,2) AS cap "
            "FROM repository_leases l LEFT JOIN repository_slot_policies p ON p.repository_id=l.repository_id "
            "WHERE l.state IN('offered','active') GROUP BY l.repository_id HAVING held>cap ORDER BY l.repository_id"):
        found.add({"repositoryId": repo_id, "held": count, "limit": limit,
                   "problem": "more active leases than the repository slot cap allows"})
    # Exclusive lease held alongside another active/offered lease on the same repository.
    for repo_id, count in conn.execute(
            "SELECT repository_id,count(*) AS held FROM repository_leases WHERE state IN('offered','active') "
            "GROUP BY repository_id HAVING held>1 AND SUM(mode='exclusive')>0 ORDER BY repository_id"):
        found.add({"repositoryId": repo_id, "held": count,
                   "problem": "exclusive lease held alongside another active lease"})
    # Dispatch queue entries whose repository does not match their lease's repository.
    for dispatch_id, repo_id, lease_repo in conn.execute(
            "SELECT dq.id,dq.repository_id,l.repository_id FROM dispatch_queue dq "
            "JOIN repository_leases l ON l.id=dq.lease_id WHERE dq.repository_id<>l.repository_id ORDER BY dq.id"):
        found.add({"dispatchId": dispatch_id, "repositoryId": repo_id, "leaseRepositoryId": lease_repo,
                   "problem": "dispatch queue repository disagrees with its lease"})
    # Step-targeted dispatches with a tracked chat must link that chat to the step.
    for dispatch_id, step_id, chat_rec_id in conn.execute(
            "SELECT dq.id,dq.step_id,dq.chat_record_id FROM dispatch_queue dq "
            "WHERE dq.step_id IS NOT NULL AND dq.chat_record_id IS NOT NULL "
            "AND NOT EXISTS(SELECT 1 FROM chat_steps cs WHERE cs.chat_id=dq.chat_record_id AND cs.step_id=dq.step_id) "
            "ORDER BY dq.id"):
        found.add({"dispatchId": dispatch_id, "stepId": step_id, "chatRecordId": chat_rec_id,
                   "problem": "step dispatch chat is not linked to its step in chat_steps"})
    # Active/offered leases bound to a revoked credential.
    for lease_id, cred_id in conn.execute(
            "SELECT l.id,l.credential_id FROM repository_leases l JOIN credentials cr ON cr.id=l.credential_id "
            "WHERE l.state IN('offered','active') AND cr.revoked=1 ORDER BY l.id"):
        found.add({"leaseId": lease_id, "credentialId": cred_id,
                   "problem": "active lease belongs to a revoked credential"})
    # Active/offered/queued leases on an archived or merged repository.
    for lease_id, repo_id in conn.execute(
            "SELECT l.id,l.repository_id FROM repository_leases l JOIN repositories r ON r.id=l.repository_id "
            "WHERE l.state IN('queued','offered','active') AND (r.archived=1 OR r.merged_into IS NOT NULL) ORDER BY l.id"):
        found.add({"leaseId": lease_id, "repositoryId": repo_id,
                   "problem": "open lease belongs to an archived or merged repository"})
    return found.report()


def _waves(conn: sqlite3.Connection) -> dict[str, Any]:
    found = _Found()
    # A wave step must belong to the same roadmap as its wave.
    for wave_id, step_id in conn.execute(
            "SELECT ws.wave_id,ws.step_id FROM wave_steps ws JOIN waves w ON w.id=ws.wave_id "
            "JOIN steps s ON s.id=ws.step_id WHERE s.roadmap_id<>w.roadmap_id ORDER BY ws.wave_id,ws.step_id"):
        found.add({"waveId": wave_id, "stepId": step_id, "problem": "wave step belongs to another roadmap"})
    # A step may belong to at most one active or planning non-archived wave at a time.
    for step_id, count in conn.execute(
            "SELECT ws.step_id,count(*) FROM wave_steps ws JOIN waves w ON w.id=ws.wave_id "
            "WHERE w.archived=0 AND w.status IN('planning','active') GROUP BY ws.step_id HAVING count(*)>1 ORDER BY ws.step_id"):
        found.add({"stepId": step_id, "waves": count, "problem": "step belongs to multiple active or planning waves"})
    # Repository dependency graph must be acyclic.
    edges: dict[str, list[str]] = {}
    for upstream, downstream in conn.execute("SELECT upstream_id,downstream_id FROM repository_dependencies ORDER BY upstream_id,downstream_id"):
        edges.setdefault(upstream, []).append(downstream)
    state: dict[str, int] = {}
    for node in sorted(edges):
        if state.get(node, 0) != 0:
            continue
        stack: list[tuple[str, int]] = [(node, 0)]
        state[node] = 1
        while stack:
            cur, idx = stack[-1]
            neighbors = edges.get(cur, ())
            if idx < len(neighbors):
                stack[-1] = (cur, idx + 1)
                nxt = neighbors[idx]
                if state.get(nxt, 0) == 1:
                    found.add({"upstreamId": cur, "downstreamId": nxt, "problem": "repository dependency cycle"})
                elif state.get(nxt, 0) == 0:
                    state[nxt] = 1
                    stack.append((nxt, 0))
            else:
                state[cur] = 2
                stack.pop()
    return found.report()
