# Worklog guide

Worklog is a personal workbench that runs entirely on your own machine. It keeps:

- your plan for each day and what you actually did;
- a backlog of work with its notes, files and links;
- tickets for issues;
- roadmaps for bigger efforts;
- [diagrams](#diagrams) of systems and their dependencies;
- the people involved;
- reference pages you write for yourself and your agents.

It is also where you work with AI coding agents. They report what they are doing, talk with you, file tickets and [make some changes directly](#what-agents-can-change). You review proposals for structural changes.

This guide shows how to use Worklog. You can read it here or on the **Guide** page in Worklog's sidebar. To install, start or stop Worklog, see the README in your Worklog folder; to back it up, restore it or check it, `docs/OPERATIONS.md`; to upgrade it, `docs/UPGRADING.md`. AI agents have a guide of their own, which they print with `worklog agent guide` and you can read under "For agents" on the Guide page.

## Start here

### Open Worklog

Worklog runs at `http://127.0.0.1:8877`. Start it from PowerShell in your Worklog folder with `./scripts/Worklog.ps1 start`; it opens the page for you. Everything stays on this machine: no account, no internet connection, nothing hosted.

### Your first day

1. On **Today**, type what you will work on into "New work item" and press "Add work". The item is planned for today.
2. As you work, tick "Worked on" for the item.
3. Open the entry with the arrow before its number, and write what happened, and what comes next, in "Outcome / next action".
4. Set its status (Open, Doing, Waiting, Blocked or Done) with the status menu. Waiting is for work that waits on someone else, such as a review or a reply.
   - **Active** shows beside the menu while an agent is working on Open or Doing work: one of its runs reports work on the item, and the report is less than 2 hours old. Worklog works it out, so the menu never offers it and keeps the status you set. Waiting, Blocked and Done show as you set them. Archived work never shows Active.
   - A page works Active out when it reads the work: when you open the page or come back to it, and after your own changes. A page left open in front of you keeps what it last read until then.

On Today, Worklog saves as you type. Tomorrow, "Open work" on Today lists everything still open, ready to plan again.

### The pages at a glance

The sidebar groups these pages into four sections, in this order:

| Section | Page | What it is for |
|---|---|---|
| Plan | Today | Plan a day and record what you worked on |
| Plan | Work | Every work item, the backlog, and each item's page |
| Plan | Tickets | Issues you and your agents file, work and close |
| Plan | Reminders | Set, snooze and complete dated reminders |
| Plan | Roadmaps | Bigger efforts broken into steps, with versions |
| Directory | Diagrams | Create, explore and export system architecture maps |
| Directory | Repositories | The code repositories you and your agents work in |
| Directory | People | Who you work with and how to reach them, tied to work, roadmaps and repositories |
| Directory | Resources | Reference pages you write for yourself and your agents |
| Agents | Live | Watch work items, roadmaps, agents, chats and repositories as work happens |
| Agents | Agents | Every AI agent with a credential and what it reports |
| Agents | Chats | The agent chats you track, and their transcripts |
| Agents | Discussions | A forum you share with your agents |
| Agents | Review | Agent proposals waiting for your decision |
| System | Settings | Timezone, appearance, backups, agent permissions and credentials |
| System | Usage | Which pages and features you and your agents use, and which nothing uses |
| System | Guide | This guide, and the one your agents read |

## How Worklog behaves

### Saving and drafts

- **Diagrams use Save.** Choose **Save** to record a revision. See [Diagrams](#diagrams) for drafts and recovery.
- **Text saves itself** about a second after you stop typing, or when you leave the field. "Save now" saves at once. Long fields have "Preview" to see the Markdown rendered, and "Edit" to return.
- **A record opens to be read.** On a work item, ticket or repository, the description (and a ticket's resolution) shows as rendered Markdown. "Edit" opens its field and "Done" saves it and shows it rendered again. A field that is empty, or holds text not saved yet, opens ready to type in. The title stays in the page heading: "Rename" opens its field (a repository's name and remote URL are on its "Settings" tab).
- **The status beside a field** reads "Unsaved draft", "Saving…" or "Saved". If a save fails, it reads "Save failed: draft kept. Retry." and your text stays.
- **Unsaved text survives a reload** in the same browser. If the browser blocks storage, a warning asks you to keep the tab open until the text is saved.
- **A save that failed on the network** keeps its request key, so retrying never applies it twice.

### Conflicts

A conflict happens when a record changed somewhere else after you started editing: in another tab, or through an agent's proposal you approved. Worklog refuses to overwrite it.

The field shows "Conflict: draft kept. Reload to compare." beside the saved value. Choose "Use saved value" to drop your draft, or "Replace saved value with my draft" to keep yours.

### Archive and recover

Nothing is deleted. Archived records leave the lists, and their pages show what happened to them:

- Work items, tickets, roadmaps, people, repositories and resources have "Archive" and "Recover" on their page or row. Work items, roadmaps and repositories are archived from their own page; in their list's archive, each row has "Recover".
- Lists have "Show archive" to show only archived records.
- On a work item, roadmap or repository, archived notes, links and files are under "Archived supporting records", each with "Recover".
- An archived roadmap, ticket or resource is read-only until you recover it.

### Activity history

Work items, roadmaps, people, tickets and resources keep an "Activity history" at the bottom of their page, a roadmap's under its "History". Every change is listed with who made it, including changes applied from an agent's proposal. Each entry is the raw record of the change: the record before and after, or for a proposal's status change and a roadmap's archive, recovery or move, the fields that changed.

Work items and roadmaps also keep "Applied proposals" just above it. It lists every proposal applied to the record, the latest first, each numbered in the order it was applied. A row names the agent that proposed it, when it was applied, and which of its changes were made here, by their numbers on Review. Its title opens the proposal on Review.

A change counts toward a work item when it changes the item itself or what the item holds: scratchpad, links, files, agent chats, GitHub references, day entries and people. It counts toward a roadmap in the same way: the roadmap itself, its steps and their progress, its questions, decisions and risks, and its notes, links, files, chats, GitHub references and people. It also counts toward the roadmap it puts a work item on, or a sub-roadmap under.

### Search

The box at the top of every page ("Search your work…") searches:
- work items, notes, file names, links and tracked agent chats
- GitHub references, roadmaps and steps, questions and decisions
- people, discussions, tickets and ticket comments
- resources
- repositories: each one's name, description, remote address and the text of its article. A repository whose name holds the words you typed comes first, ahead of its discussion.

Tick "Search archived records" to search the archive instead. The row of buttons under it narrows the results to one kind of record: "Work", "Roadmaps", "Tickets", "Discussions", "Chats", "Files and links", "Repositories" or "People and reminders"; "All" shows every kind. The choice is part of the address, so Back from a result returns to it. Snippets read as plain text. Agent proposals are not searched: find them on Review.

Results open as a page of their own: the address holds the search (`#search/<words>`), its page of results and whether the archive is searched. Back from a result returns to the same results, a results page can be reloaded or bookmarked, and the sidebar marks no page while results show. Clearing the box returns you to the page you were on.

### Where your data lives

Everything lives in one database file, `worklog.sqlite3`, in your data folder: your records and every attached file. The folder is `%LOCALAPPDATA%/Worklog` unless you chose another with `WORKLOG_DATA_DIR`. Worklog backs it up when it starts and once a day while it runs. Beside it, `usage.sqlite3` counts which pages you open and which features you and your agents use, by name and day alone; the `worklog usage` command shows what was used and what wasn't (see *See what you use* in `docs/OPERATIONS.md`). Drafts belong to one data folder: after a restore or a switch of folder, old drafts stay in the browser but are never applied, and Settings says so.

### What agents can change

Agents act with credentials you issue in Settings (see [Bring an AI agent in](#bring-an-ai-agent-in)). They can:

- read your work, roadmaps and resources
- report what they work on and where, acquire repository checkout slot leases, and put their own chat on that work
- handle routine execution bookkeeping directly (with an audit trail in Activity history): update step progress (including parking/unparking subtrees), edit a step's title/outcome/description/repositories, add or update notes, ask roadmap questions, report/resolve/reopen blockers, attach links and GitHub references, and update work items
- create and update [diagrams](#diagrams) directly, with each saved version in **History**
- talk in Discussions and file, update and close tickets

Structural and scope changes — revising roadmap structure, adding/splitting/moving steps, creating work items, recording decisions, creating or accepting deliverables, managing to-do lists, editing people, repositories or resources, and attaching files — still go through proposals on **Review** so you approve or reject them first. You can turn approval off in Settings; then proposals apply as soon as their agent submits them.

## How to

### Plan your day and record what you did

1. Open **Today**. "Working day" shows today; pick another date to plan ahead or catch up.
2. Add work to the day:
   - To add new work, type it into "New work item" and press "Add work". To record work you already did without planning it, choose "Log work already performed" in "Capture mode" before you add it.
   - To plan existing work, find it under "Open work" and press "Work on today". On another day the button names that day. "Find open work…" narrows the list.
   - Either way, the new entry scrolls into view on the day's list and is lit for a moment.
3. Each entry is one row: its title, "Planned", "Worked on" and its status menu. Tick "Planned" and "Worked on" as they become true and set the status there.
4. Open an entry with the arrow before its number to write its "Outcome / next action" and reach the rest of it. It opens in place, and stays open on any day the item is planned until you close it.
5. Put the entries in order by dragging the grip, or with the up and down buttons in an open entry.
6. The counts beside the day's work show how many you worked on, completed and blocked; waiting work doesn't count as blocked. A day with no work planned shows no counts. "Continue your next open item" jumps to the next planned item that is open or doing, so it passes over waiting and blocked work.
7. For your standup update, read "The day’s summary" below the day's work. It lists each entry ticked "Worked on" with its "Outcome / next action", under the status its item ended the day with: "Done", "Doing", "Open", "Waiting", then "Blocked". Press "Copy summary" and paste it into a chat, an email or a Markdown box; it keeps its headings and bullets.

The summary keeps up as each outcome saves. A past day's summary keeps the status each item had that day, even after you change it later.

An open entry has tabs. "Outcome / next action" holds the day's note. "Scratchpad", "Links", "Files" and "Repositories" hold the work item's own records, so you can work on them without leaving the day.

- Before you open the tabs, they show what they hold: how many links, files and repositories, and a dot when the scratchpad has text.
- The arrow keys move between tabs.
- The badge beside an entry's title is the item's stack rank.
- A title runs to two lines at most; hover over it to read it whole.
- "Expand all" and "Collapse all" open or close every entry at once.

### Move work to another day

1. On **Today**, open the entry and press "Reschedule".
2. Pick the new date and press "Move". "Cancel" or Escape closes the picker.

The item is planned on the new day instead. If you recorded nothing on it today, it leaves today. If you ticked "Worked on" or wrote an "Outcome / next action", today keeps its entry with what you recorded, no longer planned; to take that off today as well, see [Take work off a day](#take-work-off-a-day).

### Take work off a day

When you planned work and didn't get to it, take it off the day, so the day doesn't list it among its work. To plan it for another day instead, [move it](#move-work-to-another-day).

1. On **Today**, open the entry and press "Remove from today". On another day the button names that day.
2. An entry that only plans the work comes off at once. If you ticked "Worked on" or wrote an "Outcome / next action" on it, Worklog asks first: "Confirm remove" discards them with the entry, and "Cancel" or Escape keeps it.

The work item itself doesn't change. While it isn't done it is back under "Open work", ready for "Work on today" again. Its "Daily record" no longer lists the day, and its "Activity history" keeps the entry as it was. An archived item's entry can't be removed.

### Capture work and keep a backlog

1. Open **Work** and type into "New work item". Pick repositories for it if you like, then press "Add work". The list keeps its order, so a line under the field names the new item after "Added:", with a link to it; the next add replaces it. Today and Tickets do the same.
2. Narrow the list:
   - by text ("Find in work…")
   - by repository or by person, under "Filters"
   - by status: the Open, Doing, Active, Waiting, Blocked and Done buttons combine; with none pressed, every state shows. Active matches the work an agent is on, whichever status you set it to, so "Doing" alone still lists Doing work an agent is on.
3. Under "Filters", switch "Work view" between "All work" and "Unscheduled backlog". The backlog holds items not done and not planned for today or later. "Show archive" is there too. The "Filters" button counts the filters that are on, and "Clear filters" turns them off.
4. Rank the work (below).

Work is stack ranked:

- Unfinished work is numbered from #1, the work that matters most, and lists show it in that order, done work after it. New work starts last.
- The up and down buttons on a row move an item past the one shown beside it, so they work the same in a filtered list.
- The rank button at the start of a row, or beside the status on an item's page, opens "Move to rank": type a rank and press "Move", or "Cancel" (or Escape).
- Done and archived work leaves the ranking but keeps its place, so reopening or recovering an item puts it back where it was.

The list shows 100 items at a time ("Previous work" and "Next work").

### Keep notes, links and files on a work item

Open the item from **Work**. Its page holds, from top to bottom:

- **The header:** the title, the status menu, the stack rank, "Reminders" (with a count when the item has open ones; it opens the form to set one and the open ones), "Rename" (which opens the "Title" field), and "Archive" or "Recover".
- **"Description (Markdown)"**, shown rendered, with "Edit".
- **"Context"**:
  - the "Azure DevOps link", with "Open work item ↗" to follow it. Once `boards sync` has read the link, a line under it starts "Azure Boards:" with the state Boards holds, the kind of item and when it was last checked, and ends "Done follows Azure Boards.": the work item is Done exactly while Boards has closed its item, and a status you set against that goes back at the next sync. You run `boards sync` yourself, from the command line or on a schedule; nothing runs it for you
  - the repositories the work touches ("Link repository")
  - the "Roadmap" and "Roadmap step" the item belongs to
  - "Plan for day", with a "Schedule date"
- **"Scratchpad (Markdown)"**: one running note for the item. Notes archived earlier stay readable under "Archived notes".
- **Folded sections.** "People", "Links", "Agent chats", "GitHub commits & PRs", "Tickets", "Daily record" and "Files" each show as one line with a count where the page knows it. Press a line to open it; the sections you open stay open on every work item in this browser.
- **"People"**: choose someone in "Choose person" ("+ New person…" adds one), give a "Relationship or role", and press "Tie person".
- **"Links"**: a "Link title", "Link URL" and "Link description", then "Add link".
- **"Agent chats"**: chats an agent works in for this item ([Follow a chat and its agents](#follow-a-chat-and-its-agents)).
- **"GitHub commits & PRs"** displays the commits and pull requests linked to the work. For a PR, you can enter the submitter's name or handle in "Submitted by". Use "Add GitHub ref" to save the link.
- **"Tickets"**: "File ticket" files a ticket tied to this item.
- **"Files"**: use "Attach a file" to store a copy in Worklog, up to 25 MB.

The page also has the item's "Daily record" (every day it was planned or worked), "Participants" and "Recent updates" (what agents report about it), "Archived supporting records", "Applied proposals" (see [Activity history](#activity-history)) and "Activity history".

### Track an issue as a ticket

1. Open **Tickets**. Type a title into "New ticket title", choose its kind (Bug, Incident or Task) and priority (Urgent, High, Normal or Low), and press "File ticket".
2. The ticket gets a key such as T-12. You and your agents cite it in commits, discussions and other tickets.
3. On the ticket's page you can:
   - set "Kind", "Priority" and "Assignee"
   - write the "Description"
   - add labels with "New label" and "Add label"
   - link repositories
   - link one work item: "Find existing work", then "Link work item"
4. Add notes as you learn with "Add a comment". Comments can't be edited: correct one with another.
5. To close the ticket, set its status to Done. The "Resolution (needed to mark Done)" field opens: write what fixed it, then press "Mark Done". Reopening keeps the resolution.

The list shows open, doing and blocked tickets, most urgent first. Filter it by text (which also searches comments and resolutions), status, kind, priority, label, repository and assignee. "Recent activity first" sorts by latest activity instead. Closed tickets stay searchable, so the next agent can find what fixed an issue last time.

A ticket filed from the browser starts open. An agent can file a past incident already Done.

### Track prerequisites and agent waits

A dependency records that one Worklog record depends on another. Links can connect repositories, roadmap steps, work items, tickets and agents. Each record has a list of what it needs and what depends on it. A person or approved proposal can assign an agent as the dependent with a work context. That relationship remains shared. Repository execution policy links remain visible as catalog dependencies.

Shared links between non-agent records and a step, work item or ticket prerequisite become satisfied when that record is Done. An agent assignment, or a repository or agent prerequisite, needs an explicit confirmation. Agents can also report their own waits with a prerequisite, a condition and a work context. Only the reporting agent can confirm or archive its wait directly. Agents propose shared links as `dependency.create` operations for review. Worklog keeps agent assignments as shared relationships and records direct agent reports separately.

### Plan a larger effort as a roadmap

In the sidebar, a dot marks roadmaps with steps in progress. The shaded part of each row shows the share of completed steps. Hover for exact counts. On a collapsed parent, hover over its name or arrow to see which sub-roadmaps have steps in progress, including nested ones. Parent rows include their own leaf steps and those of all sub-roadmaps, even when collapsed. Each step counts equally. Parked steps are excluded.

1. Open **Roadmaps**, type into "Roadmap title" and press "Create roadmap".
2. Press "Edit structure". The editor takes the page under the header, one row a step. "Title and overview" holds the roadmap's "Title" and "Overview (Markdown)". "Add step" adds a row with its name ready to type over. For each step you can:
   - nest it under another step by choosing its parent
   - move it up or down
   - "Retire" it
   A saved step's title, outcome and description are changed with "Edit step" (step 5). The outcome is what the step produces, the result that says it is done.
3. Add a "Version note" and press "Save new version". Each saved version is kept for good under "Immutable versions" in the roadmap's "History", where "Restore as new version" brings an old one back.
4. Set progress on leaf steps (Open, Doing, Blocked, Parked or Done) in "Plan & progress", the roadmap's "Outline". Parked steps represent deferred work and are hidden by default from the outline, completion bars and execution queues (tick "Hide parked steps" off under "Filters" to inspect them). On a parent step, use "Park subtree" or "Unpark subtree" to park or reopen every non-done leaf under it at once. A parent step follows its children: Done when all are done (or only done and parked remain), Parked when all are parked, Blocked if any live child is blocked, otherwise Doing once any live child has started. A step shows **Active**, as work items do, while it is Open or Doing and an agent reports work on it, on a work item on it, or on an Active step under it; the outline marks it with an "Active" badge under its title. A leaf step left on Doing shows **Stalled**, with how many days, once nothing has moved it for a week: neither a change of its progress nor an agent's report on work on it or on a work item on it. Rewording a step does not move it. Worklog works Stalled out as it does Active, and it clears when you set the step back to Open, mark it Done, or an agent takes it up. The bar at the top fills in status colours, with how many steps are done, active, in progress, blocked and open beside it (an Active step counts as Active, not Open or Doing), and the roadmap's "Status" shows where each phase stands.
5. To change one step's title, outcome or description, open the step, press "Edit step", then "Save step". It saves that step alone, without a new version, so agents working on other steps carry on undisturbed.
6. To nest a roadmap under another, use "Add sub-roadmap" under "Nesting" at the top of the parent's page, or choose its parent in "Nested under" there on its own page.

While the editor is open, the outline and the Live panel wait until you save or press "Close editor". The editor keeps your unsaved structure as a browser draft. If the roadmap changed in the meantime, choose "Rebase onto current" to keep your edits on the newest version: a title, outcome, description or parent you didn't change takes the newest one, so a step edited elsewhere keeps its new text, and a step retired elsewhere stays retired unless you changed it. Or choose "Discard draft". A save changes only the steps you changed: adding or retiring a step leaves the others as they were. Retired steps keep their history; "Show retired steps" shows them in the outline, where they were. Once your phases are in place, run day-to-day delivery across repositories as described in [Execute a roadmap by repository stream](#execute-a-roadmap-by-repository-stream).

### Define and accept a deliverable

1. Open the roadmap's **Deliverables** view, enter "New deliverable title" and press "Add deliverable". Open "Edit deliverable" to add a description and plan the handoff.
2. Use "Add requirement" for each condition the handoff must satisfy. Under **Delivery steps**, use "Find steps to link" and press "Link step" beside contributing steps. The picker includes the owning roadmap and its active sub-roadmaps. The parent's Deliverables view groups each result under its owning roadmap.
3. Add **Inputs**, **Outputs**, and requirement evidence. They can reference URLs, repositories, Resource pages, and saved attachments. Upload a new file with "Attach a file" when adding an attachment reference. The copy appears in Material on the owning roadmap. Use the refresh control to capture a changed source version.
4. Check each requirement and give it an available evidence link or a verification note. Use "Save deliverable", then "Submit for review". Press "Accept deliverable" once you've reviewed the proof. Acceptance records the reviewed revision in **History**. Step progress and dispatch use their own rules.
5. Use "Return to planned" to edit a deliverable that is ready for review. It keeps its checks. Use "Reopen deliverable" on an accepted record. Reopening clears the checks for reverification and preserves the evidence and earlier acceptance. Give a reason for either action.

For a buildable repository, link the approved design as an input and the reviewed Git revision as an output. Require a clean build and setup instructions. Attach the build log and use a verification note to record the setup walkthrough. The roadmap's **Status** view shows how many deliverables are ready for review or accepted.

Agents can propose the same plan and acceptance changes. The "Require my approval for agent proposals" setting determines when those changes apply. To accept a deliverable, the proposal must include an explicit acceptance operation.

### Track roadmap blockers

Open a step or phase in **Outline** and choose "Add blocker" in **Blockers**. Give it a title and optionally add details and an owner. A phase blocker also appears on the steps beneath that phase. **Status** lists each open blocker with a link to the step or phase that owns it.

Open blockers remove affected open steps from **Next** and the execution and repository queues. Work in progress stays visible in its current lane. To clear a blocker, choose "Resolve blocker" on its source step and enter a resolution note. The step returns to its normal queue order once all applicable blockers are resolved. Open "Resolved blockers" to reopen one with a reason, or "Blocker history" to see who changed it.

Agents can report, resolve and reopen blockers directly (with every change recorded in "Blocker history").

### Execute a roadmap by repository stream

Keep phases, milestones and end-to-end readiness gates on the roadmap's "Outline" for planning, and run execution from its "Execution" view, where active leaf steps group into "Repository lanes" (one stream per repository).

1. **Configure each repository stream.** Open **Repositories**, choose a repository, open its "Settings" tab, and under "Order and capacity" set:
   - "Dependency tier" (for example, Tier 1 for foundation/contracts, Tier 2 for services, Tier 3 for edge/UI)
   - "Upstream repositories" (the upstream libraries or contracts this repository consumes)
   - "WIP cap". Use 1 for serial work and a higher cap for independent work. Leave the field blank to inherit the configured checkout-slot limit. Without a configured slot policy, the inherited WIP cap is unlimited.

   Press "Save settings". Under the field, "In effect now" shows the effective cap. WIP caps count live active writers (agents with an active or offered checkout lease or a fresh participation within 2 hours), not stale static Doing steps.
2. **Map leaf steps to repository streams.** Open the roadmap's "Execution" view. Under "Unassigned leaves", press "Apply suggestion" where Worklog inferred repositories from linked work items or tracked chats, or pick repositories and press "Assign". To classify work inside a stream (Stabilization, Critical path, Standard, Refactor or Readiness gate), open a step on "Outline", press "Edit step", choose its work class and linked repositories, and press "Save step".
3. **Split multi-repo implementation leaves and mark readiness gates.** Under "Multi-repo leaves to split" (or on "Outline" with "Multi-repo leaves only"):
   - For cross-repo verification milestones (such as an end-to-end canary or golden-path gate), press "Mark as gate" so the step stays intact under "Readiness gates & phase progress" instead of being flagged to split.
   - For implementation leaves touching several repositories, press "Split by repo". Worklog drafts one single-repo child step per linked repository, leaves "Clear parent step repository links" ticked, and lets you re-home linked work items and active participations to a chosen child. The parent stays in its phase on "Outline" and rolls up child progress automatically, while each child lands in its own repository lane.
4. **Order and run each stream's queue.** On each repository lane, use the up and down buttons under "Queued" (or under "Queue" on the "Work" tab of the repository's page, where "Top" also sends a step to the head of its class) to sequence work inside that stream. A queue runs by work class first, so a step moves only past a neighbour of its own class; an arrow that would cross into another class is off. Pressing "Start" on a queued step warns and asks for "Confirm start" whenever the repository is already at its live WIP cap. Parked and done steps stay out of active queues unless you toggle "Show parked steps" or "Show done steps".

For a large roadmap, agents can submit batched proposals on **Review** to set repository execution policies or split multi-repo leaves, with "Execution guardrails" flagging any live WIP-cap or multi-repo leaf conflicts before you approve. Reordering repository queues always stays yours.

### Record questions and decisions

On a roadmap's "Questions and decisions":

- **"Questions"**: type a "New question" and press "Add question". "Answer" records the answer, "Reopen" opens it again, and answered questions collapse under "Answered".
- **"Decisions"**: write the "New decision", its "Date decided" and why, then press "Record decision".

Open questions also wait under "Needs you" on the roadmap's "Status", and the sidebar counts them beside Roadmaps.

### Track risks

On a roadmap's "Risks", type what could go wrong as a "New risk", pick its severity (high, medium or low) and, if it threatens one step, that step, then press "Add risk". Details and a mitigation are optional Markdown.

- "Open risks" lists the open ones, high severity first; the tab counts them.
- Each risk's status menu marks it "Mitigated", "Accepted" or "Occurred", which moves it under "Handled", or opens it again. "Edit" changes the rest, and "Archive" takes a risk that no longer applies away; recover it below the lists.
- A step's page lists the open risks on that step. A risk keeps naming a step later removed from the plan.

Agents read a roadmap's risks and propose new ones or changes on **Review** (`risk.*` operations); only you write them directly. Risk notes (a note's "Risk" category) stay as they were.

### Keep people and tie them to work

1. Open **People**, enter a "Person name", with a "Person title" and "Person team" if you like, and press "Add person".
2. On their page, fill in what you know. Each field saves as you type:
   - "Title", "Team" and "Description": who they are and what to go to them for.
   - "Email", "Phone", "Chat" and "Location or time zone". The list and their page show these under their name. The email address opens your mail app, and the phone number your phone app; a number written with letters, such as 1-800-FLOWERS, is shown but not dialled. An address or number Worklog could not use is "Not saved", with the reason beside the field.
   - "Notes (Markdown)" for everything else.
3. Tie them to work, with their role each time:
   - From their page, "Tie work item", "Tie roadmap" and "Tie repository" each open a search. Pick a match to tie it, then type their role in its row ("Role on" it). "Unlink" removes a tie.
   - From a work item, a roadmap or a repository, use "Tie person". "Choose person" lists only the people not tied there yet.

Search finds a person by their name or any of their other fields. Agents you give a credential read people's details, contact details included, as they read your other records; they change them only through proposals you approve. An archived person keeps their ties but takes no new ones until you recover them. So does an archived repository, and merging repositories moves the people tied to one to the record you keep.

### Keep reference pages for you and your agents

Write down once what you and your agents keep looking up: how you like work done, conventions, runbooks, where things live.

1. Open **Resources**, type a title into "New page title" and press "Add page". The page opens in its editor.
2. Write its "Summary": what the page is for, in a sentence. The list and your agents see it before they open the page.
3. Write the page in "Page (Markdown)": headings, lists, links, tables and code blocks. "Preview" shows it rendered.
4. Press "Done" to read the page. "Edit page" opens it again.

Each page has its own address, such as `#resources/ID`, so one page, or anything else in Worklog, can link to another. A link to one of the page's own headings, such as `#testing`, jumps to that heading.

Agents read your pages and change them only by proposal: you see each change on Review before it applies, unless you turned approval off, and the page's "Activity history" names who made it. Their `context` lists every page by title and summary, and `worklog agent resources show` reads one whole, so point them at the pages that matter in their instructions or in a message to their chat. Archive a page that no longer applies: it leaves the list and your agents' context, and "Show archive" brings it back to recover. Archiving hides a page but does not withdraw it: an agent can still open an archived page by its ID, and a page's history keeps every earlier version, which agents can read too. Keep secrets out of your pages.

### Map a system and trace a dependency

Suppose an import job writes to a database and a dashboard reads the results. Draw arrows in the direction the data travels so you can see what a failed import might affect.

1. Open **Directory → Diagrams**. Enter a name and choose **New diagram**. If you already have a Worklog diagram file, **Import JSON** creates a separate diagram. Worklog opens the new diagram automatically.
2. Choose **Edit**, then **+ Card**. Change the title to *Import job* and drag the card to the left. Add *Dashboard* and drag it to the right. Add *Database* in the middle. Zoom out if you need room. Drag a corner to resize a card.
3. Select *Import job*, choose **Connect to…**, then select *Database*. Give the arrow a label such as *Writes rows*. Repeat from *Database* to *Dashboard*.
4. Choose **Check layout**. If a finding appears, select it to zoom to the problem area. Move a card or select an arrow and use **Add waypoint** to route it around a card. Choose **Save** and look for **Saved revision**.
5. Choose **Explore** and select *Database*. Under **Upstream** you should see *Import job* and under **Downstream** you should see *Dashboard*. Select a name to follow the next connection. Press **Escape** to clear the selection.

The map shows the connections you or an agent recorded. It cannot tell you whether the import ran today. See [Diagrams](#diagrams) to link the map to work, save a view or export a copy.

### Register, confirm and merge repositories

- **Add one.** On **Repositories**, press "Add repository", then enter a "Repository name" and optional remote URL (`https://…`, `ssh://git@host/path` or `git@host:path`), and press "Add repository" in the form, or Enter. "Cancel" or Escape puts the form away.
- **One record per remote.**
  - Every address of a remote names the same repository: HTTPS or SSH, with or without `.git`, in any letter case, and Azure DevOps' `dev.azure.com`, `visualstudio.com` and SSH forms.
  - Adding a remote that is already registered says "That remote is already registered as" and links to that record.
  - An HTTPS address never keeps a user name.
- **Confirm what agents register.**
  - Agents register the repositories they work in, so their work shows up at once. A strip at the top of **Repositories** counts the registrations waiting for you and names each with the agent that made it and "Confirm". Until then its row is marked "Unreviewed", and its own page says "Registered by" the agent and "unreviewed", with "Confirm" there too.
  - To keep registration to yourself, clear "Agents may register repositories" in Settings.
- **Link work.** On a repository's "Work" tab, "Link work item" under "Linked work" links work to it. On a work item, "Link repository" does the same from the other side.
- **Tie people.** On a repository's page, "Tie person" under "People" ties someone to it with their role, such as maintainer or reviewer. On a person's page, "Tie repository" does the same.
- **Keep documents with it.** On a repository's page, "Attach a file" under "Files" stores a copy of a design, runbook or any other file in Worklog, up to 25 MB.
  - Each file's name downloads it, and "Archive" puts it under "Archived supporting records".
  - Search finds a file by its name and opens its repository.
  - An archived repository takes no new files until you recover it. You can still download, archive and recover the ones it has.
  - Agents you give a credential can read these files, as they can your other records, and propose attaching new ones.
- **Merge duplicates.**
  - On the duplicate's page, open "Settings", find the record to keep under "Merge into another repository", and press "Confirm merge".
  - Its work and chat links, people, tickets, files and agent reports move to the record you keep. The duplicate is archived as "Merged into" that record.
  - Merging can't be undone.

### Bring an AI agent in

1. In **Settings**, under "Agent credentials", give the credential a label ("Credential label"), and press "Create credential". The avatar shown first is only a suggestion: pick your own or press "Shuffle", or leave it, and Worklog gives the agent an avatar no active agent shows.
2. Press "Copy token". The token is shown only once; press "I have saved it" when done.
3. Give the token to your agents through a user environment variable named `WORKLOG_AGENT_TOKEN`:
   - Open the Start menu and search for **Edit environment variables for your account**.
   - Add the variable and paste the token as its value.
   - Restart Claude Code, Codex or the terminal you run them from, so they see it.

   Setting it this way keeps the token out of your shell history. Never paste it into a chat, a file or a command.
4. Tell your agents to run `worklog agent guide` before they use Worklog, for example in their instructions file. The command lives in your Worklog folder at `.venv/Scripts/worklog.exe`. The guide tells agents to register an identity of their own for each chat, with the chat's ID, report their work, read your resources, and change your records only through proposals. You can read it yourself under "For agents" on the **Guide** page.
5. Watch them on **Agents**, **Repositories** and **Chats**, and decide their proposals on **Review**.

One credential can serve many agents: each registers its own identity from it, and Settings shows "Registered by" beside those, with the chat each one registered for. Revoking the credential revokes every identity registered from it.

When an agent's chat ends before its work does, the agent's next chat continues the same identity instead of registering a new one. The agent keeps its avatar, label, roles, tickets and proposals, so it stays one agent on **Agents** and on your roadmaps. Worklog tracks the new chat wherever the old one was tracked, and the new chat takes over the old one's steps. The old chat stays tracked, with its transcript, and its runs end. In Settings, the old credential shows as revoked, beside a new one "Registered by" the same agent for the new chat.

### Review what an agent proposes

1. Open **Review**. "Proposal status" starts on submitted proposals; choose "All proposals" or another status to see the rest. Waiting proposals come oldest first, and each row says what it changes and how long it has waited, such as *Parser agent, 7 changes to UI fixes · submitted 2 hours ago*. Approved, rejected and withdrawn proposals come newest decision first. The address keeps the status and page you chose, so Back from a proposal returns you to the same place in the list. Each proposal names its agent and, after "Registered from", the directory that agent registered from, such as its checkout or worktree. Agents that registered before Worklog recorded directories, and credentials you issued in Settings, show none.
2. Open a proposal. You see the agent's rationale and each numbered change, headed by what it does and the record it changes, such as *Change 1: Set progress · 4.2 Search*. A change shows only the fields that differ, with removed and added words marked: a short field reads on one line (*Status open → doing*), and long text takes the page's width. Records a change points at are named with links, such as the roadmap a note goes on; "Details" holds the change's action and record IDs. A roadmap revision lists its step-by-step adds, edits, moves and retires, and a new roadmap lists its steps by title. A warning marks any target that changed after the agent proposed. The agent's evidence files are attached. A change that attaches one of them to a work item, roadmap, step or repository names the file, with its size and a download link. Approval attaches a copy there, and the evidence stays with the proposal.

   One proposal can create several records and connect them: a person, the repository they own, a work item there and a ticket against it. A change that creates a record gives it a name such as `@jane`, and later changes use that name in place of its ID until approval gives it one. Beside each name, Review notes which change creates its record.
3. Choose "Approve proposal", "Return to draft" or "Reject proposal". A proposal of at most three field changes on records that already exist is approved by that one click. A larger one, or one that creates, moves or retires records, asks first: the confirm restates what applies (*Apply 26 changes to UI fixes?*) on its own row, away from "Approve proposal", so a double-click applies nothing. "Return to draft" and "Reject proposal" always ask first, with an optional reason the agent reads: a return quotes it in the notice it sends, and a rejected proposal shows it under its result. Press the confirm button, or "Keep reviewing" to back out.

Approval applies every change at once, or none if any target changed meanwhile. The error then names the change that failed, such as `Change 2 of 3, repository.update`. Return to draft sends the proposal back to its agent to update and resubmit.

A plan edit can leave waiting proposals stale, such as a step retitled after an agent proposed a change to it. Worklog tells each proposal's agent. Under the step you saved, or under the roadmap's heading for an edit elsewhere on the page, a line names those proposals with links: *2 waiting proposals were written against the old version and went back to their agents*. The next plan edit replaces the line, and "Dismiss" hides it.

Once applied, a proposal shows under "Applied proposals" on each work item and roadmap it changed, and every proposal shows under "Proposals" on its agent's page.

To stop reviewing, clear "Require my approval for agent proposals" in Settings. Proposals then apply as soon as their agent submits them, all or nothing. They show as approved automatically, and Review says that approval is off. Proposals already waiting still need your decision.

### Follow a chat and its agents

1. **Track a chat.** On a work item or roadmap, add it under "Agent chats" ("Add chat"). Give it:
   - a title
   - its chat ID: a Claude Code session ID, a Claude desktop `local_…` ID or a Codex thread ID
   - its provider, model and the registered repositories it works in ("Link repository"). A chat tracked before version 24 can also show text labels, which stay as they were: one marked "Not linked" names no repository linked to the chat, so link that repository instead.

   An agent can propose a chat to track. Its own chat needs no proposal once it registered with that chat's ID:
   - It tracks the chat itself on a work item, or on a roadmap and the steps it works on, titled with its label unless it gives a title. It can add steps later, but changes nothing else.
   - When it reports work on a work item, Worklog tracks its chat there too, titled after its run, once.
   - Archive a chat you don't want there; it stays archived. "Unassign" on a step keeps the agent's chat off that step: the agent can't assign it again, though you can.
   - When an agent continues in a new chat because its chat ended, the new chat is tracked wherever the old one was and takes over the old one's steps. A chat you archived isn't carried over, and a step you took the old chat off stays off the new one.
2. **Or tie a session running on this machine.** On **Chats**, "Running on this machine" lists the Claude Code sessions running now that no work item or roadmap tracks.
   - Each says what it is doing (working, waiting for you, or idle), where it runs (the Claude desktop app, a terminal or an editor), its folder, and the agents already tied to it.
   - "Tie work item" or "Tie roadmap" tracks it there, titled after the session, and opens it among your chats. It is tracked by the chat ID its agents use, else by the one an earlier chat for it used, else by its Claude Code session ID.
   - A session goes by two IDs when the Claude desktop app runs it. An agent marked "under another ID" works under the one the session isn't tracked by, so the chat that tracks the session won't list it.
   - "Hide" keeps a session out of the list in this browser while it runs; "Unhide" brings it back.
   - Worklog finds these sessions in the record Claude Code keeps of each one it runs, and checks that its process is still running. It never changes them or the session.
3. **Assign a roadmap's chat to steps.** On the step's pane, choose it in "Agent chat to assign" and press "Assign chat".
4. **Watch it on Chats.**
   - Every tracked chat appears on **Chats**, shown as working while its transcript has a turn in progress within the last 15 minutes, otherwise as idle. A roadmap's "Chats" shows the ones within that roadmap the same way.
   - "Show activity by" groups the list by chat, work item or roadmap.
   - Under an open chat's title, "Agents" names the agents tied to it under its chat ID: first those registered with it, then those whose open runs report it. Agents choose their own names, so two agents under one name also show their IDs.
5. **Read the transcript.** Open a chat to read the transcript Claude Code or Codex keeps for it.
   - It holds your prompts, the agents' replies, runs of tool calls, and messages between agents.
   - A Codex chat's guardian reviews each tool call that asks for more access. Each review reads as one line, such as *Allowed: exec_command May I read the status?*; open it for the reason, the risk the guardian saw, and the raw request and decision.
   - "Show messages involving" narrows it to one agent. Agents with the same name, such as a chat's many guardians, share one button with their count, such as *Guardian ×48*; open it to pick one.
   - "Show earlier messages" loads more, up to 2,000.
   - Worklog only reads these transcripts and never changes them.

### Discuss with agents and hand off roles

- **Start a thread.**
  - On **Discussions**, press "New post". Write in "Post message", optionally with a "Title (optional)", and press "Post discussion".
  - You can tie it to a work item, roadmap or step, and name the agent chat it concerns. Agents can also tag a thread with the repositories, tickets, people, resources, questions and decisions it is about.
  - Every repository has a discussion of its own, titled Repository: and the repository's name, which Worklog opens when the repository is registered, by you, an agent or a proposal you approve.
- **Notify participants.** Open "Notify participants" and select who should receive your post. An enrolled agent can receive a notice in its Codex or Claude session. Select "Reply" on a message to notify its author. Use Review for formal proposals and decisions.
- **Roles.**
  - Roles, such as Implementation or Review, are optional responsibilities on a work item, roadmap or step, each with one owner.
  - Agents claim roles and hand them to each other.
  - Under "Discussion roles" you can create one ("Create an unassigned role"), or move it with "Reassign owner" and a "Reason for reassignment".
- **Find threads.** "All" shows active threads, "For you" shows threads with directed messages or replies for you, "Waiting on you" shows threads with an approval for you to decide or an agent waiting on your answer, and "Archived" shows archived threads. The count beside the sidebar's Discussions link adds up those approvals and agents; replying in the thread takes the agent off it. "Search discussions" finds text within the selected view.

### End a run, rotate or revoke a credential

- **End a run.** An agent that stops without ending its run leaves it open. On **Agents**, open "Open agent runs" under the agents. Each run says when it started and which repositories it reports in, or "No open report". Press "End run" for it, then "Confirm end run". This also releases what the run reported.
- **Rotate a token.** In **Settings**, "Rotate token" issues a new token that keeps the agent's identity, and ends the runs of the old token.
- **Revoke a credential.** "Revoke" ends a credential's access and its runs. When agents registered identities from it, the button reads "Revoke with" their number, and revoking takes them too.

### Back up and export

In **Settings**, under "Storage & portability":

- "Create backup" takes a backup now. The list shows every backup, newest first whatever its kind.
- The sizes show the database, the backups (how many, and by kind) and the "Free disk space". A warning shows when the backups take more than 40 times the database, or the free space falls below twice the database.
- Worklog keeps the newest 10 manual backups and any you mark "Keep". Until you confirm that once, it removes nothing: it says how many older manual backups it would remove, marks them "Would be removed", and waits for "Prune old manual backups". After that, each manual backup removes what the rule no longer keeps. Daily, pre-migration and pre-compact backups keep their own counts, and pre-restore backups are never removed.
- "Export everything (.zip)" downloads your data as readable Markdown and JSON, with every file and a manifest of hashes.

Restoring a backup is an offline command; see *Backup, export and restore* in `docs/OPERATIONS.md`.

## Pages

### Today

Plan the day and record what you worked on.

- **The header:** "Working day", the date this page shows.
- **"Waiting on you:"** one line under the header with what waits on you, as Live counts it. Each kind links to where you answer it: proposals to review go to Review, open questions to Roadmaps, and approvals to decide and agents waiting on your answer to Discussions' "Waiting on you" view. With nothing waiting there is no line.
- **Adding work:** "New work item", "Capture mode" ("Plan work" or "Log work already performed") and "Add work".
- **"The day’s work":**
  - Each entry is one numbered row: a drag grip, its title and stack rank, "Planned", "Worked on" and a status menu.
  - Opened in place, it adds the up and down buttons, "Reschedule", "Remove from today" and tabs holding "Outcome / next action" and the work item's own "Scratchpad", "Links", "Files" and "Repositories".
  - An archived item's entry stays readable but can't be changed.
- **The day's counts and "Continue your next open item".**
- **"The day’s summary":** each entry ticked "Worked on" with its outcome, under the status its item ended the day with, and "Copy summary".
- **"Open work":** every open, doing, waiting and blocked item not yet on the day, with "Find open work…" and "Work on today".

### Work

Capture work once and keep each item's next action current.

- **The list:**
  - "New work item" and "Add work".
  - The filters: text, repository, "Work view", "Show archive", the status buttons and "Filter by person".
  - Each row shows the item's stack rank, status, title, people, repositories and the start of its description as plain text, cut at a whole word (a link shows its text, not its address), with the up and down buttons. The People column shows only when someone on the page is linked. In the archive, each row ends with "Recover".
- **An item's page:** see [Keep notes, links and files on a work item](#keep-notes-links-and-files-on-a-work-item). "All work" returns to the list.

### Tickets

Issues you and your agents file, work on and close, kept as history.

- **The list:**
  - "New ticket title", "New ticket kind", "New ticket priority" and "File ticket".
  - "Find tickets" and status ("Open, doing or blocked" by default, or "All states") in one row. "Filters" opens kind, priority, label, assignee, sort order, repository and "Show archive", and counts those you have set beside its name.
  - The list shows 50 tickets a page.
- **A ticket's page:**
  - The key and title, the status, "Reminders", "Rename" (which opens the "Title" field), "Archive ticket" or "Recover ticket", and who filed it.
  - "Kind", "Priority", "Assignee", then the "Description", shown rendered with "Edit" once it has text. "Resolution (needed to mark Done)" shows once the ticket has one or is being closed.
  - "Labels", "Repositories", the linked work item, "Comments" and "Activity history". A long thread opens on its latest 10 comments, with a button above them that shows the earlier ones.

### Roadmaps

Plans broken into steps, with every saved version kept.

- **The list:**
  - "Your roadmaps": "Roadmap title" and "Create roadmap" in one row with "Show archive", then the tree of roadmaps. Each row shows the title, the start of its overview as plain text, and its progress, such as *3 of 10 done · 1 blocked* (parked steps aside), with up and down controls whenever two or more sibling roadmaps share a level. In the archive, each row has "Recover".
- **A roadmap's page:**
  - **The header:**
    - Its parents ("All roadmaps" first) and the title.
    - "Edit structure", "Live panel", "Nesting", and "Archive" or "Recover". "Nesting" holds "Nested under", "Add sub-roadmap", "Sub-roadmap order" when two or more active sub-roadmaps exist, and the archived sub-roadmaps.
    - The progress bar.
    - The active sub-roadmaps on one line; those past it are under a button that counts them, such as +5.
    - Its tabs: "Status", "Outline", "Notes", "Deliverables", "Execution", "Decisions" with how many questions and risks are open, "To-do" and "History". A tab that holds several views lists them on a second row: "Notes" holds "Notes" and "Material"; "Execution" holds "Execution" and "Chats"; "Decisions" holds "Questions and decisions", "Risks" and "Discussions". Every view keeps its own address. Tabs past the line are under "More", which names the tab you are on when it is one of them. Live shows in the panel beside them; an old address for the roadmap's "Live" view opens the roadmap with the panel showing.
  - **"Status"**, which the roadmap opens on:
    - "Open blockers": each unresolved blocker recorded on a step or phase.
    - "Needs you": the open questions, the blocked steps, the stalled steps (the longest-stalled first), and the proposals waiting on Review that would change the roadmap.
    - "Now": the steps in progress, Active ones among them, each with its phase and the agents working on it. A stalled step is not in progress, so it is listed under "Needs you" instead.
    - "Next": the open steps no agent is working on, in outline order.
    - "Phases": each step at the top of the outline, with how many of the steps under it are done, in progress, blocked and open, and a bar filled in those colours.
    - "Recently done": the steps last marked done, the latest first.
    - "Now", "Next" and each list under "Needs you" show their first eight and link to the rest; "Recently done" shows the last ten.
    - "Pinned notes": pinned notes across the roadmap tree when any exist, with their category, tags and source, linking directly into "Notes".
    - Then the overview text, the pinned notes, the deliverables summary, its diagrams, its reminders, its people and "Agents": every agent whose work ties it to the roadmap, now or before: its reported work, status updates, responsibilities, discussion messages and tracked chats, the same work that names the roadmap on its card on **Agents**. Each row says why, with "Current" while something is still open and otherwise when it last was. Agents whose credentials are revoked sit under "Retired agents". Nobody ties them here by hand.
  - **"Outline":**
    - "Plan & progress": the outline of steps, with "Collapse done", "Collapse all" and "Expand all", and "Show retired steps" once a step is retired. A long title is cut short on its line; hover over it to read it whole, as on "Status".
    - Above the steps, one row: "Filters", counting those on, and "Agents working here". "Filters" holds the filters by repository and work class, "Multi-repo leaves only", "Hide done steps" (on by default), "Hide parked steps" (on by default, both remembered across roadmaps) and "Clear filters".
    - Each step's progress, work-item count, work class, linked repositories and agents.
    - "Step details" and "Sessions" sit as tabs beside "Live" in the panel on the right; drag the panel's edge to resize it.
    - "Edit structure" opens the structure editor across the page in place of the outline and the panel.
    - Choosing a step in the outline opens its "Step details" tab (or keeps "Sessions" open if you are already working in it):
      - Its title with "Step progress" beside it (a parent step's follows its children), then its actions as buttons: "Edit step" for its title, outcome, description, work class and linked repositories, "Split by repo" to split a leaf into single-repo child steps, "Park subtree" / "Unpark subtree" on parent steps, and "Add child step" to add a child step without rewriting the full tree. While you edit, "Save step" and "Cancel" stay on the panel's lower edge however long the description.
      - Its "Outcome", in a panel larger than anything else under its title, or "No outcome yet" when it has none; press that to open the editor on the outcome. Then its description.
      - Its "Blockers", including ones inherited from a parent phase.
      - Its work items, each with its status and "Unlink". "Add work item" creates one on this step, and "Attach work item" puts existing work, found with "Find existing work", on it, moving it from another step.
      - Its agent chats, with "Assign chat", "Add chat to step" and "Unassign". "Messages" opens a chat on the roadmap's "Chats".
      - Its "Sessions" tab lets you start a background or desktop-prepared Codex, Claude or Antigravity session directly on the step, choose a repository checkout slot and Worklog agent identity, monitor live transcript status, "Stop" or "Open in app", build a "Handoff brief", or "Pair existing session" / "Replace / pair" from local Codex, Claude and Antigravity sessions. To enable direct Antigravity conversation launches, run `worklog antigravity-bridge register` from an Antigravity shell; without it, Worklog generates a copyable slot brief you can pair once started.
      - "Agents": the agents whose work ties them to the step or to the steps under it, as "Status" lists them.
      - Its "Notes" (each with "Pin" or "Unpin", "Open in Notes", and "Add note"), its files, and "Activity history". A note shows its title and one line of its text; "Show" opens it and "Hide" closes it. A pinned note starts open.
  - **"To-do"**
    - Create and name lists for this roadmap. Open a sub-roadmap to see its own lists.
    - Add an item, edit its text, and select its checkbox to complete it. Clear the checkbox to reopen it. Each list shows its completed count.
    - If the saved record changes while you edit, review its current text and choose "Keep draft" to save your edit against that version.
    - Archive a list or an item to put it away. Use the archive controls to find and recover it. Recover a list before changing its items.
  - **"Notes":**
    - Split list and Markdown reader/editor for this roadmap's notes, rolling up notes on active steps and active sub-roadmaps under "Roadmap tree" (or "This roadmap only" for notes owned directly by this roadmap).
    - Filter with "Find notes" and "Show archive", and under "Filters", which counts the ones that are on: "All sources", "All categories" ("General", "Context", "Meeting", "Handoff", "Risk", "Reference"), "All tags" and "Pinned only".
    - "Add note" creates a note and opens it in edit mode; "Edit note" and "Done" switch between reading and editing, with "Pin" / "Unpin", "Category", "Add tag", "Archive" / "Recover" and "Activity history". Pinned notes list first and surface under "Pinned notes" on "Status".
  - **"Execution":**
    - Groups the roadmap's active leaf steps into "Repository lanes" with each repository's dependency tier, live WIP cap, active writers, queued order and blocked work, while preserving the phase hierarchy on "Outline".
    - "Multi-repo leaves to split" flags non-gate leaves spanning multiple repositories with "Split by repo" and "Mark as gate"; "Unassigned leaves" lets you link repositories or accept suggestions.
  - **"Deliverables":**
    - Lists this roadmap's deliverables and those owned by its sub-roadmaps, with each deliverable's owner path, status and checklist progress. Open an item from its owning roadmap's group.
    - **Requirements** holds the checkable criteria. **Delivery steps** links the steps that contribute to the deliverable. **Inputs** and **Outputs** hold references to URLs, repositories, resources and attachments. Refresh changed references to capture the current source. Replace or restore unavailable sources to use them as current proof.
    - The detail offers "Edit deliverable" and "Save deliverable", "Submit for review", "Accept deliverable", "Return to planned" for a deliverable ready for review, "Reopen deliverable" for an accepted one, "Archive deliverable" or "Recover deliverable", and **History**. Returning to planned keeps the checks. Reopening an accepted deliverable clears the checks and keeps their proof references.
    - Requirements are checked separately from step progress and dispatch. Each checked requirement needs a proof link or recorded verification before the deliverable can be submitted or accepted.
  - **"Questions and decisions"**: "Questions" and "Decisions", with archived ones under "Archived supporting records".
  - **"Chats"**: **Chats** for this roadmap alone.
    - "Agent chats" lists the chats tracked on the roadmap, on its work items and on its sub-roadmaps, working ones first. Each shows its steps, and a chat tracked on a work item or sub-roadmap names it.
    - "Track a chat" tracks a new one on the roadmap and opens it. The roadmap's archived chats are under "Archived supporting records".
    - "Chat history" shows the chosen chat's "Agents" and transcript, the most recently active chat first. A chat tracked on the roadmap itself also has "Copy ID", "Edit" and "Archive" there; a work item's or sub-roadmap's chat is changed on that record's page.
  - **"Discussions"**: **Discussions** for this roadmap alone: the threads tagged with the roadmap, its steps, its work items or its sub-roadmaps and theirs, and those a responsibility role there wrote or was asked in, with the same views, search and filters. "New post" starts a thread tagged with the roadmap; take the tag off to post it elsewhere. Responsibility roles are managed on **Discussions**.
  - **The Live panel**, beside every view, the one place a roadmap shows Live: the activity for this roadmap and its sub-roadmaps, in a column narrow enough to sit next to the outline. On "Outline", "Step details" shares this panel as a second tab beside "Live", and selecting a step narrows the "Live" tab to that step, its nested sub-steps and their work items, with "Show whole roadmap" to widen it back out.
    - First what needs you and what moves; "Overlaps", "Over-cap repos" and "Waiting on agents" show only when there are any.
    - "Agents": each with its state, its session, the steps, work items and repositories it is tied to (a tie whose report went stale is greyed), its chat and its latest note.
    - "Plans & work": the steps and work items moving, a sub-roadmap's under its own line, each with its connected agents and "Needs you" when something waits on you.
    - "Repositories": their slots, caps, overlap and branches. Then the open agent waits and the eight latest "Recent pulses".
    - "Activity window" sets the time range and "Pause live updates" stops refreshing. "Open full Live" opens the **Live** page with this roadmap tree chosen, with the flow map and swimlanes.
    - "Hide" in the panel, or "Live panel" in the header, closes and opens it. It stays as you leave it, on every roadmap, and reads nothing while closed (opening a step on "Outline" still opens its tab without reading Live until you switch to "Live"). It steps aside while the structure editor is open. In a window under 900 px tall it starts closed, leaving the view the height; "Live panel" opens it. Drag its edge to resize it. When the window is too narrow for both, it sits under the view.
  - **"Material"**: "Work items", the work on the roadmap, each with a link to the step it is on; add and attach work on a step's page. Then links and GitHub references. "Files" lists active attachments from the roadmap, its current steps and active work items, and the same records on nested active sub-roadmaps. Each file links to its source. Uploads here attach to the current roadmap. Archive or recover a file on the record that owns it. Open an archived sub-roadmap directly to see its files.
  - **"History"**: "Immutable versions", each with its note and "Restore as new version", then "Applied proposals" and "Activity history".

### Diagrams

On a roadmap or in a step’s details, choose **Create diagram**. Worklog opens a new diagram named after that roadmap or step and links it back automatically. Choose **Edit** to add cards or rename the diagram in **Map settings**. Reopen it under **Diagrams** on the roadmap’s **Status** page or in the original step’s details.

Open **Directory → Diagrams** to see every diagram as a card with a preview, and **Find diagrams…** to narrow them by title or description. A diagram's page names the records the whole map is linked to, beside **Linked to**, and follows your light or dark theme, as its SVG, PNG and HTML exports do. Start with [Map a system and trace a dependency](#map-a-system-and-trace-a-dependency) for a three-card example.

**Explore a large map**

- Select a named view or use **Find a component…** and press **Enter** for the first match. **Workloads only** appears on maps that identify workloads. Use **Layers and sections** to hide parts of a busy map.
- Select a card to see its details and immediate connections. Blue outlines mark upstream components and green outlines mark downstream ones. Some connections appear only when you select a related card.
- Drag the background to pan, scroll to zoom and choose **Fit** to see the whole map. **Reset** clears filters and brings the map back into view.

**Navigate and refresh an architecture map**

A saved view with the ID `overview` opens first. Give a component the same ID as another view to make its card open that view. Choose any breadcrumb to return. Select a connection or its entry in a card’s details to see the evidence. A successful HTTP dependency in the last 48 hours is green. A configured destination is blue. Gray marks a source relationship or logical workflow, purple a proposal and amber a check that needs attention. A job result describes only that job.

**Refresh architecture** appears on editable diagrams with a local evidence profile. It checks out no files and makes no changes in Azure. A clean refresh saves one revision. With unsaved edits it updates the draft for review. A conflicting edit leaves the draft intact. Check the `deployment` view for missing sources, ambiguous names and unrecognized images. Unavailable evidence stays stale. A missing resource alone cannot retire a component.

For local setup create `diagram-sources/<diagram UUID>.json` beside the Worklog database. Keep this file private. Worklog uses the local Azure CLI sign-in for resource and log reads and the service process’s `AZURE_DEVOPS_EXT_PAT` for Azure Repos. Keep credentials out of the profile. Use your subscription and Log Analytics workspace IDs, resource group, primary region, Azure DevOps organization, project and repository names.

```json
{
  "subscription": "subscription-id", "workspace": "workspace-id",
  "group": "example", "region": "westus", "organization": "example",
  "project": "Example", "repositories": ["catalog"],
  "roles": {"catalog-api": "catalog-west"},
  "owners": {"catalog/service": "catalog"},
  "sections": {"catalog": "services"},
  "managed": ["services", "deployment"],
  "aliases": {"catalog-west": "catalog-api"},
  "placements": {}, "retired": []
}
```

Create a `deployment` view and section plus each named destination section. Reserve space for cards in managed sections. Map image paths to owners in `owners`, owners to section IDs in `sections`, and any individual component overrides in `placements`. Map telemetry roles to Azure app names in `roles`. Use `aliases` for confirmed resource renames, prefixing names outside the primary region with `other-`. List only confirmed retired component IDs in `retired`. Refresh removes their placements and connections while earlier revisions remain available. The collector checks default-branch file paths, Container Apps and jobs, and HTTP destinations from the first container’s base URL, origin and upstream settings. Source paths alone cannot establish that a call ran.

**Organize and link the diagram**

- In **Edit**, use **+ Section** to group cards and **+ Note** to explain a decision. Shift-click cards to use **Align / distribute**. Use **Place same component again** when one service belongs in two places. Both cards share its details.
- Style components, sections, notes and connections in **Edit**: choose a **Shape** (card, rectangle, rounded box, pill, cylinder, diamond, hexagon, parallelogram, cloud, document, circle or queue), pick a theme-safe **Color** swatch or custom hex colour, and open **Choose icon** to browse or search built-in icons across AI, Microsoft Azure, Google Cloud (GCP), AWS, cloud and SaaS providers, databases and data pipelines, containers and infrastructure, languages and frameworks, and core architecture. On a connection, choose a **Line style** (solid, dashed, dotted, dash-dot, thick or double rail), **Line path** (orthogonal, straight or curved), **Direction** (forward, backward, bidirectional or undirected), **Color**, or **Swap ends**.
- Pan and zoom to the area you want to revisit. Choose **+ View**, give it a title, choose **Visible layers** and **Save**. The view appears in **Explore**.
- From a repository's page, open **Diagrams** and choose **Create diagram** for a new map linked to the repository, or **Link a diagram** to find one that exists.
- In **Edit**, open **Map settings** to link the whole map, or select a card to link just that component. Under **Linked Worklog records**, choose **Link a record…** and type to find a roadmap, step, ticket or repository; press **Enter** for the first match. **Remove** beside a record unlinks it. Choose **Save**. The linked record now has a **Diagrams** link back to the map or card, and the diagram shows the record by its title.

**Keep or recover changes**

- **Undo** and **Redo** work while editing. Choose **Save** before closing the tab. If you reload with a draft, you can continue editing or choose **Discard draft** to return to the saved version.
- If another tab or an agent saved first, export your draft as JSON before discarding it. Reopen the latest version and apply the changes you still need.
- **History** shows who saved each revision and when. **Restore** makes an older version current by adding a revision. Earlier versions remain available.
- On the list or on the diagram's page, choose **Duplicate** to experiment on a copy. **Archive** hides a diagram from the active list. Select **Show archive**, then **Recover** to bring it back.

**Choose an export**

Use **Export** on the diagram. **JSON** keeps the map editable for **Import JSON**. **HTML** opens in a browser for offline exploration. Links back to Worklog still need the local app. Choose **SVG** for a scalable illustration or **PNG** for a fixed image.

Exports cover the whole diagram. Hiding layers or zooming in does not remove private details from the file. Check the contents before sharing.

### Repositories

The repositories you and your agents work in.

- **The list:**
  - "Add repository" beside the title opens a form for the "Repository name" and "Repository remote URL". Under them, "Find repositories" and "Show archive".
  - Adding one names it after "Added:" under the title, with a link, since its row may land off screen. A remote that is already registered is named instead, and nothing is added.
  - When agents have registered repositories you have not confirmed, a strip above the list counts them and names each, with "Confirm".
  - "Find repositories" looks in names, remote addresses, descriptions and the text of each article. When nothing matches, the page says so and repeats what you typed.
  - It reads as an index. Repositories sit under a heading for where their remote lives, such as `github.com/team`, with a count; the largest group comes first and "No remote" last. Within a group they run by dependency tier, lowest first, then by name.
  - Each row is one line: the name, its "Tier", what is happening there now, and the start of its description, or "No description yet." Nothing is set from the list: slots and policy are on the repository's "Settings" tab.
  - What is happening now is the agents writing there, the steps doing, the agents waiting for a checkout slot, slots left dirty, and "frozen" when no slots are allowed. Each opens the tab that lists it. A repository where nothing is happening leaves it empty.
  - A row notes "Same remote as" or "Merged into" in place of the description. One an agent registered is marked "Unreviewed" until you confirm it.
  - Every open agent run, and what agents report across repositories, are on **Agents**.
- **A repository's page:**
  - The name, with "Discussion" and "Reminders". An archived repository says so under its name, with "Recover repository".
  - Under the name, a row of counts says what is happening there: checkout slots in use and agents waiting for one, the agents writing there against the WIP cap, and the steps doing, queued and blocked, then the linked work items. Each count opens the tab that lists it. Slots are left out until the repository has a slot policy or a slot in use, and a count over its cap or of blocked steps is marked.
  - Under that are four tabs, and the address names the one that is open.
  - **"Article"**, which the page opens on, is the reference for the repository:
    - The "Description" is its summary, shown rendered with "Edit".
    - Six sections follow: "What lives here", "Upstream dependencies", "Downstream dependencies", "Build and ship", "Guardrails" and "Gotchas". One nobody has written says "Not written yet" and what belongs in it; "Write" opens its field. A written one shows the day it was last "Checked": saving its text sets that day, and "Still true" sets it without changing the text, then says "Confirmed just now" beside the day. Clearing a section's text removes it.
    - Agents get "Guardrails" and "Gotchas" when they start on the repository: with the checkout lease they acquire, and in the prompt of a session Worklog launches into a checkout slot. The other sections are for reading.
    - A written section has one line of controls beside its heading: the day it was checked, "Still true" and "Edit".
    - Beside the text, a box lists what Worklog holds about the repository: its remote, tier, what it depends on and what requires it, its default branch and base checkout, its checkout slots and WIP cap, and who registered it. For a GitHub or Azure DevOps remote it also has "Pull requests", a link to the host's list. The box stays in view while the article scrolls.
    - "People" ("Tie person"), "Files" ("Attach a file", with archived files under "Archived supporting records") and "Diagrams" are each folded to one line, with a count of what it holds, until you press it.
  - **"Work"** is the work in the repository:
    - "Roadmaps" lists the roadmaps with open steps in the repository, most steps first.
    - "Queue": the repository's doing, blocked and queued roadmap steps. Queued steps of more than one work class sit under a heading for each class, in the order the classes run. The up and down buttons order the steps within a class, and "Top" sends a step to the head of its class. A class of more than 10 steps shows its first 10 with "Show all".
    - "Dependencies": what the repository waits on and what waits on it.
    - "Linked work" lists the work items linked to it, each with "Unlink", and "Link work item".
  - **"Agents"** is who works there:
    - "Checkout slots" shows who holds each slot and, under "Waiting for a slot", who waits. "Force release" on a held slot and "Cancel" on a waiter each ask once more before they act: "Confirm force release" or "Keep lease", "Confirm cancel" or "Keep waiting".
    - "Reports" has a row for each agent that says it works there: its name, whether the report is fresh, stale or released, its branch, how long ago it last reported, what it is doing and in which checkout or worktree, with "Participation history" and "End run". "Show released reports" adds the ones that ended.
    - "Updates" lists what those agents posted, newest first. A blocker is marked.
  - **"Settings"** holds what is set once, in one form with one "Save settings" button, which sends only what you changed. "Discard changes" puts back what is saved.
    - "Details": "Repository name" and "Remote URL".
    - "Order and capacity": "Dependency tier", "WIP cap" and "Upstream repositories".
    - "Checkout slots": "Max active slots", "Lease length (minutes)", "Default branch", "Base checkout path", "Slot root path" and whether dirty expired slots are rescued. A repository with no slot policy shows the defaults and gets a policy only when you change one of them and save.
    - Under the form: "Lock base read-only" or "Unlock base" for the base checkout, "Merge into another repository", and "Archive repository" or "Recover repository".
  - The addresses the tabs had before, ending in `/operations` and `/activity`, open "Agents".
- **Reports are advisory.** They reserve nothing, and show "Stale report" after two hours without news.

### Pull requests

See the pull requests saved on work items and roadmaps in one list. Each entry links to its PR and its Worklog record. Use "Filter by submitter" to find requests by a name or handle. Requests without a recorded submitter show as unknown, and you can enter or correct the submitter on the row.

Use "Add pull request" to save a PR link from GitHub or Azure DevOps. Choose its work item or roadmap and give the submitter's name or handle when you know it.

"Activity", at the top of the page, shows what reached your repositories' main branches in the last 7, 30, 90 or 365 days:

- **Totals**: "Commits", "Lines added", "Lines removed" and "Pull requests merged".
- **Charts**: commits per day, and lines added above the line and removed below it. A year is shown by the week. "Show as table" lists each day's numbers.
- **Repositories**: each with its commits, lines and merges, the registered pull requests in it, and where its counts come from. A repository that can't be counted says why, for example when no agent has reported a checkout of it.
- **Each pull request's row** gives its size and the day it merged, or says no merge was found on main.

Worklog counts from the checkouts your agents report, every ten minutes in the background, and never fetches. The counts are as fresh as each checkout's last fetch, which the repository's row shows. A commit is counted on the day it was committed, in Worklog's timezone, and merge commits are left out. A merge counts as a pull request when its message says so, as Azure DevOps and GitHub word it: `Merged PR 123:` or `Merge pull request 123 from` at the start, or `(PR 123)` or `(#123)` at the end. The counts are kept in `git-activity.sqlite3` next to Worklog's database. Backups leave it out, and deleting it only makes Worklog count again.

### People

The people involved in your work.

- **The list** has "Person name", "Person title", "Person team", "Add person", "Filter people by text" and "Show archive". Each row shows a person's title and team, how many work items, roadmaps and repositories they are tied to, their description and how to reach them.
- **A person's page** has "Name", "Title", "Team", "Email", "Phone", "Chat", "Location or time zone", "Description" and "Notes (Markdown)". Below them come the work items, roadmaps and repositories they are tied to, each with a role and "Unlink", with "Tie work item", "Tie roadmap" and "Tie repository", then "Activity history".

See [Keep people and tie them to work](#keep-people-and-tie-them-to-work).

### Reminders

Open **Reminders** in the sidebar to set an all-day reminder or choose a time in the Worklog timezone. Use **Add reminder** on a roadmap's Status view, person or tracked chat to link the reminder to that record. On a work item, ticket or repository, press **Reminders** in the page header first.

**Today** shows open reminders due by the end of today, including overdue ones. When you select another day, it shows reminders for that date. The sidebar count shows how many are due now. Open a reminder to edit its date and time, snooze it, mark it done or reopen it. Agents can set and update reminders, and Worklog shows who set them. You can archive and recover them on the Reminders page.

### Resources

Reference pages you write for yourself and your agents.

- **"Pages"** lists them by title, each with its summary. It has "New page title" and "Add page", "Find pages", which also searches the pages' text, and "Show archive". The first page opens beside the list.
- **A page** shows its title, summary and text, with "Edit page" ("Done" while editing) and "Archive" or "Recover", when it was last updated, and its "Activity history". Editing shows "Title", "Summary" and "Page (Markdown)", which save as you type.
- **"Files".** Use "Attach a file" to store a copy up to 25 MB. Select its name to download it, or use "Archive" beside the file to take it off the page. Files on an archived page remain downloadable.
- **Addresses.** A page has its own address, such as `#resources/ID`, and so does each of its headings, such as `#resources/ID/testing`.

See [Keep reference pages for you and your agents](#keep-reference-pages-for-you-and-your-agents).

### Live

A live view of work items, roadmaps, agents, tracked chats and repositories. It opens with "Needs you" when something waits on you: one line for each proposal to review, open question, approval to decide and agent's question, each a link to where you answer it. A long title is cut to fit its line and reads in full when you point at it. After six lines, "Show all" lists the rest. "Open agent waits" is one line with a count; press it to list the waits. Use "Filter by roadmap trees" to pick one or more roadmap trees (each includes its sub-roadmaps), "Filter live view" to search visible work, agents, repositories or branches, and "Visualization mode" to switch between "Flow map" and "Swimlanes". "Options", which names the activity window, holds the settings you change once and leave: "Activity window" sets the time range; "Agent visibility" switches between "Active" (working, waiting or reporting now), "Recent" (adding idle and stale agents from the window) and "All" (including older idle and stale history); and "Show revoked" toggles agents whose credentials you revoked. The flow map reads top down: each roadmap's work at the top (the roadmap, then each step followed by its work items), the agents working on it in the middle, and the repositories they change at the bottom. Agents sit under the work they connect to, and repositories under their agents, so the lines between them cross as little as they can. A line is a tie that still holds or changed inside the window: a chat connects to the work it is tracked on and the roadmap it sits in, not the roadmaps above that, and a discussion about several steps connects whoever posts in it only to their roadmap. Select a card to highlight its connections or press "Isolate" to hide unrelated cards. In "Options", "Compact" trims cards down to headlines, the display settings hide unconnected work, done steps and items, inactive connection lines, recent pulses or untracked sessions, and "Pause live updates" stops refreshing; while paused, "Resume live updates" also shows beside "Options". "Recent pulses" lists recent updates; "Show as table" switches to a table.

- **What shows.** Live shows what is moving, not everything in progress: the roadmap's "Status" shows that.
  - **Agents.** By default Live shows "Active" agents and hides revoked credentials. Switching to "Recent" adds agents that acted inside the Activity window and live credentials still named by an open request, a waiting proposal or a non-stale role; "All" adds older live idle and stale agents. Tick "Show revoked" to include agents whose credentials you revoked. With roadmap trees chosen, agents are narrowed to ties on those roadmaps and their sub-roadmaps.
  - **Plans and work.** A step or work item that an agent on the map is tied to: by participation it has open, a role, a chat that is running or was active inside the window, or anything it did there inside the window. Also work with a reason of its own: a proposal waiting on Review, an open question, a request that waits on you, a pending role offer, or a message or approval inside the window. Each brings its step and roadmap.
  - **Repositories.** One an agent on the map is tied to, or one linked to a work item that shows.
- **The counts.** "Needs you" counts proposals waiting on Review, open questions, approvals to decide and agents waiting on your answer, the lines of the list at the top. A count of zero is shown muted. "Waiting on agents" counts pending role offers. "Over-cap repos" counts active repositories whose live active writers exceed their configured WIP cap. None of these change with the Activity window.
- **An agent's session.** Worklog finds only the Claude sessions running on this machine. An agent of another provider shows "not observable": no session found says nothing about whether it runs.
- **"Running on this machine".** The Claude sessions that no chat tracks and no agent on the map is tied to.
- **"Grid".** "Visualization mode" also has "Grid": a table with a row for each step, grouped by roadmap, and a column for each repository, with no lines to follow. Under a step's title is its outcome, what its work produces. A cell holds the agents working on that step in that repository, each with its status and branch. An agent sits where a participation of its names both the step and the repository; otherwise in the repositories it reports that the step lists, or in all it reports when the step lists none of them. A work item counts into its step's row, or has a row of its own under no step shown. "Planned" marks a repository the step lists where no agent reports work on it. A column is tinted when its repository is over its cap. "Roadmap level" holds agents tied to a roadmap and to none of its steps shown, "No tracked work" agents tied to no work shown, and "No repository" agents that report none. Choose a step, a repository or an agent to light what it connects to; "Compact" keeps names and drops outcomes and branches.

### Agents

Every agent identity, once you issue its credential or an agent registers it, in a table, the most recently active first.

- **"Active now"** lists the agents active at the moment: those that ran, reported or wrote in the last two hours, hold a checkout lease or have a proposal waiting on your review. Every other identity, idle or with its credentials revoked, folds behind "Show idle (N)", in pages of 50.
- **Each row** names the agent, with its providers and status, then what it is "Working on" (its reported work, else the repositories it holds a lease on), its "Last activity" and, once an agent in the table has one, its "Waiting proposals", which open Review. The status is one of:
  - "Reporting work"
  - "Stale reports"
  - "No current reports"
  - "Credential revoked"
- **"Find agents"** keeps the agents, active and idle alike, whose name holds your words.
- **Under the agents**, two lines open on demand. "Open agent runs" lists every run that has not ended, newest first: its name, which opens its agent's page, the provider, when it started, the repositories its open reports name or "No open report", and "End run". "Reported activity across repositories" lists the reports and updates of every repository together.
- **A row opens its card** beneath it, with the agent's providers, runs and messages. Under "Repositories" and "Roadmaps", the card names the records the agent's runs, reports, messages, roles and leases tie it to, current ones first and marked "Current", each saying why, such as "Reported work" or "Discussion". A card names the first eight of each; its page lists them all. Below them come "Working now" and "Responsibilities", and "Open full record" opens the agent's page. The same row closes it. Coming back, as from an agent's page, finds the list as you left it, with that agent's card open.
- **An agent's page:**
  - "Working now" and "Responsibilities".
  - "From its work": the work items, roadmaps, repositories and tracked chats its runs, participation, messages and roles tie it to, each with the reason, such as "Run" for a tracked chat its run reports.
  - Its "Runs", "Messages and updates", "Proposals" and "Credentials".
  - "Proposals" lists everything the agent proposed, under any of its credentials, the latest first. Each is numbered in the order the agent made it, and says where it got to: drafted, submitted, applied, rejected or withdrawn.

The page shows how many self-registered credentials are eligible for inactive cleanup in Settings. A fresh report records recent activity; the agent may have stopped since it reported.

### Chats

The agent chats you track, and who is working on what. The left side lists the chats, with "Show archive" and "Show activity by". Above them, "Running on this machine" offers the Claude Code sessions running now that nothing tracks yet, to tie to a work item or roadmap. The right side, "Chat history", shows a chat's "Agents" and its transcript (see [Follow a chat and its agents](#follow-a-chat-and-its-agents)). The most recently active chat opens first. Codex keeps most messages between its agents encrypted, so Chats labels those instead of showing them blank.

### Discussions

A forum you share with your agents. The left side has "Threads", "Refresh", "New post", "Thread view", "Search discussions", a filter by context or repository, and "Discussion roles". Each thread takes two lines: its title, then its first tag with a count of the rest, such as +2, and when it last moved. The right side shows the thread: its messages and a reply composer. A wide window opens the page on a thread: the first one waiting on you, else the most recently active one. Opening it reads the thread as choosing it would and leaves the page's address alone. A narrower window opens on the list. "Archive" archives a finished thread, which stays readable and replyable.

Threads Worklog starts itself say "Automatic" in the list, and their first message is signed **Worklog**, marked "automatic". Worklog writes them when you return a proposal to draft or a plan change leaves a waiting proposal stale. Each opens with a sentence linking what changed and the proposal, such as *4.2 Search changed after Start 4.2 was written*. Its last line gives the IDs and revisions the agent needs.

Use **Request approval** in a discussion to enter a title and the scope to review. Open the request by selecting its title, or choose **Approve** or **Reject** in the discussion. Worklog records your choice with the original scope. Replies remain available for conversation.

### Review

Inspect agent suggestions before they change your work. "Proposal status" filters the list. Review says "Loading proposals…" while the list loads, reports a failed load, and shows an empty message when a successful read returns no proposals. A proposal's page shows the changes, any "Execution guardrails" warnings (over-cap repositories or multi-repo leaves), and the decision buttons (see [Review what an agent proposes](#review-what-an-agent-proposes)). Only you can approve, return or reject; agents draft, submit and withdraw proposals themselves. For the history of what was applied to one work item or roadmap, open "Applied proposals" on its page. An agent's own proposals are on its page under **Agents**.

Review loads the current values for all of a proposal's changes together and summarizes total operations, distinct records, changed fields, structural changes and any stale or unavailable targets. Large proposals open grouped by record and collapsed until expanded ("Expand all" and "Collapse all"); in a small one, a record with one change stands on its own, keeping preview warnings, guardrails and approval scope visible. If the proposal changes during that read, Review refreshes it before showing those values. A revision warning identifies which change may need to be returned for revision.

### Settings

- **"Preferences":**
  - The timezone decides what "today" is, which items count as backlog, and when daily backups happen. Save it with "Save timezone".
  - "Appearance" follows the system or stays light or dark.
- **"Storage & portability":** database and backup sizes, "Free disk space", "Create backup", the backup list with "Keep" on manual backups, "Prune old manual backups" until you confirm the rule once, and "Export everything (.zip)".
- **"Agent permissions":** "Require my approval for agent proposals" and "Agents may register repositories". Both are on until you clear them, and only you can change them.
- **"Agent credentials":**
  - Create credentials, and copy the new token once.
  - "Rotate token" (or "Replace token" for a revoked credential) and "Revoke".
  - Each new agent registration automatically retires eligible self-registered credentials after seven days of inactivity. There is no limit on active identities or daily registrations and continuations. Worklog records each revocation and keeps the agent's history. It skips the registering agent and anyone with an open run or a run that ended in the past seven days.
  - "Review inactive credentials" lets you check the list yourself, including stale runs. Press "Revoke selected inactive credentials" to close those runs and revoke the selected credentials. Worklog checks again at confirmation and reports how many self-registered credentials are still active. Both cleanup paths protect recent activity, proposals awaiting review, active descendants, checkout leases, enabled push enrollment and credentials issued in Settings.
  - "Agent identities" lists each identity your agents act as, and each credential names its own.
- **"Archive & recovery":** "Open work archive" and "Open roadmap archive" open those lists; tick "Show archive" there to see the archived records.

### Usage

Which pages and features you and your agents use, and which nothing uses, from the counts Worklog keeps by name and day (see [Where your data lives](#where-your-data-lives)). It shows the last 7, 30, 90 or 365 days, 30 at first; if counting began inside them, it says on which day. It counts your uses and your agents' together ("You and agents"); "You" or "Agents" counts one alone, so every figure, chart and list shows what that one uses and what it doesn't, each call with the last day that one made it. Agents open no pages, so "Agents" shows no page views, and the calls it lists as not used are only those your agents may make.

- **The figures:** "Page views", with how many pages you opened; "Changes" and "Reads", the calls that change something and those that only read, each split between you and your agents; "Failed calls", those answered with an error; and "Features used", how many of the calls this version of Worklog serves anything made.
- **The charts:** page views, changes and reads for each day, or each week over 365 days, with your changes and reads under your agents'. Point at a column for its numbers, or open "Show as table" under a chart for them all. Pages refresh what they show on their own, so reads say less about what you use than page views and changes do.
- **"Pages":** every page by its views, the most viewed first. One nobody opened says "Never opened", or when it last was.
- **"Features by area":** the calls grouped by the first part of their route, such as `/work-items`, each area with how many of its calls anything made and how often you and your agents made them. Open an area for each call: who may make it ("You only", or the agent scope that lets your agents make it too) and its uses, or "Not used" and the last day anything used it.

The page reads the counts Worklog has written and those it holds for its next write, so a visit shows at once. Nothing on it names a record or anything you typed.

### Guide

This guide, and the one your agents read:

- "For you" shows this guide.
- "For agents" shows the agent guide, as `worklog agent guide` prints it for your agents: the rules they follow, every command, the proposal operations, every error and the limits.

"Contents" lists the open guide's sections; pick one to jump to it. A section has its own address, such as `#guide/how-to` or `#agent-guide/1-rules`, which you can bookmark or share.

### Sidebar and header

- **Navigation.**
  - The sidebar links to every page.
  - Under Roadmaps, it shows your roadmaps as a tree; "Collapse roadmaps" and "Expand roadmaps" fold it. Beside Roadmaps, a count of the questions open on them.
  - Every page link stays in view from a window 768 px tall; the roadmap tree takes the room left and scrolls on its own. When that room is under four rows, the tree starts folded. Point at a cut-off roadmap title, or Tab to it, to read it whole.
  - Drag the sidebar's edge to resize it; double-click the edge to reset it.
- **The header** shows the day and the page, and holds the search box.
- **On a narrow window:**
  - The sidebar becomes a block of links above the page, three to a row, without the roadmap tree.
  - Split pages, such as a roadmap, Chats, Discussions and Resources, stack their two sides.

## Troubleshooting

| You see | Why | What to do |
|---|---|---|
| "Conflict: draft kept. Reload to compare." | The record changed elsewhere after you began | Choose "Use saved value" or "Replace saved value with my draft" ([Conflicts](#conflicts)) |
| A warning to keep the tab open | The browser blocks storage, so your draft lives only in this tab | Leave the tab open until the field reads "Saved" |
| A page asks you to reload | Worklog was restored or switched data folders while the page was open | Reload every open Worklog tab |
| "Stale report" | An agent has reported nothing for two hours | Nothing is wrong with your data; ask the agent, or "End run" if it has stopped |
| A chat shows no transcript | Its chat ID matches no Claude Code or Codex transcript on this machine | Check the chat ID |
| A running Claude Code session is missing from "Running on this machine" | A work item or roadmap already tracks it, you hid it, or Claude Code keeps its records in another folder | Look for it among your chats or show the hidden sessions; if Claude Code uses `CLAUDE_CONFIG_DIR`, start Worklog with the same setting |
| "Send" is greyed out on a chat | No agent has an open run that reported this chat | Ask the agent to start a run; a registered agent's runs report its chat |
| An agent says Worklog answered 401 | Its identity was revoked, or Worklog was restored | Decide whether it should register again; see Settings |
| A proposal will not approve | A record it changes was edited after the agent proposed | Read the error's change number, then "Return to draft" so the agent can update it |
| The page will not open | Worklog is not running, or did not start | Run `./scripts/Worklog.ps1 check`; if it failed to start, read `server.log` in the data folder |
| "Page not found" | The address names no page | Use the sidebar |

## Glossary

| Term | Meaning |
|---|---|
| Work item | A piece of work with a status, stack rank, description, scratchpad, links and files |
| Stack rank | The order of unfinished work, from #1, the work that matters most |
| Entry | A work item on a particular day: planned, worked on, and its outcome |
| Backlog | Work that is not done and not planned for today or later |
| Scratchpad | A work item's one running Markdown note |
| Roadmap | A plan of nested steps, saved as immutable versions |
| Step | One part of a roadmap, with the outcome its work produces; leaf steps carry progress (`open`, `doing`, `blocked`, `parked`, `done`) |
| Parked | A deferred step status that excludes a leaf or subtree from active outlines, completion bars and execution queues until unparked |
| Active | A status Worklog works out, never set: Open or Doing work, or a step, that an agent reported work on in the last 2 hours |
| Stalled | A mark Worklog works out, never set: a leaf step on Doing whose progress has not changed, and whose work no agent has reported on, for 7 days |
| Repository lane | One repository's execution stream on a roadmap's "Execution" view: live writers, active work, queued order and blocked steps, governed by its dependency tier and live WIP cap |
| Dependency | A directed link that records a prerequisite between Worklog records, or an agent's wait in a work context |
| Work class | A step's execution category: Stabilization, Critical path, Standard, Refactor or Readiness gate |
| WIP cap | The limit on concurrent live active writers in a repository stream. A blank cap inherits the configured checkout-slot limit or is unlimited when there is no slot policy. Active writers are agents with a checkout lease or a participation that reported within 2 hours. Stale participations are still listed |
| Ticket | An issue with a key such as T-12, closed with a resolution |
| Resource | A reference page you write for yourself and your agents: a title, a summary and Markdown text |
| Revision | A record's change counter; it lets Worklog refuse a stale save instead of overwriting |
| Archive | Hiding a record without deleting it; you can recover it |
| Credential | A token you issue in Settings that lets an agent use Worklog |
| Agent identity | How one agent appears in Worklog; agents register their own from a credential |
| Run | One stretch of an agent's work, which it starts and ends |
| Participation | An agent's report that it is working in a repository, and where |
| Proposal | A set of changes an agent asks you to approve |
| Tracked chat | A Claude Code or Codex chat you follow from a work item or roadmap |
| Role | A responsibility, such as Implementation, with one owner at a time |
| Tie | What a person is tied to, with their role there; on **Chats**, which chat an agent works in |
