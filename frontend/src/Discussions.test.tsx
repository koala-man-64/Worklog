import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { setDataContext } from "./api";
import { AVATAR_COLORS } from "./Avatar";
import { Discussions } from "./Discussions";
import type {
  AcknowledgementRequest,
  DiscussionDetail,
  DiscussionList,
  DiscussionMessage,
  DiscussionParticipants,
  DiscussionRole,
  DiscussionRoles,
  DiscussionSummary,
} from "./apiTypes";

const human = {
  id: "local-user",
  label: "You",
  kind: "human" as const,
  active: true,
  avatar: null,
};
const agentA = {
  id: "agent-a",
  label: "Agent Alpha",
  kind: "agent" as const,
  active: true,
  avatar: "teal-visor-antenna",
};
const agentB = {
  id: "agent-b",
  label: "Agent Beta",
  kind: "agent" as const,
  active: true,
  avatar: "amber-dots-ears",
};
const participants: DiscussionParticipants = {
  items: [human, agentA, agentB],
  self: { id: human.id, label: human.label, kind: human.kind },
};

// What every tag carries besides its record: who added it and when, and whether it is home.
const tag = {
  archived: false,
  home: false,
  addedBy: { id: "local-user", label: "You", kind: "human" as const },
  addedAt: "2026-11-01T10:00:00Z",
};

function summary(fields: Partial<DiscussionSummary> = {}): DiscussionSummary {
  return {
    id: "discussion-1",
    title: "Project notes",
    archived: false,
    revision: 1,
    automatic: false,
    createdAt: "2026-11-01T10:00:00Z",
    updatedAt: "2026-11-01T10:00:00Z",
    pinned: false,
    pinnedAt: null,
    contexts: [],
    repos: [],
    pendingCount: 0,
    repository: null,
    ...fields,
  };
}

function requestState(
  fields: Partial<AcknowledgementRequest> = {},
): AcknowledgementRequest {
  return {
    id: "message-1",
    mode: "any_agent",
    state: "pending",
    targets: [
      {
        id: "open-target-1",
        kind: "open_agent",
        recipientId: "",
        label: "Any other agent",
        ownerId: null,
        ownershipGeneration: null,
        acknowledged: false,
        acknowledgedBy: null,
        delivery: "pending",
        seenAt: null,
        acknowledgedAt: null,
        answeredAt: null,
        answerMessageId: null,
        presence: null,
      },
    ],
    receipts: [],
    actionableTargetIds: [],
    canCancel: true,
    canRelease: true,
    classifications: [],
    reason: null,
    terminalAt: null,
    terminalActorId: null,
    terminalActorLabel: null,
    terminalActorKind: null,
    authorityRoleId: null,
    authorityGeneration: null,
    deadlineAt: null,
    urgent: false,
    escalatedAt: null,
    overdue: false,
    ...fields,
  };
}

function message(fields: Partial<DiscussionMessage> = {}): DiscussionMessage {
  return {
    id: "message-1",
    discussionId: "discussion-1",
    text: "Please confirm the new convention.",
    authorId: human.id,
    authorLabel: human.label,
    authorKind: "human",
    createdAt: "2026-11-01T10:00:00Z",
    chatId: null,
    onBehalfOfRoleId: null,
    ownershipGeneration: null,
    automatic: false,
    request: null,
    ...fields,
  };
}

const assignedRole: DiscussionRole = {
  id: "role-reviewer",
  contextType: "item",
  contextId: "item-22222222",
  contextTitle: "Import parser",
  label: "Reviewer",
  ownerId: agentB.id,
  ownerLabel: agentB.label,
  revision: 1,
  generation: 3,
  offer: null,
};
const unassignedRole: DiscussionRole = {
  id: "role-steward",
  contextType: "roadmap",
  contextId: "roadmap-33333333",
  contextTitle: "Launch readiness",
  label: "Data steward",
  ownerId: null,
  ownerLabel: null,
  revision: 1,
  generation: 0,
  offer: null,
};

type Call = {
  path: string;
  method: string;
  body: Record<string, unknown>;
  params: URLSearchParams;
};

function serve({
  initialSummary = summary(),
  initialMessages = [message()],
  initialRoles = [assignedRole, unassignedRole],
}: {
  initialSummary?: DiscussionSummary;
  initialMessages?: DiscussionMessage[];
  initialRoles?: DiscussionRole[];
} = {}) {
  let currentSummary = initialSummary;
  let currentMessages = [...initialMessages];
  let currentRoles = [...initialRoles];
  const calls: Call[] = [];
  const fetchSpy = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input, init) => {
      const url = new URL(String(input), "http://worklog.test");
      const path = url.pathname.replace("/api/v1", "");
      const method = init?.method ?? "GET";
      const body =
        typeof init?.body === "string"
          ? (JSON.parse(init.body) as Record<string, unknown>)
          : {};
      calls.push({ path, method, body, params: url.searchParams });
      const json = (value: unknown) =>
        new Response(JSON.stringify(value), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });

      if (method === "GET") {
        if (path === "/discussions") {
          const view = url.searchParams.get("view");
          const shown = currentSummary.archived === (view === "archived") ? [currentSummary] : [];
          return json({
            items: shown,
            total: shown.length,
            limit: 50,
            offset: 0,
          } satisfies DiscussionList);
        }
        if (path === "/discussions/participants") return json(participants);
        if (path === "/discussions/roles")
          return json({
            items: currentRoles,
            total: currentRoles.length,
            limit: 100,
            offset: 0,
          } satisfies DiscussionRoles);
        if (path === "/chats") return json({ items: [], total: 0 });
        if (path === "/discussions/discussion-1") {
          const limit = Number(url.searchParams.get("limit") ?? "50");
          const offset = Number(url.searchParams.get("offset") ?? "0");
          return json({
            discussion: currentSummary,
            messages: currentMessages.slice(offset, offset + limit),
            total: currentMessages.length,
            limit,
            offset,
          } satisfies DiscussionDetail);
        }
        return json({ items: [], total: 0 });
      }

      if (method === "POST" && path === "/discussions") {
        const created = summary({
          id: "created-discussion",
          title: String(body.title),
        });
        const createdMessage = message({
          id: "created-message",
          discussionId: created.id,
          text: String(body.text),
        });
        currentSummary = created;
        currentMessages = [createdMessage];
        return json({ discussion: created, message: createdMessage });
      }

      if (method === "POST" && path === "/discussions/discussion-1/messages") {
        const reply = message({
          id: "message-2",
          text: String(body.text),
          replyToMessageId: (body.replyToMessageId as string | undefined) ?? null,
          createdAt: "2026-11-01T10:05:00Z",
        });
        currentMessages = [...currentMessages, reply];
        currentSummary = {
          ...currentSummary,
          updatedAt: reply.createdAt,
          revision: currentSummary.revision + 1,
        };
        return json(reply);
      }

      if (method === "POST" && path === "/discussions/discussion-1/archive") {
        currentSummary = {
          ...currentSummary,
          archived: Boolean(body.archived),
          revision: currentSummary.revision + 1,
        };
        return json(currentSummary);
      }

      if (
        method === "POST" &&
        path.startsWith("/discussions/roles/") &&
        path.endsWith("/reassign")
      ) {
        const owner = participants.items.find(
          (entry) => entry.id === body.ownerId,
        );
        const id = path.split("/")[3];
        currentRoles = currentRoles.map((role) =>
          role.id === id
            ? {
                ...role,
                ownerId: (body.ownerId as string | null) ?? null,
                ownerLabel: owner?.label ?? null,
                revision: role.revision + 1,
                generation: role.generation + 1,
                offer: null,
              }
            : role,
        );
        return json(currentRoles.find((role) => role.id === id));
      }

      return json({});
    });
  return { calls, fetchSpy };
}

function renderPage(roadmap?: { id: string; title: string }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <Discussions roadmap={roadmap} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
  setDataContext("discussion-test-" + crypto.randomUUID());
});

it("posts a discussion with a derived title and optional notification recipients", async () => {
  const user = userEvent.setup();
  const api = serve();
  renderPage();

  await screen.findByRole("region", { name: "Discussion list" });
  await user.click(screen.getByRole("button", { name: "New post" }));
  await user.type(
    screen.getByRole("textbox", { name: "Post message" }),
    "Pack release files.\nKeep their hashes with the bundle.",
  );
  expect(screen.queryByLabelText(/acknowledgement/i)).not.toBeInTheDocument();
  await user.click(screen.getByText("Notify participants", { selector: "summary" }));
  await user.click(screen.getByRole("checkbox", { name: "Agent Alpha" }));
  await user.click(screen.getByRole("checkbox", { name: /Reviewer.*owned by Agent Beta/ }));
  await user.click(screen.getByRole("button", { name: "Post discussion" }));

  await screen.findByRole("heading", { name: "Pack release files." });
  const created = api.calls.find(
    (call) => call.path === "/discussions" && call.method === "POST",
  );
  expect(created?.body).not.toHaveProperty("repos");
  expect(created?.body).not.toHaveProperty("acknowledgement");
  expect(created?.body).toMatchObject({
    title: "Pack release files.",
    text: "Pack release files.\nKeep their hashes with the bundle.",
    notify: [
      { kind: "agent", id: agentA.id },
      { kind: "role", id: assignedRole.id },
    ],
  });
});

it("links each tag to its record by the title the discussion brings, whatever its kind", async () => {
  serve({
    initialSummary: summary({
      contexts: [
        {
          ...tag,
          type: "repository",
          id: "repo-1",
          title: "Worklog",
          home: true,
          mergedInto: null,
        },
        {
          ...tag,
          type: "ticket",
          id: "ticket-1",
          title: "Flaky import",
          status: "open",
          number: 7,
        },
        {
          ...tag,
          type: "step",
          id: "step-1",
          title: "Cut the branch",
          status: "open",
          roadmapId: "roadmap-1",
          roadmapTitle: "Platform",
        },
      ],
    }),
  });
  const user = userEvent.setup();
  renderPage();

  // The list names the first tag and counts the rest, keeping each thread to one line of tags.
  const list = await screen.findByRole("region", { name: "Discussion list" });
  const tags = await within(list).findByLabelText("Linked context");
  expect(
    within(tags).getByRole("link", { name: "Worklog" }),
  ).toHaveAttribute("href", "#repositories/repo-1");
  expect(tags).toHaveTextContent(/^Worklog\+2 more$/);
  // The thread names them all.
  await user.click(within(list).getByRole("link", { name: /Project notes/ }));
  const thread = within(
    await screen.findByRole("region", { name: "Discussion" }),
  ).getByLabelText("Discussion context");
  expect(
    within(thread).getByRole("link", { name: "Worklog" }),
  ).toHaveAttribute("href", "#repositories/repo-1");
  expect(
    within(thread).getByRole("link", { name: "Flaky import" }),
  ).toHaveAttribute("href", "#tickets/ticket-1");
  expect(
    within(thread).getByRole("link", { name: "Cut the branch" }),
  ).toHaveAttribute("href", "#roadmaps/roadmap-1/step-1");
});

it("renders legacy messages as conversation and can reply to a specific message", async () => {
  const user = userEvent.setup();
  const api = serve({
    initialSummary: summary({ pendingCount: 1 }),
    initialMessages: [message({
      authorId: agentA.id,
      authorLabel: agentA.label,
      authorKind: agentA.kind,
      request: requestState(),
    })],
  });
  renderPage();
  await user.click(await screen.findByRole("link", { name: /Project notes/ }));
  expect(await screen.findByText("Please confirm the new convention.")).toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "Acknowledgement request" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /awaiting/i })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Reply to Agent Alpha" }));
  expect(screen.getByText("Replying to Agent Alpha")).toBeInTheDocument();
  await user.type(screen.getByRole("textbox", { name: "Reply message" }), "I can review the example.");
  await user.click(screen.getByRole("button", { name: "Send reply" }));
  expect(await screen.findByText("I can review the example.")).toBeInTheDocument();
  expect(api.calls.find((call) => call.path.endsWith("/messages") && call.method === "POST")?.body)
    .toMatchObject({ text: "I can review the example.", replyToMessageId: "message-1" });
});

it("shows each author's avatar beside their messages", async () => {
  const user = userEvent.setup();
  serve({
    initialMessages: [
      message(),
      message({
        id: "message-2",
        text: "Alpha here.",
        authorId: agentA.id,
        authorLabel: agentA.label,
        authorKind: "agent",
        request: null,
      }),
      message({
        id: "message-3",
        text: "Beta here.",
        authorId: agentB.id,
        authorLabel: agentB.label,
        authorKind: "agent",
        request: null,
      }),
    ],
  });
  renderPage();
  await user.click(await screen.findByRole("link", { name: /Project notes/ }));
  const avatarOf = async (text: string) =>
    (await screen.findByText(text))
      .closest(".discussion-message")
      ?.querySelector(".discussion-message-head svg.avatar");
  expect(await avatarOf("Please confirm the new convention.")).toHaveClass(
    "human",
  );
  expect(
    (await avatarOf("Alpha here."))?.querySelector("circle"),
  ).toHaveAttribute("fill", AVATAR_COLORS.teal);
  expect(
    (await avatarOf("Beta here."))?.querySelector("circle"),
  ).toHaveAttribute("fill", AVATAR_COLORS.amber);
});

it("marks Worklog's own notices as automatic and keeps their links to its pages", async () => {
  const user = userEvent.setup();
  serve({
    initialSummary: summary({ title: "Plan changed — re-review proposal: Start step 0", automatic: true }),
    initialMessages: [
      message({
        text:
          "[Step 0](#roadmaps/r-1/s-1) changed after [Start step 0](#review/p-1) was written.\n\n" +
          "Details: proposal `p-1`.",
        automatic: true,
        request: null,
      }),
      message({
        id: "message-2",
        text: "Open [Settings](#settings) first.",
        authorId: agentA.id,
        authorLabel: agentA.label,
        authorKind: "agent",
        request: null,
      }),
    ],
  });
  renderPage();
  const thread = await screen.findByRole("link", { name: /Plan changed/ });
  expect(thread.closest("li")).toHaveTextContent("Automatic");
  await user.click(thread);
  const notice = (await screen.findByText(/changed after/)).closest(".discussion-message")!;
  const head = notice.querySelector(".discussion-message-head")!;
  expect(head).toHaveTextContent(/^w\.Worklogautomatic/);
  expect(head.querySelector("svg.avatar")).toBeNull();
  expect(within(notice as HTMLElement).getByRole("link", { name: "Start step 0" })).toHaveAttribute("href", "#review/p-1");
  expect(within(notice as HTMLElement).getByRole("link", { name: "Step 0" })).toHaveAttribute("href", "#roadmaps/r-1/s-1");
  // An agent's message still links nowhere in Worklog.
  const agents = screen.getByText(/first\./).closest(".discussion-message") as HTMLElement;
  expect(within(agents).queryByRole("link", { name: "Settings" })).not.toBeInTheDocument();
  expect(agents.querySelector(".discussion-message-head")).toHaveTextContent("Agent Alphaagent");
});

it("opens on the threads that wait on the person at their own address, which follows the view", async () => {
  const user = userEvent.setup();
  const api = serve({
    initialSummary: summary({ title: "Approve the release" }),
  });
  window.location.hash = "#discussions/waiting";
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <Discussions selected="waiting" />
    </QueryClientProvider>,
  );
  expect(
    await screen.findByRole("link", { name: /Approve the release/ }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Waiting on you" }),
  ).toHaveAttribute("aria-pressed", "true");
  const asked = api.fetchSpy.mock.calls.map(([input]) => String(input));
  expect(asked.some((url) => url.includes("view=waiting"))).toBe(true);
  // "waiting" names the view, not a thread to open.
  expect(asked.some((url) => url.includes("/discussions/waiting"))).toBe(false);
  expect(screen.queryByRole("textbox", { name: "Reply message" })).toBeNull();

  await user.click(screen.getByRole("button", { name: "All" }));
  expect(window.location.hash).toBe("#discussions");
  await user.click(screen.getByRole("button", { name: "Waiting on you" }));
  expect(window.location.hash).toBe("#discussions/waiting");
  window.location.hash = "";
});

it("keeps a roadmap's waiting view to itself, leaving the address alone", async () => {
  const user = userEvent.setup();
  const api = serve({ initialSummary: summary() });
  window.location.hash = "#roadmaps/road/discussions";
  renderPage({ id: "road", title: "Delivery" });
  await user.click(screen.getByRole("button", { name: "Waiting on you" }));
  expect(window.location.hash).toBe("#roadmaps/road/discussions");
  await waitFor(() =>
    expect(
      api.fetchSpy.mock.calls.some(([input]) =>
        /view=waiting.*roadmapId=road/.test(String(input)),
      ),
    ).toBe(true),
  );
  window.location.hash = "";
});

it("keeps archived threads visible in Archived and replyable", async () => {
  const user = userEvent.setup();
  const archived = summary({ archived: true, title: "Archived notes" });
  const api = serve({ initialSummary: archived });
  renderPage();
  await user.click(screen.getByRole("button", { name: "Archived" }));
  await user.click(
    await screen.findByRole("link", { name: /Archived notes/ }),
  );
  expect(
    await screen.findByText("Archived · replies are open"),
  ).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Reply message" })).toBeEnabled();
  await user.type(
    screen.getByRole("textbox", { name: "Reply message" }),
    "A later human reply.",
  );
  await user.click(screen.getByRole("button", { name: "Send reply" }));
  await screen.findByText("A later human reply.");
  expect(
    api.fetchSpy.mock.calls.some(([input]) =>
      String(input).includes("view=archived"),
    ),
  ).toBe(true);
});

it("shows a pending handoff and lets the human reassign with a reason", async () => {
  const user = userEvent.setup();
  const offeredRole = {
    ...assignedRole,
    offer: {
      id: "offer-1",
      fromId: agentA.id,
      toId: agentB.id,
      toLabel: agentB.label,
      note: "Please take the review lane.",
    },
  };
  const api = serve({ initialRoles: [offeredRole] });
  renderPage();
  await user.click(await screen.findByText("Discussion roles (1)"));
  expect(
    await screen.findByText("Handoff offered to Agent Beta"),
  ).toBeInTheDocument();
  const roleCard = screen.getByTestId(`discussion-role-${offeredRole.id}`);
  expect(roleCard).toHaveTextContent("Owner: Agent Beta");
  await user.click(screen.getByText("Reassign owner"));
  await user.selectOptions(screen.getByLabelText("New owner"), agentA.id);
  await user.type(
    screen.getByLabelText("Reason for reassignment"),
    "Return the review lane to the release agent.",
  );
  await user.click(screen.getByRole("button", { name: "Reassign role" }));
  await waitFor(() => expect(roleCard).toHaveTextContent("Owner: Agent Alpha"));
  expect(
    api.calls.find(
      (call) => call.path === `/discussions/roles/${offeredRole.id}/reassign`,
    )?.body,
  ).toMatchObject({
    revision: offeredRole.revision,
    ownerId: agentA.id,
    reason: "Return the review lane to the release agent.",
  });
});

it("retains a draft after remounting in the same data context", async () => {
  const user = userEvent.setup();
  serve();
  const view = renderPage();
  await user.click(screen.getByRole("button", { name: "New post" }));
  await user.type(
    screen.getByRole("textbox", { name: "Post message" }),
    "Saved in the browser.",
  );
  view.unmount();
  renderPage();
  await user.click(await screen.findByRole("button", { name: "New post" }));
  expect(
    await screen.findByRole("textbox", { name: "Post message" }),
  ).toHaveValue("Saved in the browser.");
});

it("keeps a roadmap's view to its threads, tags a new post with the roadmap and opens threads there", async () => {
  const user = userEvent.setup();
  const api = serve();
  const replaced = vi.spyOn(window.history, "replaceState");
  renderPage({ id: "roadmap-1", title: "Launch readiness" });

  const list = await screen.findByRole("region", { name: "Discussion list" });
  // The roadmap's page gives the heading; roles stay on the Discussions page.
  expect(
    screen.queryByRole("heading", { name: "Discussions", level: 1 }),
  ).not.toBeInTheDocument();
  expect(screen.queryByText(/Discussion roles/)).not.toBeInTheDocument();
  await waitFor(() =>
    expect(
      api.calls.some(
        (call) =>
          call.path === "/discussions" &&
          call.params.get("roadmapId") === "roadmap-1",
      ),
    ).toBe(true),
  );
  // Every page of threads it asks for is the roadmap's.
  expect(
    api.calls
      .filter((call) => call.path === "/discussions" && call.method === "GET")
      .every((call) => call.params.get("roadmapId") === "roadmap-1"),
  ).toBe(true);
  expect(
    await within(list).findByRole("link", { name: /Project notes/ }),
  ).toHaveAttribute("href", "#roadmaps/roadmap-1/discussions/discussion-1");

  await user.click(screen.getByRole("button", { name: "New post" }));
  expect(
    screen.getByRole("button", { name: "Remove Launch readiness context" }),
  ).toBeInTheDocument();
  await user.type(
    screen.getByRole("textbox", { name: "Post message" }),
    "Freeze the schema on Friday.",
  );
  await user.click(screen.getByRole("button", { name: "Post discussion" }));

  await screen.findByRole("heading", { name: "Freeze the schema on Friday." });
  expect(
    api.calls.find(
      (call) => call.path === "/discussions" && call.method === "POST",
    )?.body,
  ).toMatchObject({ contexts: [{ type: "roadmap", id: "roadmap-1" }] });
  expect(replaced).toHaveBeenCalledWith(
    null,
    "",
    "#roadmaps/roadmap-1/discussions/created-discussion",
  );
});

it("keeps the Discussions page's own posts untagged and its threads at their own address", async () => {
  const user = userEvent.setup();
  const api = serve();
  renderPage();
  const list = await screen.findByRole("region", { name: "Discussion list" });
  expect(
    await within(list).findByRole("link", { name: /Project notes/ }),
  ).toHaveAttribute("href", "#discussions/discussion-1");
  expect(
    api.calls.every(
      (call) => call.path !== "/discussions" || !call.params.has("roadmapId"),
    ),
  ).toBe(true);
  await user.click(screen.getByRole("button", { name: "New post" }));
  expect(
    screen.queryByRole("list", { name: "Selected contexts" }),
  ).not.toBeInTheDocument();
});

it("opens a 120-message thread on its last page and keeps a new reply in view", async () => {
  const user = userEvent.setup();
  const initialMessages = Array.from({ length: 120 }, (_, i) =>
    message({
      id: `message-${i + 1}`,
      text: `Thread entry ${i + 1}`,
      createdAt: `2026-11-01T10:${String(i % 60).padStart(2, "0")}:00Z`,
    }),
  );
  serve({ initialMessages });
  renderPage();
  await user.click(await screen.findByRole("link", { name: /Project notes/ }));

  expect(await screen.findByText("Thread entry 120")).toBeInTheDocument();
  expect(screen.getByText("Thread entry 101")).toBeInTheDocument();
  expect(screen.queryByText("Thread entry 1")).not.toBeInTheDocument();

  // Paging back to older messages works and stays on that page.
  await user.click(screen.getByRole("button", { name: "Previous messages" }));
  expect(await screen.findByText("Thread entry 100")).toBeInTheDocument();
  expect(screen.queryByText("Thread entry 120")).not.toBeInTheDocument();

  // Posting a reply moves back to the newest page with the reply visible.
  await user.type(
    screen.getByRole("textbox", { name: "Reply message" }),
    "Newest reply on page 3",
  );
  await user.click(screen.getByRole("button", { name: "Send reply" }));
  expect(await screen.findByText("Newest reply on page 3")).toBeInTheDocument();
});

it("opens a search result's message on an older page, scrolled to and focused", async () => {
  const initialMessages = Array.from({ length: 120 }, (_, i) =>
    message({
      id: `message-${i + 1}`,
      text: `Thread entry ${i + 1}`,
      createdAt: `2026-11-01T10:${String(i % 60).padStart(2, "0")}:00Z`,
    }),
  );
  serve({ initialMessages });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <Discussions selected="discussion-1" message="message-3" />
    </QueryClientProvider>,
  );
  // The newest page holds 101-120, so the thread pages back to the first page to find message 3.
  await waitFor(() =>
    expect(document.getElementById("record-message-3")).toHaveFocus(),
  );
  const entry = screen.getByText("Thread entry 3").closest("li");
  expect(entry).toHaveAttribute("id", "record-message-3");
  expect(entry).toHaveClass("is-revealed");
  expect(screen.queryByText("Thread entry 120")).not.toBeInTheDocument();
});

it("leaves a thread on its newest page when the named message is not in it", async () => {
  serve({
    initialMessages: [message({ id: "message-1", text: "Only entry" })],
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <Discussions selected="discussion-1" message="missing" />
    </QueryClientProvider>,
  );
  expect(await screen.findByText("Only entry")).toBeInTheDocument();
  expect(document.querySelector(".is-revealed")).toBeNull();
});

/** Three threads, the pinned one oldest, and the waiting view holding `waiting`. */
function serveThreads(waiting: string[], wide: boolean) {
  vi.stubGlobal("matchMedia", (media: string) => ({
    media,
    matches: wide,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  const threads = [
    summary({
      id: "pinned",
      title: "Pinned charter",
      pinned: true,
      pinnedAt: "2026-10-01T10:00:00Z",
      updatedAt: "2026-10-01T10:00:00Z",
    }),
    summary({
      id: "newest",
      title: "Newest plan",
      updatedAt: "2026-11-03T10:00:00Z",
    }),
    summary({
      id: "older",
      title: "Older note",
      updatedAt: "2026-11-02T10:00:00Z",
    }),
  ];
  const json = (value: unknown) =>
    new Response(JSON.stringify(value), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = new URL(String(input), "http://worklog.test");
    const path = url.pathname.replace("/api/v1", "");
    if (path === "/discussions") {
      const shown =
        url.searchParams.get("view") === "waiting"
          ? threads.filter((thread) => waiting.includes(thread.id))
          : threads;
      return json({ items: shown, total: shown.length, limit: 50, offset: 0 });
    }
    if (path === "/discussions/participants") return json(participants);
    const thread = threads.find((t) => path === "/discussions/" + t.id);
    if (thread)
      return json({
        discussion: thread,
        messages: [],
        total: 0,
        limit: 50,
        offset: 0,
      });
    return json({ items: [], total: 0, limit: 100, offset: 0 });
  });
}
/** The read of the first thread waiting on the person, which choosing a thread to open makes. */
const firstWaitingRead = (url: string) => {
  const params = new URL(url, "http://worklog.test").searchParams;
  return params.get("view") === "waiting" && params.get("limit") === "1";
};
const opened = async () =>
  within(await screen.findByRole("region", { name: "Discussion" })).findByRole(
    "heading",
    { level: 2 },
  );

it("arrives with the first thread waiting on the person open, reading it as a click would", async () => {
  const fetchSpy = serveThreads(["older"], true);
  window.location.hash = "#discussions";
  renderPage();
  expect(await opened()).toHaveTextContent("Older note");
  const asked = fetchSpy.mock.calls.map(([input, init]) => ({
    url: String(input),
    method: init?.method ?? "GET",
  }));
  expect(asked.some(({ url }) => firstWaitingRead(url))).toBe(true);
  // Opening it reads the thread and writes nothing, and the address stays the page's.
  expect(asked.every(({ method }) => method === "GET")).toBe(true);
  expect(window.location.hash).toBe("#discussions");
  expect(
    screen.getByRole("link", { name: /Older note/ }),
  ).toHaveAttribute("aria-current", "true");
  window.location.hash = "";
});

it("arrives with the most recently active thread open when nothing waits, wherever pinning lists it", async () => {
  serveThreads([], true);
  renderPage();
  expect(await opened()).toHaveTextContent("Newest plan");
  // The reply box is labelled once.
  expect(
    await screen.findByRole("textbox", { name: "Reply message" }),
  ).toBeInTheDocument();
  expect(screen.getAllByText("Reply", { exact: true })).toHaveLength(1);
  expect(screen.queryByRole("heading", { name: "Reply" })).toBeNull();
});

it("leaves a narrow window on the list, where an open thread would come first", async () => {
  const fetchSpy = serveThreads(["older"], false);
  renderPage();
  expect(
    await screen.findByRole("link", { name: /Newest plan/ }),
  ).toBeInTheDocument();
  expect(
    screen.getByText(/Select a discussion or start a new post/),
  ).toBeInTheDocument();
  expect(
    fetchSpy.mock.calls.some(([input]) => firstWaitingRead(String(input))),
  ).toBe(false);
});
