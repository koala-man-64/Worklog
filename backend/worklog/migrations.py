"""Shared, transaction-owned upgrades for startup and offline restoration.

Each step keeps the DDL its version shipped with, and that DDL never changes: an older database
holds what those statements made, and each later step builds on it. A new database starts from
schema.BASELINE instead, the current shape, so a schema change is a new step here and the same
change there.
"""

from __future__ import annotations

import json
import re
import sqlite3

from .common import now, setting, today, uid
from .schema import APPROVALS_SCHEMA, RISK_SCHEMA

SCHEMA_VERSION = 57
# Older versions that startup and offline restore upgrade in one transaction.
UPGRADABLE_VERSIONS = frozenset({1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23,
                                 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47,
                                 48, 49, 50, 51, 52, 53, 54, 55, 56})

# v55: a repository's reference sections as v55 shipped them.
REPOSITORY_SECTIONS_V55_SCHEMA = """
CREATE TABLE repository_sections(repository_id TEXT NOT NULL REFERENCES repositories(id),section TEXT NOT NULL CHECK(section IN('contents','delivery','guardrails','gotchas')),body TEXT NOT NULL CHECK(length(trim(body))>0),verified_at TEXT NOT NULL,PRIMARY KEY(repository_id,section));
"""

# v57: add upstream and downstream dependency reference sections, preserving existing rows and rowids.
REPOSITORY_SECTIONS_DEPENDENCIES_SCHEMA = """
ALTER TABLE repository_sections RENAME TO repository_sections_v56;
CREATE TABLE repository_sections(repository_id TEXT NOT NULL REFERENCES repositories(id),section TEXT NOT NULL CHECK(section IN('contents','upstream','downstream','delivery','guardrails','gotchas')),body TEXT NOT NULL CHECK(length(trim(body))>0),verified_at TEXT NOT NULL,PRIMARY KEY(repository_id,section));
INSERT INTO repository_sections(rowid,repository_id,section,body,verified_at)
    SELECT rowid,repository_id,section,body,verified_at FROM repository_sections_v56 ORDER BY rowid;
DROP TABLE repository_sections_v56;
"""

# v46: the Azure Boards state last read for a linked work item. The table starts empty.
BOARDS_STATES_SCHEMA = """
CREATE TABLE boards_states(item_id TEXT PRIMARY KEY REFERENCES work_items(id),boards_id INTEGER NOT NULL CHECK(boards_id>0),state TEXT NOT NULL CHECK(length(trim(state))>0),work_item_type TEXT NOT NULL DEFAULT '',closed INTEGER NOT NULL CHECK(closed IN(0,1)),changed_at TEXT NOT NULL DEFAULT '',fetched_at TEXT NOT NULL);
"""

# v45: expand the file owner constraint, keeping existing attachment rows and bytes.
RESOURCE_ATTACHMENTS_SCHEMA = """
ALTER TABLE attachments RENAME TO attachments_v44;
CREATE TABLE attachments(id TEXT PRIMARY KEY,owner_type TEXT NOT NULL CHECK(owner_type IN('item','roadmap','step','proposal','repository','resource')),owner_id TEXT NOT NULL,name TEXT NOT NULL,mime TEXT NOT NULL,size INTEGER NOT NULL,sha256 TEXT NOT NULL,content BLOB NOT NULL,archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),revision INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL);
INSERT INTO attachments(rowid,id,owner_type,owner_id,name,mime,size,sha256,content,archived,revision,created_at)
    SELECT rowid,id,owner_type,owner_id,name,mime,size,sha256,content,archived,revision,created_at FROM attachments_v44 ORDER BY rowid;
DROP TABLE attachments_v44;
CREATE INDEX files_owner ON attachments(owner_type,owner_id,archived);
"""

# v43: roadmap and step note pinning, categories (kind), and tags.
NOTES_METADATA_SCHEMA = """
ALTER TABLE notes ADD COLUMN pinned_at TEXT;
ALTER TABLE notes ADD COLUMN kind TEXT NOT NULL DEFAULT 'general' CHECK(kind IN('general','context','meeting','handoff','risk','reference'));
CREATE TABLE note_tags(note_id TEXT NOT NULL REFERENCES notes(id),tag TEXT NOT NULL,PRIMARY KEY(note_id,tag));
CREATE INDEX note_tags_tag ON note_tags(tag,note_id);
"""

STEP_BLOCKERS_SCHEMA = """
CREATE TABLE step_blockers(
    id TEXT PRIMARY KEY,
    step_id TEXT NOT NULL REFERENCES steps(id),
    title TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '',
    owner_kind TEXT CHECK(owner_kind IN('person','agent')),
    owner_id TEXT,
    owner_label TEXT,
    reporter_kind TEXT NOT NULL CHECK(reporter_kind IN('human','agent')),
    reporter_id TEXT NOT NULL,
    reporter_label TEXT NOT NULL,
    resolved_at TEXT,
    resolution_note TEXT,
    revision INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    CHECK((owner_kind IS NULL)=(owner_id IS NULL) AND (owner_id IS NULL)=(owner_label IS NULL)),
    CHECK((resolved_at IS NULL)=(resolution_note IS NULL))
);
CREATE INDEX step_blockers_step_state ON step_blockers(step_id,resolved_at);
"""

# v44: named roadmap todo lists and ordered, independently revisioned items.
ROADMAP_TODOS_SCHEMA = """
CREATE TABLE roadmap_todo_lists(id TEXT PRIMARY KEY,roadmap_id TEXT NOT NULL REFERENCES roadmaps(id),title TEXT NOT NULL CHECK(length(trim(title))>0),position INTEGER NOT NULL CHECK(position>=0),archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),created_at TEXT NOT NULL,updated_at TEXT NOT NULL,UNIQUE(roadmap_id,position));
CREATE INDEX roadmap_todo_lists_roadmap ON roadmap_todo_lists(roadmap_id,archived,position,id);
CREATE TABLE roadmap_todo_items(id TEXT PRIMARY KEY,todo_list_id TEXT NOT NULL REFERENCES roadmap_todo_lists(id),text TEXT NOT NULL CHECK(length(trim(text))>0),position INTEGER NOT NULL CHECK(position>=0),archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),completed INTEGER NOT NULL DEFAULT 0 CHECK(completed IN(0,1)),revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),created_at TEXT NOT NULL,updated_at TEXT NOT NULL,UNIQUE(todo_list_id,position));
"""

# v36's delivery tables start empty. Keep this DDL here, separate from schema.BASELINE, so a
# future baseline change cannot rewrite the historical v36 upgrade.
PUSH_DELIVERY_SCHEMA = """
CREATE TABLE push_enrollments(id TEXT PRIMARY KEY,credential_id TEXT NOT NULL REFERENCES communication_credentials(credential_id),provider TEXT NOT NULL CHECK(provider IN('codex','claude')),chat_id TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,disabled_at TEXT,UNIQUE(credential_id,provider,chat_id));
CREATE INDEX push_enrollments_credential ON push_enrollments(credential_id,disabled_at);
CREATE TABLE push_subscriptions(id TEXT PRIMARY KEY,enrollment_id TEXT NOT NULL REFERENCES push_enrollments(id),subject_type TEXT NOT NULL CHECK(subject_type IN('ticket','item','run')),subject_id TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN(0,1)),created_at TEXT NOT NULL,updated_at TEXT NOT NULL,UNIQUE(enrollment_id,subject_type,subject_id));
CREATE INDEX push_subscriptions_subject ON push_subscriptions(subject_type,subject_id,enabled,enrollment_id);
CREATE INDEX push_subscriptions_enrollment ON push_subscriptions(enrollment_id,enabled,subject_type,subject_id);
CREATE TABLE push_deliveries(seq INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT NOT NULL UNIQUE,enrollment_id TEXT NOT NULL REFERENCES push_enrollments(id),source_event_id TEXT NOT NULL REFERENCES events(id),kind TEXT NOT NULL CHECK(kind IN('discussion.ask','discussion.reply','ticket.status','item.status','run.end','run.update')),subject_type TEXT NOT NULL CHECK(subject_type IN('discussion','ticket','item','run')),subject_id TEXT NOT NULL,discussion_id TEXT REFERENCES discussions(id),message_id TEXT REFERENCES discussion_messages(id),state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN('pending','claimed','submitted','queued','unavailable','uncertain','cancelled')),attempt_id TEXT,claim_expires_at TEXT,attempt_count INTEGER NOT NULL DEFAULT 0 CHECK(attempt_count>=0),created_at TEXT NOT NULL,updated_at TEXT NOT NULL,outcome_at TEXT,resume_warning INTEGER NOT NULL DEFAULT 0 CHECK(resume_warning IN(0,1) AND (resume_warning=0 OR state='queued')),UNIQUE(source_event_id,enrollment_id));
CREATE INDEX push_deliveries_enrollment_seq ON push_deliveries(enrollment_id,seq);
CREATE INDEX push_deliveries_pending ON push_deliveries(enrollment_id,seq) WHERE state IN('pending','unavailable');
"""

# v37: typed shared prerequisites and context-scoped agent waits. Polymorphic endpoints are
# checked by doctor; reported_by_agent_id is a real FK. Decisions are recorded on the edge.
DEPENDENCIES_SCHEMA = """
CREATE TABLE dependencies(id TEXT PRIMARY KEY,dependent_type TEXT NOT NULL CHECK(dependent_type IN('repository','step','item','ticket','agent')),dependent_id TEXT NOT NULL,prerequisite_type TEXT NOT NULL CHECK(prerequisite_type IN('repository','step','item','ticket','agent')),prerequisite_id TEXT NOT NULL,context_type TEXT CHECK(context_type IS NULL OR context_type IN('repository','step','item','ticket')),context_id TEXT,reported_by_agent_id TEXT REFERENCES communication_agents(id),condition TEXT NOT NULL DEFAULT '',confirmed_at TEXT,confirmed_by_id TEXT,confirmed_by_label TEXT,confirmation_note TEXT NOT NULL DEFAULT '',archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),created_at TEXT NOT NULL,updated_at TEXT NOT NULL,CHECK(dependent_type<>prerequisite_type OR dependent_id<>prerequisite_id),CHECK((context_type IS NULL)=(context_id IS NULL)),CHECK((dependent_type='agent')=(context_type IS NOT NULL)),CHECK((confirmed_at IS NULL AND confirmed_by_id IS NULL AND confirmed_by_label IS NULL) OR (confirmed_at IS NOT NULL AND confirmed_by_id IS NOT NULL AND confirmed_by_label IS NOT NULL)));
CREATE UNIQUE INDEX dependencies_shared_active ON dependencies(dependent_type,dependent_id,prerequisite_type,prerequisite_id) WHERE archived=0 AND context_type IS NULL;
CREATE UNIQUE INDEX dependencies_wait_pending ON dependencies(dependent_type,dependent_id,prerequisite_type,prerequisite_id,context_type,context_id,condition) WHERE archived=0 AND context_type IS NOT NULL AND confirmed_at IS NULL;
CREATE INDEX dependencies_dependent ON dependencies(dependent_type,dependent_id,archived,created_at,id);
CREATE INDEX dependencies_prerequisite ON dependencies(prerequisite_type,prerequisite_id,archived,created_at,id);
"""

# v38: caller-created worktrees and repository-wide physical checkout claims.
WORKTREE_CLAIMS_SCHEMA = """
ALTER TABLE repository_leases ADD COLUMN caller_worktree_path TEXT CHECK(caller_worktree_path IS NULL OR worktree_path='');
ALTER TABLE repository_leases ADD COLUMN worktree_claim_key TEXT;
CREATE UNIQUE INDEX repository_leases_active_claim_key ON repository_leases(worktree_claim_key) WHERE state IN('offered','active','expired_dirty') AND worktree_claim_key IS NOT NULL;
"""

# v39: roadmap deliverables, linked steps, and revision-scoped acceptance receipts.
DELIVERABLES_SCHEMA = """
CREATE TABLE deliverables(id TEXT PRIMARY KEY,roadmap_id TEXT NOT NULL REFERENCES roadmaps(id),title TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',definition TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'planned' CHECK(status IN('planned','ready_for_review','accepted')),archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE INDEX deliverables_roadmap ON deliverables(roadmap_id,archived,status,id);
CREATE TABLE deliverable_steps(deliverable_id TEXT NOT NULL REFERENCES deliverables(id),step_id TEXT NOT NULL REFERENCES steps(id),position INTEGER NOT NULL CHECK(position>=0),PRIMARY KEY(deliverable_id,step_id));
CREATE INDEX deliverable_steps_step ON deliverable_steps(step_id,deliverable_id);
CREATE TABLE deliverable_acceptances(deliverable_id TEXT NOT NULL REFERENCES deliverables(id),revision INTEGER NOT NULL CHECK(revision>=1),accepted_at TEXT NOT NULL,actor_id TEXT NOT NULL,actor_label TEXT NOT NULL,actor_kind TEXT NOT NULL CHECK(actor_kind IN('human','agent')),proposal_id TEXT REFERENCES proposals(id),note TEXT NOT NULL DEFAULT '',snapshot TEXT NOT NULL,PRIMARY KEY(deliverable_id,revision));
"""

# v40: pre-completion gates attached to roadmap steps.
STEP_GATES_SCHEMA = """
CREATE TABLE step_gates(id TEXT PRIMARY KEY,step_id TEXT NOT NULL REFERENCES steps(id),title TEXT NOT NULL,criteria TEXT NOT NULL DEFAULT '',kind TEXT NOT NULL DEFAULT 'manual' CHECK(kind IN('manual','approval','verification','prerequisite')),human_only INTEGER NOT NULL DEFAULT 0 CHECK(human_only IN(0,1)),target_type TEXT CHECK(target_type IS NULL OR target_type IN('step','deliverable','ticket','question')),target_id TEXT,status TEXT NOT NULL DEFAULT 'open' CHECK(status IN('open','passed','waived')),resolution_note TEXT NOT NULL DEFAULT '',resolved_at TEXT,resolved_by_id TEXT,resolved_by_label TEXT,resolved_by_kind TEXT CHECK(resolved_by_kind IS NULL OR resolved_by_kind IN('human','agent')),proposal_id TEXT REFERENCES proposals(id),position INTEGER NOT NULL DEFAULT 0 CHECK(position>=0),archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),created_at TEXT NOT NULL,updated_at TEXT NOT NULL,CHECK((target_type IS NULL)=(target_id IS NULL)),CHECK(target_type IS NULL OR status IN('open','waived')),CHECK(target_type IS NULL OR target_type<>'step' OR target_id<>step_id),CHECK((status='open' AND resolved_at IS NULL AND resolved_by_id IS NULL AND resolved_by_label IS NULL AND resolved_by_kind IS NULL AND proposal_id IS NULL) OR (status IN('passed','waived') AND resolved_at IS NOT NULL AND resolved_by_id IS NOT NULL AND resolved_by_label IS NOT NULL AND resolved_by_kind IS NOT NULL)));
CREATE INDEX step_gates_step ON step_gates(step_id,archived,position,created_at,id);
CREATE INDEX step_gates_target ON step_gates(target_type,target_id,archived) WHERE target_type IS NOT NULL;
CREATE UNIQUE INDEX step_gates_active_target ON step_gates(step_id,target_type,target_id) WHERE archived=0 AND target_type IS NOT NULL;
"""

# v1 grew in place before versions were counted: _upgrade_v1 adds whichever of these a v1 database
# lacks. People as v1 had them; v10 renames role to team, adds person details and lets links name
# repositories.
PEOPLE_SCHEMA = """
CREATE TABLE people(id TEXT PRIMARY KEY,name TEXT NOT NULL,role TEXT NOT NULL DEFAULT '',notes TEXT NOT NULL DEFAULT '',archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),revision INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE TABLE person_links(id TEXT PRIMARY KEY,person_id TEXT NOT NULL REFERENCES people(id),target_type TEXT NOT NULL CHECK(target_type IN('item','roadmap')),target_id TEXT NOT NULL,relationship TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,UNIQUE(person_id,target_type,target_id));
CREATE INDEX person_links_target ON person_links(target_type,target_id);
CREATE INDEX person_links_person ON person_links(person_id);
"""

# Columns that tell who is working: they sit exactly where ALTER TABLE ADD COLUMN places
# them, so a v1 database whose agent chats gain them and one that gains agent chats agree.
AGENT_CHAT_COLUMNS = ", provider TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '', repos TEXT NOT NULL DEFAULT '[]'"

LINKS_CHATS_GITHUB_SCHEMA = """
CREATE TABLE web_links(id TEXT PRIMARY KEY,owner_type TEXT NOT NULL CHECK(owner_type IN('item','roadmap')),owner_id TEXT NOT NULL,url TEXT NOT NULL,title TEXT NOT NULL DEFAULT '',description TEXT NOT NULL DEFAULT '',archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),revision INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE INDEX web_links_owner ON web_links(owner_type,owner_id,archived);
CREATE TABLE agent_chats(id TEXT PRIMARY KEY,owner_type TEXT NOT NULL CHECK(owner_type IN('item','roadmap')),owner_id TEXT NOT NULL,chat_id TEXT NOT NULL,title TEXT NOT NULL,created_date TEXT NOT NULL,archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),revision INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL,updated_at TEXT NOT NULL""" + AGENT_CHAT_COLUMNS + """);
CREATE INDEX agent_chats_owner ON agent_chats(owner_type,owner_id,archived);
CREATE TABLE github_refs(id TEXT PRIMARY KEY,owner_type TEXT NOT NULL CHECK(owner_type IN('item','roadmap')),owner_id TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN('commit','pr')),url TEXT NOT NULL,reference TEXT NOT NULL DEFAULT '',title TEXT NOT NULL DEFAULT '',description TEXT NOT NULL DEFAULT '',chat_id TEXT REFERENCES agent_chats(id),archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),revision INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE INDEX github_refs_owner ON github_refs(owner_type,owner_id,archived);
"""

# A roadmap's agent chats name the steps they work on.
CHAT_STEPS_SCHEMA = """
CREATE TABLE chat_steps(chat_id TEXT NOT NULL REFERENCES agent_chats(id),step_id TEXT NOT NULL REFERENCES steps(id),created_at TEXT NOT NULL,PRIMARY KEY(chat_id,step_id));
CREATE INDEX chat_steps_step ON chat_steps(step_id);
"""

# A roadmap's questions with their answers, and the decisions made along the way.
QUESTIONS_DECISIONS_SCHEMA = """
CREATE TABLE roadmap_questions(id TEXT PRIMARY KEY,roadmap_id TEXT NOT NULL REFERENCES roadmaps(id),title TEXT NOT NULL,details TEXT NOT NULL DEFAULT '',answer TEXT NOT NULL DEFAULT '',status TEXT NOT NULL DEFAULT 'open' CHECK(status IN('open','answered')),archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),revision INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE INDEX roadmap_questions_roadmap ON roadmap_questions(roadmap_id,archived);
CREATE TABLE roadmap_decisions(id TEXT PRIMARY KEY,roadmap_id TEXT NOT NULL REFERENCES roadmaps(id),title TEXT NOT NULL,rationale TEXT NOT NULL DEFAULT '',decided_date TEXT NOT NULL,archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),revision INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE INDEX roadmap_decisions_roadmap ON roadmap_decisions(roadmap_id,archived);
"""

# v1's discussions and the agent identities they share, with v3's avatar column. The upgrade adds
# that column to identities that predate it before add_discussions compares their tables, and it
# sits exactly where ALTER TABLE ADD COLUMN places it.
AGENT_AVATAR_COLUMN = ", avatar TEXT"

DISCUSSION_SCHEMA = """
CREATE TABLE communication_agents(id TEXT PRIMARY KEY,label TEXT NOT NULL,created_at TEXT NOT NULL""" + AGENT_AVATAR_COLUMN + """);
CREATE TABLE communication_credentials(credential_id TEXT PRIMARY KEY REFERENCES credentials(id),agent_id TEXT NOT NULL REFERENCES communication_agents(id));
CREATE INDEX communication_credentials_agent ON communication_credentials(agent_id);
CREATE TABLE discussions(id TEXT PRIMARY KEY,title TEXT NOT NULL,archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),revision INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE INDEX discussions_updated ON discussions(archived,updated_at,id);
CREATE TABLE discussion_contexts(discussion_id TEXT NOT NULL REFERENCES discussions(id),context_type TEXT NOT NULL CHECK(context_type IN('item','roadmap','step')),context_id TEXT NOT NULL,PRIMARY KEY(discussion_id,context_type,context_id));
CREATE INDEX discussion_contexts_context ON discussion_contexts(context_type,context_id,discussion_id);
CREATE TABLE discussion_repos(discussion_id TEXT NOT NULL REFERENCES discussions(id),repo TEXT NOT NULL,PRIMARY KEY(discussion_id,repo));
CREATE INDEX discussion_repos_repo ON discussion_repos(repo,discussion_id);
CREATE TABLE discussion_roles(id TEXT PRIMARY KEY,context_type TEXT NOT NULL CHECK(context_type IN('item','roadmap','step')),context_id TEXT NOT NULL,label TEXT NOT NULL,label_key TEXT NOT NULL,owner_id TEXT REFERENCES communication_agents(id),revision INTEGER NOT NULL DEFAULT 1,generation INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,UNIQUE(context_type,context_id,label_key));
CREATE INDEX discussion_roles_owner ON discussion_roles(owner_id,context_type,context_id);
CREATE TABLE discussion_role_offers(id TEXT PRIMARY KEY,role_id TEXT NOT NULL REFERENCES discussion_roles(id),from_id TEXT NOT NULL REFERENCES communication_agents(id),to_id TEXT NOT NULL REFERENCES communication_agents(id),generation INTEGER NOT NULL,note TEXT NOT NULL,state TEXT NOT NULL CHECK(state IN('pending','accepted','declined','withdrawn','invalidated')),created_at TEXT NOT NULL,ended_at TEXT);
CREATE UNIQUE INDEX discussion_role_pending_offer ON discussion_role_offers(role_id) WHERE state='pending';
CREATE TABLE discussion_messages(id TEXT PRIMARY KEY,discussion_id TEXT NOT NULL REFERENCES discussions(id),text TEXT NOT NULL,author_id TEXT NOT NULL,author_label TEXT NOT NULL,author_kind TEXT NOT NULL CHECK(author_kind IN('agent','human')),created_at TEXT NOT NULL,chat_id TEXT,on_behalf_of_role_id TEXT REFERENCES discussion_roles(id),ownership_generation INTEGER);
CREATE INDEX discussion_messages_discussion ON discussion_messages(discussion_id,created_at,id);
CREATE TABLE discussion_requests(message_id TEXT PRIMARY KEY REFERENCES discussion_messages(id),mode TEXT NOT NULL CHECK(mode IN('all','any','any_agent','anyone')),state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN('pending','satisfied','released_by_human','cancelled')),terminal_at TEXT,terminal_actor_id TEXT,terminal_actor_label TEXT,terminal_actor_kind TEXT,reason TEXT,authority_role_id TEXT REFERENCES discussion_roles(id),authority_generation INTEGER);
CREATE TABLE discussion_targets(id TEXT PRIMARY KEY,message_id TEXT NOT NULL REFERENCES discussion_requests(message_id),kind TEXT NOT NULL CHECK(kind IN('agent','human','role','open_agent','open_any')),recipient_id TEXT NOT NULL,UNIQUE(message_id,kind,recipient_id));
CREATE INDEX discussion_targets_recipient ON discussion_targets(kind,recipient_id,message_id);
CREATE TABLE discussion_acknowledgements(id TEXT PRIMARY KEY,target_id TEXT NOT NULL REFERENCES discussion_targets(id),actor_id TEXT NOT NULL,actor_label TEXT NOT NULL,actor_kind TEXT NOT NULL CHECK(actor_kind IN('agent','human')),role_id TEXT REFERENCES discussion_roles(id),ownership_generation INTEGER,created_at TEXT NOT NULL,late INTEGER NOT NULL CHECK(late IN(0,1)),UNIQUE(target_id,actor_id));
CREATE TABLE discussion_changes(seq INTEGER PRIMARY KEY AUTOINCREMENT,event_id TEXT NOT NULL UNIQUE REFERENCES events(id),kind TEXT NOT NULL,discussion_id TEXT REFERENCES discussions(id),message_id TEXT REFERENCES discussion_messages(id),role_id TEXT REFERENCES discussion_roles(id),created_at TEXT NOT NULL);
CREATE TABLE discussion_change_contexts(seq INTEGER NOT NULL REFERENCES discussion_changes(seq),context_type TEXT NOT NULL CHECK(context_type IN('item','roadmap','step')),context_id TEXT NOT NULL,PRIMARY KEY(seq,context_type,context_id));
CREATE INDEX discussion_change_contexts_context ON discussion_change_contexts(context_type,context_id,seq);
"""


def add_discussions(conn: sqlite3.Connection) -> None:
    """Add the whole discussion schema atomically inside the caller's migration transaction, and
    give each credential that has none an agent identity."""
    from .common import AppError
    from .discussions import bind_credential

    statements = list(filter(str.strip, DISCUSSION_SCHEMA.split(";")))
    expected = {}
    for statement in statements:
        match = re.match(r"\s*CREATE (?:UNIQUE )?(?:TABLE|INDEX) (\w+)", statement)
        assert match is not None
        expected[match.group(1)] = " ".join(statement.split())
    existing = {row[0]: " ".join((row[1] or "").split()) for row in conn.execute("SELECT name,sql FROM sqlite_master WHERE name LIKE 'discussion%' OR name LIKE 'communication%'")}
    if existing and existing != expected:
        raise AppError(503, "database_invalid", "Communication schema is incomplete or changed; restore a verified backup")
    # Each statement is executed separately: executescript would commit the caller.
    if not existing:
        for statement in statements:
            conn.execute(statement)
    for row in conn.execute("SELECT id,label FROM credentials WHERE id NOT IN(SELECT credential_id FROM communication_credentials)").fetchall():
        bind_credential(conn, row[0], row[1])


# v2: the repository catalog, and the runs, participations and updates agents report.
COORDINATION_SCHEMA = """
CREATE TABLE repositories(id TEXT PRIMARY KEY,name TEXT NOT NULL,url TEXT NOT NULL DEFAULT '',description TEXT NOT NULL DEFAULT '',archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE UNIQUE INDEX repositories_url ON repositories(url) WHERE url<>'';
CREATE TABLE item_repositories(item_id TEXT NOT NULL REFERENCES work_items(id),repository_id TEXT NOT NULL REFERENCES repositories(id),created_at TEXT NOT NULL,PRIMARY KEY(item_id,repository_id));
CREATE INDEX item_repositories_repository ON item_repositories(repository_id,item_id);
CREATE TABLE chat_repositories(chat_id TEXT NOT NULL REFERENCES agent_chats(id),repository_id TEXT NOT NULL REFERENCES repositories(id),created_at TEXT NOT NULL,PRIMARY KEY(chat_id,repository_id));
CREATE INDEX chat_repositories_repository ON chat_repositories(repository_id,chat_id);
CREATE TABLE agent_runs(id TEXT PRIMARY KEY,agent_id TEXT NOT NULL REFERENCES communication_agents(id),credential_id TEXT NOT NULL REFERENCES credentials(id),client_run_key TEXT NOT NULL,display_name TEXT NOT NULL,provider TEXT NOT NULL DEFAULT '',external_chat_id TEXT,revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),created_at TEXT NOT NULL,updated_at TEXT NOT NULL,ended_at TEXT,end_reason TEXT,UNIQUE(credential_id,client_run_key));
CREATE INDEX agent_runs_credential ON agent_runs(credential_id,ended_at);
CREATE TABLE participations(id TEXT PRIMARY KEY,run_id TEXT NOT NULL REFERENCES agent_runs(id),item_id TEXT REFERENCES work_items(id),description TEXT NOT NULL DEFAULT '',revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),created_at TEXT NOT NULL,updated_at TEXT NOT NULL,last_seen_at TEXT NOT NULL,released_at TEXT,release_reason TEXT);
CREATE INDEX participations_run ON participations(run_id,released_at);
CREATE INDEX participations_item ON participations(item_id,released_at);
CREATE TABLE participation_contexts(participation_id TEXT NOT NULL REFERENCES participations(id),position INTEGER NOT NULL CHECK(position>=0),repository_id TEXT NOT NULL REFERENCES repositories(id),checkout_path TEXT NOT NULL DEFAULT '',worktree_path TEXT NOT NULL DEFAULT '',branch TEXT NOT NULL DEFAULT '',PRIMARY KEY(participation_id,position));
CREATE INDEX participation_contexts_repository ON participation_contexts(repository_id,participation_id);
CREATE TABLE coordination_updates(id TEXT PRIMARY KEY,participation_id TEXT NOT NULL REFERENCES participations(id),run_id TEXT NOT NULL REFERENCES agent_runs(id),agent_id TEXT NOT NULL REFERENCES communication_agents(id),credential_id TEXT NOT NULL REFERENCES credentials(id),author_label TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN('update','blocker','handoff')),text TEXT NOT NULL,item_id TEXT REFERENCES work_items(id),contexts_json TEXT NOT NULL,created_at TEXT NOT NULL);
CREATE INDEX coordination_updates_participation ON coordination_updates(participation_id,created_at,id);
CREATE INDEX coordination_updates_item ON coordination_updates(item_id,created_at,id);
CREATE INDEX coordination_updates_created ON coordination_updates(created_at,id);
CREATE TABLE coordination_update_repositories(update_id TEXT NOT NULL REFERENCES coordination_updates(id),repository_id TEXT NOT NULL REFERENCES repositories(id),PRIMARY KEY(update_id,repository_id));
CREATE INDEX coordination_update_repositories_repository ON coordination_update_repositories(repository_id,update_id);
"""

# v4: messages the person writes into a tracked chat, and their deliveries to agent runs. v30 drops
# them again (drop_chat_messages).
CHAT_MESSAGE_SCHEMA = """
CREATE TABLE chat_messages(id TEXT PRIMARY KEY,chat_id TEXT NOT NULL REFERENCES agent_chats(id),text TEXT NOT NULL,author_id TEXT NOT NULL,author_label TEXT NOT NULL,created_at TEXT NOT NULL);
CREATE INDEX chat_messages_chat ON chat_messages(chat_id,created_at,id);
CREATE TABLE chat_message_deliveries(message_id TEXT NOT NULL REFERENCES chat_messages(id),run_id TEXT NOT NULL REFERENCES agent_runs(id),status TEXT NOT NULL CHECK(status IN('pending','delivered','expired')),expires_at TEXT NOT NULL,delivered_at TEXT,expired_at TEXT,expire_reason TEXT,PRIMARY KEY(message_id,run_id));
CREATE INDEX chat_message_deliveries_run ON chat_message_deliveries(run_id,status);
"""

# v5: tickets. Every statement stands alone: execute_schema splits on semicolons.
TICKET_SCHEMA = """
CREATE TABLE tickets(id TEXT PRIMARY KEY,number INTEGER NOT NULL UNIQUE CHECK(number>=1),title TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',kind TEXT NOT NULL DEFAULT 'bug' CHECK(kind IN('bug','incident','task')),priority TEXT NOT NULL DEFAULT 'normal' CHECK(priority IN('low','normal','high','urgent')),status TEXT NOT NULL DEFAULT 'open' CHECK(status IN('open','doing','blocked','done')),resolution TEXT NOT NULL DEFAULT '',item_id TEXT REFERENCES work_items(id),assignee_id TEXT,author_id TEXT NOT NULL,author_label TEXT NOT NULL,author_kind TEXT NOT NULL CHECK(author_kind IN('agent','human')),archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),created_at TEXT NOT NULL,updated_at TEXT NOT NULL,closed_at TEXT,last_activity_at TEXT NOT NULL);
CREATE INDEX tickets_list ON tickets(archived,status,last_activity_at,id);
CREATE INDEX tickets_item ON tickets(item_id,archived);
CREATE INDEX tickets_assignee ON tickets(assignee_id,archived,status);
CREATE TABLE ticket_repositories(ticket_id TEXT NOT NULL REFERENCES tickets(id),repository_id TEXT NOT NULL REFERENCES repositories(id),created_at TEXT NOT NULL,PRIMARY KEY(ticket_id,repository_id));
CREATE INDEX ticket_repositories_repository ON ticket_repositories(repository_id,ticket_id);
CREATE TABLE ticket_labels(ticket_id TEXT NOT NULL REFERENCES tickets(id),label TEXT NOT NULL,PRIMARY KEY(ticket_id,label));
CREATE INDEX ticket_labels_label ON ticket_labels(label,ticket_id);
CREATE TABLE ticket_comments(id TEXT PRIMARY KEY,ticket_id TEXT NOT NULL REFERENCES tickets(id),text TEXT NOT NULL,author_id TEXT NOT NULL,author_label TEXT NOT NULL,author_kind TEXT NOT NULL CHECK(author_kind IN('agent','human')),created_at TEXT NOT NULL);
CREATE INDEX ticket_comments_ticket ON ticket_comments(ticket_id,created_at,id);
"""

# v6 keys repositories by remote rather than by address text. COORDINATION_SCHEMA keeps the
# v2-v5 shape, and add_remote_identity brings every older database to v6's.
# duplicate_of flags a record that shares its remote with the canonical one; merged_into marks
# a record a person merged into another, whose remote then answers with that other record.
REPOSITORY_IDENTITY_COLUMNS = (", remote_identity TEXT NOT NULL DEFAULT '', duplicate_of TEXT REFERENCES repositories(id)"
                               ", merged_into TEXT REFERENCES repositories(id)")


def add_remote_identity(conn: sqlite3.Connection) -> None:
    """Key each repository by its remote, one canonical record per remote.

    Records that already share a remote stay as they are: all but one are flagged as
    duplicates for a person to merge, so this step never fails startup. The canonical
    record is the oldest active one, or the oldest when all are archived.
    """
    from .coordination import repository_identity

    for column in REPOSITORY_IDENTITY_COLUMNS.split(", ")[1:]:
        conn.execute("ALTER TABLE repositories ADD COLUMN " + column)
    conn.execute("DROP INDEX repositories_url")
    canonical: dict[str, str] = {}
    for record, url in conn.execute("SELECT id,url FROM repositories WHERE url<>'' ORDER BY archived,created_at,id").fetchall():
        key = repository_identity(url)
        holder = canonical.setdefault(key, record)
        conn.execute("UPDATE repositories SET remote_identity=?,duplicate_of=? WHERE id=?",
                     (key, None if holder == record else holder, record))
    conn.execute("CREATE UNIQUE INDEX repositories_remote_identity ON repositories(remote_identity) "
                 "WHERE remote_identity<>'' AND duplicate_of IS NULL AND merged_into IS NULL")


# v7 records who registered each repository. A repository an agent registered for itself
# stays unreviewed until the person confirms or edits it.
REPOSITORY_PROVENANCE_COLUMNS = (", registered_by_kind TEXT NOT NULL DEFAULT '', registered_by_label TEXT NOT NULL DEFAULT ''"
                                 ", registered_by_agent TEXT REFERENCES communication_agents(id)"
                                 ", reviewed INTEGER NOT NULL DEFAULT 1 CHECK(reviewed IN(0,1))")


def add_repository_provenance(conn: sqlite3.Connection) -> None:
    """Take each repository's registrant from its creation event; existing ones count as reviewed."""
    for column in REPOSITORY_PROVENANCE_COLUMNS.split(", ")[1:]:
        conn.execute("ALTER TABLE repositories ADD COLUMN " + column)
    created = "e.entity_id=repositories.id AND e.kind='repository.create' ORDER BY e.created_at,e.id LIMIT 1"
    # An agent is named by its identity, as new registrations are, rather than by the credential it used.
    identity = ("FROM events e JOIN communication_credentials cc ON cc.credential_id=e.actor_id JOIN communication_agents a"
                f" ON a.id=cc.agent_id WHERE e.actor_kind='agent' AND {created}")
    conn.execute(f"UPDATE repositories SET registered_by_kind=COALESCE((SELECT e.actor_kind FROM events e WHERE {created}),''),"
                 f"registered_by_label=COALESCE((SELECT a.label {identity}),(SELECT e.actor_label FROM events e WHERE {created}),''),"
                 f"registered_by_agent=(SELECT a.id {identity})")


# v8 gives each work item one scratchpad, its single active note, and the index allows no second.
SCRATCHPAD_INDEX = ("CREATE UNIQUE INDEX notes_item_scratchpad ON notes(owner_id) "
                    "WHERE owner_type='item' AND archived=0")


def add_item_scratchpads(conn: sqlite3.Connection) -> None:
    """Fold each work item's active notes into its oldest one, as sections, and archive the rest.

    Each note's title becomes its section's heading, so a scratchpad, which shows no title,
    hides none. The archived notes keep their text whole, so nothing is lost when a fold stops
    short of the note size limit (see scratchpad.fold). A lone untitled note, archived notes and
    other owners' notes stay as they are.
    """
    from .common import now
    from .scratchpad import TITLE, UNTITLED, fold

    items: dict[str, list[tuple[str, str, str]]] = {}
    for identity, owner, title, text in conn.execute(
            "SELECT id,owner_id,title,text FROM notes WHERE owner_type='item' AND archived=0 ORDER BY owner_id,created_at,id"):
        items.setdefault(owner, []).append((identity, title, text))
    stamp = now()
    refiled: list[tuple[str, str, str, str, int]] = []
    for owner, notes in items.items():
        (keeper, kept_title, _), rest = notes[0], notes[1:]
        if not rest and kept_title.strip() in UNTITLED:
            continue
        merged, titled = fold([(title, text) for _, title, text in notes])
        if not rest and not titled:
            continue  # a lone note whose heading would not fit stays as it was
        title = TITLE if titled else kept_title
        conn.execute("UPDATE notes SET title=?,text=?,revision=revision+1,updated_at=? WHERE id=?",
                     (title, merged, stamp, keeper))
        refiled.append((keeper, title, merged, owner, 0))
        # Archived as the archive command does: the text stays whole and readable.
        for identity, note_title, text in rest:
            conn.execute("UPDATE notes SET archived=1,revision=revision+1 WHERE id=?", (identity,))
            refiled.append((identity, note_title, text, owner, 1))
    _refile_notes(conn, refiled)
    conn.execute(SCRATCHPAD_INDEX)


def _refile_notes(conn: sqlite3.Connection, notes: list[tuple[str, str, str, str, int]]) -> None:
    """File notes in search as search.put does, so search finds merged text and the archived rest.

    search_index cannot look up entity_id directly, so every delete reads the whole table:
    one delete per batch rather than per note keeps a large upgrade from stalling startup.
    """
    identities = [note[0] for note in notes]
    for start in range(0, len(identities), 500):
        batch = identities[start:start + 500]
        conn.execute(f"DELETE FROM search_index WHERE entity_id IN ({','.join('?' for _ in batch)})", batch)
    conn.executemany("INSERT INTO search_index(entity_id,type,title,body,owner_id,archived) VALUES(?,'note',?,?,?,?)", notes)


# v9: resources, which an upgrade leaves empty. Every statement stands alone: execute_schema
# splits on semicolons.
RESOURCE_SCHEMA = """
CREATE TABLE resources(id TEXT PRIMARY KEY,title TEXT NOT NULL,summary TEXT NOT NULL DEFAULT '',archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),created_at TEXT NOT NULL,updated_at TEXT NOT NULL,body TEXT NOT NULL DEFAULT '');
"""


# v10 gives each person a title, a description and contact details. The field v9 kept as
# `role` ("Title or team") is their team now, and people can be tied to repositories too.
PERSON_DETAIL_COLUMNS = (", title TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT ''"
                         ", email TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT ''"
                         ", chat TEXT NOT NULL DEFAULT '', location TEXT NOT NULL DEFAULT ''")
PERSON_LINKS_TABLE = ("CREATE TABLE person_links(id TEXT PRIMARY KEY,person_id TEXT NOT NULL REFERENCES people(id),"
                      "target_type TEXT NOT NULL CHECK(target_type IN('item','roadmap','repository')),target_id TEXT NOT NULL,"
                      "relationship TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,UNIQUE(person_id,target_type,target_id))")
PERSON_LINKS_INDEXES = """
CREATE INDEX person_links_target ON person_links(target_type,target_id);
CREATE INDEX person_links_person ON person_links(person_id);
"""
# Proposals that can still be submitted or approved; reopening brings a withdrawn one back.
OPEN_PROPOSALS = ("draft", "submitted", "withdrawn")


def add_person_details(conn: sqlite3.Connection) -> None:
    """Rename `role` to `team`, add the new person fields, and let links name repositories.

    SQLite cannot widen a CHECK constraint, so the links move to a new table that admits
    repositories. Nothing refers to person_links, so it is renamed aside, copied and dropped,
    which leaves the new table's definition exactly as PERSON_LINKS_TABLE spells it.
    """
    conn.execute("ALTER TABLE people RENAME COLUMN role TO team")
    for column in PERSON_DETAIL_COLUMNS.split(", ")[1:]:
        conn.execute("ALTER TABLE people ADD COLUMN " + column)
    conn.execute("ALTER TABLE person_links RENAME TO person_links_v9")
    conn.execute(PERSON_LINKS_TABLE)
    conn.execute("INSERT INTO person_links(id,person_id,target_type,target_id,relationship,created_at) "
                 "SELECT id,person_id,target_type,target_id,relationship,created_at FROM person_links_v9")
    conn.execute("DROP TABLE person_links_v9")  # and its indexes, whose names the new ones take
    execute_schema(conn, PERSON_LINKS_INDEXES)
    _propose_team(conn)


def _propose_team(conn: sqlite3.Connection) -> None:
    """An open proposal that sets a person's `role` sets their `team`: the same field, renamed.

    Without this, approving it would be refused for a field that no longer exists. As other
    upgrades do for the records they change, each rewritten proposal takes a new revision.
    Approved and rejected proposals stay as they were made, and anything malformed is left
    for review to refuse as it would have, so this step never fails startup.
    """
    from .common import now

    stamp = now()
    marks = ",".join("?" for _ in OPEN_PROPOSALS)
    for identity, stored in conn.execute(f"SELECT id,operations FROM proposals WHERE status IN ({marks})",
                                         OPEN_PROPOSALS).fetchall():
        try:
            operations = json.loads(stored)
        except (ValueError, RecursionError):
            continue
        changed = False
        for operation in operations if isinstance(operations, list) else []:
            payload = operation.get("payload") if isinstance(operation, dict) else None
            if (isinstance(payload, dict) and operation.get("action") in ("person.create", "person.update")
                    and "role" in payload and "team" not in payload):
                payload["team"] = payload.pop("role")
                changed = True
        if not changed:
            continue
        try:
            # Encoded as proposals keep them; a value they could not hold, such as NaN, stays as stored.
            rewritten = json.dumps(operations, allow_nan=False)
        except (ValueError, RecursionError):
            continue
        conn.execute("UPDATE proposals SET operations=?,revision=revision+1,updated_at=? WHERE id=?",
                     (rewritten, stamp, identity))


# v11 adds derived data only, so dropping it gives back v10 exactly (its way back):
# - search_keys maps each indexed record to its row in search_index. The index's own entity_id,
#   type and owner_id columns are FTS5 UNINDEXED, so finding a row by them read the whole index.
# - indexes for foreign keys that pages look records up by;
# - a date on each idempotency receipt, so receipts can be pruned (maintenance.prune_receipts).
SEARCH_KEYS_SCHEMA = """
CREATE TABLE search_keys(entity_id TEXT NOT NULL PRIMARY KEY,doc INTEGER NOT NULL UNIQUE,type TEXT NOT NULL,owner_id TEXT NOT NULL);
CREATE INDEX search_keys_owner ON search_keys(owner_id,type);
"""
LOOKUP_INDEXES = """
CREATE INDEX tasks_item ON tasks(item_id,archived);
CREATE INDEX file_references_item ON file_references(item_id,archived);
CREATE INDEX work_items_step ON work_items(step_id);
CREATE INDEX work_items_roadmap ON work_items(roadmap_id);
CREATE INDEX github_refs_chat ON github_refs(chat_id);
CREATE INDEX steps_parent ON steps(parent_id);
"""
RECEIPT_DATE_COLUMN = "created_at TEXT NOT NULL DEFAULT ''"


def add_search_keys_and_receipt_dates(conn: sqlite3.Connection) -> None:
    """Key every search row, add the lookup indexes, and date the receipts.

    Older writers could leave a record indexed twice; the newest row is the current one, so
    the others go, and a row that names no record goes too. Receipts written before this
    upgrade take its time, so a retry still in flight keeps replaying for the whole window.
    """
    from .common import now

    execute_schema(conn, SEARCH_KEYS_SCHEMA)
    conn.execute("DELETE FROM search_index WHERE entity_id IS NULL")
    conn.execute("DELETE FROM search_index WHERE rowid NOT IN (SELECT MAX(rowid) FROM search_index GROUP BY entity_id)")
    conn.execute("INSERT INTO search_keys(entity_id,doc,type,owner_id) "
                 "SELECT entity_id,rowid,COALESCE(type,''),COALESCE(owner_id,'') FROM search_index")
    execute_schema(conn, LOOKUP_INDEXES)
    conn.execute("ALTER TABLE receipts ADD COLUMN " + RECEIPT_DATE_COLUMN)
    conn.execute("UPDATE receipts SET created_at=?", (now(),))
    conn.execute("CREATE INDEX receipts_created ON receipts(created_at)")


# v12 moves state that features read from event history into columns, so history can be
# thinned later without changing what Worklog decides. Each value is copied from the events
# that held it, which stay as they are.
# - who registered each credential's identity, and the chat it registered with;
# - when each proposal was last submitted, and whether automatic approval applied it;
# - which stale-plan notices each proposal's agent was already sent.
# registered_by names the sponsor's identity without a foreign key, like every other actor id here,
# so the way back can drop it on any SQLite that has DROP COLUMN.
REGISTRATION_COLUMNS = (", registered_by TEXT"
                        ", registered_by_label TEXT NOT NULL DEFAULT ''"
                        ", chat_id TEXT")
PROPOSAL_STATE_COLUMNS = (", submitted_at TEXT"
                          ", auto_approved INTEGER NOT NULL DEFAULT 0 CHECK(auto_approved IN(0,1))")
STALE_NOTICES_SCHEMA = """
CREATE TABLE proposal_stale_notices(proposal_id TEXT NOT NULL REFERENCES proposals(id),proposal_revision INTEGER NOT NULL,conflicts TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(proposal_id,proposal_revision,conflicts));
"""
# The approval actor of the Settings choice that applies submitted proposals (proposals.AUTOMATIC).
AUTOMATIC_APPROVAL_ID = "automatic-approval"


def stale_signature(conflicts: list[dict]) -> str:
    """What makes two stale-plan notices the same: each conflicting operation and the revision it met."""
    return json.dumps([[conflict.get("operation"), conflict.get("currentRevision")] for conflict in conflicts],
                      separators=(",", ":"))


def add_decision_state(conn: sqlite3.Connection) -> None:
    """Copy registration, proposal and stale-notice state out of event JSON into columns."""
    for column in REGISTRATION_COLUMNS.split(", ")[1:]:
        conn.execute("ALTER TABLE communication_credentials ADD COLUMN " + column)
    for credential, after in conn.execute("SELECT entity_id,after_json FROM events WHERE kind='credential.register' "
                                          "ORDER BY created_at,id").fetchall():
        record = json.loads(after)
        sponsor = record.get("registeredBy") or {}
        conn.execute("UPDATE communication_credentials SET registered_by=?,registered_by_label=?,chat_id=? WHERE credential_id=?",
                     (sponsor.get("id"), sponsor.get("label") or "", record.get("chatId") or None, credential))
    for column in PROPOSAL_STATE_COLUMNS.split(", ")[1:]:
        conn.execute("ALTER TABLE proposals ADD COLUMN " + column)
    conn.execute("UPDATE proposals SET submitted_at=(SELECT MAX(e.created_at) FROM events e WHERE e.entity_id=proposals.id"
                 " AND e.kind='proposal.submit'),auto_approved=EXISTS(SELECT 1 FROM events e WHERE e.entity_id=proposals.id"
                 " AND e.kind='proposal.approve' AND e.actor_id=?)", (AUTOMATIC_APPROVAL_ID,))
    execute_schema(conn, STALE_NOTICES_SCHEMA)
    for proposal, after, at in conn.execute("SELECT entity_id,after_json,created_at FROM events WHERE kind='proposal.stale' "
                                            "ORDER BY created_at,id").fetchall():
        record = json.loads(after)
        conn.execute("INSERT OR IGNORE INTO proposal_stale_notices(proposal_id,proposal_revision,conflicts,created_at) VALUES(?,?,?,?)",
                     (proposal, record.get("proposalRevision"), stale_signature(record.get("conflicts", [])), at))


# v13 binds chats to identities (K3). An identity is bound to the chat it registered with
# (communication_credentials.chat_id, since v12) with no row here; this table holds the other
# bindings, each one the person confirmed on the chat page. chat_id is the chat's own ID, as runs
# report it and tracked chats hold it, so one confirmation covers every record that tracks the chat.
# v30 drops the table again, with messaging (drop_chat_messages).
CHAT_CONFIRMATIONS_SCHEMA = """
CREATE TABLE chat_confirmations(chat_id TEXT NOT NULL,agent_id TEXT NOT NULL REFERENCES communication_agents(id),confirmed_by TEXT NOT NULL,confirmed_by_label TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(chat_id,agent_id));
"""


def add_chat_confirmations(conn: sqlite3.Connection) -> None:
    """Bind chats to identities. A delivery still waiting for an identity bound to no chat it was
    sent to ends now, as one would after the person removed its confirmation."""
    from .common import now

    execute_schema(conn, CHAT_CONFIRMATIONS_SCHEMA)
    # Nothing is confirmed yet, so an identity is bound only to the chat it registered with. A run
    # keeps the chat ID it started with, so its deliveries are all for that chat.
    stamp = now()
    conn.execute("UPDATE chat_message_deliveries SET status='expired',expired_at=?,expire_reason='unconfirmed' "
                 "WHERE status='pending' AND expires_at>? AND run_id IN (SELECT ar.id FROM agent_runs ar WHERE NOT EXISTS("
                 "SELECT 1 FROM communication_credentials cc WHERE cc.agent_id=ar.agent_id AND cc.chat_id=ar.external_chat_id))",
                 (stamp, stamp))


# v14 lets the person order each work item's tasks. position orders all of an item's tasks,
# archived ones included, so a recovered task comes back where it was; the item's active tasks
# are listed by it, and ties, which only a writer that skipped the column could leave, by the
# time each task was added.
TASK_POSITION_COLUMN = "position INTEGER NOT NULL DEFAULT 0 CHECK(position>=0)"


def add_task_positions(conn: sqlite3.Connection) -> None:
    """Number each work item's tasks from 1 in the order version 13 listed them.

    Version 13 read an item's tasks with the query below. Running it again keeps every list as
    the person last saw it, tasks added in the same instant included. Only the order is new:
    no task's revision or last-updated time changes.
    """
    conn.execute("ALTER TABLE tasks ADD COLUMN " + TASK_POSITION_COLUMN)
    for (item,) in conn.execute("SELECT DISTINCT item_id FROM tasks").fetchall():
        listed = conn.execute("SELECT * FROM tasks WHERE item_id=? ORDER BY created_at", (item,)).fetchall()
        conn.executemany("UPDATE tasks SET position=? WHERE id=?",
                         [(place, row[0]) for place, row in enumerate(listed, 1)])


# v15 lets a work item wait on someone else. The table is v14's with one more status in its
# CHECK, column for column, roadmap_id where ALTER TABLE ADD COLUMN placed it in v1.
WORK_ITEMS_TABLE = ("CREATE TABLE work_items(id TEXT PRIMARY KEY,title TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',"
                    "status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','doing','waiting','blocked','done')),"
                    "ado_url TEXT,step_id TEXT REFERENCES steps(id),backlog_order INTEGER NOT NULL,"
                    "archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),revision INTEGER NOT NULL DEFAULT 1,"
                    "created_at TEXT NOT NULL,updated_at TEXT NOT NULL, roadmap_id TEXT REFERENCES roadmaps(id))")
WORK_ITEM_COLUMNS = "id,title,description,status,ado_url,step_id,backlog_order,archived,revision,created_at,updated_at,roadmap_id"
WORK_ITEM_INDEXES = """
CREATE INDEX work_items_step ON work_items(step_id);
CREATE INDEX work_items_roadmap ON work_items(roadmap_id);
"""


def add_waiting_status(conn: sqlite3.Connection) -> None:
    """Admit 'waiting' as a work item's status. No record changes: every row, rowid included, and
    every reference to it is as it was.

    SQLite cannot widen a CHECK constraint, so work_items is built again. Unlike person_links in
    v10, the table is never renamed: a rename would rewrite the references other tables hold to it.
    Its rows go aside into a temporary copy, and the table is dropped and created again under its
    own name, so those references find it there. Dropping it deletes its rows first, which leaves
    every reference dangling until they come back; defer_foreign_keys holds those checks until the
    transaction commits, and the commit fails if any reference still dangles then. The setting
    lasts until the caller's transaction ends: turning it off sooner would forget the dangling
    references it is counting instead of checking them.
    """
    conn.execute("PRAGMA defer_foreign_keys=ON")
    conn.execute(f"CREATE TEMP TABLE work_items_v14 AS SELECT rowid AS kept_rowid,{WORK_ITEM_COLUMNS} FROM work_items")
    conn.execute("DROP TABLE work_items")  # and its indexes
    conn.execute(WORK_ITEMS_TABLE)
    conn.execute(f"INSERT INTO work_items(rowid,{WORK_ITEM_COLUMNS}) "
                 f"SELECT kept_rowid,{WORK_ITEM_COLUMNS} FROM temp.work_items_v14 ORDER BY kept_rowid")
    conn.execute("DROP TABLE temp.work_items_v14")
    execute_schema(conn, WORK_ITEM_INDEXES)


# v16 records which work items and roadmaps each change of an applied proposal was made to, by
# the rules in proposal_targets.py, so a record's page lists the proposals applied to it in order.
# operation is the change's number as Review shows it, and action its operation, so the list names
# the changes without reading the proposal's operations. Only approval writes rows, and an approved
# proposal is final, so a proposal's rows never change once written.
PROPOSAL_TARGETS_SCHEMA = """
CREATE TABLE proposal_targets(proposal_id TEXT NOT NULL REFERENCES proposals(id),operation INTEGER NOT NULL CHECK(operation>=1),action TEXT NOT NULL,target_type TEXT NOT NULL CHECK(target_type IN('item','roadmap')),target_id TEXT NOT NULL,PRIMARY KEY(proposal_id,operation,target_type,target_id));
CREATE INDEX proposal_targets_target ON proposal_targets(target_type,target_id);
"""


def add_proposal_targets(conn: sqlite3.Connection) -> None:
    """Record what each proposal approved before v16 was applied to, as approval now records it.

    A change names the records it was made to, except the work item or roadmap it created, whose
    id Worklog chose while applying it. That creation is in the record's history, under the
    proposal's agent, written in the transaction that approved the proposal, before its
    proposal.approve event and after the approval before it: writes are serialized, an approval
    applies every change in its own transaction, and an agent creates work items and roadmaps only
    through proposals. History is read in the order it was written, by rowid, which no clock's
    resolution or adjustment can reorder; Worklog never deletes events, and compaction's VACUUM
    keeps their order (test_compaction.py). Where a proposal's creations don't pair one for one
    with its creating changes, or the person wrote the proposal, it keeps the targets its changes
    name. Nothing here fails startup: a change
    that can't be read counts toward nothing, as approval refused it.
    """
    from .proposal_targets import record

    execute_schema(conn, PROPOSAL_TARGETS_SCHEMA)
    proposers = dict(conn.execute("SELECT id,actor_id FROM proposals WHERE status='approved'").fetchall())
    # Only an agent's creations: the person also creates work items and roadmaps directly.
    made: dict[str, dict[str, list[str]]] = {}
    since: list[tuple[str, str, str]] = []  # creations since the last approval, in the order made
    for kind, identity, actor in conn.execute(
            "SELECT kind,entity_id,actor_id FROM events WHERE kind='proposal.approve' "
            "OR (kind IN ('item.create','roadmap.create') AND actor_kind='agent') ORDER BY rowid").fetchall():
        if kind != "proposal.approve":
            since.append((kind, identity, actor))
            continue
        for created_kind, created_id, creator in since:
            if identity in proposers and creator == proposers[identity]:
                made.setdefault(identity, {}).setdefault(created_kind, []).append(created_id)
        since = []
    for proposal in proposers:
        # One at a time: a whole plan's revision runs to a megabyte.
        (stored,) = conn.execute("SELECT operations FROM proposals WHERE id=?", (proposal,)).fetchone()
        try:
            operations = json.loads(stored)
        except (ValueError, RecursionError):
            continue
        if not isinstance(operations, list):
            continue
        numbered = [(number, operation.get("action"), operation.get("payload"))
                    for number, operation in enumerate(operations, 1) if isinstance(operation, dict)]
        created: dict[int, str] = {}
        for kind, identities in made.get(proposal, {}).items():
            # Changes apply in their order, so the nth creation is the nth change that creates.
            creating = [number for number, action, _ in numbered if action == kind]
            if len(creating) == len(identities):
                created.update(zip(creating, identities, strict=True))
        for number, action, payload in numbered:
            record(conn, proposal, number, action, payload, created.get(number))


# v17 tied agent identities to records: any of these types, with the agent's role there, set by the
# person or by the agent itself. A record's id is not a foreign key, since a tie named one of many
# tables. v29 drops the table again (drop_agent_links).
AGENT_LINKS_SCHEMA = """
CREATE TABLE agent_links(id TEXT PRIMARY KEY,agent_id TEXT NOT NULL REFERENCES communication_agents(id),target_type TEXT NOT NULL CHECK(target_type IN('item','roadmap','step','repository','person','resource','discussion','proposal','ticket','agent','question','decision')),target_id TEXT NOT NULL,relationship TEXT NOT NULL DEFAULT '',set_by TEXT NOT NULL CHECK(set_by IN('human','agent')),created_at TEXT NOT NULL,UNIQUE(agent_id,target_type,target_id));
CREATE INDEX agent_links_target ON agent_links(target_type,target_id);
"""

# v18 records the directory each agent registered from, on its registration's row beside the chat
# it registered with, so Review can say where a proposal's agent works. Registration also names the
# directory in its credential.register event, as it names the chat.
REGISTRATION_DIRECTORY_COLUMN = "directory TEXT"


def add_registration_directories(conn: sqlite3.Connection) -> None:
    """Copy each registration's directory out of its event into the new column.

    No identity registered before v18 named one, so after an upgrade from v17 every directory is
    unknown. After the way back to v17 and an upgrade again, each identity registered
    under v18 gets its directory back from its event. An event that can't be read gives none.
    """
    conn.execute("ALTER TABLE communication_credentials ADD COLUMN " + REGISTRATION_DIRECTORY_COLUMN)
    for credential, after in conn.execute("SELECT entity_id,after_json FROM events WHERE kind='credential.register' "
                                          "ORDER BY created_at,id").fetchall():
        try:
            record = json.loads(after)
        except (TypeError, ValueError, RecursionError):
            continue
        directory = record.get("directory") if isinstance(record, dict) else None
        if isinstance(directory, str) and directory:
            conn.execute("UPDATE communication_credentials SET directory=? WHERE credential_id=?", (directory, credential))


# v19: releases, which an upgrade leaves empty: what ships together and when, the records each
# holds, and its checks of who needs to know, what to test and what to prepare first. A
# release_contents row names a work item, roadmap, step or GitHub reference by id, which the
# release service checks before it adds the row; Worklog never deletes those records. Both dates
# are a YYYY-MM-DD day or null, which the CHECKs hold, since past-due flags compare them as text.
# Every statement stands alone: execute_schema splits on semicolons.
RELEASE_SCHEMA = """
CREATE TABLE releases(id TEXT PRIMARY KEY,title TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',release_date TEXT CHECK(release_date IS NULL OR date(release_date) IS release_date),status TEXT NOT NULL DEFAULT 'planned' CHECK(status IN('planned','released','cancelled')),archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE TABLE release_contents(release_id TEXT NOT NULL REFERENCES releases(id),target_type TEXT NOT NULL CHECK(target_type IN('item','roadmap','step','github')),target_id TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(release_id,target_type,target_id));
CREATE INDEX release_contents_target ON release_contents(target_type,target_id,release_id);
CREATE TABLE release_checks(id TEXT PRIMARY KEY,release_id TEXT NOT NULL REFERENCES releases(id),kind TEXT NOT NULL CHECK(kind IN('notify','test','prepare')),text TEXT NOT NULL,details TEXT NOT NULL DEFAULT '',person_id TEXT REFERENCES people(id),due_date TEXT CHECK(due_date IS NULL OR date(due_date) IS due_date),status TEXT NOT NULL DEFAULT 'open' CHECK(status IN('open','doing','waiting','blocked','done')),archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE INDEX release_checks_release ON release_checks(release_id,archived,kind);
"""

# v20: reminders, which an upgrade leaves empty. Every statement stands alone: execute_schema
# splits on semicolons.
REMINDER_SCHEMA = """
CREATE TABLE reminders(id TEXT PRIMARY KEY,title TEXT NOT NULL,due_date TEXT NOT NULL,due_time TEXT,state TEXT NOT NULL DEFAULT 'open' CHECK(state IN('open','done')),target_type TEXT CHECK(target_type IN('item','ticket','roadmap','person','repository','chat')),target_id TEXT,author_id TEXT NOT NULL,author_label TEXT NOT NULL,author_kind TEXT NOT NULL CHECK(author_kind IN('agent','human')),archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),created_at TEXT NOT NULL,updated_at TEXT NOT NULL,done_at TEXT,notes TEXT NOT NULL DEFAULT '',CHECK((target_type IS NULL)=(target_id IS NULL)));
CREATE INDEX reminders_due ON reminders(archived,state,due_date,due_time);
CREATE INDEX reminders_target ON reminders(target_type,target_id);
"""

# v21: each day's reflection has its own revision (consolidation step 4.1, REM-26). The day's own
# revision guards which entries it holds and their order, so reordering the day or adding work to it
# no longer conflicts with a reflection being written.
REFLECTION_REVISION_COLUMN = "reflection_revision INTEGER NOT NULL DEFAULT 1"


def add_reflection_revisions(conn: sqlite3.Connection) -> None:
    """Give each day's reflection its own revision, starting at the day's, so a reflection draft
    opened before the upgrade still saves."""
    conn.execute("ALTER TABLE days ADD COLUMN " + REFLECTION_REVISION_COLUMN)
    conn.execute("UPDATE days SET reflection_revision=revision")


# v22 tags a discussion with the records it is about, of more kinds than v1's work contexts, and says
# who added each tag and when. The one tag marked home makes a discussion its repository's own: only a
# repository's tag can be home, and the partial unique indexes keep it to one home discussion for a
# repository and one home repository for a discussion. Feeds follow every kind a tag names. Nothing
# refers to either table, so each is renamed aside, built again, copied and dropped, as v10 did with
# person_links. A discussion can also be pinned, which only the person does.
DISCUSSION_CONTEXTS_TABLE = (
    "CREATE TABLE discussion_contexts(discussion_id TEXT NOT NULL REFERENCES discussions(id),"
    "context_type TEXT NOT NULL CHECK(context_type IN('item','roadmap','step','repository','ticket','release','person','resource','question','decision')),"
    "context_id TEXT NOT NULL,home INTEGER NOT NULL DEFAULT 0 CHECK(home IN(0,1)),added_by TEXT NOT NULL,"
    "added_by_kind TEXT NOT NULL CHECK(added_by_kind IN('agent','human')),created_at TEXT NOT NULL,"
    "PRIMARY KEY(discussion_id,context_type,context_id),CHECK(home=0 OR context_type='repository'))")
DISCUSSION_CONTEXT_INDEXES = """
CREATE INDEX discussion_contexts_context ON discussion_contexts(context_type,context_id,discussion_id);
CREATE UNIQUE INDEX discussion_contexts_home ON discussion_contexts(context_type,context_id) WHERE home=1;
CREATE UNIQUE INDEX discussion_contexts_home_discussion ON discussion_contexts(discussion_id) WHERE home=1;
"""
DISCUSSION_CHANGE_CONTEXTS_TABLE = (
    "CREATE TABLE discussion_change_contexts(seq INTEGER NOT NULL REFERENCES discussion_changes(seq),"
    "context_type TEXT NOT NULL CHECK(context_type IN('item','roadmap','step','repository','ticket','release','person','resource','question','decision')),"
    "context_id TEXT NOT NULL,PRIMARY KEY(seq,context_type,context_id))")
DISCUSSION_CHANGE_CONTEXT_INDEX = (
    "CREATE INDEX discussion_change_contexts_context ON discussion_change_contexts(context_type,context_id,seq)")
DISCUSSION_PIN_COLUMN = "pinned_at TEXT"
# A column of a discussion's first message: its author is who v22 counts as having added the tags
# the discussion had before.
_FIRST_MESSAGE = ("(SELECT m.{} FROM discussion_messages m WHERE m.discussion_id={} "
                  "ORDER BY m.created_at,m.id LIMIT 1)")
# What v22 writes as the person to open each repository's discussion. A first message that begins so
# and names the repository's ID in backticks marks the discussion as that repository's, so an upgrade
# after the way back finds it again.
REPOSITORY_DISCUSSION_TITLE = "Repository: {name}"
REPOSITORY_DISCUSSION_OPENING = "Worklog opened this discussion for the repository **"
REPOSITORY_DISCUSSION_TEXT = REPOSITORY_DISCUSSION_OPENING + "{name}** (`{id}`)."


def add_discussion_tags(conn: sqlite3.Connection) -> None:
    """Widen discussion tags and their feed to every kind v22 names, pin discussions, link exact
    repository labels, and open a discussion for each repository that takes changes.

    Each tag a discussion already had keeps its row, now added by whoever wrote the discussion's
    first message, when the discussion was created. A free-text repository label becomes a tag of
    the one repository, merged ones aside, whose name it is exactly; the labels themselves stay (K8).
    """
    conn.execute("ALTER TABLE discussions ADD COLUMN " + DISCUSSION_PIN_COLUMN)
    conn.execute("ALTER TABLE discussion_contexts RENAME TO discussion_contexts_v21")
    conn.execute(DISCUSSION_CONTEXTS_TABLE)
    conn.execute("INSERT INTO discussion_contexts(discussion_id,context_type,context_id,home,added_by,added_by_kind,created_at) "
                 "SELECT o.discussion_id,o.context_type,o.context_id,0,"
                 f"COALESCE({_FIRST_MESSAGE.format('author_id', 'o.discussion_id')},'local-user'),"
                 f"COALESCE({_FIRST_MESSAGE.format('author_kind', 'o.discussion_id')},'human'),COALESCE(d.created_at,'') "
                 "FROM discussion_contexts_v21 o LEFT JOIN discussions d ON d.id=o.discussion_id")
    conn.execute("DROP TABLE discussion_contexts_v21")  # and its index, whose name the new one takes
    execute_schema(conn, DISCUSSION_CONTEXT_INDEXES)
    conn.execute("ALTER TABLE discussion_change_contexts RENAME TO discussion_change_contexts_v21")
    conn.execute(DISCUSSION_CHANGE_CONTEXTS_TABLE)
    conn.execute("INSERT INTO discussion_change_contexts(seq,context_type,context_id) "
                 "SELECT seq,context_type,context_id FROM discussion_change_contexts_v21")
    conn.execute("DROP TABLE discussion_change_contexts_v21")
    conn.execute(DISCUSSION_CHANGE_CONTEXT_INDEX)
    conn.execute("INSERT OR IGNORE INTO discussion_contexts(discussion_id,context_type,context_id,home,added_by,added_by_kind,created_at) "
                 "SELECT dr.discussion_id,'repository',r.id,0,"
                 f"COALESCE({_FIRST_MESSAGE.format('author_id', 'dr.discussion_id')},'local-user'),"
                 f"COALESCE({_FIRST_MESSAGE.format('author_kind', 'dr.discussion_id')},'human'),COALESCE(d.created_at,'') "
                 "FROM discussion_repos dr JOIN repositories r ON r.name=dr.repo AND r.merged_into IS NULL "
                 "LEFT JOIN discussions d ON d.id=dr.discussion_id "
                 "WHERE (SELECT count(*) FROM repositories o WHERE o.name=dr.repo AND o.merged_into IS NULL)=1")
    _open_repository_discussions(conn)


def _open_repository_discussions(conn: sqlite3.Connection) -> None:
    """Give each repository that isn't merged its own discussion. One that had it before the
    way back to v21, archived ones included, has that one again, found by its first
    message: written by the person as v22 opens one and naming the repository's ID, in a thread not
    already some repository's own. Otherwise an active repository's is opened, as the person, with
    the history, feed entry and search rows a discussion opened today has; an archived one gets its
    discussion when it is recovered."""
    stamp = now()
    local_date = today(setting(conn, "timezone", "America/Chicago"))
    first_text = _FIRST_MESSAGE.format("text", "d.id")
    for repository, name, archived in conn.execute("SELECT id,name,archived FROM repositories WHERE merged_into IS NULL "
                                                   "ORDER BY created_at,id").fetchall():
        found = conn.execute(
            "SELECT d.id FROM discussions d WHERE d.title LIKE 'Repository: %' "
            f"AND {_FIRST_MESSAGE.format('author_id', 'd.id')}='local-user' "
            f"AND substr({first_text},1,?)=? AND instr({first_text},?)>0 "
            "AND NOT EXISTS(SELECT 1 FROM discussion_contexts h WHERE h.discussion_id=d.id AND h.home=1) "
            "ORDER BY d.created_at,d.id LIMIT 1",
            (len(REPOSITORY_DISCUSSION_OPENING), REPOSITORY_DISCUSSION_OPENING, "(`" + repository + "`)")).fetchone()
        if found is not None:
            conn.execute("INSERT INTO discussion_contexts(discussion_id,context_type,context_id,home,added_by,added_by_kind,created_at) "
                         "VALUES(?,'repository',?,1,'local-user','human',?) "
                         "ON CONFLICT(discussion_id,context_type,context_id) DO UPDATE SET home=1", (found[0], repository, stamp))
            continue
        if archived:
            continue
        discussion, message, recorded = uid(), uid(), uid()
        title = REPOSITORY_DISCUSSION_TITLE.format(name=name)
        body = REPOSITORY_DISCUSSION_TEXT.format(name=name, id=repository)
        conn.execute("INSERT INTO discussions(id,title,archived,revision,created_at,updated_at) VALUES(?,?,0,1,?,?)",
                     (discussion, title, stamp, stamp))
        conn.execute("INSERT INTO discussion_contexts(discussion_id,context_type,context_id,home,added_by,added_by_kind,created_at) "
                     "VALUES(?,'repository',?,1,'local-user','human',?)", (discussion, repository, stamp))
        conn.execute("INSERT INTO discussion_messages(id,discussion_id,text,author_id,author_label,author_kind,created_at) "
                     "VALUES(?,?,?,'local-user','You','human',?)", (message, discussion, body, stamp))
        for entity, kind, text in ((discussion, "discussion", ""), (message, "discussion_message", body)):
            doc = conn.execute("INSERT INTO search_index(entity_id,type,title,body,owner_id,archived) VALUES(?,?,?,?,?,0)",
                               (entity, kind, title, text, discussion)).lastrowid
            conn.execute("INSERT INTO search_keys(entity_id,doc,type,owner_id) VALUES(?,?,?,?)", (entity, doc, kind, discussion))
        after = {"id": message, "discussionId": discussion, "text": body, "authorId": "local-user", "authorLabel": "You",
                 "authorKind": "human", "createdAt": stamp, "chatId": None, "onBehalfOfRoleId": None,
                 "ownershipGeneration": None, "request": None}
        conn.execute("INSERT INTO events(id,entity_id,kind,actor_id,actor_label,actor_kind,created_at,local_date,before_json,after_json) "
                     "VALUES(?,?,'discussion.create','local-user','You','human',?,?,'null',?)",
                     (recorded, message, stamp, local_date, json.dumps(after)))
        seq = conn.execute("INSERT INTO discussion_changes(event_id,kind,discussion_id,message_id,role_id,created_at) "
                           "VALUES(?,'discussion.create',?,?,NULL,?)", (recorded, discussion, message, stamp)).lastrowid
        conn.execute("INSERT INTO discussion_change_contexts(seq,context_type,context_id) VALUES(?,'repository',?)",
                     (seq, repository))



# v23 (consolidation step 4.4, B-09): four tables nothing references state what Worklog's code alone
# kept true of them. archived is 0 or 1, and a note or an attachment names an owner of a kind it can
# have. These are the table definitions, columns, indexes and refused rows as v23 defined them.
LEAF_TABLES = {
    "tasks": ("CREATE TABLE tasks(id TEXT PRIMARY KEY,item_id TEXT NOT NULL REFERENCES work_items(id),text TEXT NOT NULL,"
              "done INTEGER NOT NULL DEFAULT 0 CHECK(done IN(0,1)),archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),"
              "revision INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,"
              "position INTEGER NOT NULL DEFAULT 0 CHECK(position>=0))",
              "id,item_id,text,done,archived,revision,created_at,updated_at,position",
              "CREATE INDEX tasks_item ON tasks(item_id,archived);",
              "archived NOT IN (0,1)"),
    "notes": ("CREATE TABLE notes(id TEXT PRIMARY KEY,owner_type TEXT NOT NULL CHECK(owner_type IN('item','roadmap','step')),"
              "owner_id TEXT NOT NULL,title TEXT NOT NULL,text TEXT NOT NULL,archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),"
              "revision INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL,updated_at TEXT NOT NULL)",
              "id,owner_type,owner_id,title,text,archived,revision,created_at,updated_at",
              "CREATE UNIQUE INDEX notes_item_scratchpad ON notes(owner_id) WHERE owner_type='item' AND archived=0;"
              "CREATE INDEX notes_owner ON notes(owner_type,owner_id,archived);",
              "archived NOT IN (0,1) OR owner_type NOT IN ('item','roadmap','step')"),
    "file_references": ("CREATE TABLE file_references(id TEXT PRIMARY KEY,item_id TEXT NOT NULL REFERENCES work_items(id),"
                        "path TEXT NOT NULL,archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),"
                        "revision INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL)",
                        "id,item_id,path,archived,revision,created_at",
                        "CREATE INDEX file_references_item ON file_references(item_id,archived);",
                        "archived NOT IN (0,1)"),
    "attachments": ("CREATE TABLE attachments(id TEXT PRIMARY KEY,"
                    "owner_type TEXT NOT NULL CHECK(owner_type IN('item','roadmap','step','proposal','repository')),"
                    "owner_id TEXT NOT NULL,name TEXT NOT NULL,mime TEXT NOT NULL,size INTEGER NOT NULL,sha256 TEXT NOT NULL,"
                    "content BLOB NOT NULL,archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),"
                    "revision INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL)",
                    "id,owner_type,owner_id,name,mime,size,sha256,content,archived,revision,created_at",
                    "CREATE INDEX files_owner ON attachments(owner_type,owner_id,archived);",
                    "archived NOT IN (0,1) OR owner_type NOT IN ('item','roadmap','step','proposal','repository')"),
}


def add_leaf_constraints(conn: sqlite3.Connection) -> None:
    """Add LEAF_TABLES' CHECKs. No record changes: every row, rowid included, is as it was.

    A row the new CHECKs would refuse stops the upgrade, naming it, and nothing changes: Worklog never
    writes one, so it would come from outside Worklog. SQLite cannot add a CHECK to a table, so each
    table is renamed aside, made again under its own name, given its rows, then the old one is dropped
    with its indexes. Nothing references these tables, so the rename moves no reference. The copy
    leaves the old rows' pages free in the file, attachments' content among them, until
    `worklog compact` gives the space back.
    """
    refused = [f"{table} {identity}" for table, (_, _, _, rule) in LEAF_TABLES.items()
               for (identity,) in conn.execute(f"SELECT id FROM {table} WHERE {rule} ORDER BY id")]
    if refused:
        # A ValueError, as upgrade's own refusal is, so `worklog restore` says it rather than failing.
        raise ValueError(f"{len(refused)} records break rules this version adds, so the database was not changed: "
                         + ", ".join(refused[:5]) + (" and more" if len(refused) > 5 else "")
                         + ". Each must be archived 0 or 1, and a note or attachment needs an owner type it can have")
    for table, (definition, columns, indexes, _) in LEAF_TABLES.items():
        conn.execute(f"ALTER TABLE {table} RENAME TO {table}_v22")
        conn.execute(definition)
        conn.execute(f"INSERT INTO {table}(rowid,{columns}) SELECT rowid,{columns} FROM {table}_v22 ORDER BY rowid")
        conn.execute(f"DROP TABLE {table}_v22")  # and its indexes
        execute_schema(conn, indexes)


def link_chat_labels(conn: sqlite3.Connection) -> None:
    """Link each tracked chat to the one repository, merged ones aside, whose name a label of it is
    exactly, as v22 tagged discussions (K8). It only adds links: the labels stay as they are, read
    only from now on, a link a chat already has stays, and no record or revision changes. A label
    that names no repository, or two, stays a label alone."""
    named: dict[str, list[str]] = {}
    for identity, name in conn.execute("SELECT id,name FROM repositories WHERE merged_into IS NULL"):
        named.setdefault(name, []).append(identity)
    links = set()
    for chat, labels in conn.execute("SELECT id,repos FROM agent_chats"):
        try:
            values = json.loads(labels)
        except (ValueError, RecursionError):
            continue  # Worklog writes a JSON list; anything else names nothing to link.
        for label in values if isinstance(values, list) else []:
            if isinstance(label, str) and len(named.get(label, [])) == 1:
                links.add((chat, named[label][0]))
    stamp = now()
    conn.executemany("INSERT OR IGNORE INTO chat_repositories(chat_id,repository_id,created_at) VALUES(?,?,?)",
                     [(chat, repository, stamp) for chat, repository in sorted(links)])


def drop_plan_imports(conn: sqlite3.Connection) -> None:
    """Drop the HTML plan import's table (v25, decision R1 in docs/ROADMAPS-RETHINK.md), with the
    original files and previews it holds. A roadmap an import made is an ordinary roadmap and stays,
    and so do the events an import wrote. The pre-migration backup keeps the table as it was."""
    conn.execute("DROP TABLE IF EXISTS plan_imports")


def drop_tasks(conn: sqlite3.Connection) -> None:
    """Drop work item checklists (v26, step 0.3 of docs/ROADMAPS-RETHINK.md): the tasks table, its
    index and every task in it. The work items stay, and so do the events a task wrote. Nothing
    references tasks. The pre-migration backup keeps the table as it was."""
    conn.execute("DROP TABLE IF EXISTS tasks")  # and its index


def drop_releases(conn: sqlite3.Connection) -> None:
    """Drop Releases (v28, step 0.5 of docs/ROADMAPS-RETHINK.md): the releases, release_contents and
    release_checks tables with their indexes and every row in them, the search rows of releases and
    their checks, and every discussion tag of a release with the feed's record of it. The two tag
    CHECKs keep 'release' (decision R6), so no table is rebuilt. The records a release held stay, and
    so do GitHub references and the events a release wrote. The pre-migration backup keeps the
    tables as they were."""
    conn.execute("DELETE FROM discussion_change_contexts WHERE context_type='release'")
    conn.execute("DELETE FROM discussion_contexts WHERE context_type='release'")
    conn.execute("DELETE FROM search_index WHERE type IN ('release','release_check')")
    conn.execute("DELETE FROM search_keys WHERE type IN ('release','release_check')")
    # The tables that name a release go first, so dropping releases deletes no row a foreign key names.
    for table in ("release_checks", "release_contents", "releases"):
        conn.execute(f"DROP TABLE IF EXISTS {table}")  # and its indexes


def drop_agent_links(conn: sqlite3.Connection) -> None:
    """Drop agent ties (v29, step 0.6 of docs/ROADMAPS-RETHINK.md): the agent_links table, its index and
    every tie in it. The agents and the records they were tied to stay, and so do the agent.link and
    agent.unlink events a tie wrote. Nothing references agent_links, and no search row is a tie's. The
    pre-migration backup keeps the table as it was."""
    conn.execute("DROP TABLE IF EXISTS agent_links")  # and its index


def drop_chat_messages(conn: sqlite3.Connection) -> None:
    """Drop messaging agents from a chat (v30, step 0.7 of docs/ROADMAPS-RETHINK.md): the messages the
    person wrote into tracked chats, their deliveries and the person's confirmations of who works in
    each chat, every row of them. Deliveries go first, as they reference messages. The tracked chats,
    the agents registered with them and their runs stay, and so do the chat.message, delivery and
    confirmation events in history. No other table references these, and no search row is theirs.
    The retry receipts of the calls that wrote them age out after 14 days, as every receipt does. The
    pre-migration backup keeps the tables as they were."""
    for table in ("chat_message_deliveries", "chat_messages", "chat_confirmations"):
        conn.execute(f"DROP TABLE IF EXISTS {table}")  # and its index


def add_step_outcomes(conn: sqlite3.Connection) -> None:
    """Give each roadmap step an outcome (v31): what the step's work produces, the goal it is done
    for. Every step starts with none, so no record changes."""
    conn.execute("ALTER TABLE steps ADD COLUMN outcome TEXT NOT NULL DEFAULT ''")


# v33: what agents report they produced on their participation, when a request's target first saw
# it, and a request's deadline and escalation to the person.
REACHABILITY_SCHEMA = """
CREATE TABLE participation_outputs(id TEXT PRIMARY KEY,participation_id TEXT NOT NULL REFERENCES participations(id),repository_id TEXT NOT NULL REFERENCES repositories(id),kind TEXT NOT NULL CHECK(kind IN('pr','commit')),reference TEXT NOT NULL,url TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,UNIQUE(participation_id,repository_id,kind,reference));
CREATE INDEX participation_outputs_reference ON participation_outputs(kind,reference);
CREATE INDEX participation_outputs_repository ON participation_outputs(repository_id,participation_id);
CREATE TABLE discussion_seen(target_id TEXT NOT NULL REFERENCES discussion_targets(id),actor_id TEXT NOT NULL,seen_at TEXT NOT NULL,PRIMARY KEY(target_id,actor_id));
ALTER TABLE discussion_requests ADD COLUMN deadline_at TEXT;
ALTER TABLE discussion_requests ADD COLUMN urgent INTEGER NOT NULL DEFAULT 0 CHECK(urgent IN(0,1));
ALTER TABLE discussion_requests ADD COLUMN escalated_at TEXT;
CREATE INDEX discussion_requests_deadline ON discussion_requests(deadline_at) WHERE state='pending' AND deadline_at IS NOT NULL AND escalated_at IS NULL;
"""


# v34: repository slot policies, active/queued leases, and dispatch-time session queue.
LEASE_SLOT_SCHEMA = """
CREATE TABLE repository_slot_policies(repository_id TEXT PRIMARY KEY REFERENCES repositories(id),max_active_leases INTEGER NOT NULL DEFAULT 2 CHECK(max_active_leases>=0),default_ttl_seconds INTEGER NOT NULL DEFAULT 1800 CHECK(default_ttl_seconds BETWEEN 300 AND 14400),base_checkout_path TEXT NOT NULL DEFAULT '',slot_root_path TEXT NOT NULL DEFAULT '',default_branch TEXT NOT NULL DEFAULT 'main',base_readonly INTEGER NOT NULL DEFAULT 0 CHECK(base_readonly IN(0,1)),auto_rescue_dirty INTEGER NOT NULL DEFAULT 1 CHECK(auto_rescue_dirty IN(0,1)),revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),updated_at TEXT NOT NULL);
CREATE TABLE repository_leases(id TEXT PRIMARY KEY,repository_id TEXT NOT NULL REFERENCES repositories(id),agent_id TEXT REFERENCES communication_agents(id),credential_id TEXT REFERENCES credentials(id),run_id TEXT REFERENCES agent_runs(id),provider TEXT NOT NULL DEFAULT '',chat_id TEXT NOT NULL DEFAULT '',holder_label TEXT NOT NULL DEFAULT '',slot_index INTEGER CHECK(slot_index IS NULL OR slot_index>=1),worktree_path TEXT NOT NULL DEFAULT '',branch TEXT NOT NULL DEFAULT '',mode TEXT NOT NULL DEFAULT 'shared' CHECK(mode IN('shared','exclusive')),state TEXT NOT NULL CHECK(state IN('queued','offered','active','released','expired','expired_dirty','revoked','cancelled')),priority TEXT NOT NULL DEFAULT 'normal' CHECK(priority IN('normal','pr_fixup','wave','incident')),queue_seq INTEGER NOT NULL,reason TEXT NOT NULL DEFAULT '',requested_at TEXT NOT NULL,offered_at TEXT,acquired_at TEXT,last_heartbeat_at TEXT NOT NULL,expires_at TEXT,released_at TEXT,release_reason TEXT,rescue_ref TEXT NOT NULL DEFAULT '',revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1));
CREATE INDEX repository_leases_repo_state ON repository_leases(repository_id,state,queue_seq);
CREATE INDEX repository_leases_agent_state ON repository_leases(agent_id,state);
CREATE INDEX repository_leases_run ON repository_leases(run_id,state);
CREATE UNIQUE INDEX repository_leases_active_slot ON repository_leases(repository_id,slot_index) WHERE state IN('offered','active','expired_dirty') AND slot_index IS NOT NULL;
CREATE UNIQUE INDEX repository_leases_active_branch ON repository_leases(repository_id,branch) WHERE state IN('offered','active') AND branch<>'';
CREATE UNIQUE INDEX repository_leases_active_worktree ON repository_leases(repository_id,worktree_path) WHERE state IN('offered','active','expired_dirty') AND worktree_path<>'';
CREATE TABLE dispatch_queue(id TEXT PRIMARY KEY,item_id TEXT NOT NULL REFERENCES work_items(id),repository_id TEXT NOT NULL REFERENCES repositories(id),lease_id TEXT NOT NULL UNIQUE REFERENCES repository_leases(id),provider TEXT NOT NULL CHECK(provider IN('codex','claude','antigravity')),requested_branch TEXT NOT NULL DEFAULT '',prompt TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN('queued','provisioning','preparing','ready','ready_manual','failed','cancelled')),session_id TEXT,chat_record_id TEXT REFERENCES agent_chats(id),model TEXT NOT NULL DEFAULT '',message TEXT NOT NULL DEFAULT '',process_token TEXT NOT NULL DEFAULT '',revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE INDEX dispatch_queue_repo_status ON dispatch_queue(repository_id,status,created_at);
CREATE INDEX dispatch_queue_item ON dispatch_queue(item_id,created_at);
"""


# v35: repository WIP/tier/dependencies, step-repository links & work classification, direct step
# participation linkage, and synchronized release/contract waves with upstream freezes and re-pins.
REPO_WAVE_EXECUTION_SCHEMA = """
ALTER TABLE repositories ADD COLUMN wip_cap INTEGER CHECK(wip_cap IS NULL OR wip_cap>=1);
ALTER TABLE repositories ADD COLUMN tier INTEGER CHECK(tier IS NULL OR tier BETWEEN 1 AND 9);
ALTER TABLE steps ADD COLUMN work_class TEXT NOT NULL DEFAULT '' CHECK(work_class IN('','stabilization','critical_path','standard','refactor','gate'));
ALTER TABLE participations ADD COLUMN step_id TEXT REFERENCES steps(id);
CREATE INDEX participations_step ON participations(step_id,released_at);
CREATE TABLE repository_dependencies(upstream_id TEXT NOT NULL REFERENCES repositories(id),downstream_id TEXT NOT NULL REFERENCES repositories(id),created_at TEXT NOT NULL,PRIMARY KEY(upstream_id,downstream_id),CHECK(upstream_id<>downstream_id));
CREATE INDEX repository_dependencies_downstream ON repository_dependencies(downstream_id,upstream_id);
CREATE TABLE step_repositories(step_id TEXT NOT NULL REFERENCES steps(id),repository_id TEXT NOT NULL REFERENCES repositories(id),position INTEGER,created_at TEXT NOT NULL,PRIMARY KEY(step_id,repository_id));
CREATE INDEX step_repositories_repository ON step_repositories(repository_id,position,step_id);
CREATE TABLE waves(id TEXT PRIMARY KEY,roadmap_id TEXT NOT NULL REFERENCES roadmaps(id),name TEXT NOT NULL,summary TEXT NOT NULL DEFAULT '',status TEXT NOT NULL DEFAULT 'planning' CHECK(status IN('planning','active','completed','cancelled')),position INTEGER NOT NULL DEFAULT 0,discussion_id TEXT REFERENCES discussions(id),archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),created_at TEXT NOT NULL,updated_at TEXT NOT NULL,activated_at TEXT,completed_at TEXT);
CREATE INDEX waves_roadmap ON waves(roadmap_id,archived,position);
CREATE TABLE wave_steps(wave_id TEXT NOT NULL REFERENCES waves(id),step_id TEXT NOT NULL REFERENCES steps(id),position INTEGER NOT NULL DEFAULT 0,added_at TEXT NOT NULL,PRIMARY KEY(wave_id,step_id));
CREATE INDEX wave_steps_step ON wave_steps(step_id);
CREATE TABLE wave_repositories(wave_id TEXT NOT NULL REFERENCES waves(id),repository_id TEXT NOT NULL REFERENCES repositories(id),tier INTEGER NOT NULL DEFAULT 2 CHECK(tier BETWEEN 1 AND 9),freeze_status TEXT NOT NULL DEFAULT 'open' CHECK(freeze_status IN('open','batching','frozen')),frozen_ref TEXT NOT NULL DEFAULT '',frozen_at TEXT,frozen_by_label TEXT NOT NULL DEFAULT '',notes TEXT NOT NULL DEFAULT '',revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),updated_at TEXT NOT NULL,PRIMARY KEY(wave_id,repository_id));
CREATE INDEX wave_repositories_repo ON wave_repositories(repository_id,wave_id);
CREATE TABLE wave_repins(wave_id TEXT NOT NULL REFERENCES waves(id),upstream_repo_id TEXT NOT NULL REFERENCES repositories(id),consumer_repo_id TEXT NOT NULL REFERENCES repositories(id),status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN('pending','in_progress','verified','waived')),pinned_ref TEXT NOT NULL DEFAULT '',pr_url TEXT NOT NULL DEFAULT '',commit_sha TEXT NOT NULL DEFAULT '',reported_by_label TEXT NOT NULL DEFAULT '',verified_at TEXT,revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),updated_at TEXT NOT NULL,PRIMARY KEY(wave_id,upstream_repo_id,consumer_repo_id),CHECK(upstream_repo_id<>consumer_repo_id));
CREATE INDEX wave_repins_consumer ON wave_repins(consumer_repo_id,wave_id);
"""


def execute_schema(conn: sqlite3.Connection, schema: str) -> None:
    """Unlike executescript, preserve the caller's transaction and rollback boundary."""
    for statement in filter(str.strip, schema.split(";")):
        conn.execute(statement)


def upgrade(conn: sqlite3.Connection) -> None:
    """Upgrade an accepted older version to the current shape atomically inside the caller's transaction.

    Credential IDs, proposal authors, receipts (beyond the date v11 gives them), and legacy
    chat repository labels are deliberately unchanged. No repository names are guessed or imported:
    v22 and v24 link a label only to the one repository it names exactly.
    The one record v13 changes is a chat message still waiting for an identity that isn't bound to
    the chat: that delivery ends, with the reason 'unconfirmed'. v14 gives every task its place in
    its work item's list, the one it was listed in, and changes nothing else about it. v15 lets a
    work item wait and changes no record. v16 records what each approved proposal was applied to
    and changes no record either. v17 adds agent ties, which start empty, and changes no record.
    v18 records the directory each agent registered from, unknown for those registered before it,
    and changes no record. v19 adds releases, which start empty, and changes no record.
    v20 adds reminders, which start empty too, and changes no record either. v21 gives each day's
    reflection its own revision, starting at the day's, and changes no record. v22 lets a discussion
    be tagged with more kinds of record and pinned, tags each discussion with the one repository a
    repository label of it names exactly, and is the first to add records: it opens the discussion
    of each repository that takes changes. v23 adds CHECKs to tasks, notes, file references and
    attachments, and changes no record. v24 links each tracked chat to the one repository a label of
    it names exactly, as v22 tagged discussions; the labels stay, and no record changes. v25 drops
    the HTML plan import's table, with the files it holds, and changes no other record. v26 drops
    work item checklists, every task with them, and changes no other record. v27 drops Reminders,
    every reminder and its search row with them, and changes no other record. v28 drops Releases,
    every release and check with their search rows, and every discussion tag of a release, and
    changes no other record. v29 drops agent ties, every tie with them, and changes no other record.
    v30 drops chat messages, their deliveries and chat confirmations, and changes no other record.
    v31 gives each roadmap step an outcome, empty to start, and changes no record.
    v32 gives pull requests a submitter, unknown for existing references.
    v33 adds what agents report they produced, when a request's target first saw it, and a
    request's deadline; each starts empty, and no record changes.
    v46 adds the Azure Boards state last read for a linked work item; the table starts empty, and
    no record changes.
    """
    version = conn.execute("PRAGMA user_version").fetchone()[0]
    if version == SCHEMA_VERSION:
        return
    if version not in UPGRADABLE_VERSIONS:
        raise ValueError(f"Unsupported database schema version {version}")
    from .discussions import assign_missing_avatars

    tables = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    # v2, and v1 databases that already hold discussions, predate avatars.
    if "communication_agents" in tables and "avatar" not in {row[1] for row in conn.execute("PRAGMA table_info(communication_agents)")}:
        conn.execute("ALTER TABLE communication_agents ADD COLUMN " + AGENT_AVATAR_COLUMN.removeprefix(", "))
    if version == 1:
        _upgrade_v1(conn, tables)
    assign_missing_avatars(conn)
    if version < 4:
        execute_schema(conn, CHAT_MESSAGE_SCHEMA)
    if version < 5:
        execute_schema(conn, TICKET_SCHEMA)
    if version < 6:
        add_remote_identity(conn)
    if version < 7:
        add_repository_provenance(conn)
    if version < 8:
        add_item_scratchpads(conn)
    if version < 9:
        execute_schema(conn, RESOURCE_SCHEMA)  # resources start empty
    if version < 10:
        add_person_details(conn)
    if version < 11:
        add_search_keys_and_receipt_dates(conn)
    if version < 12:
        add_decision_state(conn)
    if version < 13:
        add_chat_confirmations(conn)
    if version < 14:
        add_task_positions(conn)
    if version < 15:
        add_waiting_status(conn)
    if version < 16:
        add_proposal_targets(conn)
    if version < 17:
        execute_schema(conn, AGENT_LINKS_SCHEMA)
    if version < 18:
        add_registration_directories(conn)
    if version < 19:
        execute_schema(conn, RELEASE_SCHEMA)
    if version < 20:
        execute_schema(conn, REMINDER_SCHEMA)
    if version < 21:
        add_reflection_revisions(conn)
    if version < 22:
        add_discussion_tags(conn)
    if version < 23:
        add_leaf_constraints(conn)
    if version < 24:
        link_chat_labels(conn)
    if version < 25:
        drop_plan_imports(conn)
    if version < 26:
        drop_tasks(conn)
    if version < 28:
        drop_releases(conn)
    if version < 29:
        drop_agent_links(conn)
    if version < 30:
        drop_chat_messages(conn)
    if version < 31:
        add_step_outcomes(conn)
    if version < 32:
        conn.execute("ALTER TABLE github_refs ADD COLUMN submitted_by TEXT NOT NULL DEFAULT ''")
    if version < 33:
        execute_schema(conn, REACHABILITY_SCHEMA)
    if version < 34:
        execute_schema(conn, LEASE_SLOT_SCHEMA)
    if version < 35:
        execute_schema(conn, REPO_WAVE_EXECUTION_SCHEMA)
    if version < 36:
        conn.execute("ALTER TABLE discussion_messages ADD COLUMN reply_to_message_id TEXT REFERENCES discussion_messages(id)")
        execute_schema(conn, PUSH_DELIVERY_SCHEMA)
    if version < 37:
        execute_schema(conn, DEPENDENCIES_SCHEMA)
    if version < 38:
        execute_schema(conn, WORKTREE_CLAIMS_SCHEMA)
    if version < 39:
        execute_schema(conn, DELIVERABLES_SCHEMA)
    if version < 40:
        execute_schema(conn, STEP_GATES_SCHEMA)
    if version < 41:
        execute_schema(conn, STEP_BLOCKERS_SCHEMA)
    if version < 42:
        upgrade_v42_step_dispatches(conn)
    if version < 43:
        execute_schema(conn, NOTES_METADATA_SCHEMA)
    if version < 44:
        execute_schema(conn, ROADMAP_TODOS_SCHEMA)
    if version < 45:
        execute_schema(conn, RESOURCE_ATTACHMENTS_SCHEMA)
    if version < 46:
        execute_schema(conn, BOARDS_STATES_SCHEMA)
    if version < 47:
        upgrade_v47_simplify(conn)
    if version < 48:
        execute_schema(conn, APPROVALS_SCHEMA)
    if version < 49:
        # The reason the person gave for returning or rejecting a proposal; every proposal starts without one.
        conn.execute("ALTER TABLE proposals ADD COLUMN decision_reason TEXT NOT NULL DEFAULT ''")
    if version < 50:
        # A message Worklog posts itself, such as a notice to a proposal's agent, is marked automatic.
        # The notices posted before were the person's: the opening message of each notice thread.
        conn.execute("ALTER TABLE discussion_messages ADD COLUMN automatic INTEGER NOT NULL DEFAULT 0 "
                     "CHECK(automatic IN(0,1))")
        conn.execute("""UPDATE discussion_messages SET automatic=1 WHERE author_id='local-user' AND text LIKE 'Proposal **%'
                        AND rowid IN (SELECT min(m.rowid) FROM discussion_messages m JOIN discussions d ON d.id=m.discussion_id
                                      WHERE d.title LIKE 'Plan changed — re-review proposal: %'
                                         OR d.title LIKE 'Proposal returned to draft: %'
                                      GROUP BY m.discussion_id)""")
    if version < 51:
        # Sibling order for top-level roadmaps and sub-roadmaps under each parent.
        # Existing rows keep their prior (created_at, id) order within each parent.
        conn.execute("ALTER TABLE roadmaps ADD COLUMN position INTEGER NOT NULL DEFAULT 0 CHECK(position>=0)")
        positions: dict[str | None, int] = {}
        for row in conn.execute("SELECT id,parent_id FROM roadmaps ORDER BY created_at,id").fetchall():
            parent_id = row[1]
            pos = positions.get(parent_id, 0)
            conn.execute("UPDATE roadmaps SET position=? WHERE id=?", (pos, row[0]))
            positions[parent_id] = pos + 1
    # v27 through v51 shipped without the table. Earlier databases keep their reminders and search rows.
    if 27 <= version < 52:
        execute_schema(conn, REMINDER_SCHEMA)
    if version < 54:
        execute_schema(conn, """
CREATE TABLE diagrams(id TEXT PRIMARY KEY,title TEXT NOT NULL,revision INTEGER NOT NULL,archived INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL);
CREATE TABLE diagram_versions(diagram_id TEXT NOT NULL REFERENCES diagrams(id),revision INTEGER NOT NULL,document TEXT NOT NULL,author TEXT NOT NULL,summary TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(diagram_id,revision));
CREATE TABLE diagram_refs(diagram_id TEXT NOT NULL REFERENCES diagrams(id),target TEXT NOT NULL,component TEXT NOT NULL,PRIMARY KEY(diagram_id,target,component));
CREATE INDEX diagram_targets ON diagram_refs(target);
""")
    if version < 53:
        execute_schema(conn, RISK_SCHEMA)
    if version < 55:
        execute_schema(conn, REPOSITORY_SECTIONS_V55_SCHEMA)
    if version < 56:
        # Derived data only: each repository becomes a record the header's search finds.
        from . import search
        search.index_repository(conn)
    if version < 57:
        execute_schema(conn, REPOSITORY_SECTIONS_DEPENDENCIES_SCHEMA)
    conn.execute(f"PRAGMA user_version={SCHEMA_VERSION}")


def upgrade_v47_simplify(conn: sqlite3.Connection) -> None:
    """v47: preserve open gates on unfinished steps and active/planning wave notes as plain Markdown notes,
    then drop step_gates, waves (+ wave_*), file_references, and retired discussion request tables."""
    from . import search

    stamp = now()
    # Preserve open, non-archived gates on active, unfinished steps (leaf not done, or parent with any
    # non-done active descendant leaf) of non-archived roadmaps as plain reference notes on the step.
    gate_rows = conn.execute(
        """
        WITH RECURSIVE unfinished_steps(id) AS (
            SELECT s.id FROM steps s
            JOIN roadmaps r ON r.id = s.roadmap_id
            WHERE r.archived = 0 AND s.retired = 0 AND s.status != 'done'
              AND NOT EXISTS (SELECT 1 FROM steps c WHERE c.parent_id = s.id AND c.retired = 0)
            UNION
            SELECT p.id FROM steps p
            JOIN unfinished_steps u ON p.id = (SELECT parent_id FROM steps WHERE id = u.id)
            WHERE p.retired = 0
        )
        SELECT g.step_id, g.title, g.criteria, g.human_only
        FROM step_gates g
        JOIN unfinished_steps u ON u.id = g.step_id
        WHERE g.archived = 0 AND g.status = 'open'
        ORDER BY g.step_id, g.position, g.created_at, g.id
        """
    ).fetchall()
    gates_by_step: dict[str, list[str]] = {}
    for step_id, title, criteria, human_only in gate_rows:
        line = f"- [ ] **{title}**"
        if criteria and criteria.strip():
            line += f" — {criteria.strip()}"
        if human_only:
            line += " _(human sign-off)_"
        gates_by_step.setdefault(step_id, []).append(line)
    for step_id, lines in gates_by_step.items():
        note_id = uid()
        note_title = "Completion checklist (migrated from gates)"
        body = "\n".join(lines)
        conn.execute(
            "INSERT INTO notes(id,owner_type,owner_id,title,text,archived,revision,created_at,updated_at,pinned_at,kind) "
            "VALUES(?,?,?,?,?,0,1,?,?,NULL,'reference')",
            (note_id, "step", step_id, note_title, body, stamp, stamp),
        )
        search.put(conn, note_id, "note", note_title, f"{body}\n\nreference", step_id, False, replace=False)

    # Preserve non-archived planning/active wave summaries on non-archived roadmaps as a roadmap note.
    wave_rows = conn.execute(
        """
        SELECT w.roadmap_id, w.name, w.summary, w.status
        FROM waves w
        JOIN roadmaps r ON r.id = w.roadmap_id
        WHERE w.archived = 0 AND r.archived = 0 AND w.status IN ('planning', 'active')
        ORDER BY w.roadmap_id, w.position, w.created_at, w.id
        """
    ).fetchall()
    waves_by_roadmap: dict[str, list[str]] = {}
    for roadmap_id, name, summary, status in wave_rows:
        line = f"- **{name}** ({status})"
        if summary and summary.strip():
            line += f": {summary.strip()}"
        waves_by_roadmap.setdefault(roadmap_id, []).append(line)
    for roadmap_id, lines in waves_by_roadmap.items():
        note_id = uid()
        note_title = "Wave notes (migrated)"
        body = "\n".join(lines)
        conn.execute(
            "INSERT INTO notes(id,owner_type,owner_id,title,text,archived,revision,created_at,updated_at,pinned_at,kind) "
            "VALUES(?,?,?,?,?,0,1,?,?,NULL,'reference')",
            (note_id, "roadmap", roadmap_id, note_title, body, stamp, stamp),
        )
        search.put(conn, note_id, "note", note_title, f"{body}\n\nreference", roadmap_id, False, replace=False)

    for table in (
        "step_gates",
        "wave_repins",
        "wave_repositories",
        "wave_steps",
        "waves",
        "file_references",
        "discussion_seen",
        "discussion_acknowledgements",
        "discussion_targets",
        "discussion_requests",
    ):
        conn.execute(f"DROP TABLE IF EXISTS {table}")


def upgrade_v42_step_dispatches(conn: sqlite3.Connection) -> None:
    """v42: allow dispatch_queue to target either a work item or a roadmap step and track background launches."""
    conn.execute("ALTER TABLE dispatch_queue RENAME TO dispatch_queue_v41_old")
    conn.execute("DROP INDEX IF EXISTS dispatch_queue_repo_status")
    conn.execute("DROP INDEX IF EXISTS dispatch_queue_item")
    conn.execute(
        "CREATE TABLE dispatch_queue("
        "id TEXT PRIMARY KEY,"
        "item_id TEXT REFERENCES work_items(id),"
        "step_id TEXT REFERENCES steps(id),"
        "repository_id TEXT NOT NULL REFERENCES repositories(id),"
        "lease_id TEXT NOT NULL UNIQUE REFERENCES repository_leases(id),"
        "provider TEXT NOT NULL CHECK(provider IN('codex','claude','antigravity')),"
        "launch_mode TEXT NOT NULL DEFAULT 'prepare' CHECK(launch_mode IN('prepare','background')),"
        "permission_mode TEXT NOT NULL DEFAULT '',"
        "agent_id TEXT REFERENCES communication_agents(id),"
        "background_handle TEXT NOT NULL DEFAULT '',"
        "requested_branch TEXT NOT NULL DEFAULT '',"
        "prompt TEXT NOT NULL,"
        "status TEXT NOT NULL CHECK(status IN('queued','provisioning','preparing','running','ready','ready_manual','stopped','failed','cancelled')),"
        "session_id TEXT,"
        "chat_record_id TEXT REFERENCES agent_chats(id),"
        "model TEXT NOT NULL DEFAULT '',"
        "message TEXT NOT NULL DEFAULT '',"
        "process_token TEXT NOT NULL DEFAULT '',"
        "revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),"
        "created_at TEXT NOT NULL,"
        "updated_at TEXT NOT NULL,"
        "CHECK((item_id IS NOT NULL)<>(step_id IS NOT NULL)))"
    )
    conn.execute(
        "INSERT INTO dispatch_queue("
        "id,item_id,step_id,repository_id,lease_id,provider,launch_mode,permission_mode,agent_id,"
        "background_handle,requested_branch,prompt,status,session_id,chat_record_id,model,message,"
        "process_token,revision,created_at,updated_at) "
        "SELECT id,item_id,NULL,repository_id,lease_id,provider,'prepare','',NULL,'',"
        "requested_branch,prompt,status,session_id,chat_record_id,model,message,"
        "process_token,revision,created_at,updated_at FROM dispatch_queue_v41_old"
    )
    conn.execute("DROP TABLE dispatch_queue_v41_old")
    conn.execute("CREATE INDEX dispatch_queue_repo_status ON dispatch_queue(repository_id,status,created_at)")
    conn.execute("CREATE INDEX dispatch_queue_item ON dispatch_queue(item_id,created_at) WHERE item_id IS NOT NULL")
    conn.execute("CREATE INDEX dispatch_queue_step ON dispatch_queue(step_id,created_at) WHERE step_id IS NOT NULL")


def _upgrade_v1(conn: sqlite3.Connection, tables: set[str]) -> None:
    columns = {row[1] for row in conn.execute("PRAGMA table_info(work_items)")}
    if "roadmap_id" not in columns:
        conn.execute("ALTER TABLE work_items ADD COLUMN roadmap_id TEXT REFERENCES roadmaps(id)")
        conn.execute("UPDATE work_items SET roadmap_id=(SELECT roadmap_id FROM steps WHERE steps.id=work_items.step_id) WHERE step_id IS NOT NULL AND roadmap_id IS NULL")
    if not {"people", "person_links"} <= tables:
        execute_schema(conn, PEOPLE_SCHEMA)
    if not {"web_links", "agent_chats", "github_refs"} <= tables:
        execute_schema(conn, LINKS_CHATS_GITHUB_SCHEMA)
    chat_columns = {row[1] for row in conn.execute("PRAGMA table_info(agent_chats)")}
    if "provider" not in chat_columns:
        for column in AGENT_CHAT_COLUMNS.split(", ")[1:]:
            conn.execute("ALTER TABLE agent_chats ADD COLUMN " + column)
    if "chat_steps" not in tables:
        execute_schema(conn, CHAT_STEPS_SCHEMA)
    if "parent_id" not in {row[1] for row in conn.execute("PRAGMA table_info(roadmaps)")}:
        conn.execute("ALTER TABLE roadmaps ADD COLUMN parent_id TEXT REFERENCES roadmaps(id)")
    if not {"roadmap_questions", "roadmap_decisions"} <= tables:
        execute_schema(conn, QUESTIONS_DECISIONS_SCHEMA)
    add_discussions(conn)
    execute_schema(conn, COORDINATION_SCHEMA)


def invalidate_restored_presence(conn: sqlite3.Connection, stamp: str) -> None:
    """Retain reports while ending restored presence and invalidating pending push delivery."""
    conn.execute("UPDATE participations SET released_at=?,release_reason='restore',updated_at=?,revision=revision+1 WHERE released_at IS NULL", (stamp, stamp))
    conn.execute("UPDATE agent_runs SET ended_at=?,end_reason='restore',updated_at=?,revision=revision+1 WHERE ended_at IS NULL", (stamp, stamp))
    conn.execute("UPDATE repository_leases SET state='released',released_at=?,release_reason='restore',revision=revision+1 WHERE state IN('offered','active')", (stamp,))
    conn.execute("UPDATE repository_leases SET state='cancelled',released_at=?,release_reason='restore',revision=revision+1 WHERE state='queued'", (stamp,))
    conn.execute("UPDATE dispatch_queue SET status='cancelled',message='Cancelled on restore',updated_at=?,revision=revision+1 WHERE status IN('queued','provisioning','preparing')", (stamp,))
    conn.execute("UPDATE dispatch_queue SET status='stopped',message='Stopped on restore',updated_at=?,revision=revision+1 WHERE status='running'", (stamp,))
    conn.execute("UPDATE push_enrollments SET disabled_at=COALESCE(disabled_at,?),updated_at=?", (stamp, stamp))
    conn.execute("UPDATE push_deliveries SET state='cancelled',updated_at=?,outcome_at=? WHERE state IN('pending','unavailable')", (stamp, stamp))
    conn.execute("UPDATE push_deliveries SET state='uncertain',updated_at=?,outcome_at=? WHERE state='claimed'", (stamp, stamp))
