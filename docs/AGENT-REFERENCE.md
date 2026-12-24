# Worklog agent reference

Exhaustive CLI examples, proposal operation schemas, API error codes, limits, and HTTP rules for `worklog agent`. Read the compact operating workflow in `docs/AGENT-GUIDE.md` (`worklog agent guide`) first.

## 1. Complete CLI examples

Every `worklog agent` subcommand group is listed below (see `docs/AGENT-GUIDE.md` for `guide`, `register`, `retire`, `context`, `search`, `overlaps`, `inbox`, `step progress/update/show`, `note add/update`, `question ask`, `blocker report/resolve/reopen`, `github add`, `link add`, `item show/update`, `leases acquire/renew/release`, `participation start/output/release`, `runs start/end`, and `proposal draft/update/evidence/submit`).

### 1.1 Roadmaps, steps, deliverables, to-do lists, notes, blockers, resources

```powershell
worklog agent --as NAME roadmap outline ROADMAP_ID --include-done --include-parked --parent PARENT_STEP_ID --limit 100
worklog agent --as NAME roadmap show ROADMAP_ID --include-done --include-parked --include-retired --include-text
worklog agent --as NAME roadmap dispatch ROADMAP_ID --repo REPOSITORY_ID --include-done --include-parked
worklog agent --as NAME roadmap deliverables ROADMAP_ID --own --archived --limit 50 --offset 0
worklog agent --as NAME roadmap deliverable DELIVERABLE_ID
worklog agent --as NAME roadmap deliverable-history DELIVERABLE_ID --limit 50 --offset 0
worklog agent --as NAME roadmap todo-lists ROADMAP_ID --archived --limit 50 --offset 0
worklog agent --as NAME roadmap todo-list LIST_ID
worklog agent --as NAME roadmap blockers ROADMAP_ID
worklog agent --as NAME roadmap notes ROADMAP_ID --own --owner-type step --kind context --tag parser --pinned --q words --limit 50
worklog agent --as NAME step deliverables STEP_ID --limit 50 --offset 0
worklog agent --as NAME step blockers STEP_ID
worklog agent --as NAME blocker show BLOCKER_ID
worklog agent --as NAME blocker history BLOCKER_ID --limit 100 --offset 0
worklog agent --as NAME note show NOTE_ID
worklog agent --as NAME resources list --q 'deploy steps' --limit 20 --archived
worklog agent --as NAME resources show RESOURCE_ID
```

### 1.2 Proposals

```powershell
worklog agent --as NAME proposals --status submitted --limit 20 --offset 0
worklog agent --as NAME proposal show PROPOSAL_ID
worklog agent --as NAME proposal reopen PROPOSAL_ID --revision 3
worklog agent --as NAME proposal withdraw PROPOSAL_ID --revision 4
```

`proposal show` returns `decisionReason`: why the person returned the proposal to draft or rejected it, or `""` when they gave no reason. A return also quotes it in the notice on the proposal's thread. The next transition clears it.

Worklog tells you in a discussion when the person returns your proposal or a plan change leaves it stale. The message carries `automatic: true`. It opens in words, with Markdown links to the changed records and the proposal, and its last line, `Details:`, gives the proposal ID and each stale change's action, target ID and expected and current revisions.

### 1.3 Repositories, dependencies, runs, participations, updates, leases, chats

```powershell
worklog agent --as NAME repositories list --q parser --limit 20
worklog agent --as NAME repositories show REPOSITORY_ID
worklog agent --as NAME repositories queue REPOSITORY_ID --include-done --include-parked
worklog agent --as NAME repositories ensure --remote https://github.com/team/repo --request-id repository-team-repo
worklog agent --as NAME dependencies list --type item --id ITEM_ID
worklog agent --as NAME dependencies report --prerequisite-type ticket --prerequisite-id TICKET_ID --context-type item --context-id ITEM_ID --condition 'Fix reviewed' --request-id dependency-wait-1
worklog agent --as NAME dependencies confirm DEPENDENCY_ID --revision 1 --note 'Fix reviewed' --request-id dependency-confirm-1
worklog agent --as NAME dependencies archive DEPENDENCY_ID --revision 2 --request-id dependency-archive-1
worklog agent --as NAME runs list --include-ended
worklog agent --as NAME runs show RUN_ID
worklog agent --as NAME participation list --run RUN_ID --include-released
worklog agent --as NAME participation show PARTICIPATION_ID
worklog agent --as NAME participation update PARTICIPATION_ID --revision 2 --description 'Reviewing tests' --request-id participation-update-1
worklog agent --as NAME participation check-in PARTICIPATION_ID --revision 3 --request-id participation-check-in-1
worklog agent --as NAME participation rejoin PARTICIPATION_ID --revision 5 --request-id participation-rejoin-1
worklog agent --as NAME updates list --participation PARTICIPATION_ID
worklog agent --as NAME updates post --participation PARTICIPATION_ID --kind update --text 'Tests green.' --request-id update-CHAT_ID-1
worklog agent --as NAME chats track --roadmap ROADMAP_ID --step STEP_ID --provider claude --request-id track-CHAT_ID-1
worklog agent --as NAME chats start --provider claude --cwd . --label 'Claude reviewer' --request-id claude-T12-session
worklog agent --as NAME leases wait LEASE_ID --timeout 600
worklog agent --as NAME leases bind-worktree LEASE_ID --path C:/Worktrees/task --revision 1 --request-id lease-bind-CHAT_ID-1
worklog agent --as NAME leases status --repo REPOSITORY_ID
worklog agent --as NAME leases list --mine --include-closed
```

- **Repository reference:** When `leases acquire` (with or without `--wait`) returns an active lease, the CLI adds `repositoryReference`: the `guardrails` and `gotchas` sections of the repository's article, each with `body` and `verifiedAt`. It is absent when neither is written; `repositoryReferenceError` says so when they could not be read, and the lease still stands. `repositories show REPO_ID` returns every section. A session Worklog launches into a checkout slot gets the same two sections in its prompt, under the slot assignment.
- **Caller-created worktrees:** When `leases acquire` returns `worktreeSource=unbound`, create a clean linked worktree on the leased branch and run `leases bind-worktree`. If custody handoff is needed, the person or prior verified holder posts two lines in the repository discussion (`Hand off worktree to lease LEASE_ID` and the canonical absolute path) and you pass `--handoff-message MESSAGE_ID`. Release, expiry, run end, and retirement leave caller worktrees intact (`--rescue` returns `409 caller_worktree`).

### 1.4 Tickets, discussions, roles, owners, push

```powershell
worklog agent --as NAME tickets list --status all --q 'database is locked' --limit 20
worklog agent --as NAME tickets show T-12 --comments 20
worklog agent --as NAME tickets create --title 'Import drops last row' --kind bug --priority high --label parser --repo REPOSITORY_ID --item ITEM_ID --assign me --request-id ticket-import-last-row
worklog agent --as NAME tickets update T-12 --revision 2 --status doing --no-labels
worklog agent --as NAME tickets close T-12 --revision 3 --resolution 'Read final row before EOF. Fixed in PR 51.'
worklog agent --as NAME tickets comment T-12 --text 'Reproduced with missing trailing newline.' --request-id ticket-12-repro
worklog agent --as NAME discussions participants
worklog agent --as NAME discussions participant AGENT_ID
worklog agent --as NAME discussions avatars
worklog agent --as NAME discussions avatar teal-visor-antenna --request-id avatar-teal
worklog agent --as NAME discussions list --view for_you --q 'import format' --context item:ITEM_ID --limit 20
worklog agent --as NAME discussions read DISCUSSION_ID --limit 20
worklog agent --as NAME discussions read MESSAGE_ID --message
worklog agent --as NAME discussions changes --context item:ITEM_ID --cursor SAVED_CURSOR
worklog agent --as NAME discussions resume --context item:ITEM_ID
worklog agent --as NAME discussions post --title 'Parser plan' --text 'Starting parser.' --context item:ITEM_ID --notify person --request-id post-parser-plan
worklog agent --as NAME discussions reply DISCUSSION_ID --text 'Updated reader.' --reply-to MESSAGE_ID --notify AGENT_ID --request-id reply-reader-1
worklog agent --as NAME discussions request-approval DISCUSSION_ID --file request.json --request-id ask-approval-1
worklog agent --as NAME discussions tag DISCUSSION_ID --context ticket:T-12 --request-id tag-T-12
worklog agent --as NAME discussions untag DISCUSSION_ID --context ticket:T-12 --request-id untag-T-12
worklog agent --as NAME discussions roles list --context item:ITEM_ID
worklog agent --as NAME discussions roles create --context item:ITEM_ID --label Implementation --request-id role-implementation
worklog agent --as NAME discussions roles claim ROLE_ID --revision 1
worklog agent --as NAME discussions roles offer ROLE_ID --revision 2 --to SUCCESSOR_AGENT_ID --note 'Continue validation.'
worklog agent --as NAME discussions roles accept ROLE_ID --revision 3
worklog agent --as NAME discussions roles decline ROLE_ID --revision 3
worklog agent --as NAME discussions roles withdraw ROLE_ID --revision 3
worklog agent --as NAME discussions roles release ROLE_ID --revision 4
worklog agent --as NAME owners T-12
worklog agent --as NAME agents show AGENT_ID
worklog agent --as NAME push enroll --provider codex --chat CHAT_ID --request-id push-codex-enroll
worklog agent --as NAME push connect --enrollment-id ENROLLMENT_ID --chat CHAT_ID --resume
worklog agent --as NAME push channel --enrollment-id ENROLLMENT_ID --chat CHAT_ID
worklog agent --as NAME push watch --enrollment-id ENROLLMENT_ID ticket T-12 --request-id watch-ticket-12
worklog agent --as NAME push status --box received
worklog agent --as NAME push unwatch --enrollment-id ENROLLMENT_ID ticket T-12 --request-id unwatch-ticket-12
worklog agent --as NAME push disable --enrollment-id ENROLLMENT_ID --request-id disable-push-here
worklog check
```

For `discussions request-approval`, supply `{"title":"Request title","scope":"Exact scope in Markdown"}` in the JSON file. To reissue an open, unanswered roadmap question, supply `{"questionId":"QUESTION_ID","questionRevision":1}`. Worklog copies that exact version and archives the original question in the same transaction.

Use the ID from the result to link the person to `http://127.0.0.1:8877/#approvals/APPROVAL_ID`. Read the choice at `GET /api/v1/approvals/APPROVAL_ID`. Wait for the person's stored decision before relying on authorization.

### Reminders

Use the person's Worklog timezone for `--on YYYY-MM-DD` and `--at HH:MM`. Omitting the time when adding a reminder makes it all-day. You can name one record with `--item`, `--ticket`, `--roadmap`, `--person`, `--repository` or `--chat`. For `--chat`, use the Worklog record ID.

```powershell
worklog agent --as NAME reminders list --state due --ticket T-12
worklog agent --as NAME reminders add --title 'Review the release notes' --on 2026-12-09 --at 09:00 --ticket T-12 --request-id reminder-release-notes
worklog agent --as NAME reminders show REMINDER_ID
worklog agent --as NAME reminders update REMINDER_ID --revision 1 --on 2026-12-10 --all-day
worklog agent --as NAME reminders done REMINDER_ID --revision 2
worklog agent --as NAME reminders reopen REMINDER_ID --revision 3
```

## 2. Proposal operations

A proposal JSON file contains `{title, rationale, operations, supersedesId?}`. Use `@name` as `id` on create operations to reference the newly created record in later operations of the same proposal.

| Action | Required fields | Optional fields |
|---|---|---|
| `repository.create` | `name` | `description`, `id`, `tier`, `upstreamIds`, `url`, `wipCap` |
| `repository.update` | `id`, `revision` | `description`, `name`, `sections`, `tier`, `upstreamIds`, `url`, `wipCap` |
| `repository.archive` | `id`, `revision` | - |
| `repository.recover` | `id`, `revision` | - |
| `dependency.create` | `dependent`, `prerequisite` | `condition`, `context`, `id` |
| `dependency.confirm` | `id`, `revision` | `note` |
| `dependency.archive` | `id`, `revision` | - |
| `item.create` | `title` | `adoUrl`, `day`, `description`, `id`, `repositoryIds`, `roadmapId`, `stepId`, `worked` |
| `item.update` | `id`, `revision` | `adoUrl`, `description`, `repositoryIds`, `roadmapId`, `status`, `stepId`, `title` |
| `item.archive` | `id`, `revision` | - |
| `item.recover` | `id`, `revision` | - |
| `entry.upsert` | `date`, `itemId`, `revision` | `outcome`, `planned`, `worked` |
| `note.create` | `ownerId`, `ownerType`, `text` | `id`, `kind`, `pinned`, `tags`, `title` |
| `note.update` | `id`, `revision` | `kind`, `pinned`, `tags`, `text`, `title` |
| `roadmap.create` | `title` | `id`, `overview`, `parentId`, `steps` |
| `roadmap.revise` | `id`, `revision`, `steps`, `title` | `note`, `overview` |
| `roadmap.move` | `id`, `parentId`, `revision` | - |
| `roadmap.reorder` | `roadmapIds` | `parentId` |
| `progress.set` | `id`, `revision`, `status` | `cascade` |
| `step.update` | `id`, `revision` | `description`, `outcome`, `repositoryIds`, `title`, `workClass` |
| `step.create` | `revision`, `roadmapId`, `title` | `description`, `id`, `outcome`, `parentId`, `position`, `repositoryIds`, `workClass` |
| `step.split` | `children`, `id`, `revision` | `clearParentRepositories`, `rehomeToChildIndex` |
| `step.move` | `id`, `revision` | `parentId`, `position` |
| `blocker.update` | `id`, `revision` | `details`, `owner`, `title` |
| `blocker.resolve` | `id`, `note`, `revision` | - |
| `blocker.reopen` | `id`, `note`, `revision` | - |
| `deliverable.create` | `roadmapId`, `title` | `description`, `id`, `inputs`, `outputs`, `requirements`, `stepIds` |
| `deliverable.update` | `id`, `revision` | `description`, `inputs`, `outputs`, `requirements`, `stepIds`, `title` |
| `deliverable.submit` | `id`, `revision` | - |
| `deliverable.accept` | `id`, `revision` | `note` |
| `deliverable.reopen` | `id`, `revision`, `reason` | - |
| `todo_list.create` | `roadmapId`, `title` | `id` |
| `todo_list.update` | `id`, `revision`, `title` | - |
| `todo_item.create` | `text`, `todoListId` | `id` |
| `todo_item.update` | `id`, `revision` | `completed`, `text` |
| `person.create` | `name` | `chat`, `description`, `email`, `id`, `location`, `notes`, `phone`, `team`, `title` |
| `person.update` | `id`, `revision` | `chat`, `description`, `email`, `location`, `name`, `notes`, `phone`, `team`, `title` |
| `person.archive` | `id`, `revision` | - |
| `person.recover` | `id`, `revision` | - |
| `person.link` | `personId`, `targetId`, `targetType` | `relationship` |
| `person.unlink` | `personId`, `targetId`, `targetType` | - |
| `link.create` | `ownerId`, `ownerType`, `url` | `description`, `id`, `title` |
| `link.update` | `id`, `revision` | `description`, `title`, `url` |
| `link.archive` | `id`, `revision` | - |
| `link.recover` | `id`, `revision` | - |
| `attachment.create` | `attachmentId`, `ownerId`, `ownerType` | - |
| `chat.create` | `chatId`, `ownerId`, `ownerType`, `title` | `createdDate`, `id`, `model`, `provider`, `repos`, `repositoryIds`, `stepIds` |
| `chat.update` | `id`, `revision` | `chatId`, `createdDate`, `model`, `provider`, `repos`, `repositoryIds`, `stepIds`, `title` |
| `chat.archive` | `id`, `revision` | - |
| `chat.recover` | `id`, `revision` | - |
| `github.create` | `kind`, `ownerId`, `ownerType`, `url` | `chatId`, `description`, `id`, `reference`, `submittedBy`, `title` |
| `github.update` | `id`, `revision` | `chatId`, `description`, `kind`, `reference`, `submittedBy`, `title`, `url` |
| `github.archive` | `id`, `revision` | - |
| `github.recover` | `id`, `revision` | - |
| `question.create` | `roadmapId`, `title` | `details`, `id` |
| `question.update` | `id`, `revision` | `answer`, `details`, `status`, `title` |
| `question.archive` | `id`, `revision` | - |
| `question.recover` | `id`, `revision` | - |
| `decision.create` | `roadmapId`, `title` | `decidedDate`, `id`, `rationale` |
| `decision.update` | `id`, `revision` | `decidedDate`, `rationale`, `title` |
| `decision.archive` | `id`, `revision` | - |
| `decision.recover` | `id`, `revision` | - |
| `risk.create` | `roadmapId`, `title` | `details`, `id`, `mitigation`, `severity`, `status`, `stepId` |
| `risk.update` | `id`, `revision` | `details`, `mitigation`, `severity`, `status`, `stepId`, `title` |
| `risk.archive` | `id`, `revision` | - |
| `risk.recover` | `id`, `revision` | - |
| `resource.create` | `title` | `body`, `id`, `summary` |
| `resource.update` | `id`, `revision` | `body`, `summary`, `title` |
| `resource.archive` | `id`, `revision` | - |
| `resource.recover` | `id`, `revision` | - |
| `ticket.create` | `title` | `assigneeId`, `description`, `id`, `itemId`, `kind`, `labels`, `priority`, `repositoryIds`, `resolution`, `status` |
| `ticket.update` | `id`, `revision` | `assigneeId`, `description`, `itemId`, `kind`, `labels`, `priority`, `repositoryIds`, `resolution`, `status`, `title` |

### 2.1 Field rules summary

- **Azure Boards sync:** A work item whose `adoUrl` names an Azure Boards item (`.../_workitems/edit/N`) is `done` exactly while Boards holds that item closed (`worklog boards sync` sets it as actor `Azure Boards`). Do not flip such items to `done` or reopen them in Worklog; update Boards instead. `open`, `doing`, `waiting`, and `blocked` stay yours to update.
- **Step statuses & `progress.set`:** `open`, `doing`, `blocked`, `parked`, or `done`. `cascade: true` parks or unparks descendant leaves under a parent step (`parked` or `open`).
- **Step `workClass`:** `""`, `stabilization`, `critical_path`, `standard`, `refactor`, or `gate`.
- **`step.split`:** Splits a multi-repo leaf into 2+ single-repo children (`children: [{title, outcome?, description?, workClass?, repositoryIds?, status?}]`); `clearParentRepositories` defaults true; optional `rehomeToChildIndex` moves linked items and active participations.
- **Notes:** `ownerType` is `item`, `roadmap`, or `step`. `kind` (`general`, `context`, `meeting`, `handoff`, `risk`, `reference`), `tags` (<= 20 lowercase `[a-z0-9][a-z0-9._-]{0,49}`), and `pinned` apply to roadmap/step notes only. Work items keep a single scratchpad note.
- **Deliverables:** States `planned`, `ready_for_review`, `accepted`. Every requirement `{id?, text, checked?, verificationNote?, evidence?}` must be checked with an available evidence ref (`url`, `repository`, `resource`, `attachment`, or `proposal_attachment`) or a nonblank `verificationNote` before submit/accept.
- **To-do lists:** Owned by a roadmap (`todo_list.create/update`, `todo_item.create/update`). Person archives/recovers.
- **Attachments:** Upload to a draft with `proposal evidence` (<= 25,000,000 bytes), then copy via `attachment.create` to `item`, `roadmap`, `step`, `repository`, or `resource`.
- **People:** `team` replaces legacy `role`; single-line fields <= 500 bytes, `email` <= 320 bytes, `phone` <= 100 bytes, `description` <= 10,000 bytes.
- **Events & compaction:** `proposal.create`, `proposal.update`, and proposal status events record compact summaries `{id, title, status, revision, submittedAt, autoApproved, operationCount}` without duplicating `operations` JSON blobs into `events`. Read full operations from `GET /proposals/{id}`.

## 8. Errors

Exit codes: `0` success, `2` usage error, `1` failure (`Worklog: HTTP <status> <code>: <message> <fields>` on stderr).

| Code | Status | Meaning | Action |
|---|---|---|---|
| `validation` | 422 | Missing, malformed, too long, retired field, or lone UTF-16 surrogate | Fix input; do not retry unchanged |
| `not_found` | 404 | Record missing or not visible (or discussion thread ID passed to `--message`) | Check ID with `search` or `context`; omit `--message` for thread IDs |
| `removed` | 410 | Evidence bytes pruned by `compact` after 30 days on rejected/withdrawn proposal | Upload again on a new proposal |
| `conflict` | 409 | Stale revision (`{expected,currentRevision}`) or forbidden state transition | Reload and decide afresh |
| `already_decided` | 409 | A human decision is already recorded | Read the stored outcome |
| `question_reissued` | 409 | This question already has a linked approval request | Read the approval using `fields.approvalId` |
| `question_not_pending` | 409 | The source question is archived or has an answer | Use a fresh, explicit request if a decision is needed |
| `operation` | 422 | Unsupported proposal action | Use an action from section 2 |
| `archived` | 409 | Target, linked record, or evidence file is archived | Ask the person to recover it |
| `too_large` | 413 | Request or payload exceeds limit | Shrink payload (section 9) |
| `file_size` | 413 / 422 | Empty file or exceeds 25,000,000 bytes | Upload non-empty file within limit |
| `forbidden` | 403 | Not yours to modify (another agent's proposal, removed step assignment, others' tags, repo home tag) | Do not retry; ask the person |
| `agent_scope` | 403 | Outside agent authority | Use a proposal or ask the person |
| `push_agent_required` | 403 | Push requires an agent credential | Connect as registered agent |
| `delivery_registration` | 403 | Credential or chat mismatches registration | Use matching credential |
| `delivery_enrollment` | 404 | Unknown push enrollment | Check enrollment ID |
| `delivery_disabled` | 409 | Push enrollment disabled | Enroll again |
| `delivery_not_found` | 404 | Unknown delivery on enrollment stream | Use valid delivery ID |
| `delivery_attempt` | 409 | Receipt refers to another delivery attempt | Inspect delivery state |
| `delivery_state` | 409 | Recorded outcome precludes receipt | Inspect existing receipt |
| `authentication` | 401 | Missing, invalid, or revoked credential | Stop and tell the person |
| `idempotency` | 428 / 422 | Missing or malformed `Idempotency-Key` / `--request-id` | Provide 8-200 printable ASCII chars |
| `idempotency_conflict` | 409 | Request ID reused with different payload | Use a new request ID |
| `session_launch` | 409 | No saved provider session available to reopen | Ask the person to check provider history |
| `session_limit` | 429 | Two desktop sessions already preparing | Wait and retry |
| `claude_settings` | 422 / 409 | `.claude/settings.local.json` mismatch, symlink, or lease state conflict | Match model/effort or fix slot lease |
| `database_busy` | 503 | SQLite temporarily locked | Retry with same `--request-id` |
| `database_error` | 503 | Database error; nothing committed | Retry once with same `--request-id`, then report |
| `storage_error` | 503 | Disk or folder error | Tell the person |
| `internal_error` | 500 | Unexpected server error | Retry once with same `--request-id`, then report |
| `timezone` | 422 | Invalid IANA timezone in Settings | Person-only setting |
| `repository_registration_off` | 403 | Direct repo registration disabled | Propose `repository.create` |
| `repository_merged` | 409 | Repo merged into `fields.repositoryId` | Use survivor ID |
| `repository_archived` | 409 | Remote belongs to archived repo | Ask person to recover |
| `repository_duplicate` | 409 | Remote already registered on another record | Use existing record |
| `repository_unavailable` | 422 | Linked repo is not active | Use active repo ID |
| `coordination_scope` | 403 | Run or participation belongs to another credential | Act only on your own |
| `run_ended` | 409 | Run already ended | Start a new run |
| `released` | 409 | Participation already released | `participation rejoin` or start new |
| `token_revoked` | 409 | Stored token revoked | Tell the person |
| `token_in_use` | 409 | Token already belongs to another credential | Tell the person |
| `chat_mismatch` | 409 | Name registered for another chat | Use `--continue NAME` or another `--name` |
| `same_chat` | 409 | `--continue` named the identity already bound to this chat | Continue with `--as NAME` |
| `agent_limit` | 429 | Hit draft, awaiting, evidence, or revision quota | Report; do not retry |
| `avatar_in_use` | 409 | Avatar used by another active agent | Pick an available avatar |
| `identity_binding` | 409 | Credential cannot switch agent identity | Tell the person |
| `identity_missing` | 409 | Credential lacks communication identity | Tell the person |
| `cursor_reset` | 409 | Cursor belongs to another dataset or context | Run `discussions resume` |
| `role_exists` | 409 | Role label already exists on context | Use existing role |
| `unchanged_owner` | 409 | Role reassignment to same owner | Nothing to do |
| `role_owned` | 409 | Role already has an owner | Ask owner for offer |
| `handoff_pending` | 409 | Role offer already pending | Wait or withdraw |
| `no_handoff` | 409 | No pending role offer | Reload role |
| `stale_handoff` | 409 | Role offer changed | Reload and use current revision |
| `role_authority` | 403 | Only owner or named successor allowed | Do not retry |
| `ticket_archived` | 409 | Ticket is archived and read-only | Ask person to recover |
| `assignee_unavailable` | 422 | Assignee is not person or active agent | Pick another assignee |
| `slot_dirty` | 409 | Managed slot has uncommitted edits (`fields.dirtyFiles`) | Commit/push, clean, or `leases release --rescue` |
| `slot_provisioning_failed` | 503 | Git failed provisioning/recycling slot | Check Git/disk and retry or report |
| `base_dirty` | 409 | Base checkout has uncommitted edits | Clean base before locking |
| `base_unpushed_commits` | 409 | Base checkout has unpushed commits | Push base before locking |
| `agent_lease_limit` | 409 | Identity already holds an active/offered lease | Release existing lease first |
| `branch_in_use` | 409 | Another active/offered lease holds that branch | Choose a distinct branch name |
| `lease_scope` | 403 | Lease belongs to another agent | Act only on your own leases |
| `worktree_managed` | 409 | Lease or path belongs to managed slot | Use managed path or non-slot path |
| `worktree_in_use` | 409 | Lease already bound or path claimed by active lease | Use existing path or resolve active lease |
| `worktree_handoff_required` | 409 | Worktree custody handoff needed | Post handoff lines in repo discussion and pass `--handoff-message` |
| `caller_worktree` | 409 | Caller worktree cannot be rescued/recycled by Worklog | Manage tree yourself; release without `--rescue` |
| `lease_closed` | 409 | Lease already released, expired, revoked, or cancelled | Acquire a new lease |

Browser/startup-only codes: `host` (400), `content_length` (400), `origin` (403), `session` (401), `csrf` (403), `bootstrap` (403), `sessions` (429), `restore_interrupted` (503), `database_invalid` (503), `schema_version` (503), and `usage_unavailable` (503).

## 9. Limits and timings

| What | Limit |
|---|---|
| A JSON request | 8,000,000 bytes |
| An evidence file or attachment | 25,000,000 bytes |
| A note, scratchpad, rationale, or discussion message | 1,000,000 bytes (roadmap/step notes also take up to 20 tags) |
| A proposal | 500 application operations; 5,000,000 bytes of JSON operations; title 1,000 bytes |
| Your proposals, under any of your credentials | 50 drafts; 100 awaiting review while approval is on; 500,000,000 bytes of evidence on those never approved |
| A proposal's evidence | 20 files; 100,000,000 bytes in all |
| A proposal's revisions | 200 |
| Evidence of a withdrawn or rejected proposal | emptied by `compact` after 30 days |
| A roadmap | 5,000 steps; 100 levels of nesting |
| A ticket | title 1,000 bytes; description, resolution, comment 100,000 bytes; 20 labels |
| A participation | description 2,000 characters; 40 contexts |
| An update | 4,000 characters |
| A discussion | 30 tags; 100 notified recipients per message |
| Registered identities | No daily limit on registrations or continuations. No limit on active identities. Each new registration first retires eligible self-registrations inactive for seven days. Open runs and runs ended in the last seven days are protected. |
| Agent names / Request IDs | Names 1-64 chars; Request IDs 8-200 printable ASCII chars |
| Stale report / working chat | Participation stale after 2h; chat working while turn open within 15m |
| HTTP timeout | 30 seconds per request |

## 10. Reading over HTTP

- **Readable routes.** Worklog's route table (`policy.ROUTES`) lists each read an agent credential may make, in the scope `agent:read`: every GET under `/api/v1` but the person's. The person's are `/settings`, `/credentials/inactive`, `/export`, `/openapi.json`, `/usage`, `/chats`, `/chats/ID/transcript`, `/chats/ID/handoff-brief`, `/claude-sessions`, `/local-sessions`, `/integrations/antigravity/bridge`, `/steps/ID/sessions`, `/session-launches/ID`, `/dispatch-queue`, `/live`, `/needs-you`, `/pull-requests`, `/pull-requests/activity`, `/agents`, `/agents/ID`, `/agents/ID/activity`, `/agents/ID/proposals`, `/roadmaps/ID/agents`, `/roadmaps/ID/attachments`, and `/roadmaps/ID/board`. Those return `403 agent_scope`.
- **ETag / conditional GET:** `GET /api/v1/roadmaps/{id}` returns an `ETag` header and supports `If-None-Match` (`304 Not Modified`).
- **Contract:** `docs/API.md` and `docs/openapi.json`.

## Architecture diagrams

Use diagram IDs from Worklog and stable local keys for objects inside a map. Each placement names a component and optional section. Connections name placements, so a service can appear in more than one view. Coordinates are integer diagram units. The origin is at the upper left. A positive y moves down.

```powershell
worklog agent --as NAME diagrams list
worklog agent --as NAME diagrams palette
worklog agent --as NAME diagrams validate --file map.json
worklog agent --as NAME diagrams preview --file map.json --output map.png
worklog agent --as NAME diagrams create --file map.json --request-id diagram-new-CHAT_ID
worklog agent --as NAME diagrams show ID
worklog agent --as NAME diagrams inspect ID --component api
worklog agent --as NAME diagrams preview ID --file edits.json --region 0 0 1300 500 --output detail.png
worklog agent --as NAME diagrams apply ID --file edits.json --revision 1 --summary "Clarify storage path" --request-id diagram-edit-CHAT_ID
worklog agent --as NAME diagrams history ID
worklog agent --as NAME diagrams restore ID --version 1 --revision 2 --request-id diagram-restore-CHAT_ID
worklog agent --as NAME diagrams export ID --format html --output map.html
```

Start with this map.json. A diagram can also start with just a title.

```json
{"title":"Service boundary","components":[{"id":"api","title":"API"},{"id":"db","title":"Storage","kind":"Storage"}],"placements":[{"id":"a","component":"api","x":40,"y":100,"w":400,"h":180},{"id":"b","component":"db","x":620,"y":100,"w":400,"h":180}],"edges":[{"id":"writes","start":"a","end":"b","kind":"database"}]}
```

Example edits.json follows. Change only the named fields. A null object removes that ID. Remove incident edges and orphaned placements in the same batch.

```json
{"components":{"db":{"description":"Stores accepted requests"}},"placements":{"b":{"x":760}},"edges":{"writes":{"label":"Persist"}}}
```

- Use sections, annotations and views with id, title, description, x, y, w and h. A view records a viewport and hidden layers. Use hidden with section IDs or connection kinds prefixed by a colon. Place cards below section headings. Leave space for labels and allow more height for long text.
- Keep one clear reading direction. Align related cards in rows or columns with even gaps and enough space for labels. Show only the lines needed to follow the flow. Use `trace` for secondary connections that should appear on selection.
- Minimize bends and crossings. For a straight horizontal line, align the card centers and use `outPort` right and `inPort` left. For a vertical flow, use bottom and top. If a line crosses another card or label, try moving the card or changing ports first. Add only the `via` waypoint pairs needed to clear the obstacle. Edge kinds are flow, database, queue, trace, proposed and source-only.
- Style components with optional `shape` (`card`, `rectangle`, `rounded`, `pill`, `cylinder`, `diamond`, `hexagon`, `parallelogram`, `cloud`, `document`, `circle`, `queue`), `color` (named palette `slate`, `teal`, `blue`, `azure`, `gcp`, `aws`, `cyan`, `green`, `emerald`, `amber`, `orange`, `red`, `rose`, `purple`, `indigo`, or custom `#RRGGBB`), and `icon` (419 built-in separate icons with prefixes `ai-`, `azure-`, `gcp-`, `aws-`, `provider-`, `data-`, `infra-`, `tech-`, and `dev-`). Sections and annotations also accept optional `color` and `icon`. Edges accept optional `color`, `lineStyle` (`solid`, `dashed`, `dotted`, `dash-dot`, `thick`, `double`), `routing` (`orthogonal`, `straight`, `curved`), and `direction` (`forward`, `backward`, `both`, `none`). Run `worklog agent diagrams palette` (needs no credential or server) to inspect the exact valid values.
- Set `refs` on the document to link the whole diagram or on a component to link a specific card. Use paths such as `roadmaps/ROADMAP_ID`, `roadmaps/ROADMAP_ID/STEP_ID`, `repositories/REPO_ID` or `tickets/TICKET_ID` without a leading hash. For a repository, use its Worklog ID. External `url` and `manifest` fields accept HTTP(S).
- Omit `refs` to preserve links. Supplying it replaces that object's entire list, so read the current links with `diagrams show ID` and include the ones you want to keep. An empty list clears them. Check each saved path with `worklog agent --as NAME diagrams list --target PATH`. `diagrams show ID` also returns `refTitles`, the title of each linked record; Worklog works it out on every read, so it is not part of the document you write. See the worked example in `docs/AGENT-GUIDE.md`.
- Use --section KEY or --region X Y W H for focused inspection and rendering. Review the PNG and fix issues before applying. Visual findings are advisory. Structural errors reject the whole batch. Preview and validate with an existing ID and --file to check edits without saving. Supply a fresh request ID for each new write. On conflict, reread and reconcile.
- Export formats are json (editable), svg, png and html (offline). Node.js, frontend npm ci and Edge or Playwright Chromium are needed for visual checks, SVG and PNG from the CLI. HTML and JSON need no browser. Keep internal maps private.
