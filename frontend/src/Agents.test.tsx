import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { setDataContext } from "./api";
import { Agents } from "./Agents";
import type { AgentActivity, AgentDetail, AgentSummary } from "./apiTypes";

const roadmap = { id: "road-1", title: "Platform", archived: false };
const none = { items: [], total: 0 };
const summary: AgentSummary = {
  id: "agent-1",
  label: "Builder",
  active: true,
  createdAt: "2026-11-01T08:00:00Z",
  lastActivityAt: "2026-11-01T10:00:00Z",
  providers: ["claude"],
  openRuns: 1,
  runCount: 2,
  messageCount: 1,
  avatar: "teal-visor-antenna",
  working: [
    {
      participationId: "p-1",
      runId: "run-1",
      runName: "Implementation",
      description: "Writing routes",
      lastSeenAt: "2026-11-01T10:00:00Z",
      stale: false,
      item: {
        id: "item-1",
        title: "Build the API",
        status: "doing",
        archived: false,
        roadmapId: "roadmap-1",
      },
      stepId: null,
      roadmap,
      contexts: [
        {
          repositoryId: "repo-1",
          repositoryName: "Worklog",
          archived: false,
          checkoutPath: "",
          worktreePath: "",
          branch: "claude/api",
        },
      ],
    },
  ],
  roles: [
    {
      id: "role-1",
      label: "Review",
      contextType: "step",
      contextId: "step-1",
      contextTitle: "Web",
      roadmap,
      updatedAt: "2026-11-01T09:00:00Z",
    },
  ],
  repositories: {
    items: [
      {
        id: "repo-1",
        name: "Worklog",
        archived: false,
        via: ["participation"],
        current: true,
        lastAt: "2026-11-01T10:00:00Z",
      },
      {
        id: "repo-2",
        name: "Parser",
        archived: true,
        via: ["update", "message"],
        current: false,
        lastAt: "2026-10-20T09:00:00Z",
      },
    ],
    total: 2,
  },
  roadmaps: {
    items: [
      {
        ...roadmap,
        via: ["participation", "role"],
        current: true,
        lastAt: "2026-11-01T10:00:00Z",
      },
      {
        id: "road-2",
        title: "Docs",
        archived: false,
        via: ["message"],
        current: false,
        lastAt: "2026-10-21T09:00:00Z",
      },
    ],
    total: 2,
  },
  leases: 0,
  waitingProposals: 2,
  current: true,
};
const idle: AgentSummary = {
  ...summary,
  id: "agent-2",
  label: "Retired",
  active: false,
  lastActivityAt: null,
  providers: [],
  openRuns: 0,
  runCount: 0,
  messageCount: 0,
  avatar: null,
  working: [],
  roles: [],
  repositories: none,
  roadmaps: none,
  waitingProposals: 0,
  current: false,
};
const quiet: AgentSummary = {
  ...idle,
  id: "agent-3",
  label: "Reviewer",
  active: true,
  avatar: "red-dots-antenna",
};
const chat = {
  id: "chat-1",
  chatId: "c0ffee",
  title: "Fix session",
  provider: "claude",
  model: "opus",
  archived: false,
  ownerType: "item" as const,
  ownerId: "item-1",
  ownerTitle: "Build the API",
};
const tie = { lastAt: "2026-11-01T10:00:00Z" };
const detail: AgentDetail = {
  ...summary,
  credentials: [
    {
      id: "cred-2",
      label: "Builder",
      createdAt: "2026-11-01T08:00:00Z",
      revoked: false,
      registeredBy: { id: "agent-0", label: "Shared agents" },
      chatId: "7d3c1f2a-5b6e-4f10-9a8b-1c2d3e4f5a6b",
    },
    {
      id: "cred-1",
      label: "Builder",
      createdAt: "2026-10-01T08:00:00Z",
      revoked: true,
      registeredBy: null,
      chatId: null,
    },
  ],
  runs: {
    items: [
      {
        id: "run-1",
        agentId: "agent-1",
        credentialId: "cred-2",
        clientRunKey: "key",
        displayName: "Implementation",
        provider: "claude",
        externalChatId: "c0ffee",
        revision: 1,
        createdAt: "2026-11-01T09:00:00Z",
        updatedAt: "2026-11-01T09:00:00Z",
        endedAt: null,
        endReason: null,
        chats: [chat],
      },
    ],
    total: 1,
  },
  workItems: {
    items: [
      {
        id: "item-1",
        title: "Build the API",
        status: "doing",
        archived: false,
        roadmap,
        via: ["participation", "chat"],
        current: true,
        ...tie,
      },
    ],
    total: 1,
  },
  roadmaps: {
    items: [{ ...roadmap, via: ["role", "message"], current: true, ...tie }],
    total: 1,
  },
  repositories: {
    items: [
      {
        id: "repo-1",
        name: "Worklog",
        archived: true,
        via: ["update"],
        current: false,
        ...tie,
      },
    ],
    total: 3,
  },
  chats: {
    items: [{ ...chat, via: ["run"], current: true, ...tie }],
    total: 1,
  },
};
const activity: AgentActivity[] = [
  {
    kind: "message",
    id: "m-1",
    createdAt: "2026-11-01T10:00:00Z",
    text: "Starting on the plan",
    truncated: true,
    discussionId: "d-1",
    discussionTitle: "Plan",
    chatId: "c0ffee",
    chats: [{ id: "chat-1", title: "Fix session" }],
  },
  {
    kind: "update",
    id: "u-1",
    createdAt: "2026-11-01T09:30:00Z",
    text: "Waiting on review",
    truncated: false,
    updateKind: "blocker",
    runName: "Implementation",
    participationId: "p-1",
    item: { id: "item-1", title: "Build the API" },
    contexts: [
      {
        repositoryId: "repo-1",
        repositoryName: "Worklog",
        archived: false,
        checkoutPath: "",
        worktreePath: "",
        branch: "",
      },
    ],
  },
];
function show(component: React.ReactNode) {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      {component}
    </QueryClientProvider>,
  );
}
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status });
const page = <T,>(items: T[]) => ({
  items,
  total: items.length,
  limit: 200,
  offset: 0,
});
const inactive = {
  days: 7,
  activeCount: 1,
  items: [{ id: "eligible", agentId: "agent-1", label: "Builder" }],
};
/**
 * The registry, as the page reads it: the current agents, the idle ones, an agent's page and its
 * activity. A name in `q` keeps the agents whose label holds it, as the server does.
 */
function serve(current: AgentSummary[], rest: AgentSummary[] = []) {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const path = String(input);
    if (path.endsWith("/credentials/inactive")) return json(inactive);
    if (path.includes("/activity")) return json(page(activity));
    if (path.includes("/proposals")) return json(page([]));
    if (!path.includes("/agents?")) return json(detail);
    const q = new URL(path, "http://x").searchParams.get("q") ?? "";
    const named = (agents: AgentSummary[]) =>
      agents.filter((a) => a.label.toLowerCase().includes(q.toLowerCase()));
    const [now, idle] = [named(current), named(rest)];
    return json({
      ...page(path.includes("current=false") ? idle : now),
      currentTotal: now.length,
      idleTotal: idle.length,
    });
  });
}
const requested = () =>
  vi.mocked(fetch).mock.calls.map(([input]) => String(input));
const row = (name: string) =>
  screen.getByRole("button", { name: new RegExp("^" + name) });
const card = (name: string) => screen.findByRole("article", { name });
beforeEach(() => {
  vi.restoreAllMocks();
  setDataContext("agents-test-" + crypto.randomUUID());
});

it("leaves the Waiting proposals column out while no agent in the table has one", async () => {
  serve([{ ...quiet, current: true, leases: 1, waitingProposals: 0 }], []);
  show(<Agents />);
  const active = await screen.findByRole("table", { name: "Active agents" });
  expect(
    within(active)
      .getAllByRole("columnheader")
      .map((head) => head.textContent),
  ).toEqual(["Agent", "Working on", "Last activity"]);
});

it("opens on the active agents in a table: who, what they are on, when last active, waiting proposals", async () => {
  const user = userEvent.setup();
  serve([summary, { ...quiet, current: true, leases: 1 }], [idle]);
  show(<Agents />);
  const active = await screen.findByRole("table", { name: "Active agents" });
  expect(requested()).toContain("/api/v1/agents?current=true&limit=200&q=");
  // Idle agents are folded away and not read until asked for.
  expect(requested().some((path) => path.includes("current=false"))).toBe(false);
  expect(await screen.findByText(/1 inactive credential eligible/)).toBeInTheDocument();
  expect(
    within(active)
      .getAllByRole("columnheader")
      .map((head) => head.textContent),
  ).toEqual(["Agent", "Working on", "Last activity", "Waiting proposals"]);
  const [builder, reviewer] = within(active).getAllByRole("row").slice(1);
  expect(within(builder).getByRole("rowheader")).toHaveTextContent(
    /^BuilderclaudeReporting work$/,
  );
  expect(
    within(builder).getByRole("link", { name: "Build the API" }),
  ).toHaveAttribute("href", "#work/item-1");
  expect(builder).toHaveTextContent("Build the API · Platform");
  expect(within(builder).getByRole("time")).toHaveAttribute(
    "dateTime",
    "2026-11-01T10:00:00Z",
  );
  expect(within(builder).getByRole("link", { name: "2" })).toHaveAttribute(
    "href",
    "#review",
  );
  // A lease holder with nothing reported says how many leases it holds.
  expect(reviewer).toHaveTextContent("Holds 1 lease");
  expect(reviewer).toHaveTextContent("No activity yet");
  expect(screen.getByRole("heading", { name: /^Active now/ })).toHaveTextContent(
    "Active now 2",
  );
  // No card is open, and no pager or card count stands in for the table.
  expect(screen.queryByRole("article")).not.toBeInTheDocument();
  expect(screen.queryByText(/^Card \d+ of/)).not.toBeInTheDocument();

  const more = screen.getByRole("button", { name: "Show idle (1)" });
  expect(more).toHaveAttribute("aria-expanded", "false");
  await user.click(more);
  const rest = await screen.findByRole("table", { name: "Idle agents" });
  expect(requested()).toContain(
    "/api/v1/agents?current=false&limit=50&offset=0&q=",
  );
  expect(within(rest).getByRole("rowheader")).toHaveTextContent(
    /^RetiredProvider unspecifiedCredential revoked$/,
  );
  expect(within(rest).getAllByRole("row")[1]).toHaveTextContent(
    "Nothing reported",
  );
  await user.click(screen.getByRole("button", { name: "Hide idle (1)" }));
  expect(
    screen.queryByRole("table", { name: "Idle agents" }),
  ).not.toBeInTheDocument();
});

it("opens an agent's card beneath its row, with the repositories and roadmaps its work ties it to", async () => {
  const user = userEvent.setup();
  serve([summary]);
  show(<Agents />);
  await screen.findByRole("table", { name: "Active agents" });
  expect(row("Builder")).toHaveAttribute("aria-expanded", "false");
  await user.click(row("Builder"));
  expect(row("Builder")).toHaveAttribute("aria-expanded", "true");
  const opened = await card("Builder");
  expect(opened.closest("td")).toHaveAttribute(
    "id",
    row("Builder").getAttribute("aria-controls"),
  );
  expect(opened).toHaveTextContent("claude · 1 open of 2 runs · 1 message");
  expect(
    within(opened).getByText("Reporting work", { exact: true }),
  ).toBeVisible();
  expect(within(opened).getByRole("link", { name: "Builder" })).toHaveAttribute(
    "href",
    "#agents/agent-1",
  );
  expect(
    within(opened).getByRole("link", { name: "Open full record" }),
  ).toHaveAttribute("href", "#agents/agent-1");
  const repositories = within(opened).getByRole("region", {
    name: "Repositories",
  });
  const [now, before] = within(repositories).getAllByRole("listitem");
  expect(now).toHaveTextContent(/^WorklogCurrentReported work$/);
  expect(before).toHaveTextContent("Parser (archived)");
  expect(before).toHaveTextContent("Status update · Discussion");
  const roadmaps = within(opened).getByRole("region", { name: "Roadmaps" });
  expect(roadmaps).toHaveTextContent("Reported work · Responsibility");
  const work = within(opened).getByRole("list", { name: "Reported work" });
  expect(
    within(work).getByRole("link", { name: "Worklog · claude/api" }),
  ).toHaveAttribute("href", "#repositories/repo-1");
  const roles = within(opened).getByRole("list", { name: "Responsibilities" });
  expect(within(roles).getByRole("link", { name: "Web" })).toHaveAttribute(
    "href",
    "#roadmaps/road-1/step-1",
  );
  // The same button closes it.
  await user.click(row("Builder"));
  expect(screen.queryByRole("article")).not.toBeInTheDocument();
});

it("finds agents by name among the active and the idle alike", async () => {
  const user = userEvent.setup();
  serve([summary], [idle, quiet]);
  show(<Agents />);
  await screen.findByRole("table", { name: "Active agents" });
  const find = screen.getByRole("searchbox", { name: "Find agents" });
  await user.type(find, "re");
  // Neither active agent's name holds it; two idle names do.
  expect(
    await screen.findByText("No active agent matches that name."),
  ).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Show idle (2)" }));
  const rest = await screen.findByRole("table", { name: "Idle agents" });
  expect(within(rest).getAllByRole("row")).toHaveLength(3);
  expect(requested()).toContain(
    "/api/v1/agents?current=false&limit=50&offset=0&q=re",
  );
  await user.clear(find);
  await user.type(find, "nowhere");
  expect(
    await screen.findByText("No active agent matches that name."),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: /^Show idle|^Hide idle/ }),
  ).not.toBeInTheDocument();
});

it("says so when no agent is active now, with the idle ones a click away", async () => {
  serve([], [idle, quiet]);
  show(<Agents />);
  expect(
    await screen.findByText(/^No agent is active now/),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Show idle (2)" }),
  ).toBeInTheDocument();
});

it("comes back to the list as it was left, or with the card of the agent whose page was open", async () => {
  const user = userEvent.setup();
  serve([summary, { ...quiet, current: true }], [idle]);
  const first = show(<Agents />);
  await screen.findByRole("table", { name: "Active agents" });
  await user.click(row("Reviewer"));
  first.unmount();

  const again = show(<Agents />);
  expect(await card("Reviewer")).toBeInTheDocument();
  // An idle agent's card comes back with the search and the idle list it was found in.
  await user.type(screen.getByRole("searchbox", { name: "Find agents" }), "ret");
  await user.click(await screen.findByRole("button", { name: "Show idle (1)" }));
  await screen.findByRole("table", { name: "Idle agents" });
  await user.click(row("Retired"));
  again.unmount();

  const back = show(<Agents />);
  expect(await card("Retired")).toBeInTheDocument();
  expect(screen.getByRole("searchbox", { name: "Find agents" })).toHaveValue(
    "ret",
  );
  await user.clear(screen.getByRole("searchbox", { name: "Find agents" }));
  back.unmount();

  const agentPage = show(<Agents selected="agent-1" />);
  await screen.findByRole("heading", { name: "Builder", level: 1 });
  agentPage.unmount();
  show(<Agents />);
  expect(await card("Builder")).toBeInTheDocument();
});

it("names the first repositories and roadmaps on a card and leaves the rest to the agent's page", async () => {
  const user = userEvent.setup();
  const many = Array.from({ length: 10 }, (_, n) => ({
    id: "repo-" + n,
    name: "Repository " + n,
    archived: false,
    via: ["update" as const],
    current: false,
    lastAt: "2026-11-01T10:00:00Z",
  }));
  serve([{ ...summary, repositories: { items: many, total: 12 } }]);
  show(<Agents />);
  await screen.findByRole("table", { name: "Active agents" });
  await user.click(row("Builder"));
  const repositories = within(await card("Builder")).getByRole("region", {
    name: "Repositories",
  });
  expect(repositories).toHaveTextContent(/^Repositories 12/);
  expect(within(repositories).getAllByRole("listitem")).toHaveLength(8);
  expect(
    within(repositories).getByRole("link", { name: "4 more on its page" }),
  ).toHaveAttribute("href", "#agents/agent-1");
});

it("explains an empty registry", async () => {
  serve([]);
  show(<Agents />);
  expect(await screen.findByText(/No agents yet/)).toBeInTheDocument();
  expect(screen.queryByRole("table")).not.toBeInTheDocument();
});

it("shows an agent's ties with their reasons, runs, messages and updates", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
    String(input).includes("/activity") ? json(page(activity)) : json(detail),
  );
  show(<Agents selected="agent-1" />);
  expect(
    await screen.findByRole("heading", { name: "Builder" }),
  ).toBeInTheDocument();
  const work = screen.getByRole("region", { name: "Work items" });
  expect(within(work).getByText("Current")).toBeInTheDocument();
  expect(within(work).getByText("Reported work")).toBeInTheDocument();
  expect(within(work).getByText("Tracked chat")).toBeInTheDocument();
  const roadmaps = screen.getByRole("region", { name: "Roadmaps" });
  expect(within(roadmaps).getByText("Responsibility")).toBeInTheDocument();
  expect(within(roadmaps).getByText("Discussion")).toBeInTheDocument();
  const repositories = screen.getByRole("region", { name: "Repositories" });
  expect(repositories).toHaveTextContent("Worklog (archived)");
  expect(repositories).toHaveTextContent("Showing 1 of 3.");
  expect(within(repositories).queryByText("Current")).not.toBeInTheDocument();
  const chats = screen.getByRole("region", { name: "Tracked chats" });
  expect(
    within(chats).getByRole("link", { name: "Fix session" }),
  ).toHaveAttribute("href", "#chats/chat-1");
  expect(chats).toHaveTextContent("claude · opus · Build the API");
  expect(
    screen.getByRole("button", { name: "End run Implementation" }),
  ).toBeInTheDocument();

  const feed = screen.getByRole("region", { name: "Messages and updates" });
  expect(
    await within(feed).findByRole("link", { name: "Plan" }),
  ).toHaveAttribute("href", "#discussions/d-1");
  expect(feed).toHaveTextContent("Starting on the plan…");
  expect(within(feed).getByText("Blocker")).toBeInTheDocument();
  expect(feed).toHaveTextContent("Waiting on review");
  const registrar = screen.getByRole("link", { name: "Shared agents" });
  expect(registrar).toHaveAttribute("href", "#agents/agent-0");
  expect(registrar.parentElement).toHaveTextContent(
    /^Registered by Shared agents for chat 7d3c1f2a-5b6e-4f10-9a8b-1c2d3e4f5a6b .* · Active$/,
  );
  expect(screen.getByText(/^Issued/)).toHaveTextContent("· Revoked");
  expect(screen.getByRole("link", { name: "Settings" })).toHaveAttribute(
    "href",
    "#settings",
  );
});

it("says which repositories a lease holder holds, and why on its card", async () => {
  const user = userEvent.setup();
  const leased: AgentSummary = {
    ...summary,
    id: "agent-lease",
    label: "Lease Runner",
    working: [],
    leases: 1,
    repositories: {
      items: [
        {
          id: "repo-lease",
          name: "RuntimeCommon",
          archived: false,
          via: ["lease"],
          current: true,
          lastAt: "2026-11-01T10:00:00Z",
        },
      ],
      total: 1,
    },
  };
  serve([leased]);
  show(<Agents />);
  const active = await screen.findByRole("table", { name: "Active agents" });
  expect(within(active).getAllByRole("row")[1]).toHaveTextContent(
    "Holds RuntimeCommon",
  );
  await user.click(row("Lease Runner"));
  const opened = await card("Lease Runner");
  expect(
    within(opened).getByRole("link", { name: "RuntimeCommon" }),
  ).toHaveAttribute("href", "#repositories/repo-lease");
  expect(opened).toHaveTextContent("Checkout lease");
});

it("lists every open run under the agents once asked: whose it is, when it began, where it reports", async () => {
  const user = userEvent.setup();
  const open = {
    id: "run-1",
    agentId: "agent-1",
    credentialId: "credential-1",
    clientRunKey: "key-1",
    displayName: "Implementation",
    provider: "claude",
    externalChatId: null,
    revision: 3,
    createdAt: "2026-11-01T09:00:00Z",
    updatedAt: "2026-11-01T10:00:00Z",
    endedAt: null,
    endReason: null,
  };
  const left = {
    ...open,
    id: "run-2",
    displayName: "Left open",
    provider: "",
    revision: 1,
  };
  const context = { repositoryId: "repo-1", branch: "claude/api" };
  const writes: { path: string; body: unknown }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const path = String(input);
    if (init?.method === "POST") {
      writes.push({ path, body: JSON.parse(String(init.body)) });
      return json({ ...left, endedAt: "2026-11-01T11:00:00Z" });
    }
    if (path.endsWith("/credentials/inactive")) return json(inactive);
    if (path.includes("/agent-runs?")) return json(page([open, left]));
    // Two reports of one run in the same repository name it once.
    if (path.includes("/participations?runId=run-1"))
      return json(page([{ contexts: [context] }, { contexts: [context] }]));
    if (path.includes("/participations?")) return json(page([]));
    if (path.includes("/coordination-updates?")) return json(page([]));
    if (path.endsWith("/repositories/repo-1"))
      return json({ id: "repo-1", name: "Worklog", archived: false });
    return json({ ...page([summary]), currentTotal: 1, idleTotal: 0 });
  });
  show(<Agents />);
  await screen.findByRole("table", { name: "Active agents" });
  // The runs are read when asked for.
  expect(requested().some((path) => path.includes("/agent-runs"))).toBe(false);
  await user.click(screen.getByText("Open agent runs"));
  const list = await screen.findByRole("region", { name: "Open agent runs" });
  const [first, second] = await within(list).findAllByRole("article");
  expect(
    within(first).getByRole("link", { name: "Implementation" }),
  ).toHaveAttribute("href", "#agents/agent-1");
  expect(first).toHaveTextContent("claude · Started");
  expect(within(first).getByRole("time")).toHaveAttribute(
    "datetime",
    "2026-11-01T09:00:00Z",
  );
  const where = await within(first).findAllByRole("link", { name: "Worklog" });
  expect(where).toHaveLength(1);
  expect(where[0]).toHaveAttribute("href", "#repositories/repo-1");
  // A run that reports nowhere says so: the one to end when its agent has stopped.
  expect(await within(second).findByText("No open report")).toBeVisible();
  expect(second).toHaveTextContent("Provider unspecified · Started");
  await user.click(
    within(second).getByRole("button", { name: "End run Left open" }),
  );
  expect(writes).toEqual([]);
  await user.click(
    within(second).getByRole("button", { name: "Confirm end run" }),
  );
  expect(writes).toEqual([
    { path: "/api/v1/agent-runs/run-2/end", body: { revision: 1 } },
  ]);
  // What the runs report, across every repository, is the next fold, also read when asked for.
  expect(
    requested().some((path) => path.includes("/coordination-updates")),
  ).toBe(false);
  await user.click(screen.getByText("Reported activity across repositories"));
  await screen.findByText("Show released reports");
  expect(
    requested().some((path) => path.includes("/coordination-updates")),
  ).toBe(true);
});
