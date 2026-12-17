import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { setDataContext } from "./api";
import { RoadmapExecution } from "./RoadmapExecution";
import type { Repository, RoadmapDispatch } from "./apiTypes";

const REPO_A: Repository = {
  id: "repo-a",
  name: "contracts",
  url: "https://github.com/org/contracts",
  remoteIdentity: "github.com/org/contracts",
  duplicateOf: null,
  mergedInto: null,
  description: "Shared schemas",
  wipCap: 1,
  tier: 1,
  registeredBy: null,
  reviewed: true,
  revision: 1,
  archived: false,
  createdAt: "2026-11-24T00:00:00Z",
  updatedAt: "2026-11-24T00:00:00Z",
};

const REPO_B: Repository = {
  ...REPO_A,
  id: "repo-b",
  name: "control-plane",
  url: "https://github.com/org/control-plane",
  remoteIdentity: "github.com/org/control-plane",
  tier: 2,
};

const dispatchFixture: RoadmapDispatch = {
  roadmap: {
    id: "rm-1",
    title: "Asset Allocation",
    revision: 3,
    archived: false,
  },
  summary: {
    totalLeaves: 5,
    doingLeaves: 1,
    blockedLeaves: 0,
    parkedLeaves: 1,
    doneLeaves: 0,
    overCapRepos: 1,
    multiRepoLeafCount: 1,
    unassignedLeafCount: 1,
  },
  repoLanes: [
    {
      repositoryId: "repo-a",
      repositoryName: "contracts",
      url: "https://github.com/org/contracts",
      discussionId: "disc-a",
      wipCap: 1,
      effectiveWipCap: 1,
      tier: 1,
      upstreamIds: [],
      downstreamIds: ["repo-b"],
      slotSummary: {
        maxActiveLeases: 2,
        activeCount: 2,
        queuedCount: 0,
        dirtyCount: 0,
        rescuedCount: 0,
        baseReadonly: false,
        configured: true,
        revision: 1,
      },
      activeWriters: 2,
      doingCount: 1,
      overWipCap: true,
      doing: [
        {
          id: "step-doing",
          title: "Publish contract v2",
          status: "doing",
          revision: 3,
          workClass: "critical_path",
          repositoryIds: ["repo-a"],
          multiRepo: false,
          queuePosition: 0,
          phasePath: [{ id: "phase-1", title: "Phase 1: Core" }],
          activeAgents: [],
          blockerSummary: { directOpen: 0, inheritedOpen: 0, descendantOpen: 0 },
        },
      ],
      queued: [
        {
          id: "step-queued",
          title: "Next schema change",
          status: "open",
          revision: 1,
          workClass: "standard",
          repositoryIds: ["repo-a"],
          multiRepo: false,
          queuePosition: 1,
          phasePath: [{ id: "phase-1", title: "Phase 1: Core" }],
          activeAgents: [],
          blockerSummary: { directOpen: 0, inheritedOpen: 0, descendantOpen: 0 },
        },
      ],
      blocked: [],
      parked: [],
      done: [],
      blockedCount: 0,
      parkedCount: 1,
      doneCount: 0,
      participations: [],
    },
  ],
  multiRepoLeaves: [
    {
      id: "step-multi",
      title: "Wire contracts and control-plane",
      status: "open",
      revision: 2,
      workClass: "standard",
      repositoryIds: ["repo-a", "repo-b"],
      multiRepo: true,
      queuePosition: null,
      phasePath: [{ id: "phase-1", title: "Phase 1: Core" }],
      activeAgents: [],
      blockerSummary: { directOpen: 0, inheritedOpen: 0, descendantOpen: 0 },
    },
  ],
  unassignedLeaves: [
    {
      id: "step-unassigned",
      title: "[control-plane] Add health check",
      status: "open",
      revision: 1,
      workClass: "",
      repositoryIds: [],
      multiRepo: false,
      queuePosition: null,
      phasePath: [{ id: "phase-1", title: "Phase 1: Core" }],
      activeAgents: [],
      blockerSummary: { directOpen: 0, inheritedOpen: 0, descendantOpen: 0 },
      suggestedRepoIds: ["repo-b"],
    },
  ],
  gates: {
    gateSteps: [
      {
        id: "step-gate",
        title: "60-day golden path",
        status: "open",
        revision: 1,
        workClass: "gate",
        repositoryIds: ["repo-a", "repo-b"],
        multiRepo: false,
        queuePosition: null,
        phasePath: [{ id: "phase-1", title: "Phase 1: Core" }],
        activeAgents: [],
        blockerSummary: { directOpen: 0, inheritedOpen: 0, descendantOpen: 0 },
      },
    ],
    phases: [
      {
        id: "phase-1",
        title: "Phase 1: Core",
        status: "doing",
        totalLeaves: 5,
        doneLeaves: 0,
        doingLeaves: 1,
        blockedLeaves: 0,
        openLeaves: 3,
        parkedLeaves: 1,
      },
    ],
  },
};

function renderView(ui: React.ReactNode) {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: {
            queries: { retry: false },
            mutations: { retry: false },
          },
        })
      }
    >
      {ui}
    </QueryClientProvider>,
  );
}

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status });

describe("RoadmapExecution", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    setDataContext("exec-test-" + crypto.randomUUID());
  });

  it("renders repo lanes with live WIP cap guardrails, splits multi-repo leaves, and applies suggestions", async () => {
    const writes: { method: string; path: string; body: unknown }[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const path = String(input);
      const method = init?.method ?? "GET";
      if (method !== "GET") {
        writes.push({
          method,
          path,
          body: init?.body ? JSON.parse(String(init.body)) : null,
        });
        return json({ ok: true });
      }
      if (path.includes("/roadmaps/rm-1/dispatch")) return json(dispatchFixture);
      if (path.includes("/repositories"))
        return json({ items: [REPO_A, REPO_B], total: 2 });
      return json({});
    });

    renderView(<RoadmapExecution roadmapId="rm-1" archived={false} />);

    expect(await screen.findByText("Publish contract v2")).toBeVisible();
    expect(screen.getByText(/WIP 2\/1 writers/)).toBeVisible();

    // Starting a queued step on an over-cap repo shows an inline confirmation guardrail first.
    await userEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      /contracts is at or over its WIP cap \(1 live writers\)/,
    );
    await userEvent.click(screen.getByRole("button", { name: "Confirm start" }));
    await waitFor(() =>
      expect(writes.at(-1)).toEqual({
        method: "PATCH",
        path: "/api/v1/steps/step-queued/progress",
        body: { revision: 1, status: "doing", cascade: false },
      }),
    );

    // Unassigned leaf 1-click Apply suggestion updates repositoryIds.
    await userEvent.click(
      screen.getByRole("button", { name: "Apply suggestion" }),
    );
    await waitFor(() =>
      expect(writes.at(-1)).toEqual({
        method: "PATCH",
        path: "/api/v1/steps/step-unassigned",
        body: { revision: 1, repositoryIds: ["repo-b"] },
      }),
    );

    // Multi-repo leaf Split by repo opens native dialog pre-populated with 2 children and submits step.split.
    const multiSection = screen.getByRole("region", {
      name: "Multi-repo leaves",
    });
    await userEvent.click(
      within(multiSection).getByRole("button", { name: "Split by repo" }),
    );
    const submitSplit = await screen.findByRole("button", {
      name: "Create 2 child steps",
    });
    await userEvent.click(submitSplit);
    await waitFor(() =>
      expect(writes.at(-1)?.path).toBe("/api/v1/steps/step-multi/split"),
    );
    const splitPayload = writes.at(-1)?.body as {
      revision: number;
      children: { repositoryIds: string[] }[];
    };
    expect(splitPayload.revision).toBe(2);
    expect(splitPayload.children.map((c) => c.repositoryIds)).toEqual([
      ["repo-a"],
      ["repo-b"],
    ]);
  });

  it("moves a queued step only past one of its own work class", async () => {
    const lane = dispatchFixture.repoLanes[0];
    const queued = (id: string, title: string, workClass: string) => ({
      ...lane.queued[0],
      id,
      title,
      workClass,
    });
    const writes: { path: string; body: unknown }[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const path = String(input);
      if ((init?.method ?? "GET") !== "GET") {
        writes.push({ path, body: JSON.parse(String(init?.body)) });
        return json({ ok: true });
      }
      if (path.includes("/roadmaps/rm-1/dispatch"))
        return json({
          ...dispatchFixture,
          repoLanes: [
            {
              ...lane,
              queued: [
                queued("q1", "Fix the flaky build", "stabilization"),
                queued("q2", "Pin the runner image", "stabilization"),
                queued("q3", "Next schema change", "standard"),
              ],
            },
          ],
        });
      if (path.includes("/repositories"))
        return json({ items: [REPO_A, REPO_B], total: 2 });
      return json({});
    });
    renderView(<RoadmapExecution roadmapId="rm-1" archived={false} />);
    const button = (name: string) => screen.getByRole("button", { name });
    await screen.findByText("Pin the runner image");
    // The lane runs by work class first: a swap across two classes was saved and changed nothing.
    expect(
      button("Move Pin the runner image down in contracts queue"),
    ).toBeDisabled();
    expect(
      button("Move Next schema change up in contracts queue"),
    ).toBeDisabled();
    expect(
      button("Move Fix the flaky build up in contracts queue"),
    ).toBeDisabled();
    await userEvent.click(
      button("Move Pin the runner image up in contracts queue"),
    );
    await waitFor(() =>
      expect(writes).toEqual([
        {
          path: "/api/v1/repositories/repo-a/queue/reorder",
          body: { stepIds: ["q2", "q1", "q3"] },
        },
      ]),
    );
  });
});
