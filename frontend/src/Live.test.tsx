import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { LiveSnapshot } from "./apiTypes";

const mocks = vi.hoisted(() => ({ useData: vi.fn() }));
vi.mock("./hooks", () => ({ useData: mocks.useData }));
import { Live } from "./Live";

const lastRead = (prefix: string) =>
  mocks.useData.mock.calls.filter(([path]) => String(path).startsWith(prefix)).at(-1);

const snapshot: LiveSnapshot = {
  generatedAt: "2026-11-14T12:00:00Z",
  windowMinutes: 60,
  roadmapId: null,
  roadmapTitle: null,
  summary: {
    activeAgents: 2,
    workingChats: 1,
    activeWorkItems: 1,
    activeSteps: 1,
    activeRepos: 1,
    repoOverlaps: 1,
    overCapRepos: 0,
    pendingRequests: 1,
    waitingOnAgents: 3,
    waitingProposals: 1,
    openQuestions: 2,
    pendingApprovals: 0,
    agentsAwaitingAnswer: 0,
    needsYou: 4,
  },
  needsYou: [],
  roadmaps: [
    { id: "road-1", title: "Ship Worklog", parentId: null, openQuestions: 2 },
    { id: "road-1-sub", title: "Live sub-plan", parentId: "road-1", openQuestions: 0 },
    { id: "road-2", title: "Watershed ops", parentId: null, openQuestions: 1 },
  ],
  work: [
    {
      id: "step-1",
      kind: "step",
      title: "Visualize agent work",
      status: "doing",
      roadmapId: "road-1",
      roadmapTitle: "Ship Worklog",
      parentId: null,
      stepTitle: null,
      rank: 1,
      outcome: "One picture of who works on what, and where",
      repositoryIds: ["repo-1"],
      openQuestions: 2,
      waitingProposals: 1,
      waitingProposalIds: ["proposal-1"],
      agentCount: 1,
      needsYou: true,
      href: "#roadmaps/road-1/steps/step-1",
    },
    {
      id: "item-1",
      kind: "item",
      title: "Build the live canvas",
      status: "waiting",
      roadmapId: "road-1",
      roadmapTitle: "Ship Worklog",
      parentId: "step-1",
      stepTitle: "Visualize agent work",
      rank: 2,
      outcome: "",
      repositoryIds: [],
      openQuestions: 0,
      waitingProposals: 0,
      waitingProposalIds: [],
      agentCount: 1,
      needsYou: false,
      href: "#work/item-1",
    },
  ],
  agents: [
    {
      id: "agent-1",
      label: "Canvas builder",
      avatar: "teal-visor-antenna",
      active: true,
      state: "working",
      declaredState: "reporting",
      sessionState: "working",
      providers: ["codex"],
      model: "gpt",
      registeredById: null,
      registeredByLabel: null,
      openRuns: 1,
      openParticipations: 1,
      roles: ["Frontend owner"],
      chats: [
        {
          id: "chat-1",
          chatId: "session-1",
          title: "Live implementation",
          provider: "codex",
          model: "gpt",
          working: true,
          lastAt: "2026-11-14T11:59:00Z",
          href: "#chats/chat-1",
        },
      ],
      lastAt: "2026-11-14T11:59:00Z",
      latestNote: "Wiring the flow map",
      href: "#agents/agent-1",
    },
    {
      id: "agent-2",
      label: "Reviewer",
      avatar: "amber-dots-bare",
      active: true,
      state: "waiting",
      declaredState: "none",
      sessionState: "waiting",
      providers: ["claude"],
      model: "opus",
      registeredById: "agent-1",
      registeredByLabel: "Canvas builder",
      openRuns: 1,
      openParticipations: 0,
      roles: [],
      chats: [],
      lastAt: "2026-11-14T11:55:00Z",
      latestNote: "Waiting for review",
      href: "#agents/agent-2",
    },
  ],
  untrackedSessions: [
    {
      sessionId: "untracked-1",
      hostSessionId: null,
      name: "Local Claude session",
      state: "working",
      entrypoint: "claude",
      cwd: "C:/Worklog",
      model: "opus",
      startedAt: "2026-11-14T11:30:00Z",
    },
  ],
  repositories: [
    {
      id: "repo-1",
      name: "Worklog",
      url: "https://example.test/worklog",
      unreviewed: true,
      discussionId: "discussion-1",
      branches: ["visualize-live", "review-live"],
      agentCount: 2,
      overlapCount: 2,
      wipCap: null,
      effectiveWipCap: null,
      tier: null,
      doingStepCount: 0,
      overWipCap: false,
      maxActiveLeases: 2,
      activeLeases: 2,
      queuedLeases: 1,
      dirtySlots: 0,
      rescuedLeases: 0,
      baseReadonly: true,
      lastAt: "2026-11-14T11:59:00Z",
      href: "#repositories/repo-1",
    },
  ],
  workEdges: [
    {
      id: "work-edge-1",
      agentId: "agent-1",
      workId: "step-1",
      workKind: "step",
      via: ["participation"],
      active: true,
      stale: false,
      lastAt: "2026-11-14T11:59:00Z",
    },
  ],
  repoEdges: [
    {
      id: "repo-edge-1",
      agentId: "agent-1",
      repositoryId: "repo-1",
      via: ["participation"],
      branch: "visualize-live",
      worktreePath: "C:/Worklog",
      active: true,
      stale: false,
      lastAt: "2026-11-14T11:59:00Z",
    },
  ],
  commEdges: [
    {
      id: "comm-1",
      fromKind: "person",
      fromId: "local-user",
      fromLabel: "You",
      toKind: "agent",
      toId: "agent-1",
      toLabel: "Canvas builder",
      kind: "ack_request",
      status: "pending",
      label: "Review requested",
      discussionId: "discussion-1",
      messageId: "message-1",
      lastAt: "2026-11-14T11:58:00Z",
      href: "#discussions/discussion-1",
    },
    {
      id: "comm-2",
      fromKind: "agent",
      fromId: "agent-1",
      fromLabel: "Canvas builder",
      toKind: "agent",
      toId: "agent-2",
      toLabel: "Reviewer",
      kind: "role_offer",
      status: "active",
      label: "Review handoff",
      discussionId: "discussion-1",
      messageId: "message-2",
      lastAt: "2026-11-14T11:57:00Z",
      href: "#discussions/discussion-1",
    },
  ],
  lanes: [
    {
      id: "lane-1",
      agentId: "agent-1",
      label: "Visualize agent work",
      workId: "step-1",
      workKind: "step",
      repositoryId: "repo-1",
      repositoryName: "Worklog",
      branch: "visualize-live",
      startedAt: "2026-11-14T11:20:00Z",
      endedAt: null,
      lastSeenAt: "2026-11-14T11:59:00Z",
      stale: false,
      href: "#roadmaps/road-1/steps/step-1",
    },
  ],
  pulses: [
    {
      id: "pulse-2",
      kind: "role_handoff",
      at: "2026-11-14T11:55:00Z",
      actorKind: "agent",
      actorId: "agent-2",
      actorLabel: "Reviewer",
      targetActorId: "agent-1",
      targetActorLabel: "Canvas builder",
      workId: "item-1",
      workTitle: "Build the live canvas",
      repositoryId: null,
      repositoryName: null,
      discussionId: "discussion-1",
      proposalId: null,
      summary: "Accepted the review handoff",
      href: "#discussions/discussion-1",
    },
    {
      id: "pulse-1",
      kind: "message",
      at: "2026-11-14T11:50:00Z",
      actorKind: "agent",
      actorId: "agent-1",
      actorLabel: "Canvas builder",
      targetActorId: "local-user",
      targetActorLabel: "You",
      workId: "step-1",
      workTitle: "Visualize agent work",
      repositoryId: "repo-1",
      repositoryName: "Worklog",
      discussionId: "discussion-1",
      proposalId: null,
      summary: "Asked for a review",
      href: "#discussions/discussion-1",
    },
  ],
};

beforeEach(() => {
  window.localStorage.clear();
  mocks.useData.mockReset();
  mocks.useData.mockReturnValue({ data: snapshot, error: null, isPending: false });
});

/** The Options panel, opened if it is not open yet (UI roadmap step 3.4). */
async function openOptions(user: ReturnType<typeof userEvent.setup>) {
  if (!screen.queryByRole("dialog", { name: "Live options" })) {
    await user.click(screen.getByRole("button", { name: /^Options/ }));
  }
  return screen.getByRole("dialog", { name: "Live options" });
}

describe("Live", () => {
  it("renders the flow top down with provenance, relative age, overlap, active connections and pulses", () => {
    const { container } = render(<Live />);
    expect(screen.getByRole("button", { name: "Flow map" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Plans & work")).toBeInTheDocument();
    expect(screen.getByText("Visualize agent work", { selector: ".live-card h3" })).toBeInTheDocument();
    expect(screen.getByText("Working")).toBeInTheDocument();
    expect(screen.getByText("1m ago")).toBeInTheDocument();
    expect(screen.getAllByText(/Declared:/, { selector: ".live-provenance" })[0]).toHaveTextContent("reporting");
    expect(screen.getByText("Worklog", { selector: ".live-repo-tier h3" })).toBeInTheDocument();
    expect(screen.getByText("Slots 2/2")).toBeInTheDocument();
    expect(screen.getByText("+1 queued")).toBeInTheDocument();
    expect(screen.getByText("Base locked")).toBeInTheDocument();
    expect(screen.getByText("Overlap: 2 agents")).toBeInTheDocument();
    expect(screen.getByText("visualize-live")).toBeInTheDocument();
    expect(screen.getByText("Recent pulses", { selector: ".live-pulses h2" })).toBeInTheDocument();
    // Active line mode draws active work/repo edges and pending comm edges by default.
    const paths = [...container.querySelectorAll("path[data-edge-id]")];
    expect(paths).toHaveLength(3);
    for (const path of paths) expect(path.getAttribute("d")).toMatch(/^M .+ [CQ] /);
    expect(container.querySelector('[data-edge-id="work-edge-1"]')).toHaveAttribute(
      "d",
      "M 150.0 168.0 C 150.0 218.0, 410.0 218.0, 410.0 268.0",
    );
  });

  it("isolates connected nodes, opens deep links, and clears the selection", async () => {
    const user = userEvent.setup();
    const { container } = render(<Live />);
    const chatLink = screen.getByRole("link", { name: "Live implementation" });
    fireEvent.keyDown(chatLink, { key: "Enter" });
    expect(container.querySelector('[data-node-key="agent:agent-1"]')).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByRole("complementary", { name: "Selection inspector" })).not.toBeInTheDocument();
    await user.click(container.querySelector('[data-node-key="work:step-1"]')!);
    expect(screen.getByRole("complementary", { name: "Selection inspector" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open step" })).toHaveAttribute("href", "#roadmaps/road-1/steps/step-1");
    expect(screen.getByRole("link", { name: "Review proposal" })).toHaveAttribute("href", "#review/proposal-1");
    expect(container.querySelector('[data-node-key="agent:agent-2"]')).toHaveClass("is-dimmed");
    expect(container.querySelector('[data-node-key="agent:agent-1"]')).toHaveClass("is-highlighted");
    // Pressing Isolate hides unrelated cards instead of merely dimming them.
    await user.click(screen.getByRole("button", { name: "Isolate" }));
    expect(container.querySelector('[data-node-key="agent:agent-2"]')).toBeNull();
    expect(container.querySelector('[data-node-key="agent:agent-1"]')).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(screen.queryByRole("complementary", { name: "Selection inspector" })).not.toBeInTheDocument();
    expect(container.querySelector('[data-node-key="agent:agent-2"]')).not.toBeNull();
    expect(container.querySelector(".live-card.is-dimmed")).toBeNull();
  });

  it("steps through recent pulses and returns to live", async () => {
    const user = userEvent.setup();
    const { container, rerender } = render(<Live />);
    await user.click(screen.getByRole("button", { name: "Previous pulse" }));
    expect(screen.getByText("Accepted the review handoff", { selector: ".live-inspector strong" })).toBeInTheDocument();
    expect(container.querySelector('[data-node-key="agent:agent-2"]')).toHaveClass("is-highlighted");
    await user.click(screen.getByRole("button", { name: "Previous pulse" }));
    expect(screen.getByText("Asked for a review", { selector: ".live-inspector strong" })).toBeInTheDocument();
    expect(container.querySelector('[data-node-key="agent:agent-1"]')).toHaveClass("is-highlighted");
    expect(container.querySelector('[data-edge-id="work-edge-1"]')).toHaveClass("is-highlighted");
    expect(container.querySelector('[data-edge-id="comm-1"]')?.parentElement).toHaveClass("is-highlighted");
    mocks.useData.mockReturnValue({
      data: {
        ...snapshot,
        pulses: [
          { ...snapshot.pulses[0], id: "pulse-3", at: "2026-11-14T11:59:00Z", summary: "A newer pulse arrived" },
          ...snapshot.pulses,
        ],
      },
      error: null,
      isPending: false,
    });
    rerender(<Live />);
    expect(screen.getByText("Asked for a review", { selector: ".live-inspector strong" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next pulse" }));
    expect(screen.getByText("Accepted the review handoff", { selector: ".live-inspector strong" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Live now" }));
    expect(screen.queryByRole("complementary", { name: "Selection inspector" })).not.toBeInTheDocument();
  });

  it("switches to time-scaled agent swimlanes", async () => {
    const user = userEvent.setup();
    render(<Live />);
    await user.click(screen.getByRole("button", { name: "Previous pulse" }));
    await user.click(screen.getByRole("button", { name: "Previous pulse" }));
    await user.click(screen.getByRole("button", { name: "Swimlanes" }));
    const lanes = screen.getByRole("region", { name: "Agent activity swimlanes" });
    expect(within(lanes).getByText("Canvas builder")).toBeInTheDocument();
    expect(within(lanes).getByTitle("Visualize agent work / Worklog / visualize-live")).toHaveAttribute("href", "#roadmaps/road-1/steps/step-1");
    expect(within(lanes).getByTitle("Visualize agent work / Worklog / visualize-live")).toHaveClass("is-highlighted");
    expect(within(lanes).getAllByTitle("Review requested").length).toBeGreaterThan(0);
  });

  it("switches to a grid of steps by repository with the agents in its cells", async () => {
    const user = userEvent.setup();
    const { container } = render(<Live />);
    await user.click(screen.getByRole("button", { name: "Grid" }));
    expect(screen.getByRole("button", { name: "Grid" })).toHaveAttribute("aria-pressed", "true");
    expect(container.querySelector(".live-canvas")).toBeNull();
    const grid = screen.getByRole("region", { name: "Steps by repository" });
    expect(within(grid).getByRole("columnheader", { name: /Worklog/ })).toHaveTextContent("Slots 2/2");
    // Each roadmap's row names the repositories again, for when the header has scrolled away.
    const roadmapRow = within(grid).getByRole("rowheader", { name: "Ship Worklog" }).closest("tr")!;
    expect(within(roadmapRow).getAllByRole("cell").map((cell) => cell.textContent)).toEqual([
      "Worklog",
      "No repository",
    ]);
    const step = within(grid).getByRole("rowheader", { name: /Visualize agent work/ });
    expect(step).toHaveTextContent("One picture of who works on what, and where");
    expect(step).toHaveTextContent("Needs you");
    // The work item under the step counts into the step's row.
    expect(within(grid).queryByText("Build the live canvas")).not.toBeInTheDocument();
    const cells = within(step.closest("tr")!).getAllByRole("cell");
    expect(within(cells[0]).getByRole("button", { name: /Canvas builder/ })).toHaveTextContent(
      "Working · visualize-live",
    );
    expect(cells[1]).toBeEmptyDOMElement();
    // An agent tied to no work sits in the last row, under no repository.
    expect(within(grid).getByRole("columnheader", { name: "No repository" })).toBeInTheDocument();
    const loose = within(grid).getByRole("rowheader", { name: "No tracked work" }).closest("tr")!;
    expect(
      within(within(loose).getAllByRole("cell")[1]).getByRole("button", { name: /Reviewer/ }),
    ).toBeInTheDocument();

    // Selecting a step opens the inspector, lights who works on it and fades the rest.
    await user.click(within(step).getByRole("button", { name: /Visualize agent work/ }));
    expect(screen.getByRole("complementary", { name: "Selection inspector" })).toBeInTheDocument();
    expect(within(step).getByRole("button", { name: /Visualize agent work/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(step).toHaveClass("is-highlighted");
    expect(within(grid).getByRole("button", { name: /Canvas builder/ })).toHaveClass("is-highlighted");
    expect(within(grid).getByRole("button", { name: /Reviewer/ })).toHaveClass("is-dimmed");
    await user.click(within(grid).getByRole("button", { name: /Reviewer/ }));
    expect(within(grid).getByRole("button", { name: /Reviewer/ })).toHaveAttribute("aria-pressed", "true");

    // Compact keeps who and where, and drops the outcome and each agent's second line.
    await user.click(within(await openOptions(user)).getByRole("checkbox", { name: "Compact" }));
    expect(within(grid).getByRole("rowheader", { name: /Visualize agent work/ })).not.toHaveTextContent(
      "One picture",
    );
    expect(within(grid).getByRole("button", { name: /Canvas builder/ })).not.toHaveTextContent(
      "visualize-live",
    );
  });

  it("marks a repository a step plans that nobody works in, and tints one over its cap", async () => {
    const user = userEvent.setup();
    mocks.useData.mockReturnValue({
      data: {
        ...snapshot,
        work: [{ ...snapshot.work[0], repositoryIds: ["repo-1", "repo-2"] }],
        repositories: [
          snapshot.repositories[0],
          {
            ...snapshot.repositories[0],
            id: "repo-2",
            name: "Contracts",
            effectiveWipCap: 1,
            overWipCap: true,
            overlapCount: 0,
          },
        ],
      },
      error: null,
      isPending: false,
    });
    render(<Live />);
    await user.click(screen.getByRole("button", { name: "Grid" }));
    const grid = screen.getByRole("region", { name: "Steps by repository" });
    const contracts = within(grid).getByRole("columnheader", { name: /Contracts/ });
    expect(contracts).toHaveClass("is-over-cap");
    const step = within(grid).getByRole("rowheader", { name: /Visualize agent work/ });
    const cells = within(step.closest("tr")!).getAllByRole("cell");
    expect(cells[1]).toHaveTextContent("Planned");
    expect(cells[1]).toHaveClass("is-over-cap");
    expect(cells[0]).not.toHaveTextContent("Planned");
  });

  it("filters to specific roadmap trees, toggles old/revoked agents, and updates polling state", async () => {
    // Every 15 seconds, not 5 (audit 3.7, P7): each poll reads the whole live picture.
    const user = userEvent.setup();
    render(<Live />);
    expect(lastRead("/live?")).toEqual([
      "/live?windowMinutes=60&includeIdle=false&includeRevoked=false",
      15_000,
      { keepPrevious: true },
    ]);
    expect(lastRead("/dependencies/waits")?.[1]).toBe(15_000);

    // Select a single roadmap tree -> uses roadmapId so cache matches RoadmapLivePanel.
    await user.click(screen.getByRole("button", { name: "Filter by roadmap trees" }));
    const picker = screen.getByRole("dialog", { name: "Roadmap trees filter" });
    await user.click(within(picker).getByRole("button", { name: "Expand Ship Worklog" }));
    expect(within(picker).getByRole("checkbox", { name: /Live sub-plan/ })).toBeInTheDocument();
    await user.click(within(picker).getByRole("checkbox", { name: /Ship Worklog/ }));
    expect(lastRead("/live?")?.[0]).toBe(
      "/live?windowMinutes=60&includeIdle=false&includeRevoked=false&roadmapId=road-1",
    );
    expect(lastRead("/dependencies/waits")?.[0]).toBe("/dependencies/waits?roadmapId=road-1");
    // Child under selected parent is covered and disabled.
    expect(within(picker).getByRole("checkbox", { name: /Live sub-plan/ })).toBeDisabled();

    // Selecting a second tree switches to multi-tree roadmapIds.
    await user.click(within(picker).getByRole("checkbox", { name: /Watershed ops/ }));
    expect(lastRead("/live?")?.[0]).toBe(
      "/live?windowMinutes=60&includeIdle=false&includeRevoked=false&roadmapIds=road-1&roadmapIds=road-2",
    );
    expect(lastRead("/dependencies/waits")?.[0]).toBe(
      "/dependencies/waits?roadmapIds=road-1&roadmapIds=road-2",
    );
    await user.keyboard("{Escape}");

    // The settings changed once and left sit behind Options, which names the window.
    const options = await openOptions(user);
    await user.click(within(options).getByRole("button", { name: "15m" }));
    expect(lastRead("/live?")?.[0]).toContain("windowMinutes=15");
    expect(screen.getByRole("button", { name: /^Options/ })).toHaveTextContent("Options 15m");
    await user.click(
      within(within(options).getByRole("group", { name: "Agent visibility" })).getByRole("button", { name: "All" }),
    );
    expect(lastRead("/live?")?.[0]).toContain("includeIdle=true");
    await user.click(within(options).getByRole("checkbox", { name: "Show revoked" }));
    expect(lastRead("/live?")?.[0]).toContain("includeRevoked=true");

    await user.click(within(options).getByRole("button", { name: "Pause live updates" }));
    expect(lastRead("/live?")?.[1]).toBeUndefined();
    expect(lastRead("/dependencies/waits")?.[1]).toBeUndefined();
    // Paused is the exception: the way back is in the row as well as in Options.
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Live options" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Resume live updates" }));
    expect(lastRead("/live?")?.[1]).toBe(15_000);
    expect(lastRead("/dependencies/waits")?.[1]).toBe(15_000);
  });

  it("supports compact mode, branch capping, display cleanup options, search, and KPI filtering", async () => {
    const user = userEvent.setup();
    mocks.useData.mockReturnValue({
      data: {
        ...snapshot,
        work: [
          ...snapshot.work,
          {
            ...snapshot.work[0],
            id: "step-done",
            title: "Completed migration",
            status: "done",
            agentCount: 1,
            needsYou: false,
          },
        ],
        agents: [
          ...snapshot.agents,
          {
            ...snapshot.agents[1],
            id: "agent-idle",
            label: "Idle veteran",
            state: "idle",
            sessionState: null,
          },
        ],
        repositories: [
          {
            ...snapshot.repositories[0],
            branches: ["b1", "b2", "b3", "b4", "b5"],
          },
        ],
        workEdges: [
          ...snapshot.workEdges,
          {
            ...snapshot.workEdges[0],
            id: "work-edge-done",
            workId: "step-done",
          },
        ],
      },
      error: null,
      isPending: false,
    });
    const { container } = render(<Live />);
    // Default cleanup hides idle agents and done steps, and caps repo branches on cards to 3.
    expect(screen.queryByText("Idle veteran")).not.toBeInTheDocument();
    expect(screen.queryByText("Completed migration")).not.toBeInTheDocument();
    expect(screen.getByText("+2 more")).toBeInTheDocument();

    // Clicking the repo card reveals all 5 branches in the inspector.
    await user.click(container.querySelector('[data-node-key="repo:repo-1"]')!);
    const inspector = screen.getByRole("complementary", { name: "Selection inspector" });
    expect(within(inspector).getByText("b5")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear selection" }));

    // Reveal pills bring hidden items back cleanly.
    await user.click(screen.getByRole("button", { name: /1 idle\/stale hidden/i }));
    expect(screen.getByText("Idle veteran")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /1 done hidden/i }));
    expect(screen.getByText("Completed migration", { selector: ".live-card h3" })).toBeInTheDocument();

    // Compact mode hides secondary card prose.
    const menu = await openOptions(user);
    await user.click(within(menu).getByRole("checkbox", { name: "Compact" }));
    expect(container.querySelector(".live-canvas")).toHaveClass("is-compact");
    expect(container.querySelector(".live-provenance")).toBeNull();
    await user.click(within(menu).getByRole("checkbox", { name: "Compact" }));

    // Options controls connection lines and recent pulses too.
    await user.click(within(menu).getByRole("button", { name: "Focus only" }));
    expect(container.querySelectorAll("path[data-edge-id]")).toHaveLength(0);
    await user.click(within(menu).getByLabelText("Show recent pulses"));
    expect(screen.queryByText("Recent pulses", { selector: ".live-pulses h2" })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");

    // Text filter matches across agents/work/repos.
    await user.type(screen.getByRole("searchbox", { name: "Filter live view" }), "Reviewer");
    expect(screen.getByText("Reviewer", { selector: ".live-card h3" })).toBeInTheDocument();
    expect(screen.queryByText("Idle veteran")).not.toBeInTheDocument();
    await user.clear(screen.getByRole("searchbox", { name: "Filter live view" }));

    // Clicking Needs you KPI tile filters to work/agents that need the person.
    await user.click(screen.getByRole("button", { name: "Needs you" }));
    expect(screen.getByText("Visualize agent work", { selector: ".live-card h3" })).toBeInTheDocument();
  });

  it("opens on the roadmap its address names, as picking it would, and leaves the address #live", () => {
    location.hash = "#live/road-1";
    render(<Live openRoadmapId="road-1" />);
    expect(lastRead("/live?")?.[0]).toBe(
      "/live?windowMinutes=60&includeIdle=false&includeRevoked=false&roadmapId=road-1",
    );
    // The tree shows as a chosen filter the person can remove, with the picker still there.
    expect(screen.getByRole("button", { name: /Ship Worklog/ })).toHaveAttribute(
      "title",
      "Remove roadmap tree: Ship Worklog",
    );
    expect(screen.getByRole("button", { name: "Filter by roadmap trees" })).toBeInTheDocument();
    expect(location.hash).toBe("#live");
  });

  it("pins embedded mode to its roadmap without a selector", () => {
    render(<Live roadmapId="road-pinned" embedded />);
    expect(screen.queryByRole("button", { name: "Filter by roadmap trees" })).not.toBeInTheDocument();
    expect(lastRead("/live?")?.[0]).toBe(
      "/live?windowMinutes=60&includeIdle=false&includeRevoked=false&roadmapId=road-pinned",
    );
    expect(lastRead("/dependencies/waits")?.[0]).toBe("/dependencies/waits?roadmapId=road-pinned");
    expect(screen.queryByRole("heading", { name: "Live", level: 1 })).not.toBeInTheDocument();
  });

  it("exposes active connections and pulses as tables", async () => {
    const user = userEvent.setup();
    render(<Live />);
    await user.click(screen.getByText("Show as table"));
    const detail = screen.getByText("Show as table").closest("details")!;
    expect(within(detail).getByRole("heading", { name: "Active connections" })).toBeInTheDocument();
    expect(within(detail).getByRole("columnheader", { name: "Connection" })).toBeInTheDocument();
    expect(within(detail).getByRole("heading", { name: "Recent pulses" })).toBeInTheDocument();
    expect(within(detail).getAllByRole("link", { name: "Open record" })).toHaveLength(2);
  });

  it("keeps what waits on the person apart from what waits on agents", () => {
    const { container } = render(<Live />);
    const tiles = Object.fromEntries(
      [...container.querySelectorAll(".live-summary > div")].map((tile) => [
        tile.querySelector("dt")?.textContent,
        tile.querySelector("dd")?.textContent,
      ]),
    );
    expect(tiles["Needs you"]).toBe("4");
    expect(tiles["Waiting on agents"]).toBe("3");
  });

  it("says a session is not observable only for an agent Worklog cannot find sessions for", async () => {
    const user = userEvent.setup();
    mocks.useData.mockReturnValue({
      data: {
        ...snapshot,
        agents: [
          { ...snapshot.agents[0], sessionState: null, state: "reporting" },
          { ...snapshot.agents[1], sessionState: null, state: "idle" },
          { ...snapshot.agents[1], id: "agent-3", label: "Unknown", providers: [], sessionState: null, state: "idle" },
        ],
      },
      error: null,
      isPending: false,
    });
    const { container } = render(<Live />);
    // Switch to Recent so idle agents are shown alongside reporting ones.
    await user.click(within(await openOptions(user)).getByRole("button", { name: /^Recent$/ }));
    const session = (id: string) =>
      container.querySelector(`[data-node-key="agent:${id}"] .live-provenance`)?.textContent;
    expect(session("agent-1")).toContain("Session: not observable");
    expect(session("agent-2")).toContain("Session: no local session");
    expect(session("agent-3")).toContain("Session: no local session");
  });

  it("keeps the bow of communication lines bounded however many there are", async () => {
    const user = userEvent.setup();
    mocks.useData.mockReturnValue({
      data: {
        ...snapshot,
        commEdges: Array.from({ length: 30 }, (_, index) => ({
          ...snapshot.commEdges[1],
          id: `comm-many-${index}`,
        })),
      },
      error: null,
      isPending: false,
    });
    const { container } = render(<Live />);
    const lines = within(await openOptions(user)).getByRole("group", { name: "Connection lines" });
    await user.click(within(lines).getByRole("button", { name: "All" }));
    const bows = [...container.querySelectorAll(".comm-edge path")].map((path) => {
      const [, fromY, , controlY] = path.getAttribute("d")!.match(/-?\d+(\.\d+)?/g)!.map(Number);
      return controlY - fromY;
    });
    expect(bows).toHaveLength(30);
    // Below the agents, and never as deep as the gap down to the repositories.
    expect(Math.min(...bows)).toBeGreaterThan(0);
    expect(Math.max(...bows)).toBeLessThanOrEqual(82);
  });

  it("groups each step with its items, puts worked-on roadmaps nearest the agents, and orders agents and repositories under what they connect to", async () => {
    const user = userEvent.setup();
    const work = (id: string, kind: "roadmap" | "step" | "item", parentId: string | null) => ({
      ...snapshot.work[1],
      id,
      kind,
      title: `Work ${id}`,
      roadmapId: "road-1",
      parentId,
      stepTitle: kind === "item" ? `Work ${parentId}` : null,
      href: `#work/${id}`,
    });
    const workEdge = (agentId: string, workId: string) => ({ ...snapshot.workEdges[0], id: `${agentId}-${workId}`, agentId, workId });
    const repoEdge = (agentId: string, repositoryId: string) => ({ ...snapshot.repoEdges[0], id: `${agentId}-${repositoryId}`, agentId, repositoryId });
    mocks.useData.mockReturnValue({
      data: {
        ...snapshot,
        // The server sends a roadmap's steps, then its items.
        work: [
          work("road-1", "roadmap", null),
          work("step-a", "step", null),
          work("step-b", "step", null),
          work("item-b", "item", "step-b"),
          work("item-a", "item", "step-a"),
          // A roadmap nobody works on moves ahead, away from the agents.
          { ...work("road-2", "roadmap", null), roadmapId: "road-2", agentCount: 0 },
        ],
        agents: [{ ...snapshot.agents[0], id: "agent-x" }, { ...snapshot.agents[1], id: "agent-y" }],
        repositories: [{ ...snapshot.repositories[0], id: "repo-p" }, { ...snapshot.repositories[0], id: "repo-q", name: "Other" }],
        workEdges: [workEdge("agent-x", "item-b"), workEdge("agent-y", "step-a"), workEdge("agent-y", "item-a")],
        repoEdges: [repoEdge("agent-x", "repo-p"), repoEdge("agent-y", "repo-q")],
        commEdges: [],
      },
      error: null,
      isPending: false,
    });
    const { container } = render(<Live />);
    // Reveal the unconnected roadmap so its tier placement is verified too.
    await user.click(screen.getByRole("button", { name: /1 quiet work hidden/i }));
    const order = (tier: string) =>
      [...container.querySelectorAll(`.${tier} [data-node-key]`)].map((node) => node.getAttribute("data-node-key"));
    expect(order("live-work-tier")).toEqual(["work:road-2", "work:road-1", "work:step-a", "work:item-a", "work:step-b", "work:item-b"]);
    expect(order("live-agent-tier")).toEqual(["agent:agent-y", "agent:agent-x"]);
    expect(order("live-repo-tier")).toEqual(["repo:repo-q", "repo:repo-p"]);
    expect(screen.getByText("Under Work step-a")).toBeInTheDocument();
    // Two lines into one card arrive side by side, not on one point.
    const end = (id: string) => container.querySelector(`[data-edge-id="${id}"]`)!.getAttribute("d")!.split(" ").slice(-2).join(" ");
    expect(end("agent-y-step-a")).not.toBe(end("agent-y-item-a"));
  });
  it("leads with what needs the person, one linked line per record, before the controls and tiles", async () => {
    const user = userEvent.setup();
    const item = (kind: "proposal" | "question" | "approval" | "answer", n: number) => ({
      kind,
      id: `${kind}-${n}`,
      title: `${kind} ${n}`,
      who: kind === "question" ? null : "Builder",
      where: kind === "question" ? "Ship Worklog" : kind === "approval" ? "Release thread" : null,
      at: "2026-11-14T11:00:00Z",
      href: `#${kind}/${n}`,
    });
    const needsYou = [
      item("proposal", 1),
      item("question", 1),
      item("approval", 1),
      item("answer", 1),
      ...[2, 3, 4].map((n) => item("answer", n)),
    ];
    mocks.useData.mockReturnValue({ data: { ...snapshot, needsYou }, error: null, isPending: false });
    const { container } = render(<Live />);
    const list = screen.getByRole("region", { name: /Needs you/ });
    expect(screen.getByRole("heading", { name: "Needs you 7" })).toBeInTheDocument();
    // First on the page: before the toolbar and the tiles.
    const toolbar = container.querySelector(".live-toolbar")!;
    expect(list.compareDocumentPosition(toolbar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const rows = within(list).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      "Proposal to reviewproposal 1from Builder",
      "Open questionquestion 1on Ship Worklog",
      "Approval to decideapproval 1Builder asks in Release thread",
      "Agent's questionanswer 1Builder asked",
      "Agent's questionanswer 2Builder asked",
      "Agent's questionanswer 3Builder asked",
    ]);
    expect(within(rows[0]).getByRole("link", { name: "proposal 1" })).toHaveAttribute("href", "#proposal/1");
    await user.click(within(list).getByRole("button", { name: "Show all 7" }));
    expect(within(list).getAllByRole("listitem")).toHaveLength(7);
    await user.click(within(list).getByRole("button", { name: "Show fewer" }));
    expect(within(list).getAllByRole("listitem")).toHaveLength(6);
  });

  it("shows no Needs you list when nothing waits, and mutes the tiles that are zero", () => {
    const { container } = render(<Live />);
    expect(screen.queryByRole("region", { name: /Needs you/ })).toBeNull();
    const zero = [...container.querySelectorAll(".live-summary > div.is-zero dt")].map(
      (tile) => tile.textContent,
    );
    expect(zero).toEqual(["Over-cap repos"]);
  });

  it("keeps the toolbar to the roadmaps, the filter, the view and Options", () => {
    const { container } = render(<Live />);
    const toolbar = container.querySelector(".live-toolbar") as HTMLElement;
    expect(within(toolbar).getAllByRole("button").map((button) => button.textContent)).toEqual([
      expect.stringContaining("All roadmaps"),
      "Flow map",
      "Swimlanes",
      "Grid",
      "Options 1h",
    ]);
    expect(within(toolbar).getByRole("searchbox", { name: "Filter live view" })).toBeInTheDocument();
    expect(within(toolbar).queryByRole("checkbox")).toBeNull();
  });

  it("folds the agent waits to one line with a count until they are asked for", () => {
    const wait = {
      id: "wait-1",
      dependent: { type: "agent", id: "agent-1", title: "Builder" },
      prerequisite: { type: "item", id: "item-1", title: "Publish the contract" },
      context: null,
      condition: "The contract version is published.",
    };
    mocks.useData.mockImplementation((path: string) =>
      String(path).startsWith("/dependencies/waits")
        ? { data: { items: [wait] }, error: null, isPending: false }
        : { data: snapshot, error: null, isPending: false },
    );
    render(<Live />);
    const waits = screen.getByRole("region", { name: "Open agent waits" });
    const toggle = within(waits).getByRole("button", { name: /^Open agent waits/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveTextContent("Open agent waits 1");
    expect(within(waits).queryByText("Publish the contract")).toBeNull();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(within(waits).getByRole("link", { name: "Publish the contract" })).toHaveAttribute(
      "href",
      "#work/item-1",
    );
    expect(within(waits).getByText("The contract version is published.")).toBeInTheDocument();
    // This browser keeps the choice: the list is open when the page is next drawn.
    cleanup();
    render(<Live />);
    expect(
      within(screen.getByRole("region", { name: "Open agent waits" })).getByRole("button", {
        name: /^Open agent waits/,
      }),
    ).toHaveAttribute("aria-expanded", "true");
    localStorage.clear();
    mocks.useData.mockReset();
  });

  it("holds the agent waits back until the live picture has loaded, so nothing lands above them", () => {
    mocks.useData.mockReturnValue({ data: undefined, error: null, isPending: true });
    const { rerender } = render(<Live />);
    expect(screen.getByText("Reading current activity...")).toBeInTheDocument();
    expect(lastRead("/dependencies/waits")).toBeUndefined();
    mocks.useData.mockReturnValue({ data: snapshot, error: null, isPending: false });
    rerender(<Live />);
    expect(lastRead("/dependencies/waits")?.[1]).toBe(15_000);
  });
});
