# Upgrading Worklog

How to upgrade Worklog, what each version changes, and the way back. The
[README](../README.md) covers installing it, and [OPERATIONS.md](OPERATIONS.md) its backups and
restores.

## Upgrade

Keep the previous checkout and its dependencies available for rollback. Stop Worklog, make and [verify a manual backup](#verify-a-backup) with the installed version, run `Setup.ps1` in the new checkout, then start and check Worklog. Use the same data directory and port throughout. On first startup, v53 takes an automatic pre-migration snapshot and upgrades a supported v1 through v52 database in one transaction.

`./scripts/Run.ps1` does the stop, backup, setup, and start in one step from a checkout with Worklog already installed. It checks shared dependencies and serving ownership before stopping Worklog. Use the manual sequence to compare the backup hash before starting the upgrade. To intentionally change serving checkouts, use `./scripts/Worklog.ps1 start -Force` in the manual sequence or `./scripts/Run.ps1 -Force` with an existing installation. Both record the new serving checkout for the same data directory.

### Verify a backup

Worklog validates SQLite integrity, foreign keys, and the sealed schema before publishing a backup. Run this from the checkout that matches the database version. For a pre-upgrade v43 backup, stop v43 first. Set `$dataDir` and `$port` to the values used by your Worklog instance.

```powershell
$dataDir = 'C:\path\to\WorklogData'
$port = 8877
$backupOutput = & ./scripts/Worklog.ps1 backup -DataDir $dataDir -Port $port
if ($LASTEXITCODE -ne 0) { throw 'Worklog backup failed' }
$backup = $backupOutput | Out-String | ConvertFrom-Json
$backupPath = Join-Path (Join-Path $dataDir 'backups') $backup.name
$actualSha256 = (Get-FileHash -LiteralPath $backupPath -Algorithm SHA256 -ErrorAction Stop).Hash
if ($actualSha256 -ne $backup.sha256) { throw 'Worklog backup SHA-256 mismatch' }
$backupPath
$backup.sha256
```

Keep the path and the original SHA-256 from the backup receipt. `./scripts/Worklog.ps1 backups -DataDir $dataDir -Port $port -Verify` rehashes the retained backups, including any automatic `worklog-pre-migration-*.sqlite3` snapshot. Compare the selected file's hash with the recorded value before restoring.

## What each version changes

- **Version 57** adds `upstream` and `downstream` to a repository's reference sections (`repository_sections`), for upstream and downstream dependencies on a repository's article. Existing sections keep their text, dates and rowids, and no other record changes.
- **Version 56** adds only derived data: an entry in the search index for each repository, so the header's search finds a repository by its name, description, remote address and the text of its article. Archived and merged repositories are found when the archive is searched. No table changes, and no record does.
- **Version 55** adds a repository's reference sections (`repository_sections`): what lives in it, how it builds and ships, its guardrails and its gotchas, each with the time its text was last saved or confirmed. The table starts empty, and every repository keeps its description.
- **Version 53** adds roadmap risks (`roadmap_risks`): each has a severity, a status, a mitigation and at most one step of its roadmap. The table starts empty; notes in the "Risk" category are left as they are.
- **Version 52** restores Reminders. A database upgrading directly from v20 through v26 keeps its reminder records and search entries. For databases already upgraded to v27 through v51, the restored table starts empty.
- **Version 51** adds sibling ordering to roadmaps and sub-roadmaps (`position` on `roadmaps`). Existing roadmaps keep their prior `(created_at, id)` order within each parent, and reordering leaves each roadmap's own revision untouched.
- **Version 50** marks the discussion messages Worklog writes itself, such as the notices to a proposal's agent, as automatic (`automatic` on `discussion_messages`). The upgrade marks the opening message of each earlier notice thread, those titled "Plan changed — re-review proposal:" or "Proposal returned to draft:" whose first message the person posted and starts "Proposal **".
- **Version 49** lets a proposal keep the reason the person gave for returning it to draft or rejecting it (`decision_reason` on `proposals`). Every existing proposal starts without one.

- **Version 48** adds explicit approval requests to discussions. All requests begin pending. Existing questions and replies retain their data on upgrade.

- **Version 47** simplifies Worklog's governance and execution model while keeping roadmaps, deliverables, to-do lists, Azure Boards sync, checkout slot leases, and per-repository lanes intact:
  - Preserves open completion gates on unfinished active steps and planning/active wave summaries as FTS-indexed `reference` Markdown notes before dropping ten unused/legacy tables (`step_gates`, `waves`, `wave_steps`, `wave_repositories`, `wave_repins`, `file_references`, `discussion_seen`, `discussion_acknowledgements`, `discussion_targets`, and `discussion_requests`). The pre-migration snapshot retains the pre-upgrade tables if you need historical wave or gate rows.
  - Adds the `parked` step status (`open`, `doing`, `blocked`, `parked`, `done`) with parent status derivation and `cascade: true` subtree parking/unparking, excluding parked and done steps from default roadmap outlines, completion bars, and execution queues.
  - Bases repository `overWipCap` alerts strictly on live `activeWriters` (active/offered checkout leases and non-stale participations within 2 hours) instead of stale static `doing` counts.
  - Allows agents to write routine bookkeeping directly with an audit trail (step progress/updates, notes, open questions, blocker resolution/reopening, links, GitHub refs, work item updates) while keeping structural/scope changes (roadmaps, step create/split/move, decisions, deliverables, to-do lists, people, resources, attachments) proposal-gated on Review.
  - Bounds default `GET /roadmaps/{id}` and `GET /roadmaps/{id}/outline` payloads to active steps (adding `stepCounts`, `noteCount`, `attachmentCount`, `ETag`/`304`, `parentId`, and `limit`), stops duplicating full proposal `operations` payloads into `events` (reclaim legacy blobs with `worklog compact`), and distills `docs/AGENT-GUIDE.md` into a compact workflow guide backed by `docs/AGENT-REFERENCE.md`.
- **Version 46** adds `boards_states`: the Azure Boards state that `boards sync` last read for a work item's Azure DevOps link. The table starts empty and the upgrade changes no record. No work item's status changes until you run `boards sync` yourself; see [Operating Worklog](OPERATIONS.md).
- **Version 45** extends `attachments` so Reference pages (`resources`) can hold attached files (`owner_type='resource'`). Existing attachments keep all data unchanged.
- **Version 44** creates `roadmap_todo_lists` and `roadmap_todo_items` for named lists and their ordered checkbox items. Both tables start empty, so existing roadmaps open with empty To-do views.
- **Version 43** adds pinning (`notes.pinned_at`), categories (`notes.kind`: `general`, `context`, `meeting`, `handoff`, `risk`, or `reference`), and freeform tags (`note_tags`) to roadmap and step notes. Existing notes and work-item scratchpads keep all their text and revision history with `pinned_at` null, `kind='general'`, and no tags.
- **Version 42** extends `dispatch_queue` so sessions can target either a work item or a roadmap step, run in the background (`running` / `stopped` states, `launch_mode`, `permission_mode`, `background_handle`), and bind a Worklog agent identity (`agent_id`). Existing work-item dispatches keep all their data with `launch_mode='prepare'`, empty `permission_mode` and `background_handle`, and null `step_id` and `agent_id`.
- **Version 41** adds roadmap step and phase blockers. The new table starts empty and existing step progress, dependencies, and gates are preserved.
- **Version 40** adds roadmap step completion gates (`step_gates`), supporting manual checks and record-linked auto-evaluated gates (`step`, `deliverable`, `ticket`, `question`) with optional `human_only` protection and human waiver reasons. The upgrade starts `step_gates` empty and preserves all existing roadmaps, steps, deliverables and progress.
- **Version 39** adds roadmap deliverables, their links to roadmap steps, and revision-scoped acceptance records. The upgrade starts the new tables empty and preserves existing roadmaps, steps, and outcomes.
- **Version 38** adds a caller-created worktree path and a physical path claim shared across all repositories. Existing leases keep their original paths. Worklog recognizes managed checkouts recorded before the upgrade when checking a new claim.
- **Version 37** adds typed dependencies for repositories, roadmap steps, work items, tickets and agents. Shared prerequisites and context-scoped agent waits start empty; existing repository catalog links stay as they are, and the upgrade changes no existing record.
- **Version 36** adds credential-bound push enrollments, explicit ticket/item/run subscriptions, a durable per-recipient delivery queue, and reply-to-request correlation for discussion messages. All push tables start empty; existing messages have no reply correlation, and no old event is backfilled into the queue.
- **Version 35** adds repository execution policies (`wip_cap`, `tier`, and directed `repository_dependencies`), step-to-repository links with per-repo queue positions (`step_repositories`), step work classification (`steps.work_class`), direct step links on agent participations (`participations.step_id`), and synchronized release/contract waves (`waves`, `wave_steps`, `wave_repositories`, `wave_repins`) with upstream repo freezes and consumer re-pin tracking. Every new table starts empty, new columns start empty/null, and the upgrade changes no existing record.
- **Version 34** adds per-repository checkout slot policies (`repository_slot_policies`), bounded FIFO repository checkout leases (`repository_leases`), and durable dispatch-time session queueing (`dispatch_queue`). Each table starts empty, and the upgrade changes no existing record.
- **Version 33** lets agents say who owns a change and whether a message reached them. It adds what each agent's participation reports it produced (pull requests and commits), when a request's target first saw it, and a deadline on a request, after which it escalates to you. Each starts empty, and the upgrade changes no record.
- **Version 32** adds a submitter field to pull requests. Existing references keep their links, titles and associated chats, with the submitter left blank.
- **Version 31** gives each roadmap step an outcome: what the step's work produces, the goal it is done for, shown first on the step's page. Every step starts with none, and the upgrade changes no record.
- **Version 30** removes messaging agents from a chat. The upgrade drops the tables that held the messages you wrote into tracked chats, their deliveries to each agent's run, and the agents you confirmed in each chat, every row with them. The tracked chats, the agents registered with them and their runs stay as they are, and so does what those messages and confirmations wrote into history; no other record changes. The retry receipts of those calls age out after 14 days, as every receipt does. The pre-migration backup keeps the tables, but only the three newest pre-migration backups are kept: copy it aside if you still need a message.
- **Version 29** removes agent ties. The upgrade drops the table that held which records each agent was tied to, every tie with it. The agents and the records they were tied to stay as they are, and so does the history each tie wrote; no other record changes. The pre-migration backup keeps the table, but only the three newest pre-migration backups are kept: copy it aside if you still need a tie.
- **Version 28** removes Releases. The upgrade drops the tables that held releases, what each held and their checks, every row with them, their entries in search, and every discussion tag of a release. The work items, roadmaps, steps and GitHub references a release held stay as they are, and no other record changes. The pre-migration backup keeps the tables, but only the three newest pre-migration backups are kept: copy it aside if you still need a release.
- **Version 27** removes Reminders. The upgrade drops the table that held reminders, every reminder with it, and their entries in search. The records a reminder named stay as they are, and no other record changes. The pre-migration backup keeps the table, but only the three newest pre-migration backups are kept: copy it aside if you still need a reminder.
- **Version 26** removes work item checklists. The upgrade drops the table that held each work item's tasks, every task with it. The work items stay as they are, and no other record changes. The pre-migration backup keeps the table, but only the three newest pre-migration backups are kept: copy it aside if you still need a task.
- **Version 25** removes the HTML plan import. The upgrade drops the table that held imported plans, with their original files and previews. A roadmap an import made stays as it is, and no other record changes. The pre-migration backup keeps the table, but only the three newest pre-migration backups are kept: copy it aside if you still need an original.
- **Version 24** links each tracked chat to the repository each of its labels names: the one repository, merged ones aside, whose name the label is exactly, as version 22 did for discussions. The labels stay, and a chat takes no new ones: link a registered repository instead. The upgrade adds only those links, and changes no record.
- **Version 23** has the database itself refuse what only Worklog's code refused before: a task, note, file reference or attachment archived other than 0 or 1, and a note or attachment owned by a kind of record it can't have. The upgrade builds those four tables again and changes no record. A row that already breaks one of those rules can only come from outside Worklog: the upgrade names it and changes nothing, and Worklog doesn't start until it is fixed. The message is in `server.log` (and `restore` prints it): set the row right with the `sqlite3` shell, with Worklog stopped and after a manual backup. Each refused start takes another pre-migration backup, of which the three newest are kept. Building the tables again leaves the space their old copies took, attachments' content included, free inside the file until `compact` gives it back, so the upgrade needs free disk of about twice the database: one copy for the pre-migration backup and one for the rebuilt tables.
- **Version 22** lets you tag a discussion with the records it is about (work items, roadmaps and their steps, repositories, tickets, releases, people, resources, questions and decisions) and pin it, and gives each repository a discussion of its own. It is the first upgrade that adds records: it opens a discussion, written as you, for each repository that is neither archived nor merged into another (an archived one gets its discussion when you recover it), each as of the upgrade, so they list first until other threads have newer activity. It also tags each discussion with the repository its free-text repository label names when exactly one repository not merged into another has that name. The labels themselves stay. Each tag a discussion already had counts as added by whoever wrote its first message.
- **Version 21** gives each day's reflection its own revision, so reordering a day or adding work to it no longer conflicts with a reflection you're writing; each reflection starts at its day's revision, and the upgrade changes no record.
- **Version 20** adds reminders, which start empty, and the upgrade changes no record.
- **Version 19** adds releases, which start empty, and changes no record.
- **Version 18** records the directory each agent registers from, which Review shows beside the agent's proposals. Agents that registered before it have none, and the upgrade changes no record.
- **Version 17** adds agent ties: which records each agent is tied to, with its role on each, and whether you or the agent set the tie. It starts with none and changes no record.
- **Version 16** records which work items and roadmaps each approved proposal was applied to, so their pages list those proposals in order. The upgrade fills that in for the proposals already approved, from their changes, and changes no record. A work item or roadmap an agent's proposal created is found from its history. One a proposal you wrote yourself created isn't, since you also create them directly.
- **Version 15** adds Waiting to a work item's statuses, for work that waits on someone else; tickets and roadmap steps keep Open, Doing, Blocked and Done, and the upgrade changes no record.
- **Version 14** lets you put each work item's tasks in your own order: every task keeps the place it was listed in, and no task counts as changed by the upgrade.
- **Version 13** binds chats to agent identities: what you write into a chat reaches an agent that registered with that chat, and any other agent whose run reports the chat's ID only once you confirm it on the chat page. A message still waiting for an agent bound to neither ends at the upgrade, as not confirmed.
- **Version 12** copies state that Worklog read from event history into columns: who registered each agent identity and the chat it registered with, when each proposal was last submitted and whether automatic approval applied it, and which stale-plan notices were sent. The events themselves stay as they are.
- **Version 11** adds only derived data: a key for each search entry, so a save no longer reads the whole search index; indexes for frequent lookups; and a date on each retry receipt, so receipts older than 14 days are pruned at startup and every hour.
- **Before version 11.** Existing work, roadmap questions and decisions, discussions, data identity, and agent credentials are preserved, every existing agent identity receives a generated avatar, chats start with no messages from you, and the ticket and resource lists start empty. Repositories are keyed by remote: when several records already name one remote, all are kept and every one but the oldest active record is marked as its duplicate. Each existing repository takes its registrant from its history and counts as reviewed. Each work item's active notes become one scratchpad: they fold into its oldest note, oldest first, each title as a `## heading`, and the others are archived whole, so a scratchpad that would pass the 1,000,000-byte note limit keeps what fits and says how many notes stay only in the archive. Existing chat repository labels remain labels; link them to catalog repositories explicitly. Each person's "Title or team" becomes their team, with the new title, description and contact details empty, and their ties to work and roadmaps stay as they were. An agent's proposal that is still open and sets that field is carried over to the team, under a new revision, so its agent reads it again before changing it.

## Roll back

Keep the previous version and its manual backup until verification succeeds. To roll back, stop Worklog, switch to the previous version and run its setup, then use that version’s `restore` command with the pre-upgrade backup. Start and check Worklog again. Restoring returns the data to the time of the snapshot, creates a new data identity, and revokes the restored credentials.

### Version 57 to 56

Restore a verified v56 snapshot taken before the upgrade. Keep a verified v57 backup to preserve work written after the upgrade; in it, only `upstream` and `downstream` rows in `repository_sections` and those keys in `repository.update` events and proposals are new.

### Version 56 to 55

Restore a verified v55 snapshot taken before the upgrade. Keep a verified v56 backup to preserve work written after the upgrade; in it, only the repositories' entries in the search index (`search_index` and `search_keys` rows of type `repository`) are new, and v55 does not know that type.

### Version 55 to 54

Restore a verified v54 snapshot taken before the upgrade. Keep a verified v55 backup to preserve work written after the upgrade; in it, only `repository_sections` and the `sections` in `repository.update` events and proposals are new.

### Version 53 to 52

Restore a verified v52 snapshot taken before the upgrade. Keep a verified v53 backup to preserve work written after the upgrade; in it, only `roadmap_risks`, its search entries and the `risk.*` events and proposals are new.

### Version 51 to 50

Restore a verified v50 snapshot taken before the upgrade. Keep a verified v51 backup to preserve work written after the upgrade; in it, only `roadmaps.position` and any `roadmap.reorder` events are new.

### Version 50 to 49

Restore a verified v49 snapshot taken before the upgrade. Keep a verified v50 backup to preserve the discussions written after the upgrade; in it, only the automatic marks are new.

### Version 49 to 48

Restore a verified v48 snapshot taken before the upgrade. Keep a verified v49 backup to preserve the reasons given for returns and rejections after the upgrade.

### Version 48 to 47

Restore a verified v47 snapshot taken before the upgrade. Keep a verified v48 backup to preserve approval requests and decisions recorded after the upgrade.

### Version 47 to 46

Use a verified v46 snapshot taken before the upgrade (manual backup or the automatic `worklog-pre-migration-*.sqlite3` snapshot). Stop Worklog from the v47 checkout, take and verify a v47 backup first so work done after the upgrade is preserved, then restore the verified v46 snapshot using a prepared v46 checkout (`restore`, `start -Force -NoBrowser`, `check`) and issue new agent credentials in Settings.

### Version 46 to 45

First remove any scheduled task that runs `boards sync`: version 45 has no such command.

Restoring the verified v45 snapshot with a v45 checkout, as described for [version 44 to 43](#version-44-to-43), returns everything to the time of that snapshot.

Version 46 adds one table and changes nothing else, so you can also keep the work done since the upgrade. With Worklog stopped, run [Verify a backup](#verify-a-backup) from the v46 checkout, then remove the table with the `sqlite3` shell (SQLite's own command-line program, which Worklog does not install) and start Worklog from the v45 checkout with `-Force`:

```powershell
sqlite3 -bail "$dataDir\worklog.sqlite3" "BEGIN; DROP TABLE boards_states; PRAGMA user_version=45; COMMIT;"
```

That returns the database to the exact v45 shape. The states read from Azure Boards are gone. A status that `boards sync` set stays as it is, as an ordinary change in the work item's history under the name Azure Boards, and nothing sets it back.

### Version 44 to 43

Use a verified v43 snapshot taken before the upgrade, such as the manual backup or the automatic pre-migration backup. Prepare a separate v43 checkout with `Setup.ps1`. The restore command brings the snapshot to the schema of the checkout that runs it, so use v43 for both restore and start.

Set `$dataDir` and `$port` as in [Verify a backup](#verify-a-backup). Point these script paths to the v44 serving checkout and the prepared v43 checkout, then stop Worklog with v44.

```powershell
$worklog44 = 'C:\path\to\worklog-v44\scripts\Worklog.ps1'
$worklog43 = 'C:\path\to\worklog-v43\scripts\Worklog.ps1'
& $worklog44 stop -DataDir $dataDir -Port $port
if ($LASTEXITCODE -ne 0) { throw 'Worklog did not stop' }
```

With Worklog stopped, run [Verify a backup](#verify-a-backup) from the v44 checkout and keep the verified v44 backup. It preserves the work done since the v43 snapshot, including any new to-do lists and items.

Use the saved v43 backup and SHA-256 below. `start -Force` records the v43 checkout as the serving checkout for this data directory.

```powershell
$v43Backup = 'C:\path\to\verified-v43-backup.sqlite3'
$v43Sha256 = 'SHA-256 from the saved verification record'
if ((Get-FileHash -LiteralPath $v43Backup -Algorithm SHA256 -ErrorAction Stop).Hash -ne $v43Sha256) {
    throw 'v43 backup SHA-256 mismatch'
}
& $worklog43 restore $v43Backup -DataDir $dataDir -Port $port
if ($LASTEXITCODE -ne 0) { throw 'v43 restore failed' }
& $worklog43 start -DataDir $dataDir -Port $port -Force -NoBrowser
if ($LASTEXITCODE -ne 0) { throw 'v43 startup failed' }
& $worklog43 check -DataDir $dataDir -Port $port
if ($LASTEXITCODE -ne 0) { throw 'v43 check failed' }
```

Confirm `check` reports `running`, `ready`, and `servedByThisCheckout` as `true`, and that its `dataId` matches the restore receipt. Issue new agent credentials in Settings after the restore.

### Earlier versions

To return from version 43 to version 42, restore the pre-upgrade backup using version 42. Note pins, categories, and tags recorded after the upgrade are not in that backup.

To return from version 42 to version 41, restore the pre-upgrade backup using version 41. Roadmap step dispatches and background session records added after the upgrade are not in that backup.

To return from version 41 to version 40, restore the pre-upgrade backup using version 40. Roadmap step and phase blockers added after the upgrade are not in that backup.

To return from version 40 to version 39, restore the pre-upgrade backup using version 39. Step gates added after the upgrade are not in that backup.

To return from version 39 to version 38, restore the pre-upgrade backup using version 38. Deliverables, step links, and acceptance records added after the upgrade are not in that backup.

To return from version 38 to version 37, restore the pre-upgrade backup using version 37. Caller-created worktree paths and claim keys added after the upgrade are not present in that backup.

To return from version 37 to version 36, restore the pre-upgrade backup using version 36. Dependency records or agent waits added after the upgrade are not present in that backup.

To return from version 36 to version 35 while keeping current non-push records, stop Worklog, make a separate backup, and run this SQL against a copy first. It irreversibly drops enrollments, subscriptions, delivery states, and reply correlations. Pending and uncertain deliveries will no longer be tracked; a queued or submitted notice may already be present in the provider chat and cannot be recalled. If version 36 is installed again, its push tables start empty and old events are not replayed. Re-enroll and recreate subscriptions after verifying the upgraded copy. Restoring the pre-upgrade backup with version 35 is the data-preserving rollback.

```sql
BEGIN;
DROP TABLE push_deliveries;
DROP TABLE push_subscriptions;
DROP TABLE push_enrollments;
ALTER TABLE discussion_messages DROP COLUMN reply_to_message_id;
PRAGMA user_version=35;
COMMIT;
```

To return from version 35 to version 34, restore the pre-upgrade backup using version 34. To return from version 34 to version 33, restore the pre-upgrade backup using version 33. To return from version 33 to version 32, restore the pre-upgrade backup using version 32. To return from version 32 to version 31, restore the pre-upgrade backup using version 31.
