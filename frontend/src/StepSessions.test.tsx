import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import type {
  HandoffBrief,
  LocalSessions,
  SessionLaunch,
  StepSessionPaired,
  StepSessionsView,
} from "./apiTypes";

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  startStepSession: vi.fn(),
  pairStepSession: vi.fn(),
  openSessionLaunch: vi.fn(),
  stopSessionLaunch: vi.fn(),
  cancelDispatch: vi.fn(),
}));

vi.mock("./api", async (orig) => {
  const actual = await orig<typeof import("./api")>();
  return {
    ...actual,
    request: mocks.request,
  };
});

vi.mock("./commands", async (orig) => {
  const actual = await orig<typeof import("./commands")>();
  return {
    ...actual,
    commands: {
      ...actual.commands,
      startStepSession: mocks.startStepSession,
      pairStepSession: mocks.pairStepSession,
      openSessionLaunch: mocks.openSessionLaunch,
      stopSessionLaunch: mocks.stopSessionLaunch,
      cancelDispatch: mocks.cancelDispatch,
    },
  };
});

import { createQueryClient } from "./hooks";
import { StepSessions } from "./StepSessions";

function stepSessionsFixture(
  overrides: Partial<StepSessionsView> = {},
): StepSessionsView {
  return {
    step: {
      id: "step-1",
      roadmapId: "rm-1",
      roadmapTitle: "Launch Roadmap",
      title: "Implement background runner",
      status: "doing",
      outcome: "Sessions launch directly from steps",
      workClass: "critical_path",
      repositoryIds: ["repo-1"],
    },
    defaultPrompt: "Work on roadmap step: Implement background runner",
    defaultRepositoryId: "repo-1",
    repositories: [
      {
        id: "repo-1",
        name: "worklog",
        linkedToStep: true,
        baseCheckoutPath: "C:\\Projects\\worklog",
        defaultBranch: "main",
        maxActiveLeases: 2,
        activeLeases: 1,
        queuedLeases: 0,
        availableSlots: 1,
        wipCap: 3,
      },
    ],
    advisories: [
      {
        kind: "open_gates",
        severity: "info",
        message: "1 pre-completion gate(s) open (1 human-only).",
      },
    ],
    availableAgents: [
      {
        id: "agent-1",
        label: "Codex Builder",
        avatar: null,
        chatId: "chat-old-1",
        slug: "codex-builder",
        openRuns: 0,
      },
    ],
    antigravityBridge: {
      configured: false,
      healthy: false,
      address: null,
      defaultProjectId: "",
      defaultModel: "",
      projectMap: {},
      updatedAt: null,
      message: "Run worklog antigravity-bridge register to connect.",
    },
    launches: [
      {
        id: "launch-run-1",
        provider: "claude",
        status: "running",
        chat: {
          id: "chat-rec-1",
          ownerType: "roadmap",
          ownerId: "rm-1",
          chatId: "11111111-1111-4111-8111-111111111111",
          title: "Claude — Implement background runner",
          createdDate: "2026-11-28",
          archived: false,
          revision: 1,
          createdAt: "2026-11-28T10:00:00Z",
          updatedAt: "2026-11-28T10:05:00Z",
          provider: "claude",
          model: "claude-opus-4-6",
          repos: [],
          stepIds: ["step-1"],
          repositoryIds: ["repo-1"],
        },
        message: "Running Claude in background.",
        sessionId: "11111111-1111-4111-8111-111111111111",
        dispatchId: "launch-run-1",
        stepId: "step-1",
        roadmapId: "rm-1",
        launchMode: "background",
        permissionMode: "acceptEdits",
        backgroundHandle: "pid:9999",
        agentId: "agent-1",
        agentLabel: "Codex Builder",
        agentSlug: "codex-builder",
        sessionState: "working",
        cliAttachCommand: "claude --resume 11111111-1111-4111-8111-111111111111",
        canStop: true,
        canOpenInApp: true,
        repositoryId: "repo-1",
        repositoryName: "worklog",
        leaseId: "lease-1",
        slotIndex: 1,
        worktreePath: "C:\\Projects\\.worklog-slots\\worklog\\slot-1",
        branch: "feat/runner",
        queuePosition: null,
        activeHolders: [],
        copyablePrompt: null,
      },
    ],
    linkedChats: [
      {
        id: "chat-rec-1",
        ownerType: "roadmap",
        ownerId: "rm-1",
        chatId: "11111111-1111-4111-8111-111111111111",
        title: "Claude — Implement background runner",
        provider: "claude",
        model: "claude-opus-4-6",
        archived: false,
        createdAt: "2026-11-28T10:00:00Z",
        updatedAt: "2026-11-28T10:05:00Z",
        stepIds: ["step-1"],
        repositoryIds: ["repo-1"],
        sessionState: "working",
        lastActivityAt: "2026-11-28T10:05:00Z",
        messageCount: 4,
        agentId: "agent-1",
        agentLabel: "Codex Builder",
        agentSlug: "codex-builder",
        dispatchId: "launch-run-1",
        dispatchStatus: "running",
        launchMode: "background",
        leaseId: "lease-1",
        worktreePath: "C:\\Projects\\.worklog-slots\\worklog\\slot-1",
        branch: "feat/runner",
        cliAttachCommand: "claude --resume 11111111-1111-4111-8111-111111111111",
        canOpenInApp: true,
        canStop: true,
      },
    ],
    ...overrides,
  };
}

function renderStepSessions() {
  const client = createQueryClient();
  return render(
    <QueryClientProvider client={client}>
      <StepSessions
        stepId="step-1"
        roadmapId="rm-1"
        archived={false}
        retired={false}
      />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

it("displays linked step sessions, advisories, starts a background session, stops/opens, and loads handoff brief", async () => {
  const user = userEvent.setup();
  const view = stepSessionsFixture();
  const handoffBrief: HandoffBrief = {
    chatRecordId: "chat-rec-1",
    chatId: "11111111-1111-4111-8111-111111111111",
    provider: "claude",
    title: "Claude — Implement background runner",
    roadmapId: "rm-1",
    itemId: null,
    stepIds: ["step-1"],
    worktreePath: "C:\\Projects\\.worklog-slots\\worklog\\slot-1",
    branch: "feat/runner",
    leaseId: "lease-1",
    agentId: "agent-1",
    agentLabel: "Codex Builder",
    agentSlug: "codex-builder",
    continueCommand: "worklog agent register --chat NEW_CHAT_ID --continue codex-builder",
    brief: "# Handoff Brief: Claude — Implement background runner\n- Branch: `feat/runner`",
  };
  const startedLaunch: SessionLaunch = {
    id: "launch-new-2",
    provider: "codex",
    status: "running",
    chat: null,
    message: "Starting Codex in background; linking session…",
  };

  mocks.request.mockImplementation(async (path: string) => {
    if (path === "/steps/step-1/sessions") return view;
    if (path === "/chats/chat-rec-1/handoff-brief") return handoffBrief;
    throw new Error(`Unexpected request: ${path}`);
  });
  mocks.startStepSession.mockResolvedValue(startedLaunch);
  mocks.stopSessionLaunch.mockResolvedValue({
    ...view.launches[0],
    status: "stopped",
    message: "Background run stopped.",
  });
  mocks.openSessionLaunch.mockResolvedValue({
    ...view.launches[0],
    status: "ready",
    message: "Chat opened in desktop app.",
  });

  renderStepSessions();

  expect(
    await screen.findByText("Claude — Implement background runner"),
  ).toBeInTheDocument();
  expect(
    screen.getByText("1 pre-completion gate(s) open (1 human-only)."),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: "View transcript" }),
  ).toHaveAttribute("href", "#chats/chat-rec-1");

  // Stop & open in app passes stopBackground: true for running sessions.
  await user.click(screen.getByRole("button", { name: "Stop & open in app" }));
  expect(mocks.openSessionLaunch).toHaveBeenCalledWith("launch-run-1", {
    stopBackground: true,
  });

  // Handoff brief loads and displays inline with copy buttons.
  await user.click(screen.getByRole("button", { name: "Handoff brief" }));
  expect(
    await screen.findByText(/Handoff brief: Claude — Implement background runner/),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Copy handoff brief" }),
  ).toBeInTheDocument();

  // Submit default Codex background session launch on the step.
  await user.click(
    screen.getByRole("button", { name: "Start background session" }),
  );
  await waitFor(() => expect(mocks.startStepSession).toHaveBeenCalledTimes(1));
  expect(mocks.startStepSession).toHaveBeenCalledWith(
    "step-1",
    expect.objectContaining({
      provider: "codex",
      launchMode: "background",
      permissionMode: "workspace-write",
      agentAssignmentMode: "new",
      repositoryId: "repo-1",
    }),
  );
});

it("pairs and replaces an existing local Antigravity session onto the step", async () => {
  const user = userEvent.setup();
  const view = stepSessionsFixture();
  const localSessions: LocalSessions = {
    items: [
      {
        provider: "antigravity",
        sessionId: "22222222-2222-4222-8222-222222222222",
        chatId: "22222222-2222-4222-8222-222222222222",
        hostSessionId: null,
        backgroundHandle: null,
        name: "AG Auth Exploration",
        cwd: "C:\\Projects\\worklog",
        entrypoint: "antigravity",
        kind: "brain",
        startedAt: "2026-11-28T10:10:00Z",
        status: "working",
        statusAt: "2026-11-28T10:12:00Z",
        waitingFor: "",
        tracked: [],
        agents: [],
        model: "gemini-3-pro",
      },
    ],
  };
  const pairedResult: StepSessionPaired = {
    chat: view.launches[0].chat!,
    dispatch: null,
    replacedChatRecordId: "chat-rec-1",
    leaseTransferred: true,
    agentId: "agent-1",
    agentLabel: "Codex Builder",
    agentSlug: "codex-builder",
    message: "Replaced session on step with Antigravity session 22222222-222.",
  };

  mocks.request.mockImplementation(async (path: string) => {
    if (path === "/steps/step-1/sessions") return view;
    if (path.startsWith("/local-sessions")) return localSessions;
    throw new Error(`Unexpected request: ${path}`);
  });
  mocks.pairStepSession.mockResolvedValue(pairedResult);

  renderStepSessions();
  await screen.findByText("Claude — Implement background runner");

  await user.click(screen.getByRole("button", { name: "Replace / pair" }));
  expect(await screen.findByText("AG Auth Exploration")).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Replace" }));
  await waitFor(() => expect(mocks.pairStepSession).toHaveBeenCalledTimes(1));
  expect(mocks.pairStepSession).toHaveBeenCalledWith(
    "step-1",
    expect.objectContaining({
      provider: "antigravity",
      sessionId: "22222222-2222-4222-8222-222222222222",
      mode: "replace",
      replaceChatRecordId: "chat-rec-1",
      transferLease: true,
      agentAssignmentMode: "continue",
      agentId: "agent-1",
    }),
  );
});
