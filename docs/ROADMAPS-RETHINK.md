# Trim Worklog and rethink roadmaps

The working plan for removing what Worklog doesn't use, then rebuilding roadmaps around how they are used. It follows [CONSOLIDATION.md](CONSOLIDATION.md), whose steps are all merged.

The plan comes from a review on 2026-11-10 of `main` at `92675f1` and of how the personal instance is used: read-only counts from its database and usage file, never record contents. The database's history starts on 2026-10-29. The usage file has counted page views and calls since 2026-11-08.

## The short version

Roadmaps are where Worklog gets used. 24 roadmaps hold 1,145 active steps, and agents keep them current: 278 approved progress changes, all 50 questions and decisions, and 253 links between tracked chats and steps. Little else gets used: 27 work items in all, 24 of them on steps; Today on 3 days; no release or reminder, ever.

The order:

1. Remove what nothing uses (Phase 0), so the rework doesn't carry it.
2. Rework the roadmap page and the agents' reads, with no schema change (Phase 1).
3. Change the model: a step opens into its own roadmap (Phase 2), steps take an order (Phase 3), and the outline edits in place (Phase 4).

## How to use this file

- Each step's PR updates only that step's `Status` line: its status, branch and PR link.
- Status values: `Not started`, `In progress`, `In review`, `Merged`, `Blocked: <reason>`, `Dropped: <reason>`.
- Run one step per PR, from its own worktree, on a `claude/<topic>` branch. Never implement in the checkout that serves the instance you use every day.
- Test against an isolated data directory on a port other than the default ([DEVELOPMENT.md](DEVELOPMENT.md), *Checks*).
- Phase 0 runs one step at a time: each edits `app.py`, the policy table, the schema and the guides. Never run two PRs against `backend/worklog/app.py`, `frontend/src/styles/base.css` or `README.md` at the same time.
- A step that drops a table or column is a schema version of its own. Check open PRs for the next version number first, write its DDL in `schema.py` and in its upgrade step (K13), seal it, and replace the way back in [UPGRADING.md](UPGRADING.md). Rudy approves each one before it merges.
- A step that changes what agents can call or read updates `docs/AGENT-GUIDE.md` in the same PR and says so in the PR title. Such a step, and every step that drops a table, gets an independent review before it merges.
- Record new decisions in the decision table with the date and who decided.

## What the review found

### Roadmaps

- 24 roadmaps, 21 of them nested under another, hold 1,145 active steps and 46 retired ones. Nearly all have about 5 phases of about 5 steps.
- Titles are sentences. The median step title is 91 characters and 680 steps run over 80; the median roadmap title is over 100. The median step description is 575 characters.
- The largest roadmap has 487 steps, four levels deep, and about 1 MB of step text. `roadmap show` returns all of it.
- Steps and roadmaps nest separately. A program roadmap's steps mirror its 12 sub-roadmaps (their titles match at 0.81 to 0.96), with their status set by hand: 13 of its 14 leaves are Doing, so its bar reads 1 of 14 whatever its sub-roadmaps do. Two pairs of roadmaps have identical step lists.
- All 59 Blocked steps are in the largest roadmap: 43 of one phase's 62 leaves, all 3 of another's, and 13 more across five phases.
- Agents raised all 18 questions, and 7 are open. Questions show only on the roadmap's overview, and the person has never answered one in Worklog.
- 46 of the 71 saved versions carry a written change note, so versions read as the plan's changelog; the rest say "Created" or nothing. No version has ever been restored.
- In use on roadmaps and steps: 119 notes, 87 links, 138 files, 14 people ties, and 253 chat-to-step links; the person made 129 of the assignments.
- Since counting began, the person opened Review 16 times, Roadmaps 13 and Discussions 4, and never opened People or Releases.

### The rest of Worklog

| Feature | Added | Use | Records today |
|---|---|---|---|
| HTML plan import | from the start | never previewed or imported | 0 |
| Work item checklists | from the start | no task ever added | 0 |
| End-of-day reflection | from the start | never written | 0 |
| Messaging agents from a chat | 2026-11-02 | no message ever sent | 0 messages, deliveries or confirmations |
| Agent ties | 2026-11-06 | set by agents on 2026-11-07 | 5 |
| Releases | 2026-11-06 | no release ever made | 0 releases, contents or checks |
| Reminders | 2026-11-06 | no reminder ever set | 0 |
| Tickets | 2026-11-02 | filed by agents on 2026-11-09 | 2, no comments |
| People | 2026-10-29 | added and tied by agents, 2026-11-04 to 2026-11-06 | 11 people, 14 ties |
| Resources | 2026-11-04 | written on 2026-11-05 | 2 |
| Today | from the start | 3 days | 8 entries, mostly saved by agents |

The files that Phase 0 deletes outright hold about 9,100 of the codebase's 77,000 lines of code and tests (12%), before its edits to shared files. The only records it drops are the 5 agent ties.

## Decisions

| ID | Question | Decision | Affects | Decided |
|---|---|---|---|---|
| R1 | What goes? | The HTML plan import, work item checklists, the end-of-day reflection, messaging agents from a chat, agent ties, Releases and Reminders: each with its pages and sections, routes, tables, agent commands, proposal operations and guide sections. This retires K3 and K12 (messages in a chat), K14 (reminders) and K2's read of imported HTML originals. | 0.1 to 0.7 | 2026-11-10, Rudy |
| R2 | Do tickets, people and resources go too? | Not yet. Revisit them with a month of usage counts, from 2026-12-08. | — | 2026-11-10, Rudy |
| R3 | How does the chat that carries on an ended chat's work get back what that chat owned? Agents' chats often end before their work does, and the next one registered a new identity that held none of the old one's steps or roles. | It continues the old chat's identity (`worklog agent register --continue NAME`). A new credential for the new chat replaces the old one, as rotation does, so the identity's roles, ties, tickets and proposals stay with it. The new chat takes over where the old one was tracked, with its steps still in the plan. A chat or work the person archived isn't carried over, and a step they took the old chat off stays off the new one. No schema change. | Outside the plan | 2026-11-10, Rudy asked for it; Claude chose the mechanism while building it |
| R4 | Do the end-of-day reflection's two columns go with it? | No. `days.reflection` and `days.reflection_revision` stay, unread and unwritten, so step 0.2 needs no schema change: K8 kept the repository labels' columns, and the coordination `handoff` kind kept its CHECK, for the same reason. Dropping them adds no integrity, and their way back would have to rebuild `days`, which `daily_entries` references, since `reflection` sits mid-table. | 0.2 | 2026-11-10, Claude, while building 0.2 |
| R5 | Where does a roadmap's "Agents" list come from? It listed only ties set by hand, so a roadmap with agents at work on its steps read "No agents tied". | From the agents' work: every agent whose reported work, status updates, roles, discussion messages or tracked chats tie it to the roadmap, now or before. The rule is the one that names the roadmap on the agent's card on Agents (`AgentRegistry.roster` reuses it), so the two agree. A step lists the agents on it and on its sub-steps. Nobody ties agents there by hand any more; a tie to a roadmap or a step shows only on the agent's page until 0.6 removes ties. No schema change. | Outside the plan; 0.6 | 2026-11-11, Rudy asked for it; Claude chose the rule and the steps' lists while building it |
| R6 | Do the discussion tag CHECKs lose `release` when Releases go? | No. `discussion_contexts` and `discussion_change_contexts` keep `release` in their CHECKs, so step 0.5 rebuilds no table that holds live data, as R4 kept columns and the coordination `handoff` kind kept its CHECK. The v28 upgrade deletes every release tag and the feed's record of it, the API and the agent command line no longer take one, and discussion reads leave out one written since, which `worklog doctor` reports as a type its table never takes. A later schema-bumping step can still drop `release` from the CHECKs. | 0.5 | 2026-11-11, Claude, while building 0.5 |
| R7 | Does the agent registry's `message` reason go with messaging agents from a chat? | No. It comes from agents' discussion messages, and from the chat ID a discussion message reports, not from what the person writes into a chat: Discussions stay, and R5's roster reads it. Only the `confirmed` reason goes, with confirmations. | 0.7 | 2026-11-11, Claude, while building 0.7 |
| R8 | Were the two pairs of identical roadmaps meant to show one plan in two places, or are they copies to archive? (Q2) | Copies. Each pair matched step for step, in text and status alike, because the newer roadmap of each was made from the older on 2026-11-01 or 2026-11-02 and its progress set once to match; neither moved after. The person archives the newer of each pair: archiving is the person's alone, since `roadmap.archive` is not a proposal operation. So 2.1 needs no roadmap that shows in two places: a step that names a program opens into its one roadmap. | 2.1 | 2026-11-12, Rudy |
| R9 | Does each step say what its work is for? A step had a title and a description, and nothing that named its result. | Yes: each step has an `outcome`, one text field for what its work produces, shown first on the step's page, larger than anything else under its title, or as a prompt when it has none. Schema v31 adds the column, empty for every step. The person writes it in Edit step and in the structure editor; agents give it on `roadmap.revise` and `step.update`. A save, restore or proposal that names no outcome for a step keeps the stored one, so nothing drafted before v31 wipes one. Roadmaps keep their overview; the outline and `roadmap outline` stay without text. | Outside the plan; 2.1 | 2026-11-13, Rudy asked for it; Claude chose the field, its rules and its display while building it |
| R11 | Who owns a change, can an agent reach its owner, and did a message land? On 2026-11-19 a Codex agent's pull request (Worklog ticket T-4) broke production. The Claude agent reverting it needed many reads to find the owner, and could not see the owner's chat or project folder (the participant profile hid chats on purpose). Its ask stayed `pending` for hours with no sign it was seen, and nothing could wake the Codex thread. | Agents may see another identity's own chat ID, its runs' chat IDs and the directory it registered from; transcripts, tracked chat records and credentials stay the person's. Schema v33 adds what a participation produced (`participation output`), when a request's target first saw it, and a request's deadline, after which it escalates to the person. `owners REF` resolves a ticket, work item, PR, branch, commit or path to its owners with evidence. A request's targets carry a delivery state (pending, seen, acknowledged, answered) and presence. `requests list --sent` and `inbox --wait` close the loop. A second PR adds the person's "Open chat" on a pending request's agent slot, which opens that agent's chat in its app and gives the person text to paste; Worklog never sends into a chat itself. Agent guide section 4.1 says who owns what and how to communicate. | Outside the plan | 2026-11-20, Rudy approved the design posted in the Worklog repository discussion, including v33, showing chat IDs, and two PRs |
| R10 | Where does a roadmap show its chats? 1.3 put them in Material, and their transcripts could be read only on Chats, among every chat in Worklog. | In a "Chats" view of their own, after "Questions and decisions": the chats tracked on the roadmap, its work items and its sub-roadmaps, working ones first, with the chosen chat's transcript beside them, as on Chats. The roadmap's own chats are tracked, edited and archived there, so Material loses them, and a step's "Messages" opens a chat there. It reads `GET /chats`, which already names the roadmaps each chat's record sits within. No API or schema change. | Outside the plan; 1.3 | 2026-11-13, Rudy asked for the view and chose its content; Claude chose where the list's edits go while building it |
| R12 | Where does a roadmap keep its risks? A note could carry the "Risk" category, with no severity, status or mitigation, and nothing on the roadmap counted them. | In a risk register beside Questions and Decisions: schema v53 adds `roadmap_risks`, each with a title, details, a mitigation, one severity (low, medium, high), a status (open, mitigated, accepted, occurred) and at most one step of its roadmap. A "Risks" view lists them open first, most severe first, and counts the open ones in its tab; a step's page lists its open risks. The person writes them; agents read them and propose `risk.*` operations. Risk notes stay as they are, and risks take no discussion tag (R6's reason). | Outside the plan | 2026-12-09, Rudy asked for it and chose the register, one severity, an optional step and agents through proposals; Claude chose the statuses and the display while building it |

## Open questions

| ID | Question | Shapes |
|---|---|---|
| Q1 | In the largest roadmap, do the Blocked steps mean "not yet", waiting on an earlier phase, or stuck? | 3.1 |
| Q3 | Does Today stay? Nothing here depends on it, and steps on Today are parked until it is settled. | Parked |

## Steps

### Phase 0 · Remove what nothing uses

Smallest first, one at a time. Each step takes its feature out of everywhere it appears: the interface, the API, the agent CLI and proposals, search, backup, export and restore, the guides, `docs/API.md`, and the OpenAPI schema with its generated client. It drops the feature's tables in a schema version, which an older backup also passes through when restored.

#### 0.1 · Remove the HTML plan import

Status: Merged · Branch: `claude/remove-html-import` · PR: [#183](https://github.com/koala-man-64/Worklog/pull/183)

- On Roadmaps: "Bring in an HTML plan", with its preview, "Create from selected steps" and "Attach original as reference". On a roadmap: "Original plan references" and "Download original".
- `POST /imports/preview`, `POST /imports/{identity}/commit` and `GET /imports/{identity}/download`, and `preview`, `import_commit` and `import_download` in `plans.py`.
- The `plan_imports` table, and its handling in backups, exports, restore, compaction and the request guard's upload limits.
- `beautifulsoup4` and `markdownify`, two of the six direct runtime dependencies, and with them `soupsieve` and `six`. Relock both lock files ([DEVELOPMENT.md](DEVELOPMENT.md), *Dependencies*).

Why: never previewed or imported, and all 24 roadmaps were made another way. It is also the only code that parses uploaded HTML.

Done as schema v25 (`migrations.drop_plan_imports`): a roadmap an import made stays, and so does an import's history, which compaction still thins for databases that hold it. Compaction's report loses `importsPurged`, and an export its `imports/` folder. pip-tools wasn't installed, so the four packages left the lock files by hand. `test_plan_import_removal.py` pins the upgrade, the way back and the routes' 404s, and the older upgrade tests say that v25 drops the empty table.

#### 0.2 · Remove the end-of-day reflection

Status: Merged · Branch: `claude/remove-reflection` · PR: [#184](https://github.com/koala-man-64/Worklog/pull/184)

"End-of-day reflection (Markdown)" on Today, its route, and the reflection in a day's read and in the agent context, which changes what agents read. The plan first had `days.reflection` and `days.reflection_revision` (v21) dropped too; they stay (R4).

Why: never written.

Done without a schema change (R4): the two columns stay, and `days.revision` still guards the day's entries and their order. `PUT /days/{date}/reflection` and its `Reflection` and `DayReflection` models are gone, and a day's read, which the agent context carries, loses `reflection` and `reflectionRevision`. The v21 upgrade and way back tests stay, since the columns do.

#### 0.3 · Remove work item checklists

Status: Merged · Branch: `claude/remove-tasks` · PR: [#185](https://github.com/koala-man-64/Worklog/pull/185)

"Tasks" on a work item's page and on Today's entries (`sections/Checklist.tsx`), the task routes and proposal operations, and the `tasks` table, ordered since v14. This changes what agents can call.

Why: no task was ever added.

Done as schema v26 (`migrations.drop_tasks`): the work items stay, and so does a task's history, which compaction still thins for databases that hold it. A work item's read loses `tasks` and Today's tab counts `tasks` and `tasksDone`. `task.create` and `task.update` leave the proposal operations, but `proposal_targets` keeps its task rule for the v16 upgrade, which reads an older database's approved task changes before v26 drops them. On a work item's page, Context takes the row the checklist shared. `test_task_removal.py` pins the upgrade, the way back, the routes' 404s and the refused operation; the v14 and v23 tests keep their way backs, and the older upgrade tests say that v26 drops the table.

#### 0.4 · Remove Reminders

Status: Merged · Branch: `claude/remove-reminders` · PR: [#186](https://github.com/koala-man-64/Worklog/pull/186)

The Reminders page and its count in the sidebar, "Reminders" on Today and on each record's page (`RecordReminders`), `reminders.py` and `reminder_api.py`, the agent's `reminders` commands, reminders in search, and the `reminders` table. The files it owns hold about 2,600 lines. This changes what agents can call, and retires K14.

Why: no reminder was ever set, by the person or an agent.

Done as schema v27 (`migrations.drop_reminders`): the table goes with its two indexes, and so do the reminders' rows in the search index, which global search would otherwise still return. The records a reminder named stay, and so does a reminder's history. Search, the usage page list, the doctor, a repository merge and the agent client no longer know reminders, and the agent scope `agent:remind` is gone. `test_reminder_removal.py` pins the upgrade, the way back, the routes' 404s and the agent command line; the v20 test keeps its way back, and the older upgrade tests say that v27 drops the table.

#### 0.5 · Remove Releases

Status: Merged · Branch: `claude/remove-releases` · PR: [#189](https://github.com/koala-man-64/Worklog/pull/189)

The Releases page, "Add to release" and the "Releases" sections on work items, roadmaps and steps, release checks, `releases.py` and `release_api.py`, the `release.*` proposal operations, a release as a discussion tag (no discussion has one), releases in search, and the `releases`, `release_contents` and `release_checks` tables. The files it owns hold about 3,200 lines. GitHub references stay; only the release's "Changes" view, which gathered them, goes. This changes what agents can call.

Why: no release was ever made.

Done as schema v28 (`migrations.drop_releases`): the three tables go with their indexes, and so do the search rows of releases and their checks and every discussion tag of a release, with the feed's record of it. The tag CHECKs keep `release` (R6). The work items, roadmaps, steps and GitHub references a release held stay, and so does a release's history. The `release.*` and `check.*` proposal operations, the agent's `releases` commands, the work context's `releases`, and releases in search and as a tag kind are gone, which changes what agents can read and call. `test_release_removal.py` pins the upgrade, the way back, the routes' 404s, every refused input, the agent command line and the doctor's report of a release tag; the v19 test keeps its way back, and the older upgrade tests say that v28 drops the tables.

#### 0.6 · Remove agent ties

Status: Merged · Branch: `claude/remove-agent-ties` · PR: [#190](https://github.com/koala-man-64/Worklog/pull/190)

The "Agents" ties on record pages (`AgentTies`) and on the Agents and People pages, `agent_links.py` and `agent_link_api.py`, the agent's `ties` commands, and the `agent_links` table with its 5 rows. The files it owns hold about 1,900 lines. This changes what agents can call.

Settle in the step: the overlap check reads ties (`registry.py`, `overlaps`), and a repository merge moves them (`coordination.py`). Participations, discussion roles and tracked chats say who works where, and they stay; "Agents working here" on a roadmap reads those, not ties, and since R5 so do the roadmap's and its steps' "Agents" lists, which this step leaves alone.

Why: 5 ties, all set by agents on one day; chats on steps say the same.

Done as schema v29 (`migrations.drop_agent_links`): the table goes with its index and every tie in it. The agents, the records they were tied to and the history each tie wrote stay. The work context and the overlap check lose `ties`, a repository merge moves none (its event loses `moved.agents`), and the agent scope `agent:tie` is gone, which changes what agents can read and call. An agent reading another agent's history still never sees an old tie's entry that names a draft proposal it may not see (`proposals.visible_history`). The Agents page's ties, which come from each agent's work, stay, as do the roadmap's "Agents" (R5) and person ties. `test_agent_tie_removal.py` pins the upgrade, the way back, the routes' 404s and the agent command line; the v17 test keeps its way back and the history filter, and the older upgrade tests say that v29 drops the table.

#### 0.7 · Remove messaging agents from a chat

Status: Merged · Branch: `claude/remove-chat-messaging` · PR: [#191](https://github.com/koala-man-64/Worklog/pull/191)

The send box on Chats (`ChatOutbox`), the confirmations in `ChatTies.tsx`, `chat_messages.py` and `chat_message_api.py`, the agent's `inbox` command, the agent registry's `message` and `confirmed` sources (`message` stays, R7), and the `chat_messages`, `chat_message_deliveries` and `chat_confirmations` tables. The files it owns hold about 1,400 lines. Registering with a chat, `chats track`, runs and participations stay. This changes what agents can call, and retires K3 and K12. K17 stands: runs still hold participations.

Why: no message was ever sent.

Done as schema v30 (`migrations.drop_chat_messages`): the three tables go with their two indexes, every message, delivery and confirmation with them. The tracked chats, the agents registered with them, their runs and participations stay, and so does the history messages and confirmations wrote, whose text an agent still never reads. The send box, the confirmation controls on a chat and on a running session ("Tie agent", "Confirm", "Untie"), the routes, the agent scope `agent:inbox` and the `inbox` command are gone, which changes what agents can call. A proposal notice reaches its agent in Discussions alone. A chat's "Agents" lists the agents registered with it, then those whose open runs report it. The registry's `confirmed` reason goes; its `message` reason stays (R7). `test_chat_message_removal.py` pins the upgrade, the way back, the routes' answers to the person and to an agent, a message's history kept from agents and the agent command line; the v4 and v13 tests keep their way backs, and the older upgrade tests say that v30 drops the tables.

### Phase 1 · The roadmap page and the agents' reads

No schema change.

#### 1.1 · Agent reads that fit in a context

Status: Merged · Branch: `claude/roadmap-outline-reads` · PR: [#192](https://github.com/koala-man-64/Worklog/pull/192)

`roadmap outline ID` gives each step's ID, title, status, parent and position, without text. `step show ID` adds the step's ancestors, siblings and tracked chats. This changes what agents can read.

Why: `roadmap show` returns every step's full text, about 1 MB for the largest roadmap, to find one step.

Done as `GET /roadmaps/{id}/outline` (`plans.outline`), which lists each step in the plan, retired ones aside, depth-first in outline order, with a parent's status derived from its leaves, as the page shows it. `GET /steps/{id}` adds `ancestors` and `siblings`, each by title and status (`plans.step_place`), and `chats`, the roadmap's tracked chats assigned to the step. The agent guide steers agents to the outline, then `step show`, before `roadmap show`. Nothing is removed. `test_roadmap_outline.py` pins the order, the derived statuses, the left-out text and retired step, and each step's place and chats; `test_roadmap_cli.py` the command and the allowlist.

#### 1.2 · Work from the step

Status: Merged · Branch: `claude/work-from-step` · PR: [#193](https://github.com/koala-man-64/Worklog/pull/193)

A step's page adds and attaches work items. The overview's work item forms go, with their step picker, which lists every step of the roadmap: 487 on the largest.

Why: attaching work to a step means leaving it for the overview and finding the step again.

Done in the roadmap page (`StepWorkForms`): a step's page adds a work item on it and attaches existing work to it, moving work from another step; its search loads only there. The overview lists the roadmap's work with a link to each item's step, and its forms go, with the step picker on each row as well as in the forms, since every one listed every step. Work on the roadmap with no step, or moved off a step, is set on the work item's own page. No API or schema change.

#### 1.3 · A roadmap page with a job

Status: Merged · Branch: `claude/roadmap-status-board` · PR: [#194](https://github.com/koala-man-64/Worklog/pull/194)

- A status board is the default view, with:
  - progress for each phase;
  - Now: the steps in progress, with their agents;
  - Next: the open steps in outline order, until 3.1 works out readiness;
  - Needs you: the open questions, blocked steps and proposals waiting on this roadmap;
  - Recently done.
- The outline is the second view.
- The overview's sections move into tabs:
  - Questions and decisions;
  - Material: the notes, links, files, chats and GitHub references, with archived ones behind a filter;
  - History: the activity, applied proposals, and versions with their notes and "Restore".
- Goes: the raw-JSON version viewer, the revision counter in the header and the person filter on the list. "Retired steps" becomes a toggle in the outline, and "Add sub-roadmap" and "Nested under" move to the header until 2.1 replaces them.
- Open questions count beside Roadmaps in the sidebar.

Why: the overview stacks about 19 sections, most of them empty; one progress bar hides where each phase stands; and agents' questions sit under the overview text.

Done in the roadmap page. Each view has its own address after the roadmap's (`/outline`, `/questions`, `/material`, `/history`), and a step's address opens the outline beside it. The board (`StatusBoard`) also reads `GET /roadmaps/{id}/board`, the person's alone: the submitted proposals that would change the roadmap (`proposals.waiting_on`) and the leaves lately done (`plans.recently_done`). Now, Next and each list under Needs you show eight and link to the rest, Recently done shows the last ten, and "Phases" shows only for a plan that has them. The overview text, its people and its agents follow the board, and the work items go under Material. The structure editor opens beside the outline, and another view closes it, keeping its draft. A step's history opens below it as "Activity history", since the raw-JSON viewer goes. `GET /roadmaps` gives each roadmap's `openQuestions`, which the sidebar adds up, and which agents can read. No schema change. `test_roadmap_board.py` pins the board's lists, the count and the refusal to agents; `RoadmapBoard.test.tsx` the board, the views and the editor.

#### 1.4 · Short titles

Status: Merged · Branch: `claude/short-step-titles` · PR: [#195](https://github.com/koala-man-64/Worklog/pull/195)

Titles show on one line in the outline, the status board and the sidebar, and in full on hover. The agent guide asks for step titles under about 60 characters, with the detail in the description. A one-time pass proposes shorter titles with `step.update`, for the person to approve.

Why: the median step title is 91 characters.

Done in the roadmap page: a step's title takes one line in the outline, cut short with an ellipsis, and so does every title on the status board, each in full on hover (its `title`). The sidebar already showed roadmaps that way. The agent guide asks for step titles under about 60 characters. The one-time pass ran on 2026-11-11, on the person's word: 23 proposals, one for each active roadmap that had any, propose shorter titles for the 925 steps, of 1,167 on active roadmaps, whose titles ran over 60 characters, each moving the full former title to the top of the step's description, for the person to approve on Review. No API or schema change.

### Phase 2 · One tree

#### 2.1 · A step opens into its own roadmap

Status: Not started

A roadmap can hang off a step, whose status then rolls up from that roadmap's steps. A step gets "Open as roadmap", and Move puts a roadmap under a step. A one-time pass proposes a link from each existing sub-roadmap to the parent step whose title matches it, for the person to confirm. Schema change; it changes what agents can read and call. R8 settles Q2's part of it.

Why: a parent's steps shadow its sub-roadmaps by hand, and drift from them.

### Phase 3 · Order

#### 3.1 · Dependencies and readiness

Status: Not started

Phases run in order unless marked parallel, and a step can depend on others. Worklog works out which steps are ready and what each waits on, and `roadmap next` lists the ready ones. Blocked stays for real impediments and asks for a reason. Schema change; it changes what agents can read and call. Q1 shapes it.

Why: nothing says what comes next, and Blocked stands in for "not yet".

### Phase 4 · Edit in place

#### 4.1 · Step-level structure changes and an outline that edits in place

Status: Not started

`step.create`, `step.move` and `step.retire`, as routes and proposal operations, so the outline edits in place (Enter, Tab, drag) and agents working on other steps never conflict. `roadmap.revise` stays for bulk restructures. The structure editor's drafts and rebase go once nothing needs them. The step decides how versions are cut once saves are this small, and keeps their notes. This changes what agents can call.

Why: adding, moving or retiring one step takes a whole-plan save today, which is why structure has its own editor with drafts, rebase and version notes.

## Parked

- Steps on Today: Today has 8 entries in all, and whether it stays is open (Q3).
- Checklists on steps: work item checklists were never used, and 0.3 removes them; sub-steps do that job.

## Change log

- 2026-11-10: Plan created from a review of `92675f1` and of the personal instance's usage. R1 and R2 recorded.
- 2026-11-10: R3 recorded, outside the plan: the chat that carries on an ended chat's work continues its identity, with its roles and the steps its chat was on. It changes what agents can call: `register --continue` and `GET /agent-registrations/self`.
- 2026-11-10: R4 recorded while building step 0.2: the reflection's two columns stay, so 0.2 has no schema change.
- 2026-11-11: R5 recorded, outside the plan: a roadmap's and its steps' "Agents" list the agents whose work ties them there, instead of ties. It changes nothing agents call or read.
- 2026-11-11: R6 recorded while building step 0.5: the discussion tag CHECKs keep `release`, so 0.5 rebuilds no table.
- 2026-11-11: R7 recorded while building step 0.7: the agent registry's `message` reason is discussion messages and stays; only `confirmed` goes.
- 2026-11-12: R8 recorded, Rudy's answer to Q2: the two pairs of identical roadmaps were copies, and the newer of each goes to the archive.
- 2026-11-13: R10 recorded, outside the plan: a roadmap's chats move from Material into a "Chats" view with their transcripts. It changes nothing agents call or read.
- 2026-11-20: R11 recorded, outside the plan, after the T-4 production regression: owners, agent reach, request delivery, deadlines that escalate, and `inbox --wait` (schema v33). It changes what agents can call and read.
- 2026-11-24: R11's second PR: the person's "Open chat" on a pending request's agent slot (`POST /discussions/messages/{id}/open-chat`). No schema change, and nothing agents can call.
- 2026-12-09: R12 recorded, outside the plan: roadmap risks (schema v53). It changes what agents can read and propose.
