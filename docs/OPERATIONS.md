# Operating Worklog

How to back Worklog up, export it, restore it, compact it, check it and see what you use, and the
limits it runs within. The [README](../README.md) covers installing, starting and stopping it, and
[UPGRADING.md](UPGRADING.md) upgrading it.

## Backup, export and restore

Settings provides manual backup and portable export. CLI equivalents:

```powershell
./scripts/Worklog.ps1 backup
./scripts/Worklog.ps1 backups
./scripts/Worklog.ps1 backups -Verify
./scripts/Worklog.ps1 export 'D:/Archives/worklog-export.zip'
./scripts/Worklog.ps1 stop
./scripts/Worklog.ps1 restore 'D:/Archives/worklog-manual-EXAMPLE.sqlite3'
./scripts/Worklog.ps1 start
```

Choose an actual filename from `backups`; `EXAMPLE` is a placeholder. `backups` shows each file's SHA-256 as it was when the file was last hashed, which is kept beside the backups while the file keeps its size and modification time; `backups -Verify` hashes every file's bytes again. Backups use SQLite's online backup API, which takes a consistent snapshot while the database is in use. It copies 2,000 pages at a time and lets writes through between steps (each step holds them back for a fraction of a second), so a backup, `doctor` or an export ordinarily does not lock your changes out for the whole copy. A write starts the copy over; when writes keep doing so for 30 seconds, it finishes in one step, holding them back as long as that takes, and says so in `server.log`. The database uses SQLite's rollback journal, not WAL. A temporary snapshot is validated before atomic publication. An automatic backup runs at startup and once each configured calendar day while the managed server remains running (checked every minute); set `WORKLOG_AUTO_BACKUP=0` to turn automatic backups off. A failed automatic backup shows in Settings and `server.log`, and the server tries again after a minute, then waits twice as long after each failure in a row, up to an hour, and back to a minute once one succeeds. Daily backups retain the most recent **14**, pre-migration backups retain **3**, pre-compact backups retain the **3** of the newest compactions that finished, manual backups keep the newest **10** and any you mark to keep, and pre-restore backups are never pruned. Manual backups are pruned only after a manual backup, never inside a backup of another kind, and only once you confirm the rule: until then `backups` marks each one it would remove `"prunable": true`, and Settings lists them. Confirm in Settings ("Prune old manual backups") or with `./.venv/Scripts/python.exe -m worklog.cli backups --confirm-pruning`; the marks and the confirmation live in `backup-pruning.json` beside the backups. An old backup that cannot be deleted, as on Windows while another program (a SQLite viewer, a copy in progress, `backups -Verify`) holds it open, is left in place and logged in `server.log`; the backup just taken still counts as the day's, and the next backup of that kind deletes it once it is free. A backup that cannot be taken at all still stops the migration, restore or compaction it protects. A portable ZIP contains readable Markdown, table records as JSON, every binary attachment blob, and a manifest with SHA-256 hashes. Agent credential hashes are redacted from exports. Export is an interchange/archive format; restore takes a SQLite backup, not the ZIP. CLI export refuses to overwrite an existing file.

Restore is offline: it acquires the server's exclusive OS lock, reads the candidate without modifying it, checks SQLite integrity, foreign keys, supported schema version, all required tables, and the exact trusted schema definitions (including constraints and indexes), stages a separate replacement, revokes all restored agent credentials, and snapshots the current database before an atomic replacement. Extra triggers or altered definitions are rejected. A corrupt or incompatible candidate leaves the active database intact. An active managed server or busy SQLite writer blocks restore. After restore, issue new agent credentials in Settings. The backup's settings come back with it, including whether agent proposals need your approval, so check that choice there too. Never replace a running SQLite file by copying it or deleting its journal sidecar.

A damaged active database does not prevent recovery from a valid backup. Before probing or replacing it, offline restore preserves the original main file and any WAL, SHM, or journal sidecars byte-for-byte in a hashed `worklog-pre-restore-raw-*.zip` evidence archive. A healthy original also receives a normal SQLite pre-restore backup. Raw evidence is not itself a valid SQLite restore candidate; retain it for investigation. Sidecars are moved aside only during final replacement and restored if replacement fails. These evidence archives are not automatically pruned.

Every restore creates a new data generation identity while staging the replacement, in addition to revoking restored credentials. Browser drafts and queued edits are scoped to that identity, so an edit based on the previous database cannot silently target a restored record whose ID and revision happen to match. The candidate backup remains unchanged. The next start records the new identity and creates a fresh automatic snapshot for that generation.

Restore writes a durable `.restore-in-progress.json` marker before moving sidecars or replacing the main file. Startup refuses that directory if a power failure interrupts restoration. Keep the evidence archives and rerun the explicit offline `restore` command with a verified SQLite candidate; the retry preserves earlier marker/quarantine evidence before completing recovery. Do not delete the marker to force a startup. It clears only after verified replacement and cleanup, or a verified rollback to the original files.

Local backups protect against mistakes and some corruption, **not device loss**. Periodically copy completed backup files or exports to another protected device/location according to your retention needs. Treat archives as sensitive personal work data.

## Compaction

Compaction is offline too, and optional: it gives back the space old history takes. Run it with Worklog stopped, after the new version has started once if you upgraded, since it works only on a database at the current schema version:

```powershell
./scripts/Worklog.ps1 stop
./scripts/Worklog.ps1 compact
./scripts/Worklog.ps1 start
```

`compact` takes the server's exclusive OS lock and refuses a database that another process holds, or that has a journal, WAL or SHM file or an interrupted restore beside it. It validates the database as restore validates a candidate, takes a `worklog-pre-compact-*` backup (those of the three newest compactions that finished are kept), and then, on a copy beside the database:

- reduces the copies of whole proposals stored in their history, whatever their age: each status change (submitted, approved, rejected, withdrawn, reopened), and the earlier side of each edit, keeps only the proposal's `id`, `title`, `status`, `revision`, `submittedAt`, `autoApproved` and its number of changes, as Worklog records them today. Each proposal's creation, the new side of each edit and the notices of stale proposals keep everything;
- removes the whole step lists stored in roadmap changes from before Worklog recorded only what changed, whatever their age: an old whole-plan save keeps the roadmap's `id` and `title`, and an old archive, recovery or move the roadmap's `id`, `title`, `revision` and the field that changed (past 90 days the rule below then keeps only its `id` and `title`);
- thins changes older than 90 days to work items, the day's plan, notes, links, GitHub and file references, questions, decisions, attachments, roadmaps, steps, progress, and the plan imports, day reflections and checklist tasks of older versions: each keeps only its record's `id`, `title`, `status` and `_statusChanged`, which Today's completed and blocked lists replay, so a record with none of them reads `{}`, and a payload that is not a record, such as the day's order or an old reflection's text, becomes `null`. Changes of every other kind, registration, chat and discussion ones among them, keep everything, and no change is removed;
- empties the evidence of proposals withdrawn or rejected more than 30 days before: each file keeps its name, size and hash, Review shows it as removed and its download answers 410 (the pre-compaction backup is the way back);
- keeps each roadmap's 20 newest versions;
- removes idempotency receipts past their 14 days;
- runs `VACUUM`, then checks integrity, foreign keys and the exact schema again.

Only then does it rename the copy into the database's place, and it prints what went and the bytes reclaimed: for each part, how many changes it rewrote and the bytes of their recorded text it gave back (`proposalBytesReclaimed`, `roadmapBytesReclaimed`, `eventsThinnedBytes`), then the file's size before and after. A failure before that rename leaves the database as it was and removes the run's backup, which only repeated it; if another program has the database open, `compact` says so, so close that program and run it again. The way back from a compaction is to restore its pre-compaction backup, which revokes agent credentials as every restore does.

## Doctor

`doctor` checks what the schema cannot enforce. It reads a copy of the database, made as a backup is made, so it can run while Worklog does and changes nothing:

```powershell
./scripts/Worklog.ps1 doctor
```

It runs SQLite's integrity and foreign-key checks and the search index's own check. It also finds records that name a type their table never takes or a record that is gone, steps whose parent is gone or on another roadmap, a chat tracked twice on one record, and search keys that disagree with their rows. It prints each check's count of problems with up to five examples, and exits with 1 when it finds any.

## Follow Azure Boards

Azure Boards owns the delivery status of every work item whose Azure DevOps link names a Boards item (`https://dev.azure.com/ORG/PROJECT/_workitems/edit/N`, or the `ORG.visualstudio.com` form). `boards sync` reads the state of each of those items and makes the work item follow it:

```powershell
./.venv/Scripts/worklog.exe boards sync --dry-run
./.venv/Scripts/worklog.exe boards sync
```

- **What it changes.** Azure DevOps gives every state one of five categories, whatever the state is called, and the sync reads that category for each item's own type, so a custom state such as Accepted or Cancelled is never guessed from its name. A work item becomes Done when its Boards item's state is in the Completed or Removed category, and stops being Done when it is not: it becomes Doing when the category is In Progress or Resolved, and Open when it is Proposed. Open, Doing, Waiting and Blocked are yours, and the sync leaves them alone while Boards keeps the item open. Each status it sets is an ordinary change in the work item's history, under the name Azure Boards. It also records the state it read, which the work item's page shows.
- **Marking Done by hand.** A linked work item you mark Done while Boards keeps its item open goes back at the next sync. Close the item in Boards instead.
- **What it reads with.** Your own Azure CLI sign-in (`az login`). Worklog stores no Azure credential. The token goes only to `dev.azure.com` or `ORG.visualstudio.com`, never to a redirect, and is never printed. This is the one Worklog command that reaches the internet; the server never does.
- **When Azure cannot be read.** The command fails with exit code 1 and changes nothing. That includes a state whose category Azure did not give. It also refuses, changing nothing, while a restore or a compaction holds the data.
- **What it reports.** JSON: `linked` (work items with a Boards link), `recorded` (states stored), `changed` (each status it set, or with `--dry-run` would set, with `from` and `to`), `skipped` (a work item archived or relinked while it ran, or one a sync that read Azure later has already recorded), `failed` (a work item Worklog refused to change, with the `reason`; it is left exactly as it was, the others are still applied, and the command ends with exit code 1) and `notFound` (a link whose Boards item Azure did not return: deleted, or outside your access). A `notFound` work item is left exactly as it was; fix or clear its link.
- **Which checkout.** Run it from the checkout that serves your data. It refuses a database at another schema version and never upgrades one.
- **Keeping it current.** Nothing runs it for you. To run it every 15 minutes, register it with Windows Task Scheduler under your own account, which holds the Azure sign-in:

```powershell
$worklog = (Resolve-Path ./.venv/Scripts/worklog.exe).Path
schtasks /Create /TN "Worklog Boards sync" /SC MINUTE /MO 15 /TR "`"$worklog`" boards sync"
```

Changing or clearing a work item's Azure DevOps link forgets the state read for the old link; the next sync reads the new one. Archived work items, roadmap steps and tickets are not synced.

## See what you use

Worklog counts which of its features get used, so you can see what earns its place and what nothing uses. Every API call counts once for its method and route, such as `POST /work-items` or `POST /proposals/{identity}/approve`, as yours or an agent's, and as failed when it is answered with an error. A call refused before it reaches a route, such as one without a session or an agent's call to a route that is yours alone, counts for nothing. Each visit to a page counts once, however you get there, and the Guide's views for you and for agents count apart; moving between a page's records or sections doesn't. A count holds the feature's name and the day, never a record, its text, a search or anything else you typed.

Worklog keeps the counts in memory and adds them to `usage.sqlite3` in the data directory every minute and when it stops, so a crash loses at most a minute of them. That file is not the database: backups, exports and restores leave it out, and deleting it while Worklog is stopped starts the counts over.

The **Usage** page, under System in the sidebar, shows them for the last 7, 30, 90 or 365 days, for you and your agents together or either alone: totals, each day's page views, changes and reads as charts, every page by its views, and the API calls by area, with those nothing used. It adds the counts Worklog holds for its next write, so it is current to the moment, and what nothing used goes by the version running. The command below prints the same report from the file alone.

```powershell
./scripts/Worklog.ps1 usage
./scripts/Worklog.ps1 usage -Days 7
# Equivalent installed CLI:
./.venv/Scripts/worklog.exe usage --days 7
```

`usage` reads that file, whether Worklog runs or not, changes nothing, and prints JSON for the 30 days to today, or the number of days you give. Under `pages` and `calls`, `used` lists each page with its views, and each call with how often you and your agents made it and how often it failed, the most used first. `unused` lists what the version that last ran serves that nothing used in those days. Each entry has the last day anything used it, `null` if nothing ever did, and each call its `scope` from the route policy: `human` for yours alone, `public` for the session start, or the agent scope that lets agents make some or all of those calls too, `null` for a call that version no longer serves. That version writes its list of features to the file when it starts; if it could not (`server.log` says why), the report goes by the list an earlier start wrote, and with none, `unused` is empty and every `scope` is `null`. `recordedSince` is the first day counted, so a window that starts before it covers fewer days. `actor` is always `null` here: the command counts your uses and your agents' together, which the page can also show apart. `daily` lists each day in the window that has counts, oldest first, with its page views, the reads (GET) and changes (any other method) you and your agents made, and the calls that failed. Pages read what they show on their own, and refresh it, so a read's count says less about what you use than page views and changes do.

## Which checkout serves the data

`serve` records the checkout whose code serves a data folder in `served-by.json` beside `server-state.json`, and `check` reports it as `servedBy`, with `servedByThisCheckout`. `start` refuses a folder another checkout last served, and names both, unless you pass `--force` (`-Force` to `Worklog.ps1` and `Run.ps1`), which serves it and records this checkout. So a branch in an agent's worktree, where your user-level `WORKLOG_DATA_DIR` reaches too, cannot upgrade or change your data by accident. A folder with no record starts as before and gets one: a new test folder, a snapshot of the database copied elsewhere, or your own folder the first time it starts with this version. A whole data folder copied elsewhere brings its record along, so its first start from another checkout needs `-Force`. Use `-Force` after you move or re-clone the checkout that serves your data. The internal `serve` command is not checked: it is what `start` launches, never a command to run yourself.

## Security and operating limits

The threat model is **one trusted OS account**. Browser sessions and agent bearer scopes protect application paths, and loopback, origin/CSRF checks, request limits, and attachment download behavior reduce exposure to other websites and uploaded content. Attached files are downloaded, never executed as a page. Browser UI renders Markdown as text/content without enabling arbitrary HTML execution. Attachment names and copied local path references do not authorize filesystem execution.

The Chats page reads, and never changes, the transcripts Claude Code (`~/.claude/projects`, plus the Claude desktop app's session records) and Codex (`~/.codex/sessions`) keep for the chat IDs you track; set `CLAUDE_CONFIG_DIR` or `CODEX_HOME` if those tools keep them elsewhere. To offer the Claude Code sessions running on this machine, it also reads the record Claude Code keeps of each running session (`~/.claude/sessions`), and asks the operating system whether that record's process still runs and started when the record says. It opens such a process only to ask that, and never signals or attaches to it. Agent credentials cannot read them through the API, since a transcript holds a whole conversation; as with the rest of Worklog, that is not a boundary against programs running as your OS user. A chat ID selects a transcript only in the UUID shape those tools use, never as a path. This is not adversarial isolation between programs running as your OS user: such a program can read/modify the database and files, inspect process environment, or alter the application. The OS account, filesystem ACLs, device security, Python environment, and local backups remain trusted. Do not expose port 8877 to a network, reverse proxy, tunnel, or shared account. The application has no multi-user authentication or end-to-end encryption. A stopped server is not accessible through the agent HTTP API.
