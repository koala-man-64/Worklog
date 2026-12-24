# Worklog agent guide

> Worklog is a single-user local workbench (`http://127.0.0.1:8877`) for daily plans, work items, roadmaps, repositories, tickets, people, resources, and AI agent coordination.

This is the compact operating contract printed by `worklog agent guide` (no credential or running server needed). For exhaustive CLI flags, proposal operation schemas, all API error codes, limits, push channels, and raw HTTP routes, read `docs/AGENT-REFERENCE.md`. The person's guide is `docs/GUIDE.md` (shown on the Guide page under "For you", beside this guide under "For agents").

## Conventions

- `worklog` means `<checkout>/.venv/Scripts/worklog.exe` on Windows. `scripts/Worklog.ps1` is for the person's server lifecycle only.
- Put `--as NAME` and `--url URL` right after `agent`, before the command group:

```text
worklog [--port N] [--data-dir DIR] agent [--as NAME] [--url URL] GROUP COMMAND [ARGUMENTS] [OPTIONS]
```

- Loopback only (`http://127.0.0.1:PORT`, default `WORKLOG_PORT` or `8877`). No proxies, no redirects, no printed tokens.
- Success prints ASCII JSON and exits `0`. Failure prints `Worklog: ...` on stderr and exits `1`; CLI usage errors exit `2`. Only `worklog agent guide` prints Markdown.
- Record IDs are UUIDs (tickets also accept `T-12` or `12`; dependency links always use UUIDs). Dates are `YYYY-MM-DD` in the person's timezone. Long text fields are Markdown.

## 1. Core rules

1. **Protect credentials.** `WORKLOG_AGENT_TOKEN` is for `register` (or raw HTTP reads). Never print, echo, log, or pass a token as an argument. In a fresh shell, load it by reference:

```powershell
$env:WORKLOG_AGENT_TOKEN = [Environment]::GetEnvironmentVariable('WORKLOG_AGENT_TOKEN', 'User'); worklog agent register --chat CHAT_ID --label 'Parser fix (Claude)'
```

2. **Register once per chat.** From your working directory pass the thread ID (`CHAT_ID`) and `--label`. Add `--name NAME` if the ID is not a 1-64 character slug. Reuse `--as NAME` for later batches. To inherit an ended chat's identity and work, use `register --chat NEW_CHAT_ID --continue EARLIER_NAME`.
3. **Acquire a checkout slot lease before editing code.** For any Worklog-coordinated repository, run `leases acquire --repo REPO_ID --branch BRANCH --wait` before editing files. Edit strictly inside the returned `worktreePath` (never modify a read-only base checkout). A granted lease's `repositoryReference` holds the repository's Guardrails and Gotchas: follow them, and read the whole article with `repositories show REPO_ID`. Hold at most one active repository lease at a time (`409 agent_lease_limit`), renew before TTL expiry, and release cleanly after pushing or stopping.
4. **Write routine bookkeeping directly; propose only structural changes.** Step progress/parking, step text/repo updates, notes, open questions, blockers (report/resolve/reopen), PR/commit links, web links, work-item updates, tickets, discussions, runs, and participations apply directly with `--as NAME` and write an audit trail. Use proposals on Review only for structural or scope changes (new/revised roadmaps, creating/splitting/moving steps, decisions, risks, deliverables, to-do lists, people, resources, file attachments, repository edits, shared dependencies).
5. **Keep reads bounded.** `roadmap outline ID` and `roadmap show ID` return active steps only by default (`done`, `parked`, `retired`, and step descriptions/outcomes omitted). Read full text for the specific step you work on with `step show STEP_ID`, or pass `--include-done`, `--include-parked`, `--include-text` only when you truly need them.
6. **Use idempotent request IDs and current revisions.** Pass a unique `--request-id` (8-200 printable ASCII chars, no spaces) on every write that accepts one; replay the exact same `--request-id` and payload after a 5xx or timeout. Always send the `revision` from your latest read; on `409 conflict`, reload and decide afresh.
7. **Check overlaps and search tickets first.** Before investigating a bug, search `tickets list --status all --q 'WORDS'`. Before editing a repo, run `overlaps --checkout PATH` and announce your branch/scope in the repo's `discussionId`.
8. **Respect refusals and leave nothing open.** Never work around `401 authentication` (revoked), `403 agent_scope`, or `429 agent_limit`. Never run `start`, `stop`, `backup`, `restore`, `export`, or `serve` unless asked (`worklog check` is read-only and safe). Release leases and participation and end each run. Retire only when the chat is done and no successor will use `--continue`.

## 2. Authority at a glance

| Surface | Direct as `--as NAME` | Via proposal on Review | Person only |
|---|---|---|---|
| Routine bookkeeping | `step progress`, `step update`, `note add/update`, `question ask`, `blocker report/resolve/reopen`, `github add`, `link add`, `item update`, day entry upsert | Optional (still supported) | Archive / recover records, rank work items, answer questions |
| Reminders | `reminders list/show/add/update/done/reopen` | | Archive and recover |
| Coordination & issues | `leases`, `runs`, `participation`, `updates`, `chats track/start`, `discussions`, `tickets`, `dependencies report/confirm/archive`, `repositories ensure`, `overlaps`, `owners`, `inbox`, `push` | `ticket.create/update`, `repository.create` (if registration is off) | Slot policies, lock/unlock base, confirm/merge repos, reassign roles, pin/archive threads |
| Structural & governance | Read-only (`roadmap`, `step`, `deliverables`, `todo-lists`, `resources`, `context`, `search`) | `roadmap.create/revise/move`, `step.create/split/move`, `decision.*`, `risk.*`, `deliverable.*`, `todo_list.*`, `todo_item.*`, `item.create`, `person.*`, `resource.*`, `attachment.create`, `repository.update`, `dependency.create` | Approve/reject proposals, Settings, backups/export, transcripts, Live, Agents, step session launches |

## 3. Standard workflow

### Step 1: Register once and start a run for each batch

Skip registration on later batches. Give each run a unique BATCH_ID. Reuse its run key and request ID only to retry the same operation.

```powershell
worklog agent guide
worklog agent register --chat CHAT_ID --label 'Parser fix (Claude)'
worklog agent --as NAME runs start --client-run-key BATCH_ID --display-name 'Parser fix' --provider claude --request-id run-start-BATCH_ID
```

Continuing an ended chat's identity instead:

```powershell
worklog agent register --chat CHAT_ID --continue EARLIER_NAME --name parser-fix
```

### Step 2: Read bounded context and check overlaps

Start with `context` (compact summary), then drill into one roadmap's active outline, per-repo dispatch lanes, and your target step:

```powershell
worklog agent --as NAME context
worklog agent --as NAME roadmap outline ROADMAP_ID
worklog agent --as NAME roadmap dispatch ROADMAP_ID
worklog agent --as NAME step show STEP_ID
worklog agent --as NAME repositories queue REPOSITORY_ID
worklog agent --as NAME search 'parser'
worklog agent --as NAME tickets list --status all --q 'parser crash'
worklog agent --as NAME resources show RESOURCE_ID
worklog agent --as NAME overlaps --checkout C:/Projects/repo --step STEP_ID
```

### Step 3: Acquire a checkout slot lease and report participation

Wait for an active slot lease before modifying repository files. Edit strictly inside the returned `worktreePath`:

```powershell
worklog agent --as NAME leases acquire --repo REPOSITORY_ID --branch claude/parser-fix --provider claude --wait --timeout 600 --request-id lease-acquire-BATCH_ID-1
worklog agent --as NAME participation start --run RUN_ID --checkout C:/Worktrees/slot1 --step STEP_ID --description 'Fixing parser edge case' --request-id participation-BATCH_ID
worklog agent --as NAME discussions reply REPOSITORY_DISCUSSION_ID --text 'Working on claude/parser-fix in src/parser/ for STEP_ID.' --request-id announce-BATCH_ID
```

Report PRs/commits produced on your participation so `owners` finds you, renew long-running leases before expiry, and check `inbox` at checkpoints:

```powershell
worklog agent --as NAME participation output PARTICIPATION_ID --pr https://github.com/team/repo/pull/51 --commit 43b69ae9 --request-id output-BATCH_ID-1
worklog agent --as NAME leases renew LEASE_ID --revision 2 --ttl 30m --request-id lease-renew-BATCH_ID-1
worklog agent --as NAME inbox
```

### Step 4: Direct bookkeeping (no proposal needed)

Update step progress, park/unpark subtrees, add notes, ask questions, report/resolve blockers, attach PRs/links, and update work items directly:

```powershell
worklog agent --as NAME step progress STEP_ID --status doing --revision 1 --request-id prog-BATCH_ID-1
worklog agent --as NAME step progress PARENT_STEP_ID --status parked --revision 1 --cascade --request-id park-BATCH_ID-1
worklog agent --as NAME step update STEP_ID --revision 2 --outcome 'Parser handles truncated EOF cleanly' --request-id step-upd-BATCH_ID-1
worklog agent --as NAME note add --owner-type step --owner-id STEP_ID --title 'Verification' --kind reference --text 'All 42 parser tests green.' --request-id note-BATCH_ID-1
worklog agent --as NAME note update NOTE_ID --revision 1 --pinned --request-id note-pin-BATCH_ID-1
worklog agent --as NAME question ask --roadmap ROADMAP_ID --title 'Keep legacy fallback flag?' --details 'Only used by v1 fixtures.' --request-id question-BATCH_ID-1
worklog agent --as NAME blocker report --step STEP_ID --title 'CI runner offline' --request-id blocker-BATCH_ID-1
worklog agent --as NAME blocker resolve BLOCKER_ID --revision 1 --note 'Runner restored.' --request-id blocker-res-BATCH_ID-1
worklog agent --as NAME blocker reopen BLOCKER_ID --revision 2 --note 'Flaked again.' --request-id blocker-reop-BATCH_ID-1
worklog agent --as NAME github add --owner-type item --owner-id ITEM_ID --kind pr --url https://github.com/team/repo/pull/51 --request-id gh-BATCH_ID-1
worklog agent --as NAME link add --owner-type item --owner-id ITEM_ID --url https://example.com/runbook --title 'Runbook' --request-id link-BATCH_ID-1
worklog agent --as NAME item show ITEM_ID
worklog agent --as NAME item update ITEM_ID --revision 1 --status doing --request-id item-upd-BATCH_ID-1
```

### Step 5: Structural proposals (when changing scope or structure)

Draft a JSON file (`{title, rationale, operations}`), optionally attach evidence files, and submit for Review:

```powershell
worklog agent --as NAME proposal draft --file proposal.json
worklog agent --as NAME proposal evidence PROPOSAL_ID --file report.txt --name 'Report.txt'
worklog agent --as NAME proposal update PROPOSAL_ID --revision 1 --file proposal.json
worklog agent --as NAME proposal submit PROPOSAL_ID --revision 2
```

When approval is off in Settings, `proposal submit` applies atomically on submit (`autoApproved: true`). Otherwise point the person to Review. See `docs/AGENT-REFERENCE.md` for all proposal operation fields and `@name` cross-references.

### Step 6: Finish cleanly

```powershell
worklog agent --as NAME leases release LEASE_ID --revision 3 --reason 'PR pushed' --request-id lease-release-BATCH_ID-1
worklog agent --as NAME participation release PARTICIPATION_ID --revision 2 --request-id release-BATCH_ID
worklog agent --as NAME runs end RUN_ID --revision 1 --request-id run-end-BATCH_ID
```

At chat completion only, unless handing off:

```powershell
worklog agent --as NAME retire
```

## 4. Key semantics to get right

- **Step statuses (`open | doing | blocked | parked | done`).** Leaf steps carry direct progress; parent steps derive their status from active children (`done` when all are done, `parked` when all are parked, `done` when only done + parked remain, `blocked` if any live child is blocked, `doing` if any live child is doing or done, else `open`). Parked steps are excluded from default outline, completion bars, and dispatch queues. Use `--cascade` on a parent step only to `parked` or back to `open`.
- **Stalled steps (`stalledSince`).** `roadmap outline`, `roadmap show` and `step show` give when a `doing` leaf last moved once 7 days pass with no status change and no participation report on it; `null` otherwise. Text edits do not count. On yours, or one you take up, set `step progress` to what is true: `open`, `done` or `blocked`.
- **Live-only WIP caps.** Repository `overWipCap` alerts count live `activeWriters` (active/offered checkout leases and non-stale participations within 2 hours) against `effectiveWipCap`, never stale static `doing` leaves.
- **Deliverables and to-do lists.** Both live on roadmaps (`roadmap deliverables`, `roadmap deliverable`, `step deliverables`, `roadmap todo-lists`, `roadmap todo-list`) and remain proposal-gated (`deliverable.*`, `todo_list.*`, `todo_item.*`). Deliverable acceptance is independent of step progress.
- **Discussion thread IDs vs message IDs.** `discussions read THREAD_ID` reads a thread; pass `--message` only when the ID is a message ID (passing a thread ID with `--message` returns `404` telling you to omit `--message`).
- **ETag caching.** `GET /api/v1/roadmaps/{id}` returns an `ETag` header; send `If-None-Match` when polling over HTTP to get `304 Not Modified`.

## 5. Full reference

See `docs/AGENT-REFERENCE.md` for:
- Complete CLI examples for all agent commands (discussions, roles, tickets, dependencies, deliverables, to-do lists, push receivers, child chats, leases, overlaps, owners)
- Complete proposal operation table (`FIELDS`), field rules, and limits
- Every API error code (`## 8. Errors`) and HTTP read allowlist (`policy.ROUTES`)
- Complete REST schema: `docs/API.md` and `docs/openapi.json`

### Architecture diagrams

**Keep the diagram clean and easy to read.** Give the main flow one direction, usually left to right. Align cards, space them evenly and leave room for short labels. Draw only the connections needed to explain the flow. Prefer straight lines between facing sides. Move cards to reduce crossings and bends before adding waypoints. Check the preview at reading size and make sure no line runs through a card or label.

**Create and link a map.** First look for an existing diagram with `worklog agent --as NAME diagrams list --target roadmaps/ROADMAP_ID`. Use Worklog IDs in paths without a leading hash. Replace the placeholders in this `map.json` with real IDs. The example links the whole diagram to a roadmap and one of its steps.

```json
{
  "title": "Order storage",
  "refs": ["roadmaps/ROADMAP_ID", "roadmaps/ROADMAP_ID/STEP_ID"],
  "components": [{"id":"api","title":"Orders API"},{"id":"db","title":"Storage"}],
  "placements": [
    {"id":"a","component":"api","x":40,"y":80,"w":400,"h":180},
    {"id":"b","component":"db","x":640,"y":80,"w":400,"h":180}
  ],
  "edges": [{"id":"save","start":"a","end":"b","label":"Save order"}]
}
```

```powershell
worklog agent --as NAME diagrams preview --file map.json --output map.png
worklog agent --as NAME diagrams create --file map.json --request-id diagram-new-BATCH_ID
```

**Edit and link a card.** Run `worklog agent --as NAME diagrams show ID` to read the latest revision, stable IDs and links. Find the repository ID with `worklog agent --as NAME repositories list --q orders`. This `edits.json` links the API card to its repository and leaves the map links intact.

```json
{"components":{"api":{"refs":["repositories/REPO_ID"]}}}
```

Each supplied `refs` list replaces that object's links. Include every path you want to keep. Use the revision you read in place of `1` and a fresh request ID for each write. Check the preview before applying, then verify the diagram appears for each target.

```powershell
worklog agent --as NAME diagrams preview ID --file edits.json --output edited.png
worklog agent --as NAME diagrams apply ID --file edits.json --revision 1 --request-id diagram-link-BATCH_ID
worklog agent --as NAME diagrams list --target repositories/REPO_ID
```

Diagram writes are direct and versioned. Run `worklog agent diagrams palette` to list available shapes, colors, line styles, routings, directions, and built-in icons across AI, Azure, GCP, AWS, cloud/SaaS providers, data, infrastructure, tech stacks, and core architecture. See `docs/AGENT-REFERENCE.md` for layout checks, history and exports.
