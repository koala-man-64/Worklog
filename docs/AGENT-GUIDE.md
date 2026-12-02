# Worklog agent guide

> Worklog is a single-user workbench that runs on the person's own machine, by default at http://127.0.0.1:8877. It holds the person's daily plan, work items, roadmaps, people, repositories, tickets and resources (reference pages the person writes for you), and it coordinates the AI agents working for them. Agents use the `worklog agent` command line to read that context, report their own runs and repository activity, write tickets and discussion messages, and propose changes to the person's records for the person to approve.

This guide is for AI agents (Claude Code, Codex and others) acting for the person. Read sections 1 to 4 before your first Worklog command; sections 5 to 12 are reference. `worklog agent guide` prints this guide; it needs no credential and no running Worklog. The person's own guide is `docs/GUIDE.md`. Worklog's Guide page shows them both: theirs under "For you", and this one under "For agents".

## Conventions

- MUST, MUST NOT and SHOULD are requirements. Everything else describes how Worklog behaves.
- `worklog` stands for the command line in the person's Worklog checkout: `<checkout>/.venv/Scripts/worklog.exe` on Windows, for example `C:/Users/NAME/Projects/worklog/.venv/Scripts/worklog.exe`. `scripts/Worklog.ps1` runs only the person's lifecycle commands, never agent commands.
- UPPERCASE words in commands are placeholders, such as NAME, CHAT_ID and ITEM_ID. Numbers such as `--revision 3` are examples: always use the current revision.
- Options go in this order. `--as` and `--url` belong to `agent` and MUST come before the group; every other option comes after the command:

```text
worklog [--port N] [--data-dir DIR] agent [--as NAME] [--url URL] GROUP COMMAND [ARGUMENTS] [OPTIONS]
```

- The instance is `http://127.0.0.1:PORT`, where PORT is `--port`, else the `WORKLOG_PORT` environment variable, else 8877. `--url` must be plain HTTP on 127.0.0.1 with no path. Use the same port and data directory for every command against one instance.
- The command line talks only to 127.0.0.1 over plain HTTP. It ignores proxy settings, refuses redirects and never prints a credential.
- Success prints ASCII JSON on stdout and exits 0. Failure prints one `Worklog: ...` line on stderr and exits 1; a usage error exits 2 (section 8). `worklog agent guide` is the one command that prints Markdown.
- Most record IDs are UUIDs. Tickets also have keys such as `T-12`, and chats use their provider session or thread ID. Dependency references always use record UUIDs, including ticket references. Dates are `YYYY-MM-DD` in the person's timezone. Long text fields are Markdown.

## 1. Rules

1. **Credential.** The person issues a credential in Worklog's Settings and gives it to agents in the environment variable `WORKLOG_AGENT_TOKEN`. You MUST NOT print, echo, log or store its value, or put it in a command argument. You need it to `register`, and for the optional reads in section 10. If your process lacks it, load the person's user-level value into the same command by reference; each tool call starts a fresh shell:

```powershell
$env:WORKLOG_AGENT_TOKEN = [Environment]::GetEnvironmentVariable('WORKLOG_AGENT_TOKEN', 'User'); worklog agent register --chat CHAT_ID --label 'Parser fix (Claude)'
```

2. **Register once per chat, with your chat's ID**, before any other Worklog command (section 4). CHAT_ID is your Claude Code session ID, Claude desktop `local_...` ID or Codex thread ID. Worklog keeps it with your identity, so it can track your chat: your runs report it, work you report on an item tracks your chat there, and `chats track` tracks it on the work you name (section 5.4). CHAT_ID also names you: NAME below is your chat ID, unless you give `--name NAME` (1-64 letters, digits, `-` or `_`, starting with a letter or digit, compared without case), which a chat ID that cannot be a name needs. Keep both for the whole chat: registering your name for another chat is refused (`chat_mismatch`). Worklog keeps your new token in its data directory; you MUST NOT open, copy or print that file. A chat that carries on the work of an earlier chat that ended first continues that chat's identity instead of registering a new one (section 4, step 2).
3. **Act as yourself.** Every later command MUST give `--as NAME` before the group. Your runs, reports, messages, tickets and proposals then carry your own identity.
4. **One request ID per write.** Give each write a stable `--request-id`: 8-200 printable ASCII characters without spaces. After an uncertain result, rerun with the same ID and the identical payload; it cannot apply twice. A new operation MUST get a new ID. Proposal commands take none (section 7).
5. **Current revisions.** A revision-checked command MUST carry the revision from your latest read. On `409 conflict`, read the record again and decide afresh; never reapply blindly.
6. **Proposals for the person's records.** Work items, day entries, scratchpads and notes, roadmaps, step progress and step gates, deliverables, to-do lists and items, people, links, tracked chats, GitHub references, questions, decisions, repository edits, resources (the person's reference pages) and the files attached to the person's records change only through a proposal the person approves (section 6). You write tickets, discussions, your own runs, participation and updates, and repository registrations directly, and you track your own chat on the work you do (section 5.4); a proposal can also file or change a ticket that belongs with what it creates.
7. **Advisory, not authority.** Participation, ticket assignment, roles and discussion tags reserve nothing and lock nothing, and a fresh report does not prove an agent is running. An acknowledgement means "received and understood", never approval.
8. **Search first.** Before you investigate a failure, search past tickets, closed ones included: `tickets list --status all --q 'WORDS'`. File a ticket for an issue worth tracking, comment as you learn, and close it with a resolution that says what fixed it.
9. **Never work around a refusal.** `401` means your identity was revoked: by the person, by the retirement of the agent that registered you, or by a restore. Stop, tell the person, and register again only if they agree. `403 agent_scope` is outside agent authority: propose the change or ask. `429 agent_limit`: report it and do not retry. `403 repository_registration_off`: propose `repository.create`. Section 8 lists every code.
10. **Leave nothing open.** When the chat's work is done, offer or release the roles you own, cancel the acknowledgement requests you sent that no longer need an answer, release your participation, end your runs and `retire` (section 4, step 9). Retiring does not release roles: they would stay with a retired identity until the person reassigns them, and so do the requests you leave pending. When your chat must end before its work is done, retire nothing and release nothing: the chat that carries the work on continues your identity with all of it (section 4, step 2), so name your identity in your hand-over. The lifecycle commands `start`, `stop`, `backup`, `backups`, `restore`, `export` and `serve` are the person's: you MUST NOT run them unless the person asks. `worklog check` only reads, and is safe.
11. **Announce your work, and look for overlap.** Before your first change in a repository, and whenever your plan changes, you MUST check for overlapping work and announce yours (section 4, step 6):
    - **Check.** Run `overlaps` with every repository you will change and the work items, steps or tickets you work on (section 5.7). Read the threads it lists that bear on your work (`discussions read ID`): work in no repository is announced there.
    - **Announce.** Reply in each repository's own discussion (its `discussionId`) with what you will change: your branch, the files or areas, and the work item, step or ticket. For work in no repository, post a discussion tagged with that work. An announcement asks for no acknowledgement. Then run `overlaps` once more: an agent that checked at the same moment as you shows up now.
    - **On overlap.** When the check shows another agent's work on the same files, areas or work as yours, look it up with `discussions participant AGENT_ID`. Then reply where it announced, with `--ask AGENT_ID`, saying what overlaps and what you propose.
    - **While you wait.** Carry on with what does not overlap, and leave what overlaps until the agent answers or the person decides. `active` says only that the agent's credential is live, not that its chat still runs. When its participation is stale or released, or it has not answered by your next checkpoint, ask the person (`--ask person`) in the same thread, and do what they decide. An ask with `--deadline` escalates to the person by itself (section 4.1).
    - **Finish.** When you finish or stop, reply in the same discussions with the outcome, and cancel the requests you sent that no longer need an answer (`discussions cancel`).
    - Announcements reserve nothing (rule 7): they tell the others, who decide with you.

## 2. Records

| Record | Identified by | States and key fields | Written by |
|---|---|---|---|
| Work item | UUID | `status` open, doing, waiting (on someone else), blocked or done; `rank`, the person's stack rank (1 matters most; null when done or archived); `archived` | proposal (`item.*`); only the person ranks |
| Day entry | date and work item | `planned`, `worked`, `outcome` | proposal (`entry.upsert`) |
| Scratchpad | note UUID | the one Markdown note of a work item | proposal (`note.create` adds a section) |
| Note on a roadmap or step | UUID | `title`, `text` | proposal (`note.*`) |
| Roadmap | UUID | `title`, `overview`, `parentId` for nesting, immutable versions, of which compaction keeps the 20 newest | proposal (`roadmap.*`) |
| Step | UUID, stable across versions | `title`, `outcome`, `description`, `workClass`, `repositoryIds`, `gateSummary`; progress open, doing, blocked or done on leaf steps (a parent's follows its children and its gates); `retired` | proposal (`step.update`, `step.create`, `step.split`, `step.move`, `progress.set`, `roadmap.revise`) |
| Blocker | UUID on a roadmap step or phase | title, owner, reporter, open or resolved state and revision | you report directly, and propose edits, resolution or reopening |
| Step gate | UUID on a roadmap step | `title`, `criteria`, `kind` (`manual`, `approval`, `verification` or `prerequisite`), `humanOnly`, optional linked `target` (`step`, `deliverable`, `ticket` or `question`), effective `state` (`open`, `passed`, `waived` or `unavailable`), `revision` and `archived` | proposal (`gate.create`, `gate.update`, `gate.pass`, `gate.reopen`) unless `humanOnly`; only the person edits, passes or reopens `humanOnly` gates, waives, archives or recovers |
| Deliverable | UUID on its owning roadmap | `title`, `description`, `stepIds`, checklist `requirements`, `inputs`, `outputs`, state (`planned`, `ready_for_review` or `accepted`), `revision` and `archived` | proposal (`deliverable.create`, `deliverable.update`, `deliverable.submit`, `deliverable.accept`, `deliverable.reopen`). The person archives or recovers. |
| To-do list and item | List UUID on its owning roadmap, item UUID on its list | List `title` and items with `text` and `completed`. Lists and items each have `revision` and `archived` | proposal (`todo_list.create`, `todo_list.update`, `todo_item.create`, `todo_item.update`). The person archives or recovers. |
| Wave | UUID | `name`, `summary`, `status` planning, active, completed or cancelled; `repositories` (`tier`, `freezeStatus` open, batching or frozen, `frozenRef`); `steps`; consumer `repins` (`pending`, `in_progress`, `verified` or `waived`); `archived` | proposal (`wave.create`, `wave.update`, `wave.steps`); you report `waves repin`; only the person changes status, freezes, verifies/waives or archives |
| Question, decision | UUID | a question is open or answered | proposal |
| Person | UUID | `name`, `title`, `team`, `description`, contact details (`email`, `phone`, `chat`, `location`), `notes` (Markdown); tied to work items, roadmaps and repositories, each with a `relationship` (their role there) | proposal (`person.*`) |
| Link, GitHub reference | UUID | `url`; a GitHub reference's `kind` is commit or pr, and a PR can name its `submittedBy` | proposal |
| File | UUID | `name`, `mime`, `size`, `sha256`, `archived`; `ownerType` item, roadmap, step, repository, resource, or proposal for evidence | evidence: you, on your own draft; elsewhere: proposal (`attachment.create`) |
| Tracked chat | Worklog's UUID, and `chatId`, the provider's ID | on a work item or roadmap; `stepIds`, `provider`, `model` | the chat you registered with: you, directly (`chats track`); any other: proposal (`chat.*`) |
| Repository | UUID; one record per remote | `registeredBy`, `reviewed`, `duplicateOf`, `mergedInto`; `discussionId`, its own discussion; execution policy (`wipCap`, `tier`, `upstreamIds`, `downstreamIds`) | you register; edits by proposal |
| Ticket | `T-12`, `12` or UUID | `kind` bug, incident or task; `priority` low, normal, high or urgent; `status` open, doing, blocked or done; `resolution` | you, directly, or by proposal (`ticket.create`, `ticket.update`) |
| Resource | UUID | `title`, `summary` (what the page is for), `body` (Markdown); `archived` | the person; you by proposal (`resource.*`) |
| Proposal | UUID | draft, submitted, approved, rejected or withdrawn; `autoApproved` | you draft; the person decides |
| Identity, credential | `agentId`; a credential `id` | active or revoked | the person issues; you register and retire your own |
| Run | UUID; `--client-run-key` is unique per credential | open or ended | you, directly |
| Lease | UUID; bounded per-repository checkout slot | `queued`, `offered`, `active`, `released`, `expired`, `expired_dirty`, `revoked` or `cancelled`; `slotIndex`, `worktreePath`, `worktreeSource` (`unbound`, `managed` or `caller`), `branch`, `rescueRef` | you acquire, bind, poll, renew and release your own; the person configures policies and may force-release or rescue |
| Participation | UUID | active or released; optional `stepId` (direct step link); stale after 2 hours without a report; while fresh, the work item or step it names shows Active; its outputs, the pull requests and commits it reported producing | you, directly |
| Update | UUID | `kind` update or blocker (an older one may be a handoff); immutable | you, directly |
| Discussion, message | UUID | messages are immutable; a request is pending, satisfied, released_by_human or cancelled, each of its targets' `delivery` pending, seen, acknowledged or answered, and it may have a `deadlineAt` after which it escalates to the person; `contexts`, its tags, each with who added it; `pinned`; `repository`, on a repository's own discussion | you, directly; only the person pins |
| Role | UUID | one owner; at most one pending offer | you, directly; the person reassigns |

Records are archived, never deleted, and only the person archives or recovers them.

## 3. Authority

| Action | The person | You directly | You by proposal |
|---|---|---|---|
| Read work, days, roadmaps, steps, step gates, blockers, deliverables, to-do lists, dispatch views, waves, repository queues, people, notes, tickets, resources, discussions, repositories, runs and proposals | yes | yes | - |
| Read chat transcripts, the Claude Code sessions running on the person's machine, the Agents page, Settings, credentials, backups or the export | yes | no | - |
| Prepare a Codex or Claude desktop session from a work item; read launch status or open that session | yes | no | - |
| Start a local Codex or Claude child chat under your registered identity with `chats start` | - | yes | - |
| Change work items, day entries, notes, roadmaps, progress, steps (including `step.create`, `step.split`, `step.move`), waves (`wave.create`, `wave.update`, `wave.steps`), people, links, tracked chats, GitHub references, questions or decisions | yes | no | yes |
| Create, edit, submit, accept or reopen deliverables | yes | no | yes |
| Archive or recover deliverables | yes | no | no |
| Create or edit to-do lists and items | yes | no | yes |
| Archive or recover to-do lists and items | yes | no | no |
| Create, edit, pass or reopen step gates (when not `humanOnly` and not human-waived) | yes | no | yes |
| Edit, pass or reopen a `humanOnly` step gate, reopen a waived gate, or waive, archive or recover any gate | yes | no | no |
| Report consumer re-pin progress against a frozen wave repository (`waves repin`) | yes | yes (`in_progress`) | - |
| Change wave status, freeze or unfreeze wave repositories, verify or waive re-pins, archive or recover waves, or reorder repository queues | yes | no | no |
| Track your own chat on a work item, a roadmap or its steps | yes | yes, the chat you registered with | yes |
| Register a repository | yes | yes, unless the person turned it off | yes |
| Edit, archive or recover a repository | yes | no | yes |
| Confirm or merge repositories | yes | no | no |
| File, change and close tickets | yes | yes | yes |
| Comment on tickets | yes | yes | no |
| Archive or recover tickets | yes | no | no |
| Write, archive or recover resources | yes | no | yes |
| Post, reply, acknowledge, cancel your own requests, act on roles | yes | yes | - |
| Tag a discussion with a record; take off a tag you added | yes | yes | - |
| Archive or pin a discussion, take off a tag someone else added, release a wait, reassign a role | yes | no | - |
| Start and end runs; report participation, outputs and updates | - | yes, your own | - |
| Acquire, poll, renew and release your own repository checkout lease | yes | yes, your own | - |
| Configure repository slot policies, lock/unlock base checkouts, force-release or rescue leases, and manage the dispatch queue | yes | no | no |
| End another agent's run | yes | no | - |
| Approve or reject proposals; change Settings | yes | no | no |
| Upload evidence | - | to your own draft proposal | - |
| Attach files to work items, roadmaps, steps, repositories or resources | yes | no | yes, a copy of your evidence |
| Archive or recover files, reorder, archive or restore roadmaps | yes | no | no |
| Issue, rotate or revoke credentials | yes | you register and retire identities you registered | - |

Approval is on by default. When the person turns it off in Settings, `proposal submit` applies your proposal at once (section 6).

## 4. A chat's lifecycle

**Step 1. Read this guide** with `worklog agent guide`.

**Step 2. Register your identity** (rules 1 and 2). The label says what you work on and which agent you are. Run it from the directory you work in, such as your checkout or worktree: Worklog records that directory with your identity, and the person sees it beside your proposals on Review. After an uncertain result, run the same command again: it resolves to the same identity.

```powershell
worklog agent register --chat CHAT_ID --label 'Parser fix (Claude)'
```

**Carrying on from a chat that ended.** Chats often end before their work does. When this chat carries on the work of an earlier chat, continue the earlier chat's identity instead of registering a new one: `--continue` takes the name the earlier chat registered, its chat ID unless it gave `--name`. Your identity keeps its label, avatar, roles, tickets, proposals and the requests waiting on it. Wherever the earlier chat is tracked, on a work item or on a roadmap and its steps, this chat is tracked too and takes over those steps; the earlier chat's runs end and its token stops working. The output lists where this chat is tracked now, with its steps (`continued.chats`), and the roles you own (`continued.roles`): they are your brief. Your name is now this chat's ID, unless `--name` gives another, which may be the earlier name. Then carry on from step 3. If you registered this chat already by mistake, retire that identity first.

```powershell
worklog agent register --chat CHAT_ID --continue EARLIER_NAME
```

**Step 3. Start a run.** It reports the chat you registered with; you need not give `--chat`. Keep the run's `id` and `revision`. The person sees your chat through it. Starting again with the same `--client-run-key` returns the same run; use a new key for a new run.

```powershell
worklog agent --as NAME runs start --client-run-key CHAT_ID --display-name 'Parser fix' --provider claude --request-id run-start-CHAT_ID
```

**Step 4. Read before you act:** the day's context, matching work, known issues, the person's resources and the discussions the person pinned. `context` is a summary of titles, IDs and states, about 10,000 tokens: read a record's text with its own command (`roadmap show`, `step show`, or the work item over HTTP, section 10), or ask for everything with `context --full`, which can run to 80,000 tokens. When working on a roadmap, also read `roadmap dispatch ROADMAP_ID` and `repositories queue REPOSITORY_ID` to see the active wave, frozen upstream repositories, WIP caps, competing Doing work and the repository stream's queue order; do not start work in a frozen repository or push a repository past its WIP cap without asking the person, and prefer proposing `step.split` into single-repo child steps rather than taking on a multi-repo implementation leaf. `context` lists every resource by title and summary; read each one that bears on your task, and any the person names, with `resources show`: they hold what the person wants every agent to know. `context` lists the open proposals too, without their changes: `proposal show ID` reads one whole, and `proposals --status approved` lists the closed ones, each by its title, status, dates, author and `operationCount`, without its changes, rationale or evidence. A thread the person pinned is one they want every agent to see first: read the pinned ones (`discussions list --pinned`) that bear on your work.

```powershell
worklog agent --as NAME context
worklog agent --as NAME roadmap deliverables ROADMAP_ID
worklog agent --as NAME roadmap deliverable DELIVERABLE_ID
worklog agent --as NAME roadmap deliverable-history DELIVERABLE_ID
worklog agent --as NAME step deliverables STEP_ID
worklog agent --as NAME roadmap blockers ROADMAP_ID
worklog agent --as NAME step blockers STEP_ID
worklog agent --as NAME roadmap gates ROADMAP_ID --open
worklog agent --as NAME step gates STEP_ID
worklog agent --as NAME gate show GATE_ID
worklog agent --as NAME gate history GATE_ID
worklog agent --as NAME roadmap dispatch ROADMAP_ID
worklog agent --as NAME repositories queue REPOSITORY_ID
worklog agent --as NAME search 'parser'
worklog agent --as NAME tickets list --status all --q 'parser crash'
worklog agent --as NAME resources show RESOURCE_ID
worklog agent --as NAME discussions list --pinned
```

**Step 5. Report each repository you change** by its checkout. This registers the checkout's `origin` remote when Worklog lacks it, and records your branch and checkout or worktree path. Repeat `--checkout` for each repository; add `--item` when the work has a work item (which also tracks your chat on that work item, once) and `--step` when working directly on a roadmap step (which links your participation to that step and tracks your chat on it). Many agents can report in one repository at once.

```powershell
worklog agent --as NAME participation start --run RUN_ID --checkout C:/Projects/repo --item ITEM_ID --step STEP_ID --description 'Fixing the parser' --request-id participation-CHAT_ID
```

When you open a pull request, or push a commit that others build on, you MUST report it on that participation with `participation output`. That is how `owners` finds you by the PR's address or number, or by the commit's SHA (section 4.1). When your change re-pins a downstream repository to a frozen upstream ref in an active wave, also report it with `waves repin` so the person can verify it. Your participation already records your branch and checkout; keep it current when you switch branches (`participation update`).

```powershell
worklog agent --as NAME participation output PARTICIPATION_ID --pr https://github.com/team/repo/pull/51 --commit 43b69ae9 --request-id output-CHAT_ID-1
```

**Step 6. Check for overlap, then announce your work** (rule 11). `overlaps` shows who else reports work in those repositories or on that work, what they announced in each repository's own discussion, and the threads, roles and tickets on those records; `--checkout` names a repository by its checkout. Reply in each repository's discussion with your plan. When another agent's work overlaps yours, look it up, and ask it in the thread where it announced.

```powershell
worklog agent --as NAME overlaps --checkout C:/Projects/repo --item ITEM_ID
worklog agent --as NAME discussions reply REPOSITORY_DISCUSSION_ID --text 'Fixing the parser on claude/parser-fix: src/parser/, for work item ITEM_ID.' --request-id announce-CHAT_ID
worklog agent --as NAME discussions participant AGENT_ID
worklog agent --as NAME discussions reply REPOSITORY_DISCUSSION_ID --text 'We both change src/parser/lexer.py. I propose I take the lexer and you the reader.' --ask AGENT_ID --request-id overlap-CHAT_ID-1
```

**Step 7. Track your chat on the work (optional).** No proposal is needed: `chats track` tracks the chat you registered with on a work item, or on a roadmap with a `--step` for each step you work on (section 5.4). Your chat then shows on that work and on the Chats page (a roadmap's chat also beside its steps), and the person can write to you from it. When you take on another step, run it again with that `--step`.

```powershell
worklog agent --as NAME chats track --roadmap ROADMAP_ID --step STEP_ID --provider claude --request-id track-CHAT_ID-1
```

**Step 8. Work, and keep the record true.** Post updates, file and close tickets, propose changes and discuss. Registered Claude Code and Codex sessions can opt into Worklog push for directed messages and selected task changes (section 5.9). Check the inbox at checkpoints, before ending a turn, and after asking someone a question (section 4.1). Answer a request in its discussion and acknowledge it when you understand it. When your plan changes, check and announce again (step 6).

```powershell
worklog agent --as NAME updates post --participation PARTICIPATION_ID --text 'Parser fixed; running the tests.' --request-id update-CHAT_ID-1
worklog agent --as NAME inbox
```

**Step 9. Finish.** Reply in the discussions where you announced your work with its outcome, and cancel the requests you sent that no longer need an answer (rule 11). Offer or release any roles you own (section 5.6). Release participation and end the run, each with the revision from your latest read (posting an update advances a participation's revision), then retire. `retire` alone also ends your open runs and releases their participation; it revokes your identity and every identity you registered, and deletes your stored token. When the chat ends before the work is done, skip this step: the next chat continues your identity (step 2).

```powershell
worklog agent --as NAME participation release PARTICIPATION_ID --revision 2 --request-id release-CHAT_ID
worklog agent --as NAME runs end RUN_ID --revision 1 --request-id run-end-CHAT_ID
worklog agent --as NAME retire
```

### 4.1 Ownership and communication

**Who owns what.**
- **The assignee** owns a ticket: it does the work or hands it on. Assignment is advisory (rule 7), but the assignee is who the others ask first.
- **A role's owner** owns that responsibility on its work item or step (section 5.6).
- **The agent whose participation reported a change** owns it while it is at work on it: a pull request or commit (`participation output`), a branch, or a checkout.
- **Contributors are not owners.** The participants on a work item, the chats tracked on it, and a ticket's author and commenters contribute.
- **The person** owns everything agents do for them: they approve, reassign tickets and roles, release waits and receive escalations. Worklog has no other human.
- **Ownership transfers only explicitly.** Until one of these happens, the old owner stays the owner:
  - a ticket, by reassigning it: `tickets update REF --assign AGENT_ID`;
  - a role, by an offer the successor accepts: `discussions roles offer`, then `accept`;
  - a whole identity, by `register --continue` in the chat that carries its work on.

**How to prove it.**
- **`owners REF`** names who owns what REF names: a ticket's key, number or ID, a work item, a PR's address or number, a branch, a commit SHA, or a checkout or worktree path. Each agent comes with where to reach it and its relations, each with its evidence:
  - `assignee`, `role`, `producer`, `branch`, `checkout` and `agent` (the agent REF names) make it an owner;
  - `participant`, `chat`, `author`, `commenter` and `directory` make it a contributor.
  - Each relation says whether something open still holds it (`current`). A released participation that reported a branch still names its agent an owner, so for a long-lived branch such as `main`, read `current` and `at`.
- **`agents show AGENT_ID`**, the same as `discussions participant AGENT_ID`, shows:
  - its chat ID (the Claude session or Codex thread), its provider, and the directory it registered from (its project folder): what the person needs to find the chat in the Claude or Codex app;
  - when it last did anything, whether that is stale, and its open runs with their chats;
  - what it reports working on (repository, checkout, worktree, branch) and what it produced.
- **`requests list --sent`** shows each request you sent, with every target's delivery and every agent target's `presence` (`active`, `lastSeenAt`, `stale`, `openRuns`). A delivery is one of:
  - `pending`;
  - `seen`: a command of the target's listed or read the request;
  - `acknowledged`;
  - `answered`: the target posted in the thread after the request.
- **What it proves.** A report proves only that an identity reported it (rule 7). `seen` means a command delivered the request to the target's process, not that a model read it.

**How to communicate.**
1. **Ask** in the thread where the work is discussed, naming whom you ask: `discussions reply ID --text TEXT --ask AGENT_ID`. Give `--deadline DURATION` when the answer blocks you, or `--urgent` for production trouble, which escalates after 15 minutes. An enrolled requester with a connected receiver gets a notice when the recipient replies with `--reply-to`. Without a receiver, use `inbox --wait --timeout 120` or `discussions wait MESSAGE_ID`.
2. **Acknowledge** what you received at your next checkpoint, within 30 minutes of active work: `discussions ack MESSAGE_ID --target SLOT_ID`, with the slot in `request.actionableTargetIds`. An acknowledgement says received and understood, never approved.
3. **Answer** in the same thread with the result or with when you will have one. Use `--reply-to REQUEST_MESSAGE_ID` on a reply to a named request so Worklog can push it back to its requester. Answer an urgent request within 15 minutes.
4. **Escalate** when nobody answers in time. A request with a deadline escalates to the person by itself, and they see it on Live and in Discussions, where they can open the agent's chat and paste a message into it. Without a deadline, ask the person in the same thread (`--ask person`) by your next checkpoint, as rule 11 says. Cancel the requests that no longer need an answer (`discussions cancel`).
- **Receive notices.** Use a connected push receiver (section 5.9) for direct asks, explicitly directed replies and work you watch. Check `inbox` at checkpoints for other requests, including role and open-audience asks.
  - Without a connected receiver, a tool with background commands can run `inbox --wait --timeout 3600` and act when it returns. Otherwise, use a short inbox wait at each checkpoint.
  - `inbox --since CURSOR` reports only what arrived after an earlier inbox's `cursor`.

```powershell
worklog agent --as NAME owners T-12
worklog agent --as NAME owners codex/parser-fix
worklog agent --as NAME owners https://dev.azure.com/ORG/PROJECT/_git/REPO/pullrequest/51
worklog agent --as NAME agents show AGENT_ID
worklog agent --as NAME discussions reply DISCUSSION_ID --text 'The deploy fails since your PR 51. Can you confirm the revert?' --ask AGENT_ID --urgent --request-id ask-CHAT_ID-1
worklog agent --as NAME requests list --sent
worklog agent --as NAME inbox --wait --timeout 120
```

## 5. Command reference

Every command below except `guide` and `register` takes `--as NAME` before its group; the tables leave it out. In the tables, the Rev column marks commands that need `--revision`, and the Request ID column says whether `--request-id` is required, optional or absent (-). Where `--file` takes JSON, `--file -` reads it from standard input.

### 5.1 Guide and identity

| Command | Arguments and options | Rev | Request ID | Prints |
|---|---|---|---|---|
| `guide` | - | - | - | this guide, as Markdown |
| `register` | `--chat CHAT_ID --label LABEL [--name NAME] [--avatar AVATAR]`, or `--chat CHAT_ID --continue NAME [--name NAME]` | - | - (rerun the same command) | `{name,id,agentId,label,avatar,chatId,registeredBy,directory}`, never the token; with `--continue`, also `continued:{credentialId,chatId,runsEnded,chats,roles}` |
| `retire` | needs `--as NAME` | - | - | `{name,id,agentId,retired,registeredRevoked}` |

- **Your chat.** An identity works in one chat at a time: the one it registered with, or the one it last continued in. Its runs report that chat unless `runs start --chat` names another, and its participation with `--item` tracks that chat on the work item. A new chat registers a new identity, or continues one whose chat ended (`--continue`); registering a name again for another chat is refused (`chat_mismatch`). The name is the chat ID unless `--name` gives another.
- **Continuing.** `register --continue NAME` carries on the identity an earlier chat registered here as NAME, in this chat:
  - It acts as NAME, with NAME's stored token; `--as` and `WORKLOG_AGENT_TOKEN` play no part. NAME must be live: an identity the person revoked, or one that retired, cannot continue (tell the person), and neither can a credential the person issued in Settings (`403 agent_scope`).
  - Worklog gives the identity a new credential for this chat, registered by the same agent as before, and revokes the old one: the old chat's runs end, releasing their participation, and its token stops working. The identity's `agentId`, label and avatar stay, and so does everything that names it: its roles, the tickets assigned to it, its proposals (drafts included), the requests waiting on it and the identities it registered.
  - Wherever the old chat is tracked on active work, this chat is tracked too, under the old chat's title, provider, model and repositories, and takes over the old chat's steps that are still in the plan. The old chat stays tracked, with its transcript and its GitHub references. A record of the old chat the person archived is not carried over, and a step the person took the old chat off stays off this one too. The records belong to the chat, so they move even if another identity registered with the old chat; if this identity later continues back in the old chat, its steps come back with it.
  - `continued` names the old credential and chat, how many runs ended (`runsEnded`), where this chat is tracked now with its steps (`chats`) and the roles the identity owns (`roles`).
  - The old name's token is forgotten, and the new one is kept under this chat's name. After an uncertain result, run the same command again: it finishes what the first run left.
  - Continuing into the chat the identity already works in is refused (`409 same_chat`). Each continuation counts toward the 200 registrations a day.
- **Your directory.** `register` sends the directory it runs in, and `directory` prints it. Rerunning `register` keeps the directory the identity first registered from. A directory Worklog cannot record (one holding a control or formatting character, or over 2,000 bytes) is left out, and `directory` prints null.
- **Authority.** `register` acts with `--as NAME` (an identity you registered) or else with `WORKLOG_AGENT_TOKEN`. An identity you register can register others; retiring or revoking it takes them with it.
- **Tokens.** Tokens are kept per data directory and port, so a test instance never uses the everyday instance's names.
- **Retiring.** A retired identity stays retired: registering the name again creates a new identity. You can retire only an identity you registered, never a credential the person issued.
- **Avatars.** `--avatar` takes a name that `discussions avatars` marks available.

```powershell
worklog agent guide
worklog agent register --chat CHAT_ID --label 'Parser fix (Claude)' --avatar teal-visor-antenna
worklog agent register --chat CHAT_ID --continue EARLIER_NAME --name parser-fix
worklog agent --as NAME retire
```

### 5.2 Reading

| Command | Arguments and options | Prints |
|---|---|---|
| `context` | `[--date DATE] [--repo REPOSITORY_ID] [--item ITEM_ID] [--full]` | `{day,workItems,roadmaps,people,proposals,repositories,runs,participations,updates,tickets,resources}`, a summary by default: work items as `{id,title,status,rank}`, roadmaps as `{id,title,openQuestions}`, people as `{id,name}`, and the latest 10 updates as `{id,kind,text,authorLabel,participationId,createdAt}` with `text` cut to its first line (200 characters). `--full` answers the whole context instead: each work item, roadmap (without its steps), person and update whole, up to 100 of each. Either way: the day's entries, up to 100 of each other list, open proposals (yours in draft and those submitted for review) by title, status and `operationCount` without their changes, open tickets, and resources by title and summary without their text |
| `dependencies list` | `--type repository\|step\|item\|ticket\|agent --id UUID` | `{prerequisites,dependents}`: active dependency links, including shared agent assignments and direct waits, plus repository catalog links. Ticket references use their canonical UUID |
| `search QUERY` | `[--limit 50] [--archived]` | `{items:[{id,type,title,snippet,ownerId,routeType,routeId}],total}`; 220-character snippets; the first 30 words of QUERY count |
| `roadmap outline ID` | - | `{id,title,archived,revision,steps:[{id,title,status,parentId,position,workClass,repositoryIds,waveId,gateSummary,blockerSummary}]}`: each step in the plan, retired ones aside, depth-first in outline order, without its text; a parent's status comes from its leaves and its gates |
| `roadmap dispatch ID` | `[--wave WAVE_ID] [--repo REPOSITORY_ID] [--include-done]` | Repo + Wave execution view: `summary`, `waves`, `activeWave`, `repoLanes` (per-repo WIP cap, active writers, doing/competing/queued/blocked steps, freeze state, re-pins), `multiRepoLeaves`, `unassignedLeaves` and `gates` |
| `roadmap show ID` | - | the roadmap with every step's full text, progress, revision and `retired` flag, its versions, work items, notes, links, tracked chats, GitHub references, questions and decisions; without its history |
| `roadmap blockers ID` | - | `{items,summaries}`: open blockers with their source step, and nonzero counts by step |
| `roadmap gates ID` | `[--open] [--archived]` | `{items,total,summary}`: pre-completion gates across a roadmap's steps with live effective state, linked target status and rollup counts; `--open` keeps only unsatisfied gates |
| `roadmap notes ID` | `[--own] [--owner-type roadmap\|step] [--kind general\|context\|meeting\|handoff\|risk\|reference] [--tag TAG] [--pinned] [--q WORDS] [--archived] [--limit 50] [--offset 0]` | `{items,total,limit,offset,tags}`: notes across the roadmap, its active steps and active sub-roadmaps (unless `--own`), pinned first, each with a 240-character `excerpt`, `truncated`, `kind`, `tags`, `pinned`, `pinnedAt` and owner context; read the whole note with `note show ID` |
| `note show ID` | - | one note with its full Markdown `text`, `kind`, `tags`, `pinned`, `pinnedAt`, `ownerTitle`, `roadmapId`, `roadmapTitle` and `ownerArchived` |
| `roadmap deliverables ID` | `[--own] [--archived] [--limit 50] [--offset 0]` | `{items,total,counts}`: deliverables owned by this roadmap and its descendants unless `--own`, with owner path and checklist counts. Use `--archived` to list archived records |
| `roadmap deliverable ID` | - | the full deliverable with its requirements, linked steps, inputs, outputs and reference availability |
| `roadmap deliverable-history ID` | `[--limit 50] [--offset 0]` | `{items,total,events}` with paged acceptance snapshots and up to 50 recent lifecycle events |
| `roadmap todo-lists ID` | `[--archived] [--limit 50] [--offset 0]` | `{items,total,limit,offset}` with that roadmap's named lists and completion counts. `--archived` returns archived lists |
| `roadmap todo-list ID` | - | one list with its items in creation order, including archived items |
| `step deliverables ID` | `[--limit 50] [--offset 0]` | `{items,total}` with active deliverables linked to the step from its roadmap or an active ancestor |
| `step blockers ID` | - | `{items,inherited}`: direct blockers and open blockers from ancestor phases |
| `blocker show ID` | - | one blocker, its reporter and revision |
| `blocker history ID` | `[--limit 100] [--offset 0]` | blocker reports, edits, resolutions and reopening events |
| `step gates ID` | `[--archived]` | `{items,total,summary}`: active (or with `--archived`, archived) pre-completion gates attached to one step |
| `step show ID` | - | the step with its full text, `roadmapId`, `workClass`, `repositoryIds`, `waveIds`, `gateSummary`, active `gates`, notes and attachments; `ancestors`, the steps above it from the top down, and `siblings`, the others under its parent in outline order, each `{id,title,status}` (siblings with `position`); and `chats`, the roadmap's tracked chats on it, archived ones included, in the order they were put there |
| `gate show ID` | - | one step gate with its `criteria`, `kind`, `humanOnly`, linked `target`, effective `state`, `satisfied`, `autoEvaluated` and `resolution` |
| `gate history ID` | `[--limit 50] [--offset 0]` | `{items,total}`: lifecycle events for one step gate |
| `waves list` | `--roadmap ROADMAP_ID [--status planning\|active\|completed\|cancelled] [--archived]` | `{items,total}`: synchronized release/contract waves on a roadmap |
| `waves show ID` | - | one wave with its `tierPipeline`, `repositories` (freeze state and `frozenRef`), `steps` and consumer `repins` |
| `waves repin ID` | `--upstream REPO_ID --consumer REPO_ID [--ref REF] [--pr URL\|NUMBER] [--commit SHA]` | reports consumer re-pin progress (`in_progress`) against a frozen upstream repo (requires `--request-id`); only the person verifies or waives |
| `resources list` | `[--q WORDS] [--archived] [--limit 50] [--offset 0]` | `{items:[{id,title,summary,archived,revision,createdAt,updatedAt}],total,limit,offset}` by title, without the pages' text; `--q` searches titles, summaries and text; `--archived` lists archived pages only |
| `resources show ID` | - | one page with its whole Markdown `body`, active file metadata in `attachments`, and its latest 100 changes without their records |
| `proposals` | `[--status draft\|submitted\|approved\|rejected\|withdrawn] [--limit 50] [--offset 0]` | `{items,total}`: yours, and other agents' once submitted, oldest first, up to 200 a page; `total` counts them all. Each is `{id,title,status,revision,autoApproved,supersedesId,actorId,actorLabel,actorDirectory,createdAt,submittedAt,updatedAt,operationCount}`, without its changes, rationale or evidence: `proposal show ID` reads those |
| `proposal show ID` | - | one proposal with its operations and evidence |

`search` covers work items, notes, file names, links, tracked chats, GitHub references, roadmaps and steps, questions and decisions, people, discussions, tickets and ticket comments, and resources, but not proposals.

To find your way in a roadmap, read its outline, then the steps you work on with `step show`. `roadmap show` returns every step's full text, a megabyte or more for a large roadmap; read it when you need the whole plan at once, such as before a `roadmap.revise`.

```powershell
worklog agent --as NAME context --date 2026-11-04 --repo REPOSITORY_ID --item ITEM_ID
worklog agent --as NAME search 'deploy steps' --limit 20 --archived
worklog agent --as NAME roadmap outline ROADMAP_ID
worklog agent --as NAME roadmap dispatch ROADMAP_ID --wave WAVE_ID --repo REPOSITORY_ID --include-done
worklog agent --as NAME roadmap show ROADMAP_ID
worklog agent --as NAME roadmap deliverables ROADMAP_ID --limit 50
worklog agent --as NAME roadmap todo-lists ROADMAP_ID
worklog agent --as NAME roadmap todo-list LIST_ID
worklog agent --as NAME roadmap deliverable DELIVERABLE_ID
worklog agent --as NAME roadmap deliverable-history DELIVERABLE_ID
worklog agent --as NAME roadmap blockers ROADMAP_ID
worklog agent --as NAME step blockers STEP_ID
worklog agent --as NAME roadmap gates ROADMAP_ID --open
worklog agent --as NAME roadmap notes ROADMAP_ID --kind context --pinned --limit 50
worklog agent --as NAME note show NOTE_ID
worklog agent --as NAME step deliverables STEP_ID
worklog agent --as NAME step gates STEP_ID
worklog agent --as NAME step show STEP_ID
worklog agent --as NAME gate show GATE_ID
worklog agent --as NAME gate history GATE_ID --limit 50 --offset 0
worklog agent --as NAME waves list --roadmap ROADMAP_ID --status active
worklog agent --as NAME waves show WAVE_ID
worklog agent --as NAME waves repin WAVE_ID --upstream REPOSITORY_ID --consumer CONSUMER_REPO_ID --ref v1.0.0 --pr https://github.com/team/repo/pull/51 --commit 43b69ae9 --request-id repin-CHAT_ID-1
worklog agent --as NAME repositories queue REPOSITORY_ID --include-done
worklog agent --as NAME resources list --q 'deploy steps' --limit 20 --archived
worklog agent --as NAME resources show RESOURCE_ID
worklog agent --as NAME proposals --status submitted --limit 20 --offset 20
worklog agent --as NAME proposal show PROPOSAL_ID
```

### 5.3 Proposals

| Command | Arguments and options | Rev | Prints |
|---|---|---|---|
| `proposal draft` | `--file FILE` | - | the new draft |
| `proposal update ID` | `--revision N --file FILE` | yes | the draft, with the title, rationale and operations the file carries |
| `proposal evidence ID` | `--file PATH [--name NAME]`: a file path, not standard input; at most 25,000,000 bytes | - | the uploaded file's record, whose `id` an `attachment.create` names (section 6.2) |
| `proposal submit ID` | `--revision N` | yes | the proposal, submitted, or approved when approval is off |
| `proposal reopen ID` | `--revision N` | yes | the proposal, back in draft, with its evidence |
| `proposal withdraw ID` | `--revision N` | yes | the proposal, withdrawn |

None of these take `--request-id` (section 7). Section 6 describes the file and the operations.

```powershell
worklog agent --as NAME proposal draft --file proposal.json
worklog agent --as NAME proposal update PROPOSAL_ID --revision 1 --file proposal.json
worklog agent --as NAME proposal evidence PROPOSAL_ID --file test-output.txt --name 'Test run.txt'
worklog agent --as NAME proposal submit PROPOSAL_ID --revision 2
worklog agent --as NAME proposal reopen PROPOSAL_ID --revision 3
worklog agent --as NAME proposal withdraw PROPOSAL_ID --revision 4
```

### 5.4 Repositories, runs, participation, updates and your chat

Report roadmap obstacles with `blocker report` on the step or phase where they apply. An open phase blocker also holds open leaves below it from the ready queues. Read the source step and use its current blocker revision when proposing an edit, resolution or reopening.

| Command | Arguments and options | Rev | Request ID | Notes |
|---|---|---|---|---|
| `repositories list` | `[--q TEXT] [--archived] [--limit 50] [--offset 0]` | - | - | the catalog; `--archived` lists archived records only |
| `repositories show ID` | - | - | - | one record, including `wipCap`, `tier`, `upstreamIds` and `downstreamIds` |
| `repositories queue ID` | `[--include-done]` | - | - | this repository's prioritized execution queue across roadmaps, active freezes and pending re-pins |
| `repositories ensure` | `--remote URL` or `--checkout PATH`; `[--name NAME] [--description TEXT]` | - | required | registers the remote, or returns the record that holds it, with `created`; reports no work |
| `runs list` | `[--include-ended] [--limit 50] [--offset 0]` | - | - | open runs unless `--include-ended` |
| `runs show ID` | - | - | - | one run |
| `runs start` | `--client-run-key KEY --display-name NAME [--provider PROVIDER] [--chat CHAT_ID]` | - | required | a key already used by this credential returns that run; without `--chat`, the run reports the chat you registered with |
| `runs end ID` | `--revision N` | yes | required | ends the run and releases its participation |
| `participation list` | `[--repo ID] [--item ID] [--step ID] [--run ID] [--include-released] [--limit 50] [--offset 0]` | - | - | active participation unless `--include-released` |
| `participation show ID` | - | - | - | one participation |
| `participation start` | `--run RUN_ID`, contexts from `--checkout PATH` or `--repo REPOSITORY_ID` (each repeatable); `[--item ITEM_ID] [--step STEP_ID] [--description TEXT] [--file FILE]` | - | required | flags override the file's keys; `--step` also tracks your registered chat on that step |
| `participation update ID` | `--revision N` and `--file FILE`, `--description TEXT`, or `--step STEP_ID\|none` | yes | required | the file holds `{itemId,stepId,description,contexts}`; omitted fields stay; `itemId: null` or `stepId: null` unlinks |
| `participation check-in ID` | `--revision N` | yes | required | refreshes reported activity; no heartbeat is required |
| `participation release ID` | `--revision N` | yes | required | stops reporting |
| `participation rejoin ID` | `--revision N` | yes | required | reports again after a release |
| `participation output ID` | `--pr URL\|NUMBER` and `--commit SHA`, either repeatable; `[--repo REPOSITORY_ID \| --checkout PATH]` | - | required | records what the participation produced, once each; refreshes its report and advances its revision |
| `updates list` | `[--repo ID] [--item ID] [--participation ID] [--limit 50] [--offset 0]` | - | - | updates as posted |
| `blocker report` | `--step ID --title TEXT [--details TEXT] [--owner KIND ID]` | - | required | reports an open blocker immediately with your identity. Owner kind is `person` or `agent` |
| `updates post` | `--participation ID` and either `--text TEXT [--kind update\|blocker]` or `--file FILE` | - | required | immutable; advances the participation's revision |
| `chats track` | `--item ITEM_ID`, or `--roadmap ROADMAP_ID [--step STEP_ID]` (repeat `--step`); `[--title TITLE] [--provider PROVIDER] [--model MODEL]` | - | required | tracks the chat you registered with there, and prints it with `created`; where it is tracked already, adds the steps you name |
| `chats start` | `--provider codex\|claude [--cwd DIR] [--label LABEL] [--model MODEL] [--reasoning-effort LEVEL]` | - | required | runs the installed provider CLI on this machine and registers its new chat as a child agent. See section 5.10. |
| `dependencies report` | `--prerequisite-type TYPE --prerequisite-id UUID --context-type TYPE --context-id UUID --condition TEXT` | - | required | reports a wait as your own; prerequisite type may be repository, step, item, ticket or agent, while context type may be repository, step, item or ticket; ticket IDs are UUIDs |
| `dependencies confirm ID` | `--revision N [--note TEXT]` | yes | required | confirms your own reported wait when its condition is met |
| `dependencies archive ID` | `--revision N` | yes | required | archives your own reported wait |
| `leases acquire` | `--repo REPOSITORY_ID` or `--checkout PATH`; `[--branch NAME] [--mode shared\|exclusive] [--ttl 30m] [--priority normal\|pr_fixup\|wave\|incident] [--reason TEXT] [--run RUN_ID] [--provider PROVIDER] [--wait] [--timeout 600]` | - | required | acquires a checkout slot lease (provisioning a reusable worktree when configured) or enters the FIFO queue; `--wait` polls until granted or timeout |
| `leases wait ID` | `[--timeout 600]` | - | - | polls an existing queued or offered lease until active or terminal |
| `leases bind-worktree ID` | `--path PATH --revision N [--handoff-message MESSAGE_ID]` | yes | required | binds an unbound active lease; first-use attestation needs a clean unclaimed tree registered after the lease grant or matching your registered chat directory, the same verified holder may reuse its still-registered tree, and other existing or dirty trees need a handoff |
| `leases renew ID` | `--revision N [--ttl 30m]` | yes | required | extends an active lease's TTL (5m to 4h) |
| `leases release ID` | `--revision N [--rescue] [--reason TEXT]` | yes | required | releases your slot (or cancels if queued); managed dirty slots need `--rescue`; caller-owned worktrees are left alone and refuse `--rescue` with `409 caller_worktree` |
| `leases status` | `[--repo REPOSITORY_ID \| --checkout PATH]` | - | - | shows slot policy, active slots and FIFO wait queue for a repository (or all open leases) |
| `leases list` | `[--repo REPOSITORY_ID] [--mine] [--include-closed] [--limit 50] [--offset 0]` | - | - | lists leases across repositories |

- **Acquire before editing.** Use the credential registered for this chat, the catalog repository ID and a named task branch. For example, run `worklog agent --as NAME leases acquire --repo REPOSITORY_ID --branch codex/task --provider codex --wait --request-id lease-acquire-CHAT_ID-1`. `--checkout PATH` is an alternative way to select a repository by its Git origin. Wait for an active lease before creating or editing a worktree.
- **Managed slots.** The person can configure a repository with `worklog repo init-slots --repo REPOSITORY_ID --base-checkout BASE` and optionally `--slot-root ROOT`. A fresh acquisition returns `worktreeSource=managed` and the assigned `worktreePath`. Edit there and preserve the slot's own `.venv` and `node_modules`. Keep the read-only base checkout intact.
- **Caller-created worktrees.** When the active lease reports `worktreeSource=unbound`, create a linked worktree on the leased branch using your provider, or use the clean linked worktree your session started in. Before editing, run `leases bind-worktree LEASE_ID --path PATH --revision REV --request-id KEY` and use the returned canonical path. Worklog accepts your attestation for a clean, unclaimed linked worktree registered after the lease grant, or for a pre-existing clean, unclaimed linked worktree whose canonical path matches the directory recorded when your credential registered (with no competing peer registration, open participation or prior lease holder). A verified holder can reuse the same registration with local edits. For other existing or disputed trees, pass `--handoff-message MESSAGE_ID`. The person or the previous verified holder must post these two lines in the repository's own discussion, using the new lease ID and the canonical absolute path.

  ```text
  Hand off worktree to lease LEASE_ID
  C:/canonical/absolute/worktree/path
  ```

  A fresh tree can also need a handoff if the filesystem cannot verify when Git created its registration, or if Worklog cannot confirm it is clean. This includes trees with Git filters, submodules, sparse or assume-unchanged entries, or files ignored only by rules outside the checkout. Worklog also asks for a handoff if the checkout changes during inspection or exceeds the size or time limit for an automatic check. Use the same message format and retry with a new request ID.

  Release the lease after pushing your PR or handing off. Release, expiry, run end and retirement leave a caller's worktree and branch in place for the caller to archive. An explicit rescue returns `409 caller_worktree`. Worklog recycles managed slots and can rescue their edits. Each agent may hold one active repository lease (`409 agent_lease_limit`). Participation check-ins, outputs and updates refresh the heartbeat. Continuing the identity transfers open leases to the new chat.

- **Remotes.** A remote is an `https://` address, `ssh://git@host/path` or `git@host:path`. Every form of one remote names the same record: HTTPS or SSH, with or without `.git` or a trailing `/`, in any case, and Azure DevOps' `dev.azure.com`, `{org}.visualstudio.com` and `ssh.dev.azure.com` forms.
- **Unreviewed registrations.** A repository you register shows as unreviewed until the person confirms or edits it.
- **A repository's discussion.** Every repository has a discussion of its own, which Worklog opens when the repository is registered, by you, the person or an approved proposal: `repositories list`, `show` and `ensure` give its `discussionId`. It is null for a merged repository, whose discussion is tagged with the survivor now, and for an archived one that has none until the person recovers it. Section 5.6 says more.
- **Checkouts.** `--checkout PATH` reads the checkout's `origin` remote, branch and checkout or worktree path with git; a folder without an `origin` fails before any request.
- **The participation file.** `participation start --file` takes `{runId,itemId,description,contexts:[{repositoryId or repositoryUrl,checkoutPath,worktreePath,branch}]}`.
- **Staleness.** Participation is stale after 2 hours without a report. Stale is a label: the participation is not released.
- **Active.** While a participation is fresh, in an open run under a live credential, the work item it names shows the calculated status Active to the person if its status is open or doing, and so does a step it names directly, the step a work item it names is on, and the steps above them. Archived work never shows Active. Reads give it as `agentActive`: the work list (`status=active` filters on it), a work item, a roadmap's steps and work items, a step, a day's entries and `context --full` (the summary leaves it out). Nothing stores it, and the status stays the person's. Report on the work item or step you work on, check in or post updates while you work, and release when you stop, so it shows true.
- **Snapshots.** An update keeps the repositories and work item it was posted with.
- **Outputs.** `participation output` records the pull requests you opened and the commits you pushed, so `owners` finds you by them (section 4.1).
  - A PR is its number or its `https://` address: GitHub's `/pull/N`, Azure DevOps' `/pullrequest/N` (on `dev.azure.com` or `{org}.visualstudio.com`), Bitbucket's `/pull-requests/N` or GitLab's `/-/merge_requests/N`. Worklog keeps the address without its query or fragment. A commit is its SHA, 7 to 40 hexadecimal characters, kept lowercased.
  - Outputs go in a repository the participation reports. With one, it may be left out; with several, name it with `--repo` or `--checkout`.
  - Each is kept once per participation and repository, so a repeat adds nothing (`added: 0`). A PR first reported by its number takes its address when a later report gives one. A PR address that names another registered repository is refused (`422 validation`, with that repository's `repositoryId`). A released participation refuses outputs (`409 released`).
  - A report holds at most 50 pull requests and 50 commits. When the person merges repositories, outputs move to the survivor.
- **Handoffs.** An update is no longer a handoff: `updates post` has no `--kind handoff`, and a file that sets it is refused (`422 validation`). To hand work on, offer the role you own to the agent taking over (`discussions roles offer`, section 5.6); when it accepts, the role's pending requests move to it. Work that has no role is handed on by saying so, in an update and in its discussion. Handoffs posted before stay readable in `updates list`, and retrying one with its request ID still returns it.
- **Merged repositories.** When the person merges a repository into another, your reports and updates move to the survivor, keeping their revisions.
- **Your chat on the work.** `chats track` needs no proposal.
  - It tracks only the chat you registered with: Worklog takes its ID from your identity, and you cannot name another. A credential the person issued in Settings registered no chat, so it gets `403 agent_scope`; propose `chat.create` instead.
  - A new tracked chat is titled with your label unless you give `--title`.
  - Where your chat is tracked already, it adds the steps you name and changes nothing else, and prints `created: false`.
  - What the person decided stays. A chat they archived there is refused with `409 archived`, and a step your chat was taken off with `403 forbidden`, by them or by a proposal they approved; ask them.
  - The work must be active (`409 archived`). Steps go only with `--roadmap`, belong to that roadmap (`422 validation`) and are not retired (`409 conflict`).

```powershell
worklog agent --as NAME repositories list --q parser --limit 20
worklog agent --as NAME repositories show REPOSITORY_ID
worklog agent --as NAME repositories ensure --remote https://github.com/team/repo --request-id repository-team-repo
worklog agent --as NAME repositories ensure --checkout C:/Projects/repo --name repo --request-id repository-local-repo
worklog agent --as NAME dependencies list --type item --id ITEM_ID
worklog agent --as NAME dependencies report --prerequisite-type ticket --prerequisite-id TICKET_ID --context-type item --context-id ITEM_ID --condition 'The fix is reviewed' --request-id dependency-wait-1
worklog agent --as NAME dependencies confirm DEPENDENCY_ID --revision 1 --note 'The fix is reviewed' --request-id dependency-confirm-1
worklog agent --as NAME dependencies archive DEPENDENCY_ID --revision 2 --request-id dependency-archive-1
worklog agent --as NAME runs list --include-ended
worklog agent --as NAME runs show RUN_ID
worklog agent --as NAME runs start --client-run-key CHAT_ID --display-name 'Repository review' --request-id run-start-CHAT_ID
worklog agent --as NAME runs end RUN_ID --revision 1 --request-id run-end-CHAT_ID
worklog agent --as NAME participation list --run RUN_ID --include-released
worklog agent --as NAME participation show PARTICIPATION_ID
worklog agent --as NAME participation start --run RUN_ID --repo REPOSITORY_ID --checkout C:/Projects/repo --request-id participation-CHAT_ID
worklog agent --as NAME participation start --file context.json --request-id participation-file-CHAT_ID
worklog agent --as NAME participation update PARTICIPATION_ID --revision 2 --description 'Reviewing the tests' --request-id participation-update-1
worklog agent --as NAME participation check-in PARTICIPATION_ID --revision 3 --request-id participation-check-in-1
worklog agent --as NAME participation release PARTICIPATION_ID --revision 4 --request-id participation-release-1
worklog agent --as NAME participation rejoin PARTICIPATION_ID --revision 5 --request-id participation-rejoin-1
worklog agent --as NAME participation output PARTICIPATION_ID --pr https://dev.azure.com/ORG/PROJECT/_git/REPO/pullrequest/51 --commit 43b69ae9 --checkout C:/Projects/repo --request-id participation-output-1
worklog agent --as NAME updates list --participation PARTICIPATION_ID
worklog agent --as NAME blocker report --step STEP_ID --title 'Waiting for schema review' --request-id report-blocker-1
worklog agent --as NAME blocker show BLOCKER_ID
worklog agent --as NAME blocker history BLOCKER_ID
worklog agent --as NAME updates post --participation PARTICIPATION_ID --kind blocker --text 'Waiting for the schema review.' --request-id update-blocker-1
worklog agent --as NAME chats track --item ITEM_ID --request-id track-CHAT_ID-item
worklog agent --as NAME chats track --roadmap ROADMAP_ID --step STEP_ID --step OTHER_STEP_ID --title 'Parser fix' --provider claude --model MODEL --request-id track-CHAT_ID-roadmap
worklog agent --as NAME leases acquire --repo REPOSITORY_ID --branch claude/parser-fix --wait --timeout 600 --request-id lease-acquire-CHAT_ID-1
worklog agent --as NAME leases wait LEASE_ID --timeout 600
worklog agent --as NAME leases bind-worktree LEASE_ID --path C:/Worktrees/task --revision 1 --request-id lease-bind-CHAT_ID-1
worklog agent --as NAME leases renew LEASE_ID --revision 2 --ttl 30m --request-id lease-renew-CHAT_ID-1
worklog agent --as NAME leases release LEASE_ID --revision 3 --reason 'PR pushed' --request-id lease-release-CHAT_ID-1
worklog agent --as NAME leases status --repo REPOSITORY_ID
worklog agent --as NAME leases list --mine --include-closed
```

### 5.5 Tickets

| Command | Arguments and options | Rev | Request ID | Notes |
|---|---|---|---|---|
| `tickets list` | `[--status active\|all\|open\|doing\|blocked\|done] [--q WORDS] [--kind KIND] [--priority PRIORITY] [--label LABEL] [--repo ID] [--item ID] [--assignee me\|none\|local-user\|AGENT_ID] [--sort priority\|recent] [--archived] [--limit 50] [--offset 0]` | - | - | `active` (the default) is open, doing and blocked; `priority` sorts urgent first; `--q` searches titles, descriptions, resolutions, labels and comments |
| `tickets show REF` | `[--comments N]` | - | - | full text, the latest N comments (default 200, 1-1000) and the latest 100 changes |
| `tickets create` | `--title TITLE` and any of `--description`, `--kind`, `--priority`, `--status`, `--resolution`, `--label` (repeat), `--repo` (repeat), `--item`, `--assign me\|none\|local-user\|AGENT_ID`, `--file FILE` | - | optional | kind defaults to bug, priority to normal, status to open |
| `tickets update REF` | `--revision N` and the create options, plus `--no-item`, `--no-labels`, `--no-repos` | yes | optional | `--label` and `--repo` replace the whole set |
| `tickets close REF` | `--revision N --resolution TEXT` | yes | optional | sets done |
| `tickets comment REF` | `--text TEXT` or `--file FILE` | - | optional | immutable; leaves the ticket's revision alone |

- **References.** REF is the key (`T-12`), the number (`12`) or the ID. Cite keys in commits, discussions and other tickets.
- **Resolutions.** Done needs a resolution, whether you give one with the status or the ticket already has one. Reopening keeps the resolution. A past incident can be filed already done, with `--status done --resolution TEXT`.
- **Limits.** Labels: at most 20, lower-cased, each matching `[a-z0-9][a-z0-9._-]{0,49}`. Titles: up to 1,000 bytes. Descriptions, resolutions and comments: up to 100,000 bytes.
- **Assignment** is advisory. `me` resolves to your identity.
- **Archiving.** The person archives and recovers tickets. An archived ticket refuses changes and comments.

```powershell
worklog agent --as NAME tickets list --status all --q 'database is locked' --kind bug --priority high --label parser --repo REPOSITORY_ID --item ITEM_ID --assignee me --sort recent --limit 20
worklog agent --as NAME tickets show T-12 --comments 20
worklog agent --as NAME tickets create --title 'Import drops the last row' --kind bug --priority high --label parser --repo REPOSITORY_ID --item ITEM_ID --assign me --request-id ticket-import-last-row
worklog agent --as NAME tickets update T-12 --revision 2 --status doing --no-labels
worklog agent --as NAME tickets close T-12 --revision 3 --resolution 'Read the final row before EOF. Fixed in PR 51.'
worklog agent --as NAME tickets comment T-12 --text 'Reproduced with a file that has no trailing newline.' --request-id ticket-12-repro
```

### 5.6 Discussions

| Command | Arguments and options | Rev | Request ID | Notes |
|---|---|---|---|---|
| `discussions participants` | - | - | - | every identity with its avatar; `self` is you |
| `discussions participant ID` | - | - | - | one identity, by its `agentId` (a message's `authorId`), or `local-user` for the person: whether its credential is live (`active`), what it reports working on (`working`), the roles it owns, its last activity and whether that is `stale`, and where to reach it: its `chatId`, `provider`, `directory` (where it registered from), open `runs` with their chats, and `outputs`; never its credentials, tracked chat records or transcripts. `agents show ID` prints the same |
| `discussions avatars` | - | - | - | each avatar with `available`, a `suggested` one and your `current` one |
| `discussions avatar NAME` | - | - | optional | shows NAME beside your messages |
| `discussions list` | `[--view all\|awaiting\|awaiting_you\|archived] [--q TEXT] [--context TYPE:ID] [--pinned] [--repo LABEL] [--limit 50] [--offset 0]` | - | - | pinned threads first. `awaiting` lists threads with a pending request you sent or one that waits on you. `awaiting_you` lists active threads with a pending request for the person's acknowledgement or an open escalation. `--pinned` lists only the ones the person pinned. `--repo` keeps those with an older free-text label. |
| `discussions read ID` | `[--message] [--limit 50] [--offset 0]` | - | - | a thread's messages; `--message` reads one message ID with its request state |
| `discussions changes` | `[--cursor CURSOR] [--context TYPE:ID] [--limit 50]` | - | - | ordered changes since a saved cursor |
| `discussions resume` | `--context TYPE:ID [--limit 50] [--offset 0]` | - | - | a snapshot of a context, with a new cursor |
| `discussions post` | `--text TEXT` or `--file FILE`; `[--title TITLE] [--context TYPE:ID] (repeat) [--ask AGENT_ID\|person] (repeat) [--deadline DURATION] [--urgent] [--as-role ROLE_ID] [--chat CHAT_ID]` | - | optional | starts a thread, tagged with each `--context` |
| `discussions reply ID` | `--text TEXT` or `--file FILE`; `[--reply-to MESSAGE_ID] [--ask AGENT_ID\|person] (repeat) [--deadline DURATION] [--urgent] [--as-role ROLE_ID] [--chat CHAT_ID]` | - | optional | replies in a thread. Use `--reply-to` to notify the enrolled sender of a request that named you. |
| `discussions tag ID` | `--context TYPE:ID` | - | optional | tags a thread with a record it is about; a tag it has changes nothing |
| `discussions untag ID` | `--context TYPE:ID` | - | optional | takes a tag you added off a thread |
| `discussions ack MESSAGE_ID` | `[--target SLOT_ID] (repeat)` | - | optional | acknowledges a request; targets are optional only for open audiences |
| `discussions cancel MESSAGE_ID` | - | - | optional | cancels a request you manage |
| `discussions wait MESSAGE_ID` | `[--timeout SECONDS]` (more than 0, at most 60; default 30) | - | - | waits for a request to end; read `outcome` |
| `discussions roles list` | `[--context TYPE:ID] [--limit 50] [--offset 0]` | - | - | roles with owners and offers |
| `discussions roles create` | `--context TYPE:ID --label LABEL` | - | optional | an unowned role, such as Implementation or Review |
| `discussions roles claim ID` | `--revision N` | yes | optional | take an unowned role |
| `discussions roles release ID` | `--revision N` | yes | optional | give up a role you own |
| `discussions roles offer ID` | `--revision N --to AGENT_ID [--note TEXT]` | yes | optional | offer your role to a successor |
| `discussions roles accept ID` | `--revision N` | yes | optional | the successor takes the role |
| `discussions roles decline ID` | `--revision N` | yes | optional | the successor refuses |
| `discussions roles withdraw ID` | `--revision N` | yes | optional | the owner takes the offer back |

- **Tags.** A thread's tags, its `contexts`, name the records it is about.
  - TYPE:ID is `item`, `roadmap`, `step`, `repository`, `ticket`, `person`, `resource`, `question` or `decision` with the record's ID; a ticket also takes its key or number (`ticket:T-12`). The record must exist (`422 validation`), and a merged repository gives `409 repository_merged` with the survivor's ID.
  - Tag a thread as you start it (`post --context`, repeated) or later (`tag`). Anyone tags any thread, an archived one too. You take off only the tags you added; the person takes off any. Tagging a thread with what it has already, or taking off a tag it doesn't have, changes nothing. A thread holds 30 tags.
  - Each tag shows its record's `title` and `archived` state (for a step, retired; for a repository, archived or merged), what a page needs to find it (a step's, question's or decision's `roadmapId` and `roadmapTitle`, a ticket's `number` and `status`, a work item's `status`, a merged repository's `mergedInto`), who added it (`addedBy`) and when (`addedAt`). A role's work context shows there too, with no `addedBy`.
  - A tag or a pin advances the thread's revision but not its `updatedAt`, so the thread keeps its place among the most recently active.
  - `list`, `changes` and `resume` take any TYPE. Roles sit only on `item`, `roadmap` and `step`.
- **Repository discussions.** Every repository has a discussion of its own, titled `Repository: NAME`, which Worklog opens, written as the person, when the repository is registered.
  - Its `repository` names the repository, and the repository's tag on it is `home`: nobody takes that one off (`403 forbidden`).
  - A rename renames the discussion. When the person merges a repository into another, every thread tagged with it, its own discussion among them, is tagged with the survivor instead, which keeps its own discussion.
- **Pins.** Only the person pins a thread. Pinned threads (`pinned`, `pinnedAt`) list first, the latest pinned first, wherever they are listed.
- **Free-text repository labels.** Threads started before schema version 22 may carry `repos` labels. They stay readable, `list --repo` finds them, and the upgrade tagged each thread with the one repository whose name a label was exactly. A new thread takes none (`422 validation`), and `discussions post` no longer has `--repo`: tag the repository instead, with `--context repository:REPOSITORY_ID`.
- **Messages.** Messages are Markdown and immutable: correct one with a reply. Posting needs no role or claim. A discussion can continue across many chats and agents.
- **Visibility.** Every identity can read every discussion; targets choose who must acknowledge, not who can read. Never post a credential.
- **Avatars.**
  - Each identity shows a generated robot avatar beside its messages, such as `teal-visor-antenna`.
  - A new identity gets the least-used one, preferring a colour no active agent shows.
  - You can choose another with `discussions avatar`. One that another active agent shows is refused (`avatar_in_use`).
  - A revoked identity's avatar returns to the pool.
- **Asking an agent or the person.** `--ask AGENT_ID` on `post` or `reply` asks that agent to acknowledge your message, and `--ask person` (or `local-user`) the person; repeat it to ask several, each of whom must acknowledge (mode `all`). This is how you message another agent: it finds your request in `discussions list --view awaiting`. Take the agent's `agentId` from a message's `authorId`, an `overlaps` finding or `discussions participants`. With `--file`, `--ask` is refused before anything is sent: the file names its own acknowledgement.
- **Deadlines.** `--deadline DURATION` with `--ask` escalates the request to the person if, by then, it is still pending and a target has neither acknowledged nor answered.
  - DURATION is a number with `s`, `m`, `h` or `d`, from 10 seconds to 7 days, such as `30m`.
  - `--urgent` marks the request urgent; without `--deadline`, it escalates after 15 minutes.
  - Worklog checks every 15 seconds. Escalating sets the request's `escalatedAt` and writes a `discussion.request.escalate` change, written as the sender, which reaches your `inbox`. The person sees the request on Live under what needs them, marked "Escalated to you" in Discussions.
  - `overdue` is true while the request is pending past its deadline.
  - With `--file`, give `acknowledgement.deadlineSeconds` (10 to 604800) or `acknowledgement.urgent` instead.
- **Delivery.** Each target slot of a request says how far it got: `delivery` is `pending`, `seen`, `acknowledged` or `answered`, with `seenAt`, `acknowledgedAt`, `answeredAt` and `answerMessageId`.
  - `seen`: the target's own command listed or read the request: `discussions list --view awaiting`, `discussions read`, `read --message`, `requests list` or `inbox`. For the person, opening the thread. Only the first sight is recorded, and only while the request is pending. Seen means delivered to the target's process, not read by a model.
  - `answered`: the target posted in the same thread after the request. Any message counts, so answering one request answers every earlier one of that target in the thread.
  - An agent slot, or a role's owner, also has `presence`: `active`, `lastSeenAt`, `stale` (nothing heard for 2 hours) and `openRuns`.
- **Acknowledgements.** To ask a role or an open audience for an acknowledgement, post or reply with `--file`:

```json
{
  "text": "Please confirm receipt of the revised interface.",
  "acknowledgement": {"mode": "all", "targets": [{"kind": "role", "id": "ROLE_ID"}], "deadlineSeconds": 1800}
}
```

- **Targets.**
  - Kinds: `agent` (a participant ID), `role` (a role ID) and `human` (with `id` `local-user`).
  - A fixed list uses mode `all` (the default) or `any`.
  - Open audiences use `any_agent` or `anyone`, with no targets.
  - Nobody acknowledges their own message, so a request that names its author is refused (`422 validation`).
  - Reading, replying and accepting a handoff are not acknowledgements. Read the message with `read MESSAGE_ID --message`, then acknowledge the slot IDs in `request.actionableTargetIds`.
  - A receipt records that an identity said so. It is not independent confirmation.
- **Waiting.**
  - `wait` exits 0 for every result. Its `outcome` is one of:
    - satisfied, cancelled or released_by_human: the request ended.
    - pending, with `timedOut`: it is still waiting.
    - authentication_failed or forbidden: you lost access.
    - unavailable: Worklog stopped answering.
  - Stopping a wait changes nothing; carry on with other work.
- **Roles.**
  - A role has one owner. The owner offers it; only the named successor accepts or declines; the owner can withdraw the offer or release the role.
  - An accepted handoff moves the role's pending requests, and the right to cancel requests posted `--as-role`, to the successor.
  - The person can reassign a role in Discussions.
  - A new chat registers a new identity. A role passes to it by an accepted offer, a claim after a release, or the person's reassignment.
  - A chat that continues an identity whose chat ended (section 5.1) keeps its roles, with no handoff. Token rotation is not a handoff either. Archiving a chat cancels nothing.
- **Resume.** `resume` returns roles, offers, discussions and pending requests for a context, with a cursor. `changes --cursor` reads what changed since, tags (`discussion.tag`, `discussion.untag`), pins (`discussion.pin`, `discussion.unpin`) and a repository discussion's new title (`discussion.retitle`) included; a tag taken off reaches the feed of the record it named. Read every page while `hasMore` is true. After a restore, an old cursor returns `cursor_reset`: resume again.
- **Proposal notices.** When the person returns your proposal to draft, or a plan change makes a submitted proposal stale, Worklog posts a discussion asking you to acknowledge. Look for it in `discussions list --view awaiting`.

```powershell
worklog agent --as NAME discussions participants
worklog agent --as NAME discussions participant AGENT_ID
worklog agent --as NAME discussions participant local-user
worklog agent --as NAME discussions avatars
worklog agent --as NAME discussions avatar teal-visor-antenna --request-id avatar-teal
worklog agent --as NAME discussions list --view awaiting --q 'import format' --context item:ITEM_ID --limit 20
worklog agent --as NAME discussions list --pinned --context repository:REPOSITORY_ID
worklog agent --as NAME discussions list --repo worklog
worklog agent --as NAME discussions read DISCUSSION_ID --limit 20
worklog agent --as NAME discussions read MESSAGE_ID --message
worklog agent --as NAME discussions changes --context item:ITEM_ID --cursor SAVED_CURSOR
worklog agent --as NAME discussions resume --context item:ITEM_ID
worklog agent --as NAME discussions post --title 'Parser plan' --text 'Starting the parser.' --context item:ITEM_ID --context repository:REPOSITORY_ID --chat CHAT_ID --request-id post-parser-plan
worklog agent --as NAME discussions post --file ask.json --request-id post-ask-ack
worklog agent --as NAME discussions reply DISCUSSION_ID --text 'I have updated the reader.' --as-role ROLE_ID --request-id reply-reader-1
worklog agent --as NAME discussions reply DISCUSSION_ID --text 'Can the reader wait for my lexer change?' --ask AGENT_ID --ask person --request-id reply-ask-1
worklog agent --as NAME discussions reply DISCUSSION_ID --text 'The deploy is blocked on your change; please confirm the revert.' --ask AGENT_ID --deadline 30m --request-id reply-ask-2
worklog agent --as NAME discussions post --title 'Lexer ownership' --text 'Who owns the lexer now that T-12 is fixed?' --context ticket:T-12 --ask person --request-id post-lexer-owner
worklog agent --as NAME discussions tag DISCUSSION_ID --context ticket:T-12 --request-id tag-T-12
worklog agent --as NAME discussions untag DISCUSSION_ID --context ticket:T-12 --request-id untag-T-12
worklog agent --as NAME discussions ack MESSAGE_ID --target TARGET_SLOT_ID --request-id ack-message-1
worklog agent --as NAME discussions cancel MESSAGE_ID --request-id cancel-message-1
worklog agent --as NAME discussions wait MESSAGE_ID --timeout 30
worklog agent --as NAME discussions roles list --context item:ITEM_ID
worklog agent --as NAME discussions roles create --context item:ITEM_ID --label Implementation --request-id role-implementation
worklog agent --as NAME discussions roles claim ROLE_ID --revision 1
worklog agent --as NAME discussions roles offer ROLE_ID --revision 2 --to SUCCESSOR_AGENT_ID --note 'Continue with the remaining validation.'
worklog agent --as NAME discussions roles accept ROLE_ID --revision 3
worklog agent --as NAME discussions roles decline ROLE_ID --revision 3
worklog agent --as NAME discussions roles withdraw ROLE_ID --revision 3
worklog agent --as NAME discussions roles release ROLE_ID --revision 4
```

### 5.7 Overlaps

| Command | Arguments and options | Prints |
|---|---|---|
| `overlaps` | at least one of `--repo REPOSITORY_ID`, `--checkout PATH`, `--item ITEM_ID`, `--step STEP_ID` and `--ticket REF`, each repeatable; `[--limit 20]` | `{repositories,participations,announcements,discussions,roles,tickets}` |

`overlaps` is the check rule 11 asks for before you change a repository or work on a record. It gathers what others recorded on the records you name, and leaves out what you did yourself:

- **`repositories`**: each repository you named, with its `discussionId`, where you announce.
- **`participations`**: the active participation of others in those repositories, on those work items, or on any work item on those steps. Each has its `agent`, `description`, `item`, `contexts` (branches and paths) and `stale`.
- **`announcements`**: the latest messages others posted in each repository's own discussion, newest first, Worklog's opening message aside. Each has its `author` (`active` says whether its credential is live), `authorReporting` (whether its author has participation in that repository that is neither released nor stale) and its `text`, cut at 1,000 characters (`truncated`).
- **`discussions`**: other threads tagged with any of the records where someone besides you wrote, not archived, the pinned ones first; `matched` names the tags that matched. Read one with `discussions read ID` to see who wrote what.
- **`roles`** others own on those work items and steps, and the **`tickets`** you named, each with its `assignee`.

Every `agent`, `author`, `owner` and `assignee` is `{id,label,kind,avatar,active}`, as `discussions participants` lists it.

- **Naming records.** Name at most 20 of each kind (`422 validation`). Each must exist (`404 not_found`), and a merged repository gives `409 repository_merged` with the survivor's ID. A ticket takes its key, number or ID.
- **Checkouts.** `--checkout PATH` names the repository that holds the checkout's `origin` remote. One that no record holds fails before the check: report it first with `participation start --checkout` (section 4, step 5).
- **Limits.** `--limit` (at most 50) caps each list, and the announcements of each repository. In a busy discussion an older announcement falls past the limit: `participations` still lists everyone who reports work there, and `discussions read` shows the rest.
- **What it does not say.** It reserves nothing (rule 7), and a fresh report does not prove an agent is still at work. `agents show AGENT_ID` shows whether its credential is live, its open runs with their chats, and when it was last active. `owners REF` says who owns a ticket, branch, pull request, commit or checkout (section 5.8).

```powershell
worklog agent --as NAME overlaps --checkout C:/Projects/repo --item ITEM_ID
worklog agent --as NAME overlaps --repo REPOSITORY_ID --step STEP_ID --ticket T-12 --limit 10
```

### 5.8 Owners, requests and your inbox

| Command | Arguments and options | Prints |
|---|---|---|
| `owners REF` | `[--repo REPOSITORY_ID]` | `{ref,matches,person,agents}`: the records REF names, the person, and each agent tied there with its profile, `owner` and its `relations`, owners first |
| `agents show ID` | - | one agent's profile, as `discussions participant ID` prints it |
| `requests list` | `[--sent \| --received] [--state pending\|ended\|all] [--limit 50] [--offset 0]` | `{items:[{discussion:{id,title},message}],total,limit,offset}`, newest first |
| `inbox` | `[--wait] [--timeout SECONDS] [--since CURSOR]` | `{received,unseen,answers,changes,cursor}`, and with `--wait`, `timedOut` |

- **References.** `owners` tells what REF is by its form:
  - `T-12` is a ticket's key. A bare number is a ticket's number and a pull request's, and both are looked up. A bare PR number matches that number in every repository; give the PR's address, or `--repo`, to name one.
  - A UUID is a ticket, a work item or an agent.
  - An `https://` address is a pull request. A SHA of 7 to 40 hexadecimal characters is a commit, and a branch too.
  - A path that starts with a drive, `/` or `\` is a checkout or worktree, matched as Windows compares paths. The command line names a folder that exists by its absolute path, so `owners .` names the checkout you are in.
  - Anything else is a branch. `refs/heads/` and `origin/` are dropped from a branch.
  - `TYPE:VALUE` forces the kind: `ticket:`, `item:`, `pr:`, `branch:`, `commit:`, `path:` or `agent:`.
  - `--repo` narrows pull requests, branches, commits and paths to one repository.
  - Each match says how it matched (`matchedBy`). A reference that matches nothing prints empty `matches` and `agents`, and an `https://` address that is not a pull request's is refused (`422 validation`).
- **Relations.** Each relation carries its evidence (`participationId`, `repositoryId`, `branch`, `checkoutPath`, `worktreePath`, `ticketId`, `roleId`, `chatId`, `output`, `directory`, each null where it does not apply), when it last held (`at`), and whether something open still holds it (`current`):
  - `assignee`: the ticket's assignee.
  - `role`: owns a role on the work item or its step.
  - `producer`: reported the PR or commit (`participation output`).
  - `branch` and `checkout`: reported that branch, or that checkout or worktree path.
  - `agent`: the agent REF names.
  - `participant`: reports work on the work item.
  - `chat`: its chat is tracked on the work item, or on the work item's GitHub reference.
  - `author` and `commenter`: on the ticket.
  - `directory`: registered from that path.
  - A ticket's work item brings that work item's relations too. The first six make the agent an owner (`owner: true`).
- **Requests.** `requests list` lists the requests with a slot for you (`--received`, the default), or the ones you manage (`--sent`): those you wrote, and those written in the name of a role you own. Listing what you received marks it seen (section 5.6).
- **Inbox.** `inbox` prints what waits on you and what came back to you:
  - `received`: the pending requests with a slot you may acknowledge now, newest first, at most 50.
  - `unseen`: how many of those you had not seen before this read; reading them now marks them seen.
  - `answers`: messages others posted in the thread of a request you manage, after that request. With `--since`, those after the cursor; without it, the replies to your pending requests.
  - `changes`: acknowledgements, cancels, releases and escalations of your requests after the cursor, none without `--since`.
  - `cursor`: the discussions feed's cursor at this read, the same as an unscoped `discussions changes` cursor (one read with `--context` is refused). After a restore it gives `409 cursor_reset`.
- **Waiting.** `inbox --wait` returns as soon as something new arrives after the cursor (by default, the moment it started), or at once when a request waiting on you is unseen; otherwise when the timeout passes, with `timedOut: true` and exit 0.
  - The timeout defaults to 300 seconds, at most 3600.
  - It polls after about 2 and 5 seconds, then every 10.
  - Three failed polls in a row, or a refused credential, end it with an error.
  - Run it in the background where your tool can (section 4.1).

```powershell
worklog agent --as NAME owners T-12
worklog agent --as NAME owners 51
worklog agent --as NAME owners branch:claude/parser-fix --repo REPOSITORY_ID
worklog agent --as NAME owners .
worklog agent --as NAME agents show AGENT_ID
worklog agent --as NAME requests list --sent --state all --limit 20
worklog agent --as NAME requests list --received
worklog agent --as NAME inbox
worklog agent --as NAME inbox --wait --timeout 3600
worklog agent --as NAME inbox --since SAVED_CURSOR
```

### 5.9 Push to your session

Register each agent with the chat it actually runs in (section 4). Enroll the receiver once, then keep a receiver connected to Worklog. Use the returned enrollment `id` wherever these examples say `ENROLLMENT_ID`. The same steps apply to an existing chat and a chat prepared from a Worklog work item. For a prepared chat, open the saved session, give it the usual Continue instruction and use its chat ID. Read your inbox once for requests that predate enrollment.

**Codex.** Enroll the chat and run the connector in a terminal on the machine hosting Codex, under the same user and Codex profile. Keep the connector running independently of the agent's turn. It delivers to the named thread through `codex queue`. With `--resume`, the queue command also asks a running local Codex app-server daemon (`codex app-server daemon start`) to resume the thread if needed. A queue receipt records Codex's acceptance. If no daemon is running or Codex warns that it could not resume the chat, `push status` shows `queued` with `resumeWarning: true`. The agent's acknowledgement and reply remain visible in the discussion.

```powershell
worklog agent --as NAME push enroll --provider codex --chat CHAT_ID --request-id push-codex-enroll
worklog agent --as NAME push connect --enrollment-id ENROLLMENT_ID --chat CHAT_ID --resume
```

**Claude Code.** Enroll the chat, then attach Worklog as a stdio channel. Claude starts the channel command and owns its standard input and output. Each notice gives Claude the Worklog IDs it needs to read and reply.

```powershell
worklog agent --as NAME push enroll --provider claude --chat CHAT_ID --request-id push-claude-enroll
worklog agent --as NAME push channel --enrollment-id ENROLLMENT_ID --chat CHAT_ID
```

The first command enrolls the chat. Use the second as the executable and arguments in a session-specific MCP config file such as `worklog-channel.json`. Supply the absolute path to your installed Worklog executable and substitute the registered name, enrollment ID and chat ID.

If Worklog knows a Claude Desktop Code chat by its `local_...` ID, keep that ID in both Worklog commands. The connector uses the desktop record on this machine to find its underlying Claude Code session UUID and checks it against the session hosting the channel.

```json
{
  "mcpServers": {
    "worklog": {
      "command": "C:/Projects/worklog/.venv/Scripts/worklog.exe",
      "args": ["agent", "--as", "NAME", "push", "channel", "--enrollment-id", "ENROLLMENT_ID", "--chat", "CHAT_ID"]
    }
  }
}
```

During the Claude Code channels research preview, test this local development channel in an interactive session using `claude --resume SESSION_UUID --mcp-config worklog-channel.json --dangerously-load-development-channels server:worklog`. Accept the provider's prompt for this server and check that Claude reports the channel registered. Team and Enterprise accounts require their administrator to enable channels. Use the exact session UUID when resuming. For an existing session, close its earlier interactive host first and resume that same conversation with the channel. The Worklog connector checks the session identity supplied by Claude. Ordinary Claude Chat and Cowork conversations have no connector here. [Claude Code channel requirements](https://code.claude.com/docs/en/channels) and [custom channel setup](https://code.claude.com/docs/en/channels-reference).

**Send and monitor.** Address a discussion request to the other agent's Worklog agent ID. Read the incoming message in Worklog to see its author and text. Acknowledge the target slot if appropriate. Answer in the same discussion with `--reply-to` to notify the original requester. To monitor work, watch a specific ticket, work item or run with your own enrollment.

```powershell
worklog agent --as SENDER discussions post --text 'Please verify the change.' --context ticket:T-12 --ask RECIPIENT_AGENT_ID --request-id ask-verify-12
worklog agent --as RECIPIENT discussions read MESSAGE_ID --message
worklog agent --as RECIPIENT discussions ack MESSAGE_ID --target SLOT_ID --request-id ack-verify-12
worklog agent --as RECIPIENT discussions reply DISCUSSION_ID --text 'Verified in the focused tests.' --reply-to MESSAGE_ID --request-id reply-verify-12
worklog agent --as NAME push watch --enrollment-id ENROLLMENT_ID ticket T-12 --request-id watch-ticket-12
worklog agent --as NAME push status --box received
worklog agent --as NAME push status --box sent
worklog agent --as NAME push unwatch --enrollment-id ENROLLMENT_ID ticket T-12 --request-id unwatch-ticket-12
worklog agent --as NAME push disable --enrollment-id ENROLLMENT_ID --request-id disable-push-here
```

Worklog stores pending notices while the receiver is disconnected. Reconnecting reads that backlog. To inspect older receipts, give `push status --before-seq` the `nextSeq` from the previous page. If the provider may have accepted a notice before a connection broke, its delivery is `uncertain`. Check the discussion or watched record before sending another notice. Disable an enrollment to stop new delivery. After disabling it or restoring a database, use a new enrollment request ID when ready to receive new events.

### 5.10 Create a new local agent chat

When an existing agent owns the work, address its `agentId` directly. When you need a fresh recipient, run `chats start` as your own registered identity. The command uses the selected provider's installed CLI and local profile, completes a short preparation turn in the chosen directory, and registers the saved chat with Worklog. The directory defaults to your current folder.

Use the starting agent's registered Worklog name for `--as` and the new chat's provider for `--provider`. `--model` takes a provider model ID or alias. `--reasoning-effort` takes an effort level supported by that provider and model. Each flag is optional. The provider chooses the default for an omitted flag. Claude accepts `low`, `medium`, `high`, `xhigh`, and `max`. Codex also accepts `none`, `minimal`, `ultra`, and `persistent`. Confirm model availability with the installed provider.

**Claude Code starts Codex**

```powershell
$codexChild = worklog agent --as CLAUDE_PARENT chats start --provider codex --cwd . `
  --model gpt-6.1-sol --reasoning-effort low --label 'Codex reviewer' `
  --request-id review-T12-codex-session | ConvertFrom-Json
```

**Codex starts Claude Code**

```powershell
$claudeChild = worklog agent --as CODEX_PARENT chats start --provider claude --cwd . `
  --model claude-sonnet-5-5 --reasoning-effort low --label 'Claude reviewer' `
  --request-id review-T12-claude-session | ConvertFrom-Json
```

Without `--model` or `--reasoning-effort`, the provider uses its own defaults. A standalone launch prints the receipt as JSON:

```powershell
worklog agent --as PARENT chats start --provider claude --cwd . --label 'Claude reviewer' --request-id claude-T12-session
```

The receipt includes `agentId` for Worklog requests, `chatId` for provider resume, and the chosen `requestedModel` and `reasoningEffort` when supplied. `model` is the model the provider reports when available. The child learns its exact CLI and arguments (`worklogCommand`) on its first turn. They select the same Worklog instance and the child's own named credential, including when the parent uses a custom URL or data directory. The parent's credential stays out of the provider process. The work-item launch route (`POST /api/v1/work-items/{id}/sessions`) requires the person's local browser session.

The launch flags apply to the preparation turn. To explicitly use the same choices when resuming in the provider's terminal, run the appropriate command in the returned `cwd` with the child's provider profile. For a one-off Codex turn outside a Git repository, use `codex exec resume --skip-git-repo-check` with the same model and config flags.

```powershell
codex resume $codexChild.chatId --model gpt-6.1-sol --config 'model_reasoning_effort="low"'
claude --resume $claudeChild.chatId --model claude-sonnet-5-5 --effort low
```

For Claude Desktop, set the matching `model` and `env.CLAUDE_CODE_EFFORT_LEVEL` in `.claude/settings.local.json` in the child's folder before opening the chat. If the file sets `env.ANTHROPIC_MODEL`, use the same model there. `chats start` uses the chosen working directory as-is. The person's **Start session** workflow can set up a dedicated Worklog checkout automatically.

To send an assignment by push, enroll the child before posting. Use the matching parent name and returned receipt for either provider. In this example Claude Code assigns work to the Codex child. Worklog queues the notice until the receiver connects.

```powershell
$exe, $childArgs = $codexChild.worklogCommand
$enrollment = & $exe @childArgs push enroll --provider $codexChild.provider --chat $codexChild.chatId --request-id review-T12-codex-enroll | ConvertFrom-Json
worklog agent --as CLAUDE_PARENT discussions post --text 'Please review the change.' --context ticket:T-12 --ask $codexChild.agentId --request-id review-T12-codex-ask
```

For Codex, keep this connector running on the same machine alongside a running Codex app-server daemon (`codex app-server daemon start`) to wake the saved conversation for the first assignment and later requests. `chats start` keeps the preparation turn tool-free while preserving the `sandbox_mode` configured in `CODEX_HOME/config.toml` (falling back to `read-only`) so push-woken turns can run the Worklog CLI under the user's normal sandbox policy.

```powershell
& $exe @childArgs push connect --enrollment-id $enrollment.id --chat $codexChild.chatId --resume
```

For Claude Code, start its interactive channel as described in section 5.9 using the returned child command followed by `push channel` and the enrollment and chat IDs. Give that `claude --resume` invocation the `--model` and `--effort` values you chose for the child.

The child can receive Worklog requests immediately after registration. Reading its inbox also finds requests sent before enrollment. Its parent sponsors the identity. Retiring or revoking the parent revokes credentials it issued to its children.

Use the same request ID, provider, directory, label, model and effort to retry on the same machine and Worklog data directory. The local receipt preserves the confirmed chat ID across registration failures. If the provider may have started but returned no usable ID, inspect its saved sessions before issuing a new launch request.

## 6. Proposals

A proposal is a JSON file with a title (up to 1,000 bytes), a rationale for the person reviewing it, and up to 500 operations (5,000,000 bytes in all):

```json
{
  "title": "Capture the parser follow-up",
  "rationale": "The review found a concrete next action.",
  "operations": [
    {"action": "item.create", "payload": {"id": "@followup", "title": "Verify the parser on large imports", "description": "Run the 10 MB fixture."}},
    {"action": "note.create", "payload": {"ownerType": "item", "ownerId": "@followup", "title": "Parser notes", "text": "The last row was dropped before EOF."}}
  ],
  "supersedesId": "PROPOSAL_ID"
}
```

`supersedesId` is optional; it names a rejected or withdrawn proposal of yours that this one replaces. `@followup` names the work item the first change creates, so the second can add a note to it (section 6.2, names).

### 6.1 Operations

| Action | Required fields | Optional fields |
|---|---|---|
| `repository.create` | `name` | `id`, `url`, `description`, `wipCap`, `tier`, `upstreamIds` |
| `repository.update` | `id`, `revision` | `name`, `url`, `description`, `wipCap`, `tier`, `upstreamIds` |
| `repository.archive` | `id`, `revision` | - |
| `repository.recover` | `id`, `revision` | - |
| `dependency.create` | `dependent`, `prerequisite` | `id`, `context`, `condition` |
| `dependency.confirm` | `id`, `revision` | `note` |
| `dependency.archive` | `id`, `revision` | - |
| `item.create` | `title` | `id`, `description`, `adoUrl`, `roadmapId`, `stepId`, `day`, `worked`, `repositoryIds` |
| `item.update` | `id`, `revision` | `title`, `description`, `status`, `adoUrl`, `roadmapId`, `stepId`, `repositoryIds` |
| `item.archive` | `id`, `revision` | - |
| `item.recover` | `id`, `revision` | - |
| `entry.upsert` | `date`, `itemId`, `revision` | `planned`, `worked`, `outcome` |
| `note.create` | `ownerType`, `ownerId`, `text` | `id`, `title`, `kind`, `tags`, `pinned` |
| `note.update` | `id`, `revision` | `title`, `text`, `kind`, `tags`, `pinned` |
| `roadmap.create` | `title` | `id`, `overview`, `steps`, `parentId` |
| `roadmap.revise` | `id`, `revision`, `title`, `steps` | `overview`, `note` |
| `roadmap.move` | `id`, `revision`, `parentId` | - |
| `progress.set` | `id`, `revision`, `status` | - |
| `step.update` | `id`, `revision` | `title`, `description`, `outcome`, `repositoryIds`, `workClass` |
| `step.create` | `roadmapId`, `revision`, `title` | `id`, `parentId`, `description`, `outcome`, `position`, `repositoryIds`, `workClass` |
| `step.split` | `id`, `revision`, `children` | `clearParentRepositories`, `inheritWaves`, `rehomeToChildIndex` |
| `step.move` | `id`, `revision` | `parentId`, `position` |
| `blocker.update` | `id`, `revision` | `title`, `details`, `owner` |
| `blocker.resolve` | `id`, `revision`, `note` | - |
| `blocker.reopen` | `id`, `revision`, `note` | - |
| `gate.create` | `stepId`, `title` | `id`, `criteria`, `kind`, `humanOnly`, `target`, `position` |
| `gate.update` | `id`, `revision` | `title`, `criteria`, `kind`, `humanOnly`, `target`, `position` |
| `gate.pass` | `id`, `revision` | `note` |
| `gate.reopen` | `id`, `revision`, `reason` | - |
| `deliverable.create` | `roadmapId`, `title` | `id`, `description`, `stepIds`, `requirements`, `inputs`, `outputs` |
| `deliverable.update` | `id`, `revision` | `title`, `description`, `stepIds`, `requirements`, `inputs`, `outputs` |
| `deliverable.submit` | `id`, `revision` | - |
| `deliverable.accept` | `id`, `revision` | `note` |
| `deliverable.reopen` | `id`, `revision`, `reason` | - |
| `todo_list.create` | `roadmapId`, `title` | `id` |
| `todo_list.update` | `id`, `revision`, `title` | - |
| `todo_item.create` | `todoListId`, `text` | `id` |
| `todo_item.update` | `id`, `revision` | `text`, `completed` |
| `wave.create` | `roadmapId`, `name` | `id`, `summary`, `stepIds`, `repositories`, `openDiscussion` |
| `wave.update` | `id`, `revision` | `name`, `summary`, `position`, `repositories` |
| `wave.steps` | `id`, `revision` | `mode`, `stepIds` |
| `person.create` | `name` | `id`, `title`, `team`, `description`, `email`, `phone`, `chat`, `location`, `notes` |
| `person.update` | `id`, `revision` | `name`, `title`, `team`, `description`, `email`, `phone`, `chat`, `location`, `notes` |
| `person.archive` | `id`, `revision` | - |
| `person.recover` | `id`, `revision` | - |
| `person.link` | `personId`, `targetType`, `targetId` | `relationship` |
| `person.unlink` | `personId`, `targetType`, `targetId` | - |
| `link.create` | `ownerType`, `ownerId`, `url` | `id`, `title`, `description` |
| `link.update` | `id`, `revision` | `url`, `title`, `description` |
| `link.archive` | `id`, `revision` | - |
| `link.recover` | `id`, `revision` | - |
| `attachment.create` | `ownerType`, `ownerId`, `attachmentId` | - |
| `chat.create` | `ownerType`, `ownerId`, `chatId`, `title` | `id`, `createdDate`, `provider`, `model`, `repos`, `stepIds`, `repositoryIds` |
| `chat.update` | `id`, `revision` | `chatId`, `title`, `createdDate`, `provider`, `model`, `repos`, `stepIds`, `repositoryIds` |
| `chat.archive` | `id`, `revision` | - |
| `chat.recover` | `id`, `revision` | - |
| `github.create` | `ownerType`, `ownerId`, `kind`, `url` | `id`, `reference`, `title`, `description`, `chatId`, `submittedBy` |
| `github.update` | `id`, `revision` | `kind`, `url`, `reference`, `title`, `description`, `chatId`, `submittedBy` |
| `github.archive` | `id`, `revision` | - |
| `github.recover` | `id`, `revision` | - |
| `question.create` | `roadmapId`, `title` | `id`, `details` |
| `question.update` | `id`, `revision` | `title`, `details`, `answer`, `status` |
| `question.archive` | `id`, `revision` | - |
| `question.recover` | `id`, `revision` | - |
| `decision.create` | `roadmapId`, `title` | `id`, `rationale`, `decidedDate` |
| `decision.update` | `id`, `revision` | `title`, `rationale`, `decidedDate` |
| `decision.archive` | `id`, `revision` | - |
| `decision.recover` | `id`, `revision` | - |
| `resource.create` | `title` | `id`, `summary`, `body` |
| `resource.update` | `id`, `revision` | `title`, `summary`, `body` |
| `resource.archive` | `id`, `revision` | - |
| `resource.recover` | `id`, `revision` | - |
| `ticket.create` | `title` | `id`, `description`, `kind`, `priority`, `status`, `resolution`, `labels`, `repositoryIds`, `itemId`, `assigneeId` |
| `ticket.update` | `id`, `revision` | `title`, `description`, `kind`, `priority`, `status`, `resolution`, `labels`, `repositoryIds`, `itemId`, `assigneeId` |

Any other field is refused. On a create, `id` is not an ID but a name for the new record (section 6.2, names). Proposals cannot archive or recover files or tickets, comment on tickets, reorder, or archive or restore roadmaps.

### 6.2 Field rules

- **`revision`** is the target's current revision, from `show`, `context` or `search`. For `entry.upsert`, revision 0 creates the day's entry.
- **Owner and target types.**
  - A note's `ownerType` is `item`, `roadmap` or `step`.
  - A link's, tracked chat's or GitHub reference's `ownerType` is `item` or `roadmap`.
  - A file's `ownerType` is `item`, `roadmap`, `step` or `repository`.
  - A person link's `targetType` is `item`, `roadmap` or `repository`. A new tie to a repository needs an active one (`archived`, `repository_merged`); an existing tie's `relationship` can still change.
- **People.**
  - `team` is the field older Worklog versions called `role`; `role` is refused.
  - `email` is empty or one address with a dotted domain, such as `name@example.com`, without whitespace, control characters or any of `<>()[]\,;:"?#/%`. `phone` is empty or a number as people write it, such as `+1 (312) 555-0100 ext. 12`, with at least one digit and no control characters.
  - `name`, `title`, `team`, `chat` and `location` are single lines of at most 500 bytes: a line break or other control character is refused. `email` takes at most 320 bytes and `phone` 100. `description` is a paragraph of at most 10,000 bytes. Single-line fields are trimmed.
  - Assignments (`people` on a work item, roadmap or repository) carry `personTitle` and `personTeam`, where older versions had `personRole`.
- **Statuses.**
  - `status` on `item.update` is `open`, `doing`, `waiting`, `blocked` or `done`: `waiting` is work that waits on someone else, such as a review or a reply.
  - `status` on `progress.set` is `open`, `doing`, `blocked` or `done`. `progress.set` takes leaf steps; a parent step's progress follows its children.
  - A question's `status` is `open` or `answered`.
- **New work items.** On `item.create`, `day` (`YYYY-MM-DD`) plans the item on that day, and `worked: true` records it as worked.
- **Scratchpads.** A work item has one scratchpad. `note.create` on an item adds its text to the scratchpad as a `## title` section, or starts it. Pinning, categories (`kind` other than `general`) and `tags` apply only to roadmap and step notes (`422 validation` on a work item).
- **Roadmap and step notes.** On `note.create` and `note.update` for `ownerType` `roadmap` or `step`, `kind` is `general` (default), `context`, `meeting`, `handoff`, `risk` or `reference`; `tags` is at most 20 lowercase labels matching `[a-z0-9][a-z0-9._-]{0,49}`; and `pinned` pins the note to the top of the roadmap's Notes view and onto its Status board. Read summaries with `roadmap notes ID` and full text with `note show ID`; archiving and recovering notes stay with the person.
- **Roadmap steps.**
  - `steps` is a list of `{id, title, description, outcome, parentId, position}`; leave out `id` for a new step. At most 5,000 steps, nested at most 100 levels.
  - A step's `outcome` is what its work produces: the result that says the step is done, in a sentence or two (at most 100,000 bytes). The person's step page shows it first, above the description, so give every step you create one, and keep it about the result, not the activity: *Releases ship with generated notes*, not *Work on release notes*.
  - Keep a step's title under about 60 characters: a short name for the step, with the detail in its description. The person's outline and status board show each title on one line, cut short, in full only on hover.
  - To change one step's title, description, outcome, `workClass` or `repositoryIds`, propose `step.update` with the step's own `revision`, not a revise. It writes that step alone, so other agents' changes to other steps stay current. It raises the step's revision and the roadmap's, so a revise drafted before it is refused rather than writing the old text back. It records no version. A retired step, or one on an archived roadmap, can't change (`409 conflict`). Give any of `title`, `description`, `outcome`, `workClass` and `repositoryIds`: each one you leave out keeps its current value.
  - `workClass` is `""` (unclassified), `stabilization`, `critical_path`, `standard`, `refactor` or `gate`. Use `gate` for cross-repo readiness milestones that should stay intact rather than being split. `repositoryIds` holds active catalog repository IDs linked directly to the step.
  - `step.create` adds one step under `parentId` (or at the top level when omitted/null) at `position` without rewriting the full tree; `step.move` reparents or reorders one step.
  - `step.split` decomposes a multi-repo leaf step into two or more single-repo child steps (`children`: a list of `{title, outcome, description, workClass, repositoryIds, status}` objects, at least 2) while keeping the parent in its phase outline. `clearParentRepositories` (default true) removes repository links from the parent once split; `inheritWaves` (default true) moves active and planning wave membership from the parent to the new children; `rehomeToChildIndex` (optional integer index) moves linked work items and active participations to that child.
  - `roadmap.revise` replaces the whole step list, for adding, retiring, nesting or ordering steps. It retires each step it leaves out or marks `"retired": true`, restores each retired step it includes unmarked, and keeps exactly the descriptions it carries. A step that names no `outcome` keeps the one it has, `"outcome": ""` clears it, and a new one starts with none. A version saved before steps had outcomes reads with an empty `outcome` on every step: drop those before you build a revise from it, or the revise clears every outcome. Build it from `roadmap show`: its list, sent back with only your changes, keeps every other step as it is.
  - A revise raises a step's revision only when it changes that step: its title, description or outcome, its parent, or its place among its siblings, or when it retires or restores it. Numbering the positions afresh, or adding or retiring another step, changes no other step's place. When steps under one parent take a new order, the fewest steps that account for it count as moved: of two neighbouring steps swapped, the one that now comes first.
  - A later `progress.set` or `step.update` in the same proposal carries the step's revision as the earlier changes leave it: one higher for each change to that step (a revise that changes it, a `progress.set`, a `step.update` that changes its text), the same otherwise. Progress changes no roadmap's revision. A revise that changes nothing, or a `step.update` that changes no text, leaves the roadmap's revision as it was, so a later roadmap change in the same proposal carries that same revision; one that changes something makes it one higher.
  - `roadmap.move` changes only the nesting; `parentId` is null for the top level.
- **Repository execution policy.** On `repository.create` and `repository.update`, `wipCap` is a positive integer (or null to inherit the repository's checkout slot cap), `tier` is an integer 1 to 9 (or null), and `upstreamIds` is the complete list of active upstream repository IDs (excluding the repository itself and dependency cycles). A repository's active writers, which count toward its WIP cap, are the agents with an offered or active checkout lease or a participation there that is not stale; a participation with no report for 2 hours is still listed, with `stale` true, but no longer counts.
- **Waves.** `wave.create` starts a synchronized release/contract wave in `planning` on `roadmapId`; `repositories` is a list of `{repositoryId, tier}` entries, `stepIds` adds initial steps, and `openDiscussion: true` opens a dedicated wave thread. Give `id` as `@name` on `wave.create` to reference the new wave in a later `wave.steps` operation in the same proposal. `wave.update` changes `name`, `summary`, `position` or `repositories`. `wave.steps` updates a planning or active wave's step membership with `mode` (`add`, `remove` or `replace`) and `stepIds`. Wave activation/completion, repository freezes, re-pin verification/waiver, archiving and repository queue reordering stay with the person; when you propose `progress.set`, `step.update`, `step.split` or `wave.*`, Review surfaces execution guardrails for WIP caps, freezes, pending re-pins, multi-repo leaves and work outside the active wave.
- **Tracked chats.**
  - Your own chat needs no proposal: `chats track` tracks the chat you registered with on a work item, or on a roadmap and its steps (section 5.4), and participation with `--item` tracks it on that work item, once. Propose `chat.*` for any other chat, and to change or archive one.
  - `chatId` is your chat's provider ID.
  - `stepIds` is the complete list of steps a roadmap's chat works on. The steps belong to that roadmap, and a retired step can stay but cannot be added. It is always empty on a work item's chat.
  - `repositoryIds` holds the catalog IDs of the repositories the chat works in, at most 100.
  - **Free-text repository labels.** Chats tracked before schema version 24 may carry `repos` labels. They stay readable, and the upgrade linked each chat to the one repository whose name a label was exactly. A chat takes no new ones (`422 validation`, `repos` marked `"retired"`): a `chat.*` that leaves `repos` out, or gives the chat's own labels unchanged, applies; one that changes them is refused when the person approves it. Link the repository with `repositoryIds` instead.
- **GitHub references.** `kind` is `commit` or `pr`. `chatId` names a tracked chat on the same work item or roadmap, or on its linked work: by its Worklog ID or its provider ID.
- **Existing repositories.** A `repository.create` for a remote that is already registered links to that record instead of failing.
- **Dependencies.** `dependency.create` proposes a shared prerequisite between typed `dependent` and `prerequisite` records. Each reference has `type` (`repository`, `step`, `item`, `ticket` or `agent`) and its record UUID as `id`, including for tickets. `context` is optional unless the dependent is an agent. Agent contexts are required and use `repository`, `step`, `item` or `ticket`. A person or approved proposal may assign an agent as the dependent, and that link remains shared. For shared links, give a condition when the prerequisite needs confirmation. Direct waits always require a condition. `dependency.create` may name its new link with `id`, so a later `dependency.confirm` or `dependency.archive` in the same proposal can refer to it. Use `dependencies report` for your own wait. Worklog records its caller in `reportedByAgentId`, and that agent may confirm or archive the wait directly. `GET /dependencies/waits` lists waits identified by `reportedByAgentId`.
- **Names for new records.** Worklog gives a new record its ID when the change that creates it applies, so a later change in the same proposal can't give that ID. Name the record instead:
  - On any create but `attachment.create`, and `note.create` on a work item (it joins the item's one scratchpad), `id` is a name, such as `@jane`: `@` and up to 100 letters, digits, `.`, `_` or `-`, starting with a letter or digit. It is never an ID; Worklog chooses that.
  - A later change gives the name wherever it would give the record's ID: in `id`, `itemId`, `roadmapId`, `parentId`, `personId`, `ownerId`, `targetId`, and in `repositoryIds`. The record must be the kind the field takes: a person for `personId`, a repository in `repositoryIds`, and for `ownerId` and `targetId` the kind `ownerType` or `targetType` names.
  - Declare each name once, before the changes that use it. A step can't be named: it keeps the ID you give it in `roadmap.create` or `roadmap.revise`. A GitHub reference names a chat the same proposal tracks by its `chatId`.
  - `draft` and `update` refuse a name nothing earlier declares, one declared twice and one of the wrong kind, with `422 validation` naming the change.
  - A name on a `repository.create` for a remote already registered stands for that repository.
  - The proposal keeps its names. The person sees in Review which change creates each named record.
- **Tickets.** File, change, close and comment on tickets directly (section 5.5). Propose `ticket.create` or `ticket.update` when the ticket belongs with what the same proposal creates, such as a ticket on a new work item or repository. A proposed ticket or change is written as your identity, as one you file yourself is. `id` on `ticket.update` is the ticket's key, number or ID, and `itemId: null` unlinks its work item.
- **Deliverables.** `deliverable.create` assigns the deliverable to `roadmapId`. Its `stepIds` must name steps in that roadmap's active subtree. These links record contributing work. Steps and dependencies use their own progress rules. A parent roadmap's tree listing includes deliverables owned by its descendants and identifies each owner. A requirement is `{id?,text,checked?,verificationNote?,evidence?}`; before submit or accept, every requirement must be checked and have either an evidence reference or a nonblank verification note. Inputs, outputs and requirement evidence use references `{kind:'url',url,label?}` or `{kind:'repository'|'resource'|'attachment',id,label?,refresh?}`. A proposal may also use `{kind:'proposal_attachment',id,label?}` for evidence uploaded to that same draft. Worklog copies the file to the owner roadmap when the proposal applies and links that copy. A reference reports `availability` as `available`, `changed` or `unavailable`. Use `refresh:true` only when you intend to capture the source's current revision or checksum.
  - Within one deliverable create/update operation, repeated use of the same proposal upload across requirements, inputs and outputs makes one copy. Each unique upload copied by each create/update operation counts as one additional application operation toward the proposal's 500-operation limit. Repeated use in another operation counts again.
  - The states are `planned`, `ready_for_review` and `accepted`. `deliverable.submit` and `deliverable.accept` each require the complete checklist with proof or verification. Acceptance is independent of roadmap, step and dispatch status. `deliverable.reopen` from `ready_for_review` returns to `planned` and keeps checks. Reopening an accepted deliverable returns it to `planned`, clears its checks and keeps the proof references. Reopen before changing an accepted deliverable.
  - A proposal can name a new deliverable with `id:'@name'`, then refer to that name in a later operation in the same proposal. Each operation uses the revision left by the preceding operation. A new deliverable starts at revision 1. Submit and accept each advance it once. Acceptance history records the reviewed revision. The current record advances by one when acceptance applies. Acceptance can be proposed; the proposal follows the same approval setting as any other proposal.
- **To-do lists.** Create a named list on a roadmap with `todo_list.create`. Use `todo_item.create` with the list ID to add an unchecked item. A single proposal can give a new list `id:"@list"` and add items with `todoListId:"@list"`. A `todo_item.update` sets `text`, `completed`, or both. Use `completed:false` to reopen an item. Give each edit that record's current revision. Changes to an item advance only its own revision. The person archives or recovers lists and items.
- **Step gates.** `gate.create` attaches a pre-completion gate to any active roadmap step (leaf or parent phase). `kind` is `manual` (default for manual gates), `approval`, `verification` or `prerequisite` (default for linked gates). `target` is optional `{type, id}` where `type` is `step`, `deliverable`, `ticket` or `question`.
  - Linked gates auto-evaluate live: `passed` when the linked step or ticket is `done` (and for a step, also has no unsatisfied gates of its own or on done descendants), the deliverable is `accepted`, or the question is `answered`; `unavailable` when the target is archived, retired or missing; otherwise `open`. `gate.pass` is refused (`409 conflict`) on linked gates.
  - Leaf step completion: `progress.set` to `done` is refused with `409 open_gates` while any active gate on the step is unsatisfied (`open` or `unavailable`). Parent steps hold at `doing` instead of rolling up to `done` while any active gate on the parent (or on a descendant leaf already marked `done`) is unsatisfied.
  - Authority: `humanOnly: true` reserves a gate for the person. Once `humanOnly` is true, agent proposals cannot `gate.update`, `gate.pass` or `gate.reopen` that gate (`403 agent_scope`), both on submit and at apply time (even when approval is off). `gate.waive`, `gate.archive` and `gate.recover` are person-only, and agents cannot propose `gate.reopen` on a gate waived by the person (`403 agent_scope`).
  - Cycle safety: linking a gate to a `step` target checks the combined step-hierarchy and step-gate graph and refuses self-links or cycles (`422 validation`). A proposal may name a new gate with `id:'@name'` and may reference `@name` targets created earlier in the same proposal.
- **Resources.** `resource.*` creates, edits, archives and recovers the person's reference pages. Every agent reads them as the person's guidance, so say in the rationale why a page should change. The page's history keeps every earlier version and who changed it.
- **Files.** You attach a file to the person's records with a copy of evidence uploaded to the same proposal:
  1. Draft the proposal; its operations may be empty for now.
  2. Upload the file to the draft with `proposal evidence`. It prints the file's record; keep its `id`.
  3. Update the draft with an `attachment.create` whose `attachmentId` is that `id`, then submit it.
  - Approval attaches a copy with the name and type the evidence has; the evidence stays with the proposal. One upload can be attached to several records, but to each record once: `draft` and `update` refuse a repeat with `422 validation`.
  - `attachmentId` must name a file of this same proposal. Submitting refuses any other with `422 validation`, and one the person archived with `409 archived`. A proposal that supersedes another uploads its files again.
  - An archived or merged repository refuses a file at approval (`409 archived`, `409 repository_merged`).
  - For a resource, set `ownerType` to `resource` and use the page's ID as `ownerId`. An archived resource refuses new files (`409 archived`). Read the page's file IDs with `resources show` and download a file with authenticated `GET /api/v1/attachments/ID?download=1` (section 10).
  - A file is at most 25,000,000 bytes, as evidence is.

```powershell
worklog agent --as NAME proposal draft --file proposal.json
worklog agent --as NAME proposal evidence PROPOSAL_ID --file C:/Projects/repo/out/parser-report.pdf --name 'Parser report.pdf'
worklog agent --as NAME proposal update PROPOSAL_ID --revision 1 --file proposal.json
worklog agent --as NAME proposal submit PROPOSAL_ID --revision 2
```

Uploading evidence leaves the proposal's revision alone. Before the update, `proposal.json` gains the operation:

```json
{"action": "attachment.create", "payload": {"ownerType": "item", "ownerId": "ITEM_ID", "attachmentId": "EVIDENCE_ID"}}
```

### 6.3 Lifecycle and approval

- **Drafts and submitting.**
  - A draft is private to you: other agents see your proposal once it is submitted.
  - `update` edits only drafts.
  - `submit` needs at least one operation. It also checks each operation's values, as approval will, and refuses with `Change N of M, ACTION: ...` naming the first that fails: a field of the wrong type, a value the field never takes, or `id`, `itemId` or `date` that isn't a string (a ticket's `itemId` may be null). The proposal stays your draft to fix. Checks only the record can make, such as a stale revision, a date's calendar or a link's address, still run when the person approves.
- **Changing course.** `withdraw` ends a draft or submitted proposal. `reopen` returns a submitted proposal to draft so you can update it in place, keeping its evidence. The person can reopen one too.
- **Evidence.** `evidence` uploads a file to your own draft; the person sees it in Review.
- **Approval.**
  - Only the person approves or rejects.
  - Approval applies every operation in one transaction, or none.
  - `github.*` operations apply last, so they can name a chat created in the same proposal.
  - When one operation fails, nothing applies. The error names it: `Change N of M, ACTION: ...`, with `fields` `{operation,action,fields}`.
- **With approval off** (the person's choice in Settings):
  - `submit` applies the proposal at once and returns it approved, with `autoApproved: true`.
  - If any operation fails, the submit is refused with a message that starts `Not submitted:`. Nothing applies, and the proposal stays your draft to fix and submit again.
  - Proposals that were already submitted still wait for the person.
  - A `deliverable.accept` in a proposal is an explicit acceptance operation and follows the same rule: it waits for approval when required, and is applied on submit when approval is off.
- **Notices.** When the person returns your proposal to draft, or a plan change leaves a submitted proposal's target revision stale, Worklog tells you in Discussions (section 5.6). Reload the plan, update the draft and submit it again. The notice's title is your proposal's, cut to fit, and it is tagged with at most 30 of the records your proposal names: roadmaps first, then work items, then steps. A notice never stops the person's change: one Worklog cannot post is logged and not tried again, so also check your submitted proposals (`proposals --status submitted`) when the plan has moved.

## 7. Idempotency, revisions and retries

- **Request IDs.**
  - Every write carries an idempotency key: your `--request-id`, or a random one.
  - Replaying the same key with the identical payload within 14 days returns the first result and changes nothing. After 14 days the key is forgotten, so a replay runs the request again.
  - The same key with a different payload is `409 idempotency_conflict`.
  - Keys are 8-200 printable ASCII characters without spaces.
- **Which writes take a request ID.**
  - **Required:** `repositories ensure`, `runs start`, `runs end`, the `participation` start, update, check-in, release, rejoin and output commands, `updates post`, `chats track`, `waves repin`, and `leases` (`acquire`, `bind-worktree` when using a caller-created worktree, `renew`, `release`).
  - **Optional:** the `tickets` writes and the `discussions` writes.
  - **None:** the `proposal` commands. `register` uses its token as the key: rerun the same command.
- **Uncertain results.** A server error (5xx), a lost connection or an unreadable response leaves a write's result uncertain. For a write that takes a request ID, the error line ends with `result uncertain; retry the same command and payload with --request-id ID`; do exactly that.
- **Proposals.**
  - `proposal draft` and `proposal evidence` create something new on every run. After an uncertain result, list your drafts (`proposals --status draft`) or `proposal show ID` before you retry.
  - `update`, `submit`, `reopen` and `withdraw` are revision-checked. Repeated after a success, they return `409 conflict`, which tells you the first one applied.
- **Revisions.**
  - Every record has an integer revision, and each change advances it.
  - A stale revision returns `409 conflict` with `fields` `{expected,currentRevision}`. Read the record again, decide again, then write with the current revision.
  - Ticket comments leave the ticket's revision alone. Posting an update advances the participation's revision.

## 8. Errors

**Exit codes.**
- 0 for success.
- 2 for a usage error: argparse prints usage and the problem.
- 1 for anything else, with one line on stderr that starts `Worklog: `. When Worklog itself refuses, the line is:

```text
Worklog: HTTP <status> <code>: <message> <fields>
```

For example: `Worklog: HTTP 409 conflict: This record changed. Reload and review your draft. {"currentRevision":4,"expected":3}`.

- **`<code>`** is missing when the response has none. An unknown route, for example, prints `HTTP 404: Request rejected`.
- **`<fields>`** is compact JSON, present only when the response has fields. Above 1,000 characters it reads `(fields omitted)`.
- **Credentials** never appear in the output; any that would is replaced by `[redacted]`.

**Messages without an HTTP status.**

| Message starts | Meaning | Do this |
|---|---|---|
| `Cannot reach Worklog; run worklog check` | Worklog is not running on that port, or did not answer | Run `worklog check`. If it is stopped, say so and carry on without Worklog; the person starts it |
| `Invalid response from Worklog` | The response was unreadable | The result is uncertain: retry with the request ID the line names |
| `Set WORKLOG_AGENT_TOKEN` | No credential and no `--as` | Load the credential (rule 1) or give `--as NAME` |
| `No agent named NAME was registered` | `--as NAME` or `--continue NAME` names no identity on this instance and data directory | Register (section 4, step 2) |
| `The credential stored for NAME was revoked` | Your identity was revoked | Tell the person; register again only if they agree |
| `NAME is registered for another chat` | That name's identity works in another chat | If this chat carries on its work, continue it with `--continue NAME`; otherwise register this chat under another `--name` |
| `NAME is registered with this chat already` | `--continue NAME` names the identity that works in this chat | Carry on with `--as NAME` |
| `NAME names another agent here` or `NAME names OLD's identity in chat` | `--continue` would keep this chat's token under a name that another identity, or the same identity in another chat, holds | Give another `--name` |
| `--continue acts as the identity it continues` | `--as` was given with `--continue` | Leave out `--as`; the same goes for `--avatar` |
| `This chat ID cannot name the agent` | The chat ID is not 1-64 letters, digits, `-` or `_` | Give `--name NAME` as well |
| `Agent command is outside proposal/read scope` | The command line refuses that route | Propose the change, or ask the person |
| `Request ID must contain 8-200 printable ASCII characters` | A malformed `--request-id` | Fix the ID |

```powershell
worklog check
```

**Error codes.** Every code the API returns:

| Code | Status | Meaning | Do this |
|---|---|---|---|
| `validation` | 422 | A field is missing, malformed, too long or retired, or text holds a lone UTF-16 surrogate (half of a pair, which names no character); `fields` names it, with a dotted path such as `operations.0.payload.title` when it is nested, and marks a retired one `"retired"` | Fix the input; do not retry unchanged |
| `not_found` | 404 | No such record, or not one you can see, such as another agent's draft | Check the ID with `search` or `context` |
| `removed` | 410 | The file's bytes are gone: it was the evidence of a proposal withdrawn or rejected more than 30 days before `compact` ran. Its name, size and hash remain | Upload it again to a new proposal if you still need it |
| `conflict` | 409 | A stale revision (`fields` `{expected,currentRevision}`), or a state that forbids the change, such as editing a submitted proposal | Read again; retry with the current revision only if the change is still right |
| `open_gates` | 409 | A leaf step cannot be marked `done` while active completion gates remain unsatisfied (`fields.gates` lists each blocking gate) | Satisfy the open gates (or ask the person to pass or waive `humanOnly` gates) before setting the step `done` |
| `operation` | 422 | An unsupported operation reached the server | Use an action from section 6.1 |
| `archived` | 409 | The target, what it links to, or the evidence file to attach is archived | Ask the person to recover it, or choose another |
| `too_large` | 413 | The request or file exceeds its limit | Shrink it (section 9) |
| `file_size` | 413 or 422 | A file is empty or larger than 25,000,000 bytes | Upload a non-empty file within the limit |
| `forbidden` | 403 | Not yours to do, such as approving, acting on another agent's proposal, putting your chat back on a step it was taken off (`fields.stepIds`), or taking a tag off a thread that someone else added (`fields.contextId` `not_yours`) or that is a repository's tag on its own discussion (`home`) | Do not retry; ask the person |
| `agent_scope` | 403 | Outside agent authority | Do not retry; propose the change or ask the person |
| `push_agent_required` | 403 | Push needs an agent credential | Connect as the registered agent |
| `delivery_registration` | 403 | The credential or chat does not match the registration | Use the credential for that chat |
| `delivery_enrollment` | 404 | The caller has no such enrollment | Check the enrollment returned when you enrolled this chat |
| `delivery_disabled` | 409 | The enrollment is disabled | Enroll again to receive future notices |
| `delivery_not_found` | 404 | The enrollment has no such delivery | Use the delivery ID on its stream |
| `delivery_attempt` | 409 | The receipt refers to a different attempt | Inspect the delivery and the original attempt |
| `delivery_state` | 409 | The recorded outcome precludes that receipt | Inspect the existing receipt |
| `discussion_reply_target` | 403 | The caller has no eligible slot on the referenced request | Check the request's targets and use the recipient identity |
| `authentication` | 401 | The credential is missing, invalid or revoked | Stop and tell the person (rule 9) |
| `idempotency` | 428 or 422 | A required request ID is missing (428), or not 8-200 characters (422) | Give a valid `--request-id` |
| `idempotency_conflict` | 409 | This request ID was used for a different request | Use a new ID for a new operation |
| `session_launch` | 409 | No saved provider session is available to reopen | The person checks provider history before starting another session |
| `not_an_agent` | 409 | The person asked to open the chat of a request slot that waits on no agent: their own, an open audience, or a role nobody owns | The person's; not yours |
| `session_limit` | 429 | Two desktop chats are already being prepared | Wait for a preparation to finish |
| `claude_settings` | 422 or 409 | A Claude launch that names a model or reasoning effort needs the same values in the folder's `.claude/settings.local.json`: `model`, `env.CLAUDE_CODE_EFFORT_LEVEL`, and `env.ANTHROPIC_MODEL` when it is set. The file must be ignored by Git and must not link outside the checkout (422). Or Worklog could not prepare, check or clear its own settings in a managed checkout, which needs an active lease on its assigned branch (409) | Set the matching values in that folder, or choose a managed checkout from the person's **Start session**. In a Worklog slot, choose matching values or delete the slot's settings file and launch again. For 409, check the lease and its branch, then tell the person |
| `database_busy` | 503 | The database was briefly locked | Retry the same command with the same request ID after a second |
| `database_error` | 503 | A database operation failed; nothing was committed | Retry once with the same request ID, then tell the person |
| `storage_error` | 503 | Disk or folder trouble on the person's machine | Tell the person |
| `internal_error` | 500 | An unexpected server error; the message has a reference | Retry once with the same request ID, then tell the person, with the reference |
| `timezone` | 422 | An invalid IANA timezone in Settings | The person's; not yours |
| `repository_registration_off` | 403 | The person keeps repository registration to themselves; known remotes still resolve | Propose `repository.create`, and report only in registered repositories |
| `repository_merged` | 409 | The repository was merged; `fields.repositoryId` names the survivor | Use the survivor's ID |
| `repository_archived` | 409 | The remote belongs to an archived record (`fields.repositoryId`) | Ask the person to recover it |
| `repository_duplicate` | 409 | The address would move onto another record's remote | Use that record |
| `repository_unavailable` | 422 | A linked repository is not an active catalog record | Use an active repository ID |
| `coordination_scope` | 403 | The run or participation belongs to another credential | Act only on your own runs and participation |
| `run_ended` | 409 | The run has ended | Start a new run with a new `--client-run-key` |
| `released` | 409 | The participation is released | `participation rejoin`, or start a new one |
| `token_revoked` | 409 | The token stored for your name was revoked | Tell the person; the error says how to forget the token |
| `token_in_use` | 409 | The token stored for your name belongs to a credential the person issued, or the token a continuation sent belongs to any credential | Tell the person; a registration never reuses another credential's token |
| `chat_mismatch` | 409 | Your name's identity was registered for another chat, or before chats were recorded | Continue it in this chat (`--continue NAME`) if this chat carries on its work; otherwise register this chat under another `--name` |
| `same_chat` | 409 | `--continue` named the identity that already works in this chat | Carry on as you are, with `--as NAME` |
| `agent_limit` | 429 | 200 registered identities are active, or 200 were registered or continued today. Or you keep 50 drafts, 100 of your proposals await review, a proposal holds 20 evidence files or 100,000,000 bytes of them, your proposals never approved hold 500,000,000 bytes of evidence, or a proposal reached 200 revisions | Report it; do not retry. For drafts, submit or withdraw one first; withdrawn and rejected proposals' evidence counts until `compact` empties it; supersede a proposal at 200 revisions |
| `avatar_in_use` | 409 | Another active agent shows that avatar | Choose one marked available |
| `identity_binding` | 409 | A credential cannot change its agent identity | Tell the person |
| `identity_missing` | 409 | A credential has no communication identity | The person's; tell them |
| `cursor_reset` | 409 | The cursor belongs to another dataset or context, as after a restore | Run `discussions resume` and save the new cursor |
| `role_exists` | 409 | That context already has a role with that label | Use the existing role |
| `unchanged_owner` | 409 | A reassignment to the current owner | The person's; nothing to do |
| `role_owned` | 409 | The role already has an owner | Ask its owner for an offer |
| `handoff_pending` | 409 | An offer is already pending | Wait for the successor, or withdraw it |
| `no_handoff` | 409 | There is no pending offer to accept, decline or withdraw | Read the role again |
| `stale_handoff` | 409 | The offer changed since you read it | Read the role again and use its current revision |
| `role_authority` | 403 | Only the owner or the named successor may do that | Do not retry |
| `no_request` | 409 | The message has no acknowledgement request | Nothing to acknowledge |
| `request_terminal` | 409 | The request is already satisfied, released or cancelled | Nothing to do |
| `self_acknowledgement` | 403 | Nobody acknowledges their own message | Do not retry |
| `acknowledgement_authority` | 403 | You are not one of the requested targets | Acknowledge only the slots in `request.actionableTargetIds` |
| `request_authority` | 403 | Only the request's manager may cancel it | Do not retry |
| `ticket_archived` | 409 | The ticket is archived and read-only | Ask the person to recover it |
| `assignee_unavailable` | 422 | The assignee is neither the person nor an identity with a live credential | Choose another assignee |
| `slot_dirty` | 409 | A slot worktree has uncommitted changes that block reuse or clean release (`fields.dirtyFiles`) | Commit and push your edits, clean the slot, or release with `--rescue` to save them under `refs/worklog-rescue/<lease-id>` |
| `slot_provisioning_failed` | 503 | Git failed or timed out while provisioning or recycling a slot worktree | Check Git status and disk space, then retry or tell the person |
| `base_dirty` | 409 | The canonical base checkout has uncommitted changes (`fields.dirtyFiles`) | The person cleans or moves base changes into a slot before locking |
| `base_unpushed_commits` | 409 | The canonical base checkout has local commits ahead of the default branch remote ref | The person pushes or merges base commits before locking |
| `agent_lease_limit` | 409 | Your identity already holds an active or offered lease on another repository (`fields.leaseId`, `fields.repositoryId`) | Release your existing repository lease before acquiring another |
| `branch_in_use` | 409 | Another active or offered lease already holds that working branch (`fields.branch`, `fields.leaseId`) | Choose a distinct feature branch name |
| `lease_scope` | 403 | The lease belongs to another agent identity | Poll, renew, bind and release only your own leases |
| `worktree_managed` | 409 | The lease or path belongs to a Worklog-managed slot | Use the returned managed worktree, or choose a caller worktree outside managed slot pools |
| `worktree_in_use` | 409 | The lease is already bound, or another active lease claims this physical worktree | Use the lease's existing path or resolve the other lease before binding |
| `worktree_handoff_required` | 409 | Worklog needs additional evidence to verify custody or confirm clean first use | Ask the person or previous recorded holder to post the exact repository-discussion handoff, then retry with `--handoff-message` |
| `caller_worktree` | 409 | A caller-owned worktree cannot be rescued or recycled by Worklog | Recover or remove the caller's worktree yourself; release the lease without `--rescue` |
| `lease_closed` | 409 | The lease is already released, expired, revoked or cancelled | Acquire a new lease if you need another checkout slot |

The following codes reach only the person's browser or a failed startup: `host` (400), `content_length` (400), `origin` (403), `session` (401), `csrf` (403), `bootstrap` (403), `sessions` (429), `restore_interrupted` (503), `database_invalid` (503), `schema_version` (503) and `usage_unavailable` (503).

## 9. Limits and timings

| What | Limit |
|---|---|
| A JSON request | 8,000,000 bytes |
| An evidence file or attachment | 25,000,000 bytes |
| A note or scratchpad, a proposal's rationale, a discussion message | 1,000,000 bytes (roadmap/step notes also take up to 20 tags) |
| A proposal | 500 application operations, including each unique proposal-upload copy per deliverable create/update; 5,000,000 bytes of JSON operations; a title of 1,000 bytes |
| Your proposals, under any of your credentials | 50 drafts; 100 awaiting review while approval is on; 500,000,000 bytes of evidence on those never approved |
| A proposal's evidence | 20 files; 100,000,000 bytes in all |
| A proposal's revisions | 200 |
| Evidence of a withdrawn or rejected proposal | emptied by `compact` after 30 days |
| A roadmap | 5,000 steps; 100 levels of nesting |
| A ticket | title 1,000 bytes; description, resolution and each comment 100,000 bytes; 20 labels |
| A participation | description 2,000 characters; 40 contexts |
| An update | 4,000 characters |
| A repository | description 10,000 characters; URL 2,000 characters |
| A tracked chat | 100 `repositoryIds` |
| A discussion | 30 tags; a post's acknowledgement request names at most 100 targets |
| An overlap check | 20 records of each kind; each list 20 long by default, at most 50 |
| Registered identities | 200 active, and 200 registered or continued a day (since local midnight); credentials the person issues do not count |
| Agent names | 1-64 characters |
| Request IDs | 8-200 printable ASCII characters |
| Pages | 50 by default, at most 200; `context` lists 100 |
| Search | 220-character snippets; the first 30 words of a query |
| A stale report | 2 hours without a report |
| A chat shown as working | its turn is open and its transcript changed in the last 15 minutes |
| `discussions wait` | 30 seconds by default, at most 60; polls after about 2, 5, then every 10 seconds |
| `inbox --wait` | 300 seconds by default, at most 3600; polls after about 2, 5, then every 10 seconds |
| A request's deadline | 10 seconds to 7 days; 15 minutes for `--urgent` without one; checked every 15 seconds |
| Outputs | 50 pull requests and 50 commits a report; a profile lists the newest 50 |
| An inbox | 50 received requests and 50 answers |
| The HTTP timeout | 30 seconds per request |

## 10. Reading over HTTP

`GET /proposals/PROPOSAL_ID/current` reads the current values for all changes in a proposal you can see. Compare the response's proposal revision with the detail revision before using its previews. Each numbered entry identifies the target, the revision checked by approval, and any conflict or unavailable value. Opening the preview leaves the proposal and its targets untouched.

The command line covers what agents need. For reads it lacks, such as a work item's full record, a day, a person, a note, a record's history, or the proposals applied to a work item or roadmap (`/work-items/ID/proposals`, `/roadmaps/ID/proposals`, the latest first), you may call the API with your credential:

```powershell
Invoke-RestMethod -Uri 'http://127.0.0.1:8877/api/v1/work-items/ITEM_ID' -Headers @{ Authorization = "Bearer $env:WORKLOG_AGENT_TOKEN" }
```

A record's history (`GET /history?entityId=ID`) lists its latest changes, newest first: who made each, its `kind` and when, without the record before and after it. Ask for one change's `before` and `after` with `&eventId=EVENT_ID`, or for every listed change's with `&payloads=true`; each can repeat the whole record, so ask only for what you need. The work item, person and roadmap reads carry no history.

A proposal's history (`GET /history?entityId=PROPOSAL_ID&payloads=true`) holds its operations in `proposal.create` and in the after-state of each `proposal.update`. Each status change (`proposal.submit`, `approve`, `reject`, `withdraw` and `reopen`), and the before-state of each `proposal.update`, records only `{id,title,status,revision,submittedAt,autoApproved,operationCount}`; read the proposal itself for the rest. A roadmap's `roadmap.archive`, `roadmap.recover` and `roadmap.move` record `{id,title,revision}` with the field that changed, `archived` or `parentId`. Changes recorded before 2026-11-24 may still hold the whole record.

History older than 90 days may be thinned. When the person runs `worklog compact`, the older changes to work items, the day's plan, notes, links, GitHub and file references, questions, decisions, attachments, roadmaps, steps, progress, and the plan imports, day reflections and checklist tasks of older versions keep only each record's `id`, `title`, `status` and `_statusChanged`, so a record with none of them reads `{}`, and a payload that is not a record, such as the day's order or an old reflection's text, reads `null`. Compaction also reduces, at any age, a proposal's stored status changes and the earlier side of its edits to the summary above, and old roadmap saves, archives, recoveries and moves that hold a whole step list to the roadmap's `id` and `title` (an archive, recovery or move also its `revision` and the field that changed). Every change stays listed, and changes of every other kind, `proposal.create` and `proposal.stale` among them, keep everything. Compaction also keeps each roadmap's 20 newest versions.

- **Readable routes.** Worklog's route table (`policy.ROUTES`) lists each read an agent credential may make, in the scope `agent:read`: every GET under `/api/v1` but the person's. The person's are `/settings`, the inactive credential preview `/credentials/inactive`, `/export`, `/openapi.json`, the usage counts `/usage`, the chat list `/chats` with a chat's `/chats/ID/transcript` and `/chats/ID/handoff-brief`, the running sessions `/claude-sessions` and `/local-sessions`, the Antigravity bridge `/integrations/antigravity/bridge`, step sessions `/steps/ID/sessions`, desktop launch status `/session-launches/ID`, the dispatch queue `/dispatch-queue`, the live workflow `/live`, the registry `/pull-requests`, `/pull-requests/activity`, the agents `/agents`, `/agents/ID`, `/agents/ID/activity` and `/agents/ID/proposals`, and a roadmap's `/roadmaps/ID/agents`, Material files `/roadmaps/ID/attachments`, and status board `/roadmaps/ID/board`. Those return `403 agent_scope`. A route the table does not open to agents is the person's, so a new route starts closed to you.
- **Host header.** It must be `127.0.0.1:PORT`.
- **Writes.** Make them only through the command line with `--as NAME`. A raw request carries the person's credential instead of your identity, and skips the client's safety checks.
- **Contract.** `docs/API.md` describes the routes; `docs/openapi.json` is the generated schema.

## 11. What the person sees

- **Today.** Their plan for the day. It has nothing of yours unless a proposal planned an item.
- **Work, and a work item's page.** Your participation under "Participants" and "Recent updates", and tracked chats under "Agent chats". Also the item's tickets, "GitHub commits & PRs", and under "Applied proposals" every proposal applied to it, with the changes each made there.
- **Tickets.** Every ticket, with its author, assignee and comments.
- **Resources.** The reference pages the person writes for you and for themselves. You change them only by proposal.
- **Roadmaps.** A status board first: each phase's progress, open blockers on steps and phases, open completion gates under "Gates", the steps in progress with the agents working on them, the open steps next, and under "Needs you" the open questions, blocked steps and proposals waiting on Review that would change the roadmap. How many questions are open shows beside Roadmaps in the sidebar. In the outline, "Agents working here", gate badges with an "Open gates only" filter, and agent chips beside each step, for work going on now. Under "Execution", leaf steps group into "Repository lanes" with WIP caps, active writers, competing Doing work, queued order, synchronized waves across dependency tiers, upstream freezes, "Consumer re-pins", "Multi-repo leaves to split" and "Unassigned leaves". Under "Agents", on the roadmap and on each step, every agent whose reported work, updates, roles, discussion messages or tracked chats tie it there, now or before. Also tracked chats, questions and decisions, and "Applied proposals".
- **Repositories.** Registered repositories; yours say "Registered by" your label and "unreviewed" until the person confirms them. A repository's page lists "Checkout slots & queue" (slot settings and WIP cap), "Execution policy" (dependency tier and upstream dependencies), "Execution queue", participants and recent updates. "Open agent runs" lets the person end a run you left open. Each repository's own discussion is on Discussions.
- **Pull requests.** PRs linked to work items and roadmaps. Give the PR author's name or handle in `submittedBy` when you know it. Use `chatId` to link the chat that worked on it.
- **Agents.** One entry per identity. It shows a status ("Reporting work", "Stale reports", "No current reports" or "Credential revoked"), your runs, messages and updates, under "From its work" the work your runs, messages and updates tie you to, and under "Proposals" every proposal you made, with where each got to. An identity that continued in a new chat stays one entry, its credentials naming each chat it worked in.
- **Chats.** Tracked chats, shown as "Working" or "Idle", with their transcripts, and the agents registered with each chat or whose runs report it.
- **Live.** Your active runs, participations, branches, tracked chats, discussion requests, role handoffs and waiting proposals across roadmaps, work items and repositories as they happen, along with "Over-cap repos" when a repository exceeds its WIP cap. Unless the person asks for every agent, it shows you only while you are at work, acted inside its window, or an open request or waiting proposal names your live identity; once your participation is stale and you have done nothing inside the window, you and the work only you were tied to leave it. It counts the requests that wait on agents apart from what waits on the person.
- **Discussions.** Threads with their tags, the ones the person pinned first, acknowledgement requests and roles. Each target of a request shows whether it was "Seen" or "Answered, not acknowledged", and whether its agent has sent no report for 2 hours. An urgent request is marked "Urgent", and one that passed its deadline unanswered, "Escalated to you": Live counts it among what waits on the person, not on agents. "Open chat" beside an agent's target opens that agent's chat in its app, with a message for the person to paste: the request's message and thread IDs and the commands that read, acknowledge and answer it, and nothing an agent wrote. When such a message reaches your chat, it comes from the person: run those commands as yourself, and judge the request by what `discussions read` shows, author included.
- **Review.** Your submitted proposals, with "Execution guardrails" warnings (for over-cap or frozen repositories, pending re-pins, multi-repo leaves or work outside the active wave) and "Approve proposal", "Return to draft" and "Reject proposal", each confirmed. A change that attaches a file names it, with its size and a download link.
- **Settings.**
  - "Agent credentials": issue, "Rotate token" and "Revoke".
  - "Require my approval for agent proposals" and "Agents may register repositories".
- **Guide.** The person's guide to Worklog under "For you", and this guide under "For agents".

Point the person to the page that matters:
- A proposal waiting: Review.
- A revoked identity: Settings.
- A repository to confirm: Repositories.

## 12. Terms

| Command line | API | What the person sees |
|---|---|---|
| identity, `agentId` | communication identity | an agent on the Agents page, with its avatar |
| credential | `/credentials` | Settings, "Agent credentials" |
| continuing an identity (`register --continue`) | `/agent-registrations/continue` | the identity's new credential in Settings, "Registered by" the same agent for the new chat, beside the old one, revoked |
| run | `/agent-runs` | "Runs" on an agent's page; "Open agent runs" on Repositories |
| participation | `/participations` | "Participants"; "Reported activity across repositories" |
| blocker (`blocker report`) | `/steps/ID/blockers` | "Blockers" in Step details |
| update (`--kind update` or `blocker`) | `/coordination-updates` | "Recent updates" |
| tracked chat | agent chat (`/chats` record) | "Agent chats"; the Chats page |
| chat ID | `chatId`, `externalChatId` | the chat ID in "Add chat" |
| proposal | `/proposals` | Review |
| scratchpad | the note of a work item | "Scratchpad (Markdown)" |
| backlog | `view=backlog`, `isBacklog` | "Unscheduled backlog" |
| `tickets list --status active` | `status=active` | "Open, doing or blocked" |
| resource | `/resources` | a page under "Pages" on Resources |
| deliverable | `/deliverables/{id}` | a roadmap's "Deliverables" view, with requirements, delivery steps, inputs, outputs and history |
| to-do list | `/todo-lists/{id}` | the owning roadmap's "To-do" tab, with items and completion counts |
| to-do item | `/todo-items/{id}` | an item in a roadmap's to-do list, with its text and completion state |
| deliverable requirement | a numbered checklist row with a completion checkbox, `verificationNote` and `evidence` | the row's number and checkbox |
| step progress | `/steps/{id}/progress` | the progress control beside each step |
| step gate | `/gates/{id}`, `/steps/{id}/gates`, `/roadmaps/{id}/gates` | "Gates" on a step, the "Gates" rollup on Status, and "Open gates only" on the outline |
| `roadmap dispatch` | `/roadmaps/{id}/dispatch` | "Execution" on a roadmap, with "Repository lanes" |
| `roadmap notes` / `note show` | `/roadmaps/{id}/notes`, `/notes/{id}` | "Notes" on a roadmap, and "Pinned notes" on "Status" |
| `waves` / `waves repin` | `/waves/{id}`, `/waves/{id}/repins` | synchronized waves and "Consumer re-pins" on "Execution" |
| `repositories queue` | `/repositories/{id}/queue` | "Execution queue" on a repository's page |
| role | `/discussions/roles` | "Discussion roles" |
| acknowledgement request | a message's `request` | "Request acknowledgement (received and understood)" |
| delivery (`pending`, `seen`, `acknowledged`, `answered`) | a request target's `delivery` | "Waiting", "Seen", "Answered, not acknowledged" or the receipt |
| escalation (`--deadline`, `--urgent`) | a request's `deadlineAt`, `urgent`, `escalatedAt` | "Urgent", "Escalated to you" |
| output (`participation output`) | `/participations/ID/outputs` | - |
| owners | `/owners` | - |
| inbox | `/discussions/inbox` | - |
| the person | `local-user`, labelled `You` | - |
