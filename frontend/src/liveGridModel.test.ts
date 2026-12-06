import { describe, expect, it } from "vitest";
import type {
  LiveAgentNode,
  LiveRepoEdge,
  LiveRepoNode,
  LiveSnapshot,
  LiveSwimlaneSpan,
  LiveWorkEdge,
  LiveWorkNode,
} from "./apiTypes";
import { buildLiveGrid, NO_REPOSITORY, type LiveGridModel } from "./liveGridModel";

function work(
  id: string,
  kind: LiveWorkNode["kind"],
  roadmapId: string | null,
  extra: Partial<LiveWorkNode> = {},
): LiveWorkNode {
  return {
    id,
    kind,
    title: id,
    status: "doing",
    roadmapId,
    roadmapTitle: roadmapId ? `Roadmap ${roadmapId}` : null,
    parentId: null,
    stepTitle: kind === "step" ? id : null,
    rank: null,
    outcome: "",
    repositoryIds: [],
    openQuestions: 0,
    waitingProposals: 0,
    waitingProposalIds: [],
    agentCount: 0,
    needsYou: false,
    href: `#${id}`,
    ...extra,
  };
}

function agent(id: string): LiveAgentNode {
  return {
    id,
    label: id,
    avatar: null,
    active: true,
    state: "reporting",
    declaredState: "reporting",
    sessionState: null,
    providers: ["claude"],
    model: "",
    registeredById: null,
    registeredByLabel: null,
    openRuns: 1,
    openParticipations: 1,
    roles: [],
    chats: [],
    lastAt: null,
    latestNote: "",
    href: `#agents/${id}`,
  };
}

function repo(id: string): LiveRepoNode {
  return {
    id,
    name: id,
    url: null,
    unreviewed: false,
    discussionId: null,
    branches: [],
    agentCount: 0,
    overlapCount: 0,
    wipCap: null,
    effectiveWipCap: null,
    tier: null,
    doingStepCount: 0,
    overWipCap: false,
    maxActiveLeases: 2,
    activeLeases: 0,
    queuedLeases: 0,
    dirtySlots: 0,
    rescuedLeases: 0,
    baseReadonly: false,
    lastAt: null,
    href: `#repositories/${id}`,
  };
}

function workEdge(
  agentId: string,
  workId: string,
  workKind: LiveWorkEdge["workKind"],
  extra: Partial<LiveWorkEdge> = {},
): LiveWorkEdge {
  return {
    id: `work:${agentId}:${workId}`,
    agentId,
    workId,
    workKind,
    via: ["participation"],
    active: true,
    stale: false,
    lastAt: null,
    ...extra,
  };
}

function repoEdge(agentId: string, repositoryId: string, branch = ""): LiveRepoEdge {
  return {
    id: `repo:${agentId}:${repositoryId}`,
    agentId,
    repositoryId,
    via: ["participation"],
    branch,
    worktreePath: "",
    active: true,
    stale: false,
    lastAt: null,
  };
}

function span(
  agentId: string,
  workId: string,
  repositoryId: string | null,
  extra: Partial<LiveSwimlaneSpan> = {},
): LiveSwimlaneSpan {
  return {
    id: `span:${agentId}:${workId}:${repositoryId}:${extra.lastSeenAt ?? ""}`,
    agentId,
    label: "",
    workId,
    workKind: "step",
    repositoryId,
    repositoryName: repositoryId,
    branch: "",
    startedAt: "2026-11-28T10:00:00+00:00",
    endedAt: null,
    lastSeenAt: "2026-11-28T11:00:00+00:00",
    stale: false,
    href: "#",
    ...extra,
  };
}

function snapshot(parts: Partial<LiveSnapshot>): LiveSnapshot {
  return {
    generatedAt: "2026-11-28T12:00:00+00:00",
    windowMinutes: 60,
    roadmapId: null,
    roadmapTitle: null,
    summary: {
      activeAgents: 0,
      workingChats: 0,
      activeWorkItems: 0,
      activeSteps: 0,
      activeRepos: 0,
      repoOverlaps: 0,
      overCapRepos: 0,
      pendingRequests: 0,
      waitingOnAgents: 0,
      waitingProposals: 0,
      openQuestions: 0,
      pendingApprovals: 0,
      agentsAwaitingAnswer: 0,
      needsYou: 0,
    },
    needsYou: [],
    roadmaps: [],
    work: [],
    agents: [],
    untrackedSessions: [],
    repositories: [],
    workEdges: [],
    repoEdges: [],
    commEdges: [],
    lanes: [],
    pulses: [],
    ...parts,
  };
}

/** Where each agent sits, as "row/column" strings. */
function seats(model: LiveGridModel) {
  const out: Record<string, string[]> = {};
  for (const group of model.groups) {
    for (const row of group.rows) {
      row.cells.forEach((cell, index) => {
        for (const placed of cell.agents) {
          out[placed.agentId] = [
            ...(out[placed.agentId] ?? []),
            `${row.id}/${model.columns[index].id}`,
          ];
        }
      });
    }
  }
  return out;
}

const roadmap = work("r1", "roadmap", "r1", { title: "Platform" });

describe("buildLiveGrid", () => {
  it("puts an agent where its participation names the step and the repository", () => {
    const model = buildLiveGrid(
      snapshot({
        work: [roadmap, work("s1", "step", "r1"), work("s2", "step", "r1")],
        agents: [agent("a")],
        repositories: [repo("api"), repo("web")],
        workEdges: [workEdge("a", "s1", "step"), workEdge("a", "s2", "step")],
        repoEdges: [repoEdge("a", "api"), repoEdge("a", "web")],
        lanes: [span("a", "s1", "api"), span("a", "s2", "web")],
      }),
    );
    expect(seats(model)).toEqual({ a: ["s1/api", "s2/web"] });
    expect(model.columns.map((column) => column.id)).toEqual(["api", "web"]);
  });

  it("takes the branch and staleness from the freshest participation in a cell", () => {
    const model = buildLiveGrid(
      snapshot({
        work: [roadmap, work("s1", "step", "r1")],
        agents: [agent("a")],
        repositories: [repo("api")],
        lanes: [
          span("a", "s1", "api", { branch: "new", lastSeenAt: "2026-11-28T11:30:00+00:00" }),
          span("a", "s1", "api", {
            branch: "old",
            stale: true,
            lastSeenAt: "2026-11-28T09:00:00+00:00",
          }),
        ],
      }),
    );
    expect(model.groups[0].rows[0].cells[0].agents).toEqual([
      { agentId: "a", branch: "new", active: true },
    ]);
  });

  it("ignores a participation that ended", () => {
    const model = buildLiveGrid(
      snapshot({
        work: [roadmap, work("s1", "step", "r1")],
        agents: [agent("a")],
        repositories: [repo("api"), repo("web")],
        workEdges: [workEdge("a", "s1", "step")],
        repoEdges: [repoEdge("a", "web", "claude/now")],
        lanes: [span("a", "s1", "api", { endedAt: "2026-11-28T11:00:00+00:00" })],
      }),
    );
    expect(seats(model)).toEqual({ a: ["s1/web"] });
  });

  it("counts a work item under a step into the step's row", () => {
    const model = buildLiveGrid(
      snapshot({
        work: [roadmap, work("s1", "step", "r1"), work("i1", "item", "r1", { parentId: "s1" })],
        agents: [agent("a")],
        repositories: [repo("api")],
        workEdges: [workEdge("a", "i1", "item")],
        lanes: [span("a", "i1", "api", { workKind: "item" })],
      }),
    );
    expect(seats(model)).toEqual({ a: ["s1/api"] });
    const rows = model.groups[0].rows;
    expect(rows.map((row) => row.id)).toEqual(["s1"]);
    expect(rows[0].workIds).toEqual(["s1", "i1"]);
  });

  it("gives a work item under no step shown its own row", () => {
    const model = buildLiveGrid(
      snapshot({
        work: [roadmap, work("i1", "item", "r1", { parentId: "gone" }), work("i2", "item", null)],
        agents: [agent("a"), agent("b")],
        repositories: [repo("api")],
        workEdges: [workEdge("a", "i1", "item"), workEdge("b", "i2", "item")],
        repoEdges: [repoEdge("a", "api"), repoEdge("b", "api")],
      }),
    );
    expect(seats(model)).toEqual({ a: ["i1/api"], b: ["i2/api"] });
    expect(model.groups.map((group) => [group.id, group.title])).toEqual([
      ["r1", "Platform"],
      ["", null],
    ]);
    expect(model.groups[0].rows[0].kind).toBe("item");
  });

  it("without a participation, puts the agent in the repositories the step plans", () => {
    const model = buildLiveGrid(
      snapshot({
        work: [
          roadmap,
          work("s1", "step", "r1", { repositoryIds: ["api"] }),
          work("s2", "step", "r1", { repositoryIds: ["web"] }),
        ],
        agents: [agent("a")],
        repositories: [repo("api"), repo("web")],
        workEdges: [workEdge("a", "s1", "step"), workEdge("a", "s2", "step", { stale: true })],
        repoEdges: [repoEdge("a", "api", "claude/one"), repoEdge("a", "web", "claude/two")],
      }),
    );
    expect(seats(model)).toEqual({ a: ["s1/api", "s2/web"] });
    const [first, second] = model.groups[0].rows;
    expect(first.cells[0].agents[0]).toEqual({ agentId: "a", branch: "claude/one", active: true });
    expect(second.cells[1].agents[0].active).toBe(false);
  });

  it("puts the agent in every repository it reports when none of them is planned", () => {
    const model = buildLiveGrid(
      snapshot({
        work: [
          roadmap,
          work("s1", "step", "r1", { repositoryIds: ["docs"] }),
          work("s2", "step", "r1"),
        ],
        agents: [agent("a")],
        repositories: [repo("api"), repo("web"), repo("docs")],
        workEdges: [workEdge("a", "s1", "step"), workEdge("a", "s2", "step")],
        repoEdges: [repoEdge("a", "api"), repoEdge("a", "web")],
      }),
    );
    expect(seats(model)).toEqual({ a: ["s1/api", "s1/web", "s2/api", "s2/web"] });
  });

  it("adds a No repository column only for an agent that reports none", () => {
    const base = {
      work: [roadmap, work("s1", "step", "r1")],
      repositories: [repo("api")],
    };
    const without = buildLiveGrid(
      snapshot({
        ...base,
        agents: [agent("a")],
        workEdges: [workEdge("a", "s1", "step")],
        repoEdges: [repoEdge("a", "api")],
      }),
    );
    expect(without.columns.map((column) => column.id)).toEqual(["api"]);

    const withOne = buildLiveGrid(
      snapshot({
        ...base,
        agents: [agent("a"), agent("b")],
        workEdges: [workEdge("a", "s1", "step"), workEdge("b", "s1", "step")],
        repoEdges: [repoEdge("a", "api")],
      }),
    );
    expect(withOne.columns.map((column) => column.id)).toEqual(["api", NO_REPOSITORY]);
    expect(withOne.columns[1].repo).toBeNull();
    expect(seats(withOne)).toEqual({ a: ["s1/api"], b: [`s1/${NO_REPOSITORY}`] });
  });

  it("keeps a roadmap's own row for agents with no place on its steps", () => {
    const model = buildLiveGrid(
      snapshot({
        work: [roadmap, work("s1", "step", "r1")],
        agents: [agent("a"), agent("b")],
        repositories: [repo("api")],
        workEdges: [
          workEdge("a", "r1", "roadmap"),
          workEdge("a", "s1", "step"),
          workEdge("b", "r1", "roadmap"),
        ],
        repoEdges: [repoEdge("a", "api"), repoEdge("b", "api")],
      }),
    );
    expect(seats(model)).toEqual({ a: ["s1/api"], b: ["roadmap:r1/api"] });
    expect(model.groups[0].rows.map((row) => row.kind)).toEqual(["roadmap", "step"]);
    expect(model.groups[0].roadmap?.id).toBe("r1");
  });

  it("does not repeat an agent on a roadmap above the one it works in", () => {
    const child = work("r2", "roadmap", "r2", { title: "Child" });
    const model = buildLiveGrid(
      snapshot({
        roadmaps: [
          { id: "r1", title: "Platform", parentId: null, openQuestions: 0 },
          { id: "r2", title: "Child", parentId: "r1", openQuestions: 0 },
        ],
        work: [roadmap, child, work("s2", "step", "r2")],
        agents: [agent("a"), agent("b")],
        repositories: [repo("api")],
        workEdges: [
          workEdge("a", "r1", "roadmap"),
          workEdge("a", "r2", "roadmap"),
          workEdge("a", "s2", "step"),
          workEdge("b", "r1", "roadmap"),
          workEdge("b", "r2", "roadmap"),
        ],
        repoEdges: [repoEdge("a", "api"), repoEdge("b", "api")],
      }),
    );
    expect(seats(model)).toEqual({ a: ["s2/api"], b: ["roadmap:r2/api"] });
    expect(model.groups.map((group) => group.rows.length)).toEqual([0, 2]);
  });

  it("puts agents tied to no work in a last row outside the roadmaps", () => {
    const model = buildLiveGrid(
      snapshot({
        work: [roadmap, work("s1", "step", "r1")],
        agents: [agent("a"), agent("b")],
        repositories: [repo("api")],
        repoEdges: [repoEdge("a", "api", "claude/solo")],
      }),
    );
    expect(seats(model)).toEqual({ a: ["untracked/api"], b: [`untracked/${NO_REPOSITORY}`] });
    const outside = model.groups.at(-1)!;
    expect(outside.id).toBe("");
    expect(outside.rows.at(-1)).toMatchObject({ kind: "untracked", node: null });
  });

  it("marks the repositories a step plans, staffed or not, and drops ones not shown", () => {
    const model = buildLiveGrid(
      snapshot({
        work: [roadmap, work("s1", "step", "r1", { repositoryIds: ["web", "hidden"] })],
        agents: [agent("a")],
        repositories: [repo("api"), repo("web")],
        lanes: [span("a", "s1", "api")],
      }),
    );
    const cells = model.groups[0].rows[0].cells;
    expect(cells.map((cell) => cell.planned)).toEqual([false, true]);
    expect(cells.map((cell) => cell.agents.length)).toEqual([1, 0]);
  });

  it("orders the agents in a cell as the snapshot orders them", () => {
    const model = buildLiveGrid(
      snapshot({
        work: [roadmap, work("s1", "step", "r1")],
        agents: [agent("first"), agent("second")],
        repositories: [repo("api")],
        lanes: [span("second", "s1", "api"), span("first", "s1", "api")],
      }),
    );
    expect(model.groups[0].rows[0].cells[0].agents.map((placed) => placed.agentId)).toEqual([
      "first",
      "second",
    ]);
  });

  it("places a lease-only agent into its leased repository column with the lease branch", () => {
    const model = buildLiveGrid(
      snapshot({
        work: [roadmap, work("s1", "step", "r1", { repositoryIds: ["runtime"] })],
        agents: [agent("lease-agent")],
        repositories: [repo("runtime")],
        workEdges: [workEdge("lease-agent", "s1", "step")],
        repoEdges: [
          {
            ...repoEdge("lease-agent", "runtime", "agent/coinbase-runtime"),
            via: ["lease"],
          },
        ],
      }),
    );
    expect(seats(model)).toEqual({ "lease-agent": ["s1/runtime"] });
    expect(model.groups[0].rows[0].cells[0].agents).toEqual([
      { agentId: "lease-agent", branch: "agent/coinbase-runtime", active: true },
    ]);
  });
});
