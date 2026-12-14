import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { anAttachment } from "./fixtures";
import type { Schema } from "./apiTypes";
import { OperationDiff, Review } from "./Review";
import { ApiError, request } from "./api";
vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api")>()),
  request: vi.fn(),
}));
const requestMock = vi.mocked(request);
const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const OTHER_ID = "5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8d";
const CREATED_NOTE = /^An earlier change in this proposal creates this target/;
function renderWithClient(ui: ReactNode) {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      {ui}
    </QueryClientProvider>,
  );
}
type CurrentOperation = Schema["ProposalCurrentOperation"];
function current(overrides: Partial<CurrentOperation> = {}): CurrentOperation {
  return { number: 1, state: "ready", conflict: false, ...overrides };
}
function show(action: string, payload: Record<string, unknown>, preview: Partial<CurrentOperation>) {
  renderWithClient(<OperationDiff action={action} payload={payload} preview={current(preview)} />);
}
function snapshot(revision: number, operations: Partial<CurrentOperation>[]) {
  return { revision, operations: operations.map((preview, index) => current({ number: index + 1, ...preview })) };
}
beforeEach(() => {
  requestMock.mockReset();
  requestMock.mockResolvedValue({ entries: [], revision: 1 });
});
it("shows loading until the proposal list successfully returns empty", async () => {
  let finish!: (data: { items: []; total: number }) => void;
  const pending = new Promise<{ items: []; total: number }>((resolve) => {
    finish = resolve;
  });
  requestMock.mockImplementation(async (path) =>
    path.startsWith("/proposals?") ? pending : { requireProposalApproval: true },
  );

  renderWithClient(<Review />);

  expect(screen.getByRole("status")).toHaveTextContent("Loading proposals…");
  expect(screen.queryByText(/^No submitted proposals/)).not.toBeInTheDocument();

  finish({ items: [], total: 0 });

  expect(await screen.findByText(/^No submitted proposals/)).toBeInTheDocument();
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("reports a failed proposal-list read without an empty or loading message", async () => {
  requestMock.mockImplementation(async (path) => {
    if (path.startsWith("/proposals?")) throw new Error("Cannot load proposals.");
    return { requireProposalApproval: true };
  });

  renderWithClient(<Review />);

  expect(await screen.findByRole("alert")).toHaveTextContent("Cannot load proposals.");
  expect(screen.queryByText(/^No submitted proposals/)).not.toBeInTheDocument();
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
});

it("shows the list and roadmap alongside a proposed to-do update", () => {
  const item = "6f1c0a52-3c4e-4b7a-9d1e-2a5b8c7d9e01";
  show("todo_item.update", { id: item, revision: 1, completed: true }, {
    target: { type: "todo_item", id: item, title: "Check the artifact" },
    current: { id: item, revision: 1, completed: false },
    related: [
      { type: "todo_list", id: OTHER_ID, title: "Release follow-ups" },
      { type: "roadmap", id: ID, title: "Release plan" },
    ],
  });

  expect(screen.getByRole("link", { name: "Release follow-ups" })).toHaveAttribute(
    "href", `#roadmaps/${ID}/todos/${OTHER_ID}`,
  );
  expect(screen.getByRole("link", { name: "Release plan" })).toHaveAttribute("href", `#roadmaps/${ID}/todos`);
  expect(screen.getByText(/Item Check the artifact/)).toBeVisible();
  expect(screen.getByText("false")).toBeVisible();
  expect(screen.getByText("true")).toBeVisible();
});

it("warns about malformed targets from the snapshot without a target request", () => {
  show("entry.upsert", { itemId: ID, date: "../export" }, { state: "invalid" });
  expect(screen.getByText(/^Malformed target/)).toBeInTheDocument();
  expect(requestMock).not.toHaveBeenCalled();
});

it.each([
  [
    true,
    "This work item has a scratchpad: approval adds this note to its end.",
  ],
  [false, "Approval starts this work item's scratchpad with this note."],
])("says where a work item note lands when a scratchpad exists: %s", (exists, message) => {
  show("note.create", { ownerType: "item", ownerId: ID, text: "Found it" }, {
    state: "new",
    scratchpadExists: exists,
  });
  expect(screen.getByText(message)).toBeInTheDocument();
  expect(requestMock).not.toHaveBeenCalled();
});

it("treats a missing step as new only when an earlier operation creates it", async () => {
  const roadmap = "6f1c0a52-3c4e-4b7a-9d1e-2a5b8c7d9e01";
  const existing = "1b2c3d4e-5f60-4718-8a9b-0c1d2e3f4a5b";
  const created = "2c3d4e5f-6071-4829-9bac-1d2e3f4a5b6c";
  const tooEarly = "3d4e5f60-7182-493a-8cbd-2e3f4a5b6c7d";
  const unknown = "4e5f6071-8293-4a4b-9dce-3f4a5b6c7d8e";
  const progress = (id: string) => ({
    action: "progress.set",
    payload: { id, revision: 1, status: "doing" },
  });
  const proposal = {
    id: ID,
    title: "Expand the roadmap",
    rationale: "",
    status: "submitted",
    revision: 2,
    actorLabel: "agent",
    attachments: [],
    operations: [
      // Operations apply in order, so this step does not exist yet here.
      progress(tooEarly),
      {
        action: "roadmap.revise",
        payload: {
          id: roadmap,
          revision: 4,
          title: "Roadmap",
          steps: [
            { id: existing, title: "Kept" },
            { id: created, title: "Added" },
            { id: tooEarly, title: "Added late" },
          ],
        },
      },
      progress(created),
      progress(existing),
      progress(unknown),
    ],
  };
  requestMock.mockImplementation(async (path: string) => {
    if (path.startsWith("/proposals?")) return { items: [], total: 0 };
    if (path === `/proposals/${ID}`) return proposal;
    if (path === `/proposals/${ID}/current`)
      return snapshot(2, [
        { state: "unavailable", issue: "Step not found" },
        { current: { id: roadmap, revision: 4 } },
        { state: "staged", createdBy: 2, currentRevision: 1 },
        { current: { id: existing, revision: 1, status: "open" } },
        { state: "unavailable", issue: "Step not found" },
      ]);
    if (path === "/discussions/participants") return { items: [], total: 0 };
    throw new ApiError(404, "Step not found", "not_found");
  });
  renderWithClient(<Review selectedId={ID} />);
  expect(await screen.findByText(CREATED_NOTE)).toBeInTheDocument();
  await waitFor(() =>
    expect(screen.getAllByText("Step not found")).toHaveLength(2),
  );
  expect(screen.getAllByText(CREATED_NOTE)).toHaveLength(1);
  expect(screen.getByText("open")).toBeInTheDocument();
});
it("shows a record a name stands for as one an earlier change creates", async () => {
  const proposal = {
    id: ID,
    title: "Bring in payments",
    rationale: "",
    status: "submitted",
    revision: 2,
    actorLabel: "Onboarder",
    attachments: [],
    operations: [
      { action: "person.create", payload: { id: "@jane", name: "Jane Doe" } },
      {
        action: "repository.create",
        payload: { id: "@api", name: "payments-api" },
      },
      {
        action: "person.link",
        payload: {
          personId: "@jane",
          targetType: "repository",
          targetId: "@api",
        },
      },
      {
        action: "person.update",
        payload: { id: "@jane", revision: 1, team: "Payments" },
      },
      {
        action: "ticket.create",
        payload: { title: "Rounding", repositoryIds: ["@api", OTHER_ID] },
      },
      // The server refuses a name nothing earlier creates; Review still says so.
      { action: "item.update", payload: { id: "@fix", revision: 1 } },
    ],
  };
  requestMock.mockImplementation(async (path: string) => {
    if (path === `/proposals/${ID}`) return proposal;
    if (path === `/proposals/${ID}/current`)
      return snapshot(2, [
        { state: "new" }, { state: "new" }, {},
        { state: "staged", createdBy: 1, currentRevision: 1 },
        { state: "unavailable" },
      ]);
    if (path === "/settings") return { requireProposalApproval: true };
    return { items: [], total: 0 };
  });
  renderWithClient(<Review selectedId={ID} />);
  // Once the current values load, change 4 says change 1 creates its record.
  await screen.findByText(CREATED_NOTE);
  expect(
    screen.getByText(
      "@jane names this new record for later changes in this proposal.",
    ),
  ).toBeInTheDocument();
  expect(
    screen.getByText(
      "@api names this new record for later changes in this proposal.",
    ),
  ).toBeInTheDocument();
  expect(screen.getAllByText("@jane: created by change 1")).toHaveLength(2);
  expect(screen.getAllByText("@api: created by change 2")).toHaveLength(2);
  // Change 4 changes the person change 1 adds, so there is nothing to load.
  const update = screen
    .getByRole("heading", { name: /^Change 4: Edit person/ })
    .closest("article") as HTMLElement;
  expect(within(update).getByText(CREATED_NOTE)).toBeInTheDocument();
  expect(within(update).queryByText("Current")).toBeNull();
  expect(
    screen.getByText(
      "@fix: no earlier change in this proposal creates it, so approval fails.",
    ),
  ).toHaveClass("warning");
  expect(screen.queryByText(/^Malformed target/)).toBeNull();
  expect(requestMock).not.toHaveBeenCalledWith(expect.stringContaining("@"));
});
const registered = {
  id: ID,
  name: "Service",
  url: "https://github.com/a/service",
  remoteIdentity: "github.com/a/service",
  duplicateOf: null,
  mergedInto: null,
  description: "",
  wipCap: null,
  tier: null,
  revision: 1,
  archived: false,
  registeredBy: null,
  reviewed: true,
  createdAt: "2026-11-29T00:00:00Z",
  updatedAt: "2026-11-29T00:00:00Z",
  discussionId: null,
  upstreamIds: [],
  downstreamIds: [],
  slotSummary: {
    maxActiveLeases: 2, activeCount: 0, queuedCount: 0, dirtyCount: 0,
    rescuedCount: 0, baseReadonly: false, configured: false, revision: 0,
  },
} satisfies Schema["DiscussedRepository"];

it("opens a 349-operation proposal within the five-request budget", async () => {
  const changes = Array.from({ length: 347 }, (_, index) => ({
    action: "step.update",
    payload: {
      id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      revision: 1,
      title: `Proposed title ${index + 1}`,
    },
  }));
  const operations = [
    { action: "repository.create", payload: { name: "Service", url: registered.url } },
    { action: "note.create", payload: { ownerType: "item", ownerId: OTHER_ID, text: "Progress" } },
    ...changes,
  ];
  const detail = "/proposals/" + ID;
  requestMock.mockImplementation(async (path) => {
    if (path === detail) return {
      id: ID, title: "349 changes", status: "submitted", revision: 2, operations,
    };
    if (path === detail + "/current") return snapshot(2, [
      { registeredRepository: registered, current: registered },
      { state: "new", scratchpadExists: true },
      ...changes.map((_, index) => ({ current: { title: `Current title ${index + 1}` } })),
    ]);
    if (path === detail + "/guardrails") return { warnings: [], repositories: [] };
    if (path === "/settings") return { requireProposalApproval: true };
    throw new Error("Unexpected request: " + path);
  });
  const { container } = renderWithClient(<Review selectedId={ID} />);
  const lastRow = await screen.findByRole("button", { name: /Current title 347/ });
  expect(lastRow).toBeVisible();
  expect(lastRow).toHaveAttribute("aria-expanded", "false");
  // Initial collapsed render stays well under 2,000 DOM elements.
  expect(container.querySelectorAll("*").length).toBeLessThan(2000);
  // Proposal-wide summary and approval scope are visible while collapsed.
  const summaryRegion = screen.getByRole("region", { name: "Proposal summary" });
  expect(summaryRegion).toHaveTextContent("349 operations");
  expect(summaryRegion).toHaveTextContent("349 records");
  expect(summaryRegion).toHaveTextContent("Edit step × 347");
  // The pinned bar counts the changes and holds the actions above them.
  const bar = screen.getByRole("region", { name: "Decision" });
  expect(bar).toHaveTextContent("349 changes");
  expect(within(bar).getByRole("button", { name: "Approve proposal" })).toBeEnabled();
  // Expanding individual groups mounts their diffs on demand with zero extra API calls.
  await userEvent.click(lastRow);
  expect(lastRow).toHaveAttribute("aria-expanded", "true");
  const lastHeading = screen.getByRole("heading", { name: /^Change 349: Edit step/ });
  expect(lastHeading).toBeVisible();
  expect(lastHeading.closest("article")).toHaveTextContent("Current title 347");
  await userEvent.click(screen.getByRole("button", { name: /Change 1 · Add repository/ }));
  expect(screen.getByText(/^Already registered as/)).toHaveTextContent("Service");
  await userEvent.click(screen.getByRole("button", { name: /Change 2 · Add note/ }));
  expect(screen.getByText(/^This work item has a scratchpad/)).toBeVisible();
  expect(requestMock.mock.calls.map(([path]) => path).sort()).toEqual([
    detail,
    detail + "/current",
    detail + "/guardrails",
    "/settings",
  ].sort());
}, 15000);

it("refreshes a mismatched proposal revision without displaying its snapshot", async () => {
  const detail = "/proposals/" + ID;
  let detailReads = 0;
  let previewReads = 0;
  let finishRefresh!: () => void;
  const refresh = new Promise<void>((resolve) => { finishRefresh = resolve; });
  requestMock.mockImplementation(async (path) => {
    if (path === detail) {
      detailReads += 1;
      if (detailReads > 1) await refresh;
      return {
        id: ID, title: "Proposal", status: "submitted", revision: detailReads === 1 ? 2 : 3,
        operations: [{ action: "step.update", payload: { id: OTHER_ID, revision: 1, title: "Proposed" } }],
      };
    }
    if (path === detail + "/current") {
      previewReads += 1;
      return snapshot(3, [{ current: { title: previewReads === 1 ? "Wrong version" : "Current title" } }]);
    }
    return { items: [], total: 0 };
  });
  renderWithClient(<Review selectedId={ID} />);
  expect(await screen.findByRole("status")).toHaveTextContent("The proposal changed");
  expect(screen.queryByText("Wrong version")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Approve proposal" })).toBeDisabled();
  finishRefresh();
  expect(await screen.findByText("Current title")).toBeVisible();
  expect(screen.queryByText("Wrong version")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Approve proposal" })).toBeEnabled();
});


it("says a name on a registered remote stands for the repository already there", () => {
  show("repository.create", {
    id: "@api",
    name: "Service",
    url: "https://github.com/a/service",
  }, { registeredRepository: registered, current: registered });
  expect(screen.getByText(/^Already registered as/)).toHaveTextContent(
    "Already registered as Service: approval links to it and adds nothing, so @api stands for it in later changes.",
  );
});
it("names the file a change attaches, from the proposal's own files", async () => {
  const evidence = "7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d";
  requestMock.mockImplementation(async (path: string) => {
    if (path === `/proposals/${ID}`)
      return {
        id: ID,
        title: "Attach the parser report",
        rationale: "",
        status: "submitted",
        revision: 2,
        actorLabel: "Parser agent",
        operations: [
          {
            action: "attachment.create",
            payload: {
              ownerType: "item",
              ownerId: OTHER_ID,
              attachmentId: evidence,
            },
          },
        ],
        attachments: [
          {
            id: evidence,
            name: "parser-report.pdf",
            mime: "application/pdf",
            size: 2048,
            sha256: "0".repeat(64),
            archived: false,
            revision: 1,
          },
        ],
      };
    if (path === "/settings") return { requireProposalApproval: true };
    return { items: [], total: 0 };
  });
  renderWithClient(<Review selectedId={ID} />);
  const note = await screen.findByText(/^Approval attaches a copy of/);
  expect(note).toHaveTextContent(
    "Approval attaches a copy of parser-report.pdf (2.0 KB), from this proposal’s files.",
  );
  expect(
    within(note).getByRole("link", { name: "parser-report.pdf" }),
  ).toHaveAttribute("href", `/api/v1/attachments/${evidence}?download=1`);
  // The change names no record to look up: it creates the copy.
  expect(requestMock).not.toHaveBeenCalledWith(
    expect.stringContaining("/attachments"),
  );
});
it("identifies the resource destination and shows when the resource must be recovered", () => {
  show(
    "attachment.create",
    { ownerType: "resource", ownerId: OTHER_ID, attachmentId: ID },
    {
      state: "unavailable",
      issue: "Recover this resource before attaching files",
      related: [{ type: "resource", id: OTHER_ID, title: "Release runbook" }],
    },
  );
  expect(screen.getByRole("link", { name: "Release runbook" })).toHaveAttribute(
    "href",
    `#resources/${OTHER_ID}`,
  );
  expect(screen.getByText("Recover this resource before attaching files")).toBeVisible();
});

const archivedFile = anAttachment({
  id: ID,
  ownerType: "proposal",
  name: "old.pdf",
  mime: "application/pdf",
  size: 1,
  sha256: "0".repeat(64),
  archived: true,
  revision: 2,
});
it.each([
  ["missing", [], /^No file with this ID was uploaded to this proposal/],
  [
    "archived",
    [archivedFile],
    /was archived from this proposal, so approval fails\.$/,
  ],
  [
    "removed",
    [{ ...archivedFile, archived: false, removed: true }],
    /^old\.pdf was removed: its proposal was closed long ago and its bytes were emptied\.$/,
  ],
])("warns when approval cannot attach a %s file", async (_, files, warning) => {
  renderWithClient(
    <OperationDiff
      action="attachment.create"
      payload={{ ownerType: "item", ownerId: OTHER_ID, attachmentId: ID }}
      files={files}
    />,
  );
  expect(await screen.findByText(warning)).toHaveClass("warning");
  expect(screen.queryByText(/^Approval attaches/)).toBeNull();
});
it("says when approval is off and marks automatic approvals", async () => {
  const proposal = (id: string, autoApproved: boolean) => ({
    id,
    title: autoApproved ? "Applied on submit" : "Approved in review",
    rationale: "",
    status: "approved",
    autoApproved,
    revision: 3,
    actorLabel: "Parser agent",
    operations: [],
    operationCount: 0,
    attachments: [],
  });
  requestMock.mockImplementation(async (path: string) => {
    if (path === "/settings") return { requireProposalApproval: false };
    if (path === "/proposals?status=submitted&limit=50&offset=0")
      return { items: [], total: 0 };
    if (path === "/proposals?status=approved&limit=50&offset=0")
      return {
        items: [proposal(ID, true), proposal(OTHER_ID, false)],
        total: 2,
      };
    throw new ApiError(404, "Not found", "not_found");
  });
  renderWithClient(<Review />);
  expect(await screen.findByText(/^Approval is off/)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Settings" })).toHaveAttribute(
    "href",
    "#settings",
  );
  await userEvent.selectOptions(
    screen.getByRole("combobox", { name: "Proposal status" }),
    "approved",
  );
  // A proposal the person approved keeps the plain status.
  const badges = await screen.findAllByText(/^approved/, {
    selector: ".badge",
  });
  expect(badges.map((badge) => badge.textContent)).toEqual([
    "approved automatically",
    "approved",
  ]);
});
it("shows an automatic approval in a proposal's detail", async () => {
  requestMock.mockImplementation(async (path: string) => {
    if (path === `/proposals/${ID}`)
      return {
        id: ID,
        title: "Applied on submit",
        rationale: "",
        status: "approved",
        autoApproved: true,
        revision: 3,
        actorLabel: "Parser agent",
        operations: [],
        attachments: [],
      };
    if (path === "/settings") return { requireProposalApproval: true };
    return { items: [], total: 0 };
  });
  renderWithClient(<Review selectedId={ID} />);
  expect(
    await screen.findByText(
      "Proposed by Parser agent, approved automatically, revision 3",
    ),
  ).toBeInTheDocument();
  expect(screen.queryByText(/^Approval is off/)).toBeNull();
});
const DIRECTORY =
  "C:\\Users\\person\\Projects\\parser\\.claude\\worktrees\\fix";
function fromAgent(id: string, title: string, actorDirectory: string | null) {
  return {
    id,
    title,
    rationale: "",
    status: "submitted",
    autoApproved: false,
    revision: 2,
    actorLabel: "Parser agent",
    actorDirectory,
    operations: [],
    operationCount: 0,
    attachments: [],
  };
}
it("names the directory each listed proposal's agent registered from", async () => {
  requestMock.mockImplementation(async (path: string) => {
    if (path === "/settings") return { requireProposalApproval: true };
    if (path === "/proposals?status=submitted&limit=50&offset=0")
      return {
        items: [
          fromAgent(ID, "From the worktree", DIRECTORY),
          fromAgent(OTHER_ID, "From a shared credential", null),
        ],
        total: 2,
      };
    throw new ApiError(404, "Not found", "not_found");
  });
  renderWithClient(<Review />);
  const row = async (title: string) =>
    (await screen.findByRole("link", { name: title })).closest(
      "article",
    ) as HTMLElement;
  expect(
    within(await row("From the worktree")).getByText(/^Registered from/),
  ).toHaveTextContent(`Registered from ${DIRECTORY}`);
  // An agent that named no directory, or a credential issued in Settings, shows none.
  expect(
    within(await row("From a shared credential")).queryByText(
      /^Registered from/,
    ),
  ).toBeNull();
});
it("pages the proposals 50 at a time", async () => {
  requestMock.mockImplementation(async (path: string) => {
    if (path === "/settings") return { requireProposalApproval: true };
    if (path === "/proposals?status=submitted&limit=50&offset=0")
      return { items: [fromAgent(ID, "On the first page", null)], total: 60 };
    if (path === "/proposals?status=submitted&limit=50&offset=50")
      return {
        items: [fromAgent(OTHER_ID, "On the second page", null)],
        total: 60,
      };
    throw new ApiError(404, "Not found", "not_found");
  });
  renderWithClient(<Review />);
  expect(
    await screen.findByRole("link", { name: "On the first page" }),
  ).toBeInTheDocument();
  expect(screen.getByText("1 to 50 of 60")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Next proposals" }));
  expect(
    await screen.findByRole("link", { name: "On the second page" }),
  ).toBeInTheDocument();
  expect(screen.getByText("51 to 60 of 60")).toBeInTheDocument();
});
it("goes back to the last page there is when a later one empties", async () => {
  requestMock.mockImplementation(async (path: string) => {
    if (path === "/settings") return { requireProposalApproval: true };
    if (path === "/proposals?status=submitted&limit=50&offset=0")
      return { items: [fromAgent(ID, "Still waiting", null)], total: 51 };
    // The person reviewed the 51st meanwhile, so the second page is empty.
    if (path === "/proposals?status=submitted&limit=50&offset=50")
      return { items: [], total: 50 };
    throw new ApiError(404, "Not found", "not_found");
  });
  renderWithClient(<Review />);
  await screen.findByRole("link", { name: "Still waiting" });
  await userEvent.click(screen.getByRole("button", { name: "Next proposals" }));
  expect(
    await screen.findByRole("link", { name: "Still waiting" }),
  ).toBeInTheDocument();
  expect(screen.queryByText(/^No submitted proposals/)).toBeNull();
});
it("names the directory a proposal's agent registered from in its detail", async () => {
  requestMock.mockImplementation(async (path: string) => {
    if (path === `/proposals/${ID}`)
      return fromAgent(ID, "From the worktree", DIRECTORY);
    if (path === "/settings") return { requireProposalApproval: true };
    return { items: [], total: 0 };
  });
  renderWithClient(<Review selectedId={ID} />);
  expect(await screen.findByText(/^Registered from/)).toHaveTextContent(
    `Registered from ${DIRECTORY}`,
  );
  // The path reads as code, so it is never mistaken for prose.
  expect(screen.getByText(DIRECTORY).tagName).toBe("CODE");
});
it("names no directory in the detail of a proposal whose agent named none", async () => {
  requestMock.mockImplementation(async (path: string) => {
    if (path === `/proposals/${ID}`)
      return fromAgent(ID, "From a shared credential", null);
    if (path === "/settings") return { requireProposalApproval: true };
    return { items: [], total: 0 };
  });
  renderWithClient(<Review selectedId={ID} />);
  expect(
    await screen.findByText("Proposed by Parser agent, submitted, revision 2"),
  ).toBeInTheDocument();
  expect(screen.queryByText(/^Registered from/)).toBeNull();
});
const STARTED = "2026-11-02T14:00:00.000001+00:00";
const SUBMITTED = "2026-11-02T15:00:00.123456+00:00";
const CHANGED = "2026-11-02T16:30:00.5+00:00";
const local = (iso: string) => new Date(iso).toLocaleString();
function dated(
  title: string,
  status: string,
  submittedAt: string | null,
  updatedAt: string,
) {
  return {
    id: title,
    title,
    rationale: "",
    status,
    autoApproved: false,
    revision: 2,
    actorLabel: "Engineer",
    operations: [],
    operationCount: 0,
    attachments: [],
    createdAt: STARTED,
    submittedAt,
    updatedAt,
  };
}
it("dates each listed proposal by its submission and any later update", async () => {
  requestMock.mockImplementation(async (path: string) => {
    if (path === "/settings") return { requireProposalApproval: true };
    return {
      items: [
        dated("Waiting", "submitted", SUBMITTED, SUBMITTED),
        // Submitted before its record took the submit event's time, so its
        // update came a moment before the submission.
        dated(
          "Waiting longer",
          "submitted",
          SUBMITTED,
          "2026-11-02T15:00:00.1Z",
        ),
        dated("Decided", "rejected", SUBMITTED, CHANGED),
        dated("New draft", "draft", null, STARTED),
        dated("Edited draft", "draft", null, CHANGED),
      ],
      total: 5,
    };
  });
  renderWithClient(<Review />);
  const dates = async (title: string) =>
    (await screen.findByRole("link", { name: title }))
      .closest("article")
      ?.querySelectorAll("p")[1]?.textContent;
  // A waiting row says how long it has waited in its first line, with the time on hover.
  const waited = async (title: string) =>
    (await screen.findByRole("link", { name: title })).closest("article")?.querySelector("time");
  for (const title of ["Waiting", "Waiting longer"]) {
    const time = await waited(title);
    expect(time).toHaveAttribute("datetime", SUBMITTED);
    expect(time).toHaveAttribute("title", new Date(SUBMITTED).toLocaleString());
    expect(time?.textContent).toMatch(/^submitted \S/);
    expect(await dates(title)).toBeUndefined();
  }
  expect(await dates("Decided")).toBe(
    `Submitted ${local(SUBMITTED)} · updated ${local(CHANGED)}`,
  );
  expect(await dates("New draft")).toBe(`Drafted ${local(STARTED)}`);
  expect(await dates("Edited draft")).toBe(
    `Drafted ${local(STARTED)} · updated ${local(CHANGED)}`,
  );
});
it("dates a proposal's detail", async () => {
  requestMock.mockImplementation(async (path: string) => {
    if (path === `/proposals/${ID}`)
      return { ...dated("Decided", "approved", SUBMITTED, CHANGED), id: ID };
    if (path === "/settings") return { requireProposalApproval: true };
    return { items: [], total: 0 };
  });
  renderWithClient(<Review selectedId={ID} />);
  // The result line says when it was decided; the dates line keeps its own copy.
  const result = await screen.findByText(/^Approved/);
  expect(result).toHaveTextContent(`Approved ${local(CHANGED)}; 0 changes applied.`);
  const time = screen
    .getAllByText(local(CHANGED))
    .find((element) => element.closest("p") !== result) as HTMLElement;
  expect(time).toHaveAttribute("datetime", CHANGED);
  expect(time.closest("p")).toHaveTextContent(
    `Submitted ${local(SUBMITTED)} · updated ${local(CHANGED)}`,
  );
});
it("shows a snapshot request error on the proposal detail", async () => {
  requestMock.mockImplementation(async (path) => {
    if (path === `/proposals/${ID}/current`) throw new ApiError(500, "Server error", "internal");
    if (path === `/proposals/${ID}`) return {
      id: ID, title: "Test", status: "submitted", revision: 1, operations: [],
    };
    return { items: [], total: 0 };
  });
  renderWithClient(<Review selectedId={ID} />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Server error");
  expect(screen.queryByText(CREATED_NOTE)).toBeNull();
});
it("safely previews malformed deliverable arrays and filters unavailable links", async () => {
  show("deliverable.submit", { id: ID, revision: 2 }, {
    current: {
      id: ID,
      roadmapId: OTHER_ID,
      title: "Buildable output",
      revision: 2,
      requirements: [
        null,
        "malformed requirement",
        {
          text: 42,
          checked: true,
          evidence: [
            null,
            "malformed reference",
            {
              kind: "url",
              label: "Unavailable link",
              url: "https://example.test/unavailable",
              href: "https://attacker.test/",
              availability: "unavailable",
            },
          ],
        },
      ],
      inputs: [null, false, { kind: "url", label: 10, url: "javascript:alert(1)" }],
      outputs: [
        {
          kind: "url",
          label: "Changed link",
          url: "https://example.test/changed",
          href: "javascript:alert(1)",
          availability: "changed",
          sourceRevision: 4,
          sha256: "proof-hash",
        },
      ],
    },
  });
  await screen.findByText(/Untitled requirement/);
  const summary = screen.getByText("Submits a deliverable for review").closest(
    ".deliverable-proposal-summary",
  ) as HTMLElement;
  expect(within(summary).getByText(/Untitled requirement/)).toBeVisible();
  const unavailable = within(summary)
    .getAllByRole("listitem")
    .find((item) => item.textContent?.includes("Unavailable link"));
  expect(unavailable).toBeDefined();
  expect(unavailable?.textContent).toContain("Unavailable");
  expect(unavailable?.querySelector("a")).toBeNull();
  expect(within(summary).getByRole("link", { name: "Changed link" })).toHaveAttribute(
    "href",
    "https://example.test/changed",
  );
  expect(summary).toHaveTextContent("Source revision 4");
  expect(summary).toHaveTextContent("SHA-256 proof-hash");
  expect(summary.querySelector('a[href^="javascript:"]')).toBeNull();
});
it("says what approving a repository registration would do", async () => {
  const retired = { ...registered, name: "Retired", archived: true };
  renderWithClient(
    <>
      <OperationDiff
        number={1}
        action="repository.create"
        payload={{ name: "Service", url: "git@github.com:a/service.git" }}
        preview={current({ registeredRepository: registered, current: registered })}
      />
      <OperationDiff
        number={2}
        action="repository.create"
        payload={{ name: "Retired", url: "https://github.com/a/retired" }}
        preview={current({ registeredRepository: retired, current: retired })}
      />
      <OperationDiff
        number={3}
        action="repository.create"
        payload={{ name: "New", url: "https://github.com/a/new" }}
        preview={current({ state: "new" })}
      />
    </>,
  );
  expect(await screen.findByText(/^Already registered as/)).toHaveTextContent(
    "Already registered as Service: approval links to it and adds nothing.",
  );
  expect(await screen.findByText(/^Registered as/)).toHaveTextContent(
    "Registered as Retired, which is archived: recover it, or approval fails.",
  );
  // The record a registration would link to is the current value it is compared with.
  // The new one says so once and shows only what it proposes; the registered ones compare.
  expect(screen.getAllByText("New record")).toHaveLength(1);
  const fresh = screen
    .getByRole("heading", { name: /^Change 3: Add repository/ })
    .closest("article") as HTMLElement;
  expect(within(fresh).queryByText("Current")).toBeNull();
  // Its two short values read one line each.
  expect([...fresh.querySelectorAll(".diff-line")].map((line) => line.textContent)).toEqual([
    "Name New",
    "Url https://github.com/a/new",
  ]);
  const linked = screen
    .getByRole("heading", { name: /^Change 1: Add repository/ })
    .closest("article") as HTMLElement;
  expect(linked.querySelector(".diff-line .diff-old")).toHaveTextContent(
    "https://github.com/a/service",
  );
  // Only the differing url field is rendered; unchanged name is hidden.
  expect(linked.querySelectorAll(".diff-line")).toHaveLength(1);
  // Each change carries the number a failed approval names it by.
  expect(
    screen.getByRole("heading", { name: /^Change 3: Add repository/ }),
  ).toBeVisible();
  expect(requestMock).not.toHaveBeenCalled();
  expect(screen.getAllByText(/registered as/i)).toHaveLength(2);
});
it("warns at the decision bar when a target changed and can return the proposal to draft", async () => {
  const roadmap = "6f1c0a52-3c4e-4b7a-9d1e-2a5b8c7d9e01";
  const proposal = {
    id: ID,
    title: "Add Layer 4 Watchdog",
    rationale: "",
    status: "submitted",
    revision: 2,
    actorLabel: "Watchdog Architect",
    attachments: [],
    operations: [
      {
        action: "roadmap.revise",
        payload: { id: roadmap, revision: 15, title: "NMWC", steps: [] },
      },
    ],
  };
  let reopened = false;
  requestMock.mockImplementation(
    async (path: string, method?: string, _body?: unknown) => {
      if (path === `/proposals/${ID}` && !method)
        return reopened
          ? { ...proposal, status: "draft", revision: 3, updatedAt: CHANGED, decisionReason: "Rebase on 4.2." }
          : proposal;
      if (path === `/proposals/${ID}/current`)
        return snapshot(2, [
          {
            conflict: true,
            currentRevision: 17,
            current: { id: roadmap, revision: 17 },
            target: { type: "roadmap", id: roadmap, title: "NMWC" },
            approvalTarget: { type: "roadmap", id: roadmap, title: "NMWC" },
          },
        ]);
      if (path === `/proposals/${ID}/reopen` && method === "POST") {
        reopened = true;
        return { ...proposal, status: "draft", revision: 3, updatedAt: CHANGED, decisionReason: "Rebase on 4.2." };
      }
      if (path === "/settings") return { requireProposalApproval: true };
      return { items: [], total: 0 };
    },
  );
  renderWithClient(<Review selectedId={ID} />);
  // The changed record is named once, by a link, in words for whoever decides.
  const notice = await screen.findByText(/^Since this proposal was written/);
  expect(notice).toHaveTextContent(
    "Since this proposal was written, NMWC has changed, so approving would act on an out-of-date copy. Return it to draft: Watchdog Architect is told to update it and submit it again. Or reject it.",
  );
  expect(within(notice).getByRole("link", { name: "NMWC" })).toHaveAttribute(
    "href",
    `#roadmaps/${roadmap}`,
  );
  // Returning to draft leads; approving is off, and says why.
  const reopen = screen.getByRole("button", { name: "Return to draft" });
  expect(reopen).toHaveClass("primary");
  const approve = screen.getByRole("button", { name: "Approve proposal" });
  expect(approve).toBeDisabled();
  expect(approve).not.toHaveClass("primary");
  expect(approve).toHaveAccessibleDescription(
    "Approve is off until the proposal matches the current records.",
  );
  await userEvent.click(reopen);
  expect(
    screen.getByText("Return this proposal to draft and tell Watchdog Architect?"),
  ).toBeInTheDocument();
  // The reason box takes focus, so the reason is typed at once; the agent reads it.
  const reason = screen.getByRole("textbox", { name: /^Reason/ });
  expect(reason).toHaveFocus();
  await userEvent.type(reason, "  Rebase on 4.2.  ");
  await userEvent.click(
    screen.getByRole("button", { name: "Confirm return to draft" }),
  );
  await waitFor(() =>
    expect(requestMock).toHaveBeenCalledWith(
      `/proposals/${ID}/reopen`,
      "POST",
      { revision: 2, reason: "Rebase on 4.2." },
    ),
  );
  // The page then reads as decided, and the result takes focus.
  const result = await screen.findByText(/^Returned to draft/);
  expect(result).toHaveTextContent(
    "Watchdog Architect was told to update it and submit it again.",
  );
  expect(result).toHaveFocus();
  expect(result).toHaveTextContent("Reason: Rebase on 4.2.");
  expect(screen.queryByText(/^Since this proposal was written/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Approve proposal" })).toBeNull();
});
it("shows the reason a rejection gave under its result", async () => {
  requestMock.mockImplementation(async (path: string) => {
    if (path === `/proposals/${ID}`)
      return {
        ...dated("Rename step", "rejected", SUBMITTED, CHANGED),
        id: ID,
        decisionReason: "Step 4.2 waits on the API review.\nResubmit after it lands.",
        operations: [{ action: "step.update", payload: { id: "s1", revision: 1, title: "New" } }],
      };
    if (path === `/proposals/${ID}/current`) return snapshot(2, [{ current: { id: "s1", revision: 1, title: "Old" } }]);
    if (path === "/settings") return { requireProposalApproval: true };
    return { items: [], total: 0 };
  });
  renderWithClient(<Review selectedId={ID} />);
  const result = await screen.findByText(/^Rejected/);
  expect(result).toHaveTextContent(
    `Rejected ${local(CHANGED)}; nothing was applied.Reason: Step 4.2 waits on the API review. Resubmit after it lands.`,
  );
});
it("reads a decided proposal as applied, without comparing it with the records it changed", async () => {
  const step = "6f1c0a52-3c4e-4b7a-9d1e-2a5b8c7d9e02";
  requestMock.mockImplementation(async (path: string) => {
    if (path === `/proposals/${ID}`)
      return {
        ...dated("Rename step", "approved", SUBMITTED, CHANGED),
        id: ID,
        operations: [
          { action: "step.update", payload: { id: step, revision: 4, title: "New title" } },
        ],
      };
    // The step now: renamed since, at a later revision. It only names the record.
    if (path === `/proposals/${ID}/current`)
      return snapshot(2, [
        {
          conflict: true,
          currentRevision: 6,
          current: { id: step, revision: 6, title: "Renamed since" },
          target: { type: "step", id: step, title: "Renamed since" },
        },
      ]);
    if (path === "/settings") return { requireProposalApproval: true };
    throw new ApiError(404, "Not found", "not_found");
  });
  renderWithClient(<Review selectedId={ID} />);
  expect(await screen.findByRole("status")).toHaveTextContent(
    `Approved ${local(CHANGED)}; 1 change applied.`,
  );
  expect(
    await screen.findByRole("heading", { name: /^Change 1: Edit step.*Renamed since/ }),
  ).toBeVisible();
  expect(screen.getByRole("heading", { name: "Applied changes" })).toBeVisible();
  // What was set, with no "current" side and no stale-target warning.
  expect(document.querySelector(".diff-line")).toHaveTextContent("Title New title");
  expect(screen.queryByText("Current")).toBeNull();
  expect(screen.queryByText(/changed after this proposal was written/)).toBeNull();
  expect(screen.queryByText(/^Counts incomplete/)).toBeNull();
  expect(screen.getByText("New title")).toBeVisible();
  // The revision a change checked is bookkeeping; the step it names is not shown as a new field.
  expect(screen.queryByText("revision")).toBeNull();
});
it("explains a decision the server refused because a record changed, and shows the change", async () => {
  let reads = 0;
  const proposal = {
    ...dated("Rename step", "submitted", SUBMITTED, CHANGED),
    id: ID,
    operations: [{ action: "step.update", payload: { id: OTHER_ID, revision: 4, title: "New" } }],
  };
  requestMock.mockImplementation(async (path: string, method?: string) => {
    if (path === `/proposals/${ID}` && !method) return proposal;
    if (path === `/proposals/${ID}/current`) {
      reads += 1;
      return snapshot(2, [
        reads === 1
          ? { current: { id: OTHER_ID, revision: 4, title: "Old" }, currentRevision: 4 }
          : {
              conflict: true,
              current: { id: OTHER_ID, revision: 5, title: "Edited" },
              currentRevision: 5,
              target: { type: "step", id: OTHER_ID, title: "Edited" },
              approvalTarget: { type: "step", id: OTHER_ID, title: "Edited" },
            },
      ]);
    }
    if (path === `/proposals/${ID}/approve`)
      throw new ApiError(409, "Reload and review your draft", "conflict");
    if (path === "/settings") return { requireProposalApproval: true };
    return { items: [], total: 0 };
  });
  renderWithClient(<Review selectedId={ID} />);
  // One field change on a record that exists: the Approve click alone decides.
  await userEvent.click(await screen.findByRole("button", { name: "Approve proposal" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Nothing was applied: this proposal, or a record it changes, was edited after this page loaded. The page now shows what changed.",
  );
  expect(screen.queryByText("Reload and review your draft")).toBeNull();
  expect(await screen.findByText(/^Since this proposal was written/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Approve proposal" })).toBeDisabled();
});
it("pins the title, target and actions above the changes, and names the step it changes", async () => {
  const roadmap = "6f1c0a52-3c4e-4b7a-9d1e-2a5b8c7d9e03";
  const step = "6f1c0a52-3c4e-4b7a-9d1e-2a5b8c7d9e04";
  requestMock.mockImplementation(async (path: string) => {
    if (path === `/proposals/${ID}`)
      return {
        ...dated("Retitle 4.2", "submitted", SUBMITTED, CHANGED),
        id: ID,
        operations: [
          { action: "step.update", payload: { id: step, revision: 1, title: "New" } },
        ],
      };
    if (path === `/proposals/${ID}/current`)
      return snapshot(2, [
        {
          current: { id: step, revision: 1, title: "Old" },
          currentRevision: 1,
          target: { type: "step", id: step, title: "4.2 Search" },
          related: [{ type: "roadmap", id: roadmap, title: "UI fixes" }],
        },
      ]);
    if (path === "/settings") return { requireProposalApproval: true };
    return { items: [], total: 0 };
  });
  renderWithClient(<Review selectedId={ID} />);
  const bar = await screen.findByRole("region", { name: "Decision" });
  expect(within(bar).getByRole("heading", { name: "Retitle 4.2" })).toBeVisible();
  expect(await within(bar).findByRole("link", { name: "4.2 Search" })).toHaveAttribute(
    "href",
    `#roadmaps/${roadmap}/${step}`,
  );
  expect(bar).toHaveTextContent("1 change to 4.2 Search");
  // The actions sit in the bar, ahead of the changes, and nowhere else.
  const approve = within(bar).getByRole("button", { name: "Approve proposal" });
  expect(screen.getAllByRole("button", { name: "Approve proposal" })).toHaveLength(1);
  expect(
    approve.compareDocumentPosition(screen.getByRole("heading", { name: "Proposed changes" })) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  // The keyboard reaches Approve within five Tab presses of the page's start.
  (document.getElementById("main") ?? document.body).focus();
  for (let press = 0; press < 5 && document.activeElement !== approve; press += 1)
    await userEvent.tab();
  expect(approve).toHaveFocus();
});
it("leads from a decision to the next waiting proposal, or says nothing else is waiting", async () => {
  const nextId = "6f1c0a52-3c4e-4b7a-9d1e-2a5b8c7d9e05";
  let status = "submitted";
  let others: { id: string; title: string }[] = [{ id: nextId, title: "Next one" }];
  requestMock.mockImplementation(async (path: string, method?: string) => {
    if (path === `/proposals/${ID}` && !method)
      return { ...dated("First", status, SUBMITTED, CHANGED), id: ID };
    if (path === `/proposals/${ID}/approve` && method === "POST") {
      status = "approved";
      return { ...dated("First", status, SUBMITTED, CHANGED), id: ID };
    }
    if (path === "/proposals?status=submitted&limit=2")
      return { items: others, total: others.length };
    if (path === "/settings") return { requireProposalApproval: true };
    return { items: [], total: 0, revision: 2, operations: [] };
  });
  const { unmount } = renderWithClient(<Review selectedId={ID} />);
  const bar = await screen.findByRole("region", { name: "Decision" });
  await userEvent.click(within(bar).getByRole("button", { name: "Approve proposal" }));
  const result = await within(bar).findByText(/^Approved/);
  expect(result).toHaveFocus();
  expect(await within(bar).findByRole("link", { name: "Next waiting proposal" })).toHaveAttribute(
    "href",
    `#review/${nextId}`,
  );
  unmount();
  others = [];
  renderWithClient(<Review selectedId={ID} />);
  expect(await screen.findByText("Nothing else is waiting.")).toBeVisible();
  expect(screen.queryByRole("link", { name: "Next waiting proposal" })).toBeNull();
});
function retitles(count: number, status?: { cascade: boolean }) {
  const ids = Array.from({ length: count }, (_, index) => `6f1c0a52-3c4e-4b7a-9d1e-2a5b8c7d9f${String(index).padStart(2, "0")}`);
  return {
    operations: ids.map((id, index) =>
      status
        ? { action: "progress.set", payload: { id, revision: 1, status: "doing", cascade: status.cascade } }
        : { action: "step.update", payload: { id, revision: 1, title: `New ${index + 1}` } },
    ),
    previews: ids.map((id, index) => ({
      current: { id, revision: 1, title: `Old ${index + 1}`, status: "open" },
      currentRevision: 1,
      target: { type: "step", id, title: `Old ${index + 1}` },
      related: [{ type: "roadmap", id: OTHER_ID, title: "UI fixes" }],
    })),
  };
}
function mockWaiting(count: number, status?: { cascade: boolean }) {
  const { operations, previews } = retitles(count, status);
  requestMock.mockImplementation(async (path: string, method?: string) => {
    if (path === `/proposals/${ID}` && !method)
      return { ...dated("Retitles", "submitted", SUBMITTED, CHANGED), id: ID, operations };
    if (path === `/proposals/${ID}/current`) return snapshot(2, previews);
    if (path === `/proposals/${ID}/approve` && method === "POST")
      return { ...dated("Retitles", "approved", SUBMITTED, CHANGED), id: ID, operations };
    if (path === "/settings") return { requireProposalApproval: true };
    return { items: [], total: 0 };
  });
}
const approvals = () =>
  requestMock.mock.calls.filter(([path]) => path === `/proposals/${ID}/approve`);
it("approves three field changes on existing records with the one click", async () => {
  mockWaiting(3);
  renderWithClient(<Review selectedId={ID} />);
  const bar = await screen.findByRole("region", { name: "Decision" });
  await within(bar).findByRole("link", { name: "UI fixes" });
  await userEvent.click(within(bar).getByRole("button", { name: "Approve proposal" }));
  await waitFor(() => expect(approvals()).toHaveLength(1));
  expect(screen.queryByRole("button", { name: /^Apply/ })).toBeNull();
});
it("approves three status changes with the one click, each change standing alone", async () => {
  mockWaiting(3, { cascade: false });
  renderWithClient(<Review selectedId={ID} />);
  const bar = await screen.findByRole("region", { name: "Decision" });
  await within(bar).findByRole("link", { name: "UI fixes" });
  // A small proposal's one-change records need no group to fold: no toggles, no expand-all.
  expect(screen.getAllByRole("heading", { name: /^Change \d: Set progress/ })).toHaveLength(3);
  expect(screen.queryByRole("button", { name: /Change 1 · / })).toBeNull();
  expect(screen.queryByRole("button", { name: "Expand all" })).toBeNull();
  expect(screen.getByRole("region", { name: "Proposal summary" })).toHaveTextContent("Set progress × 3");
  await userEvent.click(within(bar).getByRole("button", { name: "Approve proposal" }));
  await waitFor(() => expect(approvals()).toHaveLength(1));
});
it("asks before a status change that cascades to the steps under it", async () => {
  mockWaiting(1, { cascade: true });
  renderWithClient(<Review selectedId={ID} />);
  const bar = await screen.findByRole("region", { name: "Decision" });
  await within(bar).findByRole("link", { name: "Old 1" });
  await userEvent.click(within(bar).getByRole("button", { name: "Approve proposal" }));
  expect(within(bar).getByRole("button", { name: "Apply 1 change" })).toBeVisible();
  expect(approvals()).toHaveLength(0);
});
it("asks before applying a larger proposal, away from Approve, so a double-click applies nothing", async () => {
  mockWaiting(4);
  renderWithClient(<Review selectedId={ID} />);
  const bar = await screen.findByRole("region", { name: "Decision" });
  await within(bar).findByRole("link", { name: "UI fixes" });
  const approve = within(bar).getByRole("button", { name: "Approve proposal" });
  await userEvent.click(approve);
  // Approve stays where it was, off; the confirm restates what applies and takes focus.
  expect(approve).toBeDisabled();
  expect(approve).toHaveAttribute("aria-pressed", "true");
  const question = within(bar).getByText(/^Apply 4 changes to/);
  expect(question).toHaveTextContent("Apply 4 changes to UI fixes?");
  expect(question).toHaveFocus();
  // A double-click's second click lands on the same spot: Approve, now off, so nothing applies.
  await userEvent.click(approve);
  expect(approvals()).toHaveLength(0);
  // Kept reviewing, focus goes back to Approve; asked again, the confirm opens again.
  await userEvent.click(within(bar).getByRole("button", { name: "Keep reviewing" }));
  expect(approve).toBeEnabled();
  expect(approve).toHaveFocus();
  await userEvent.click(approve);
  const apply = within(bar).getByRole("button", { name: "Apply 4 changes" });
  expect(apply).not.toBe(approve);
  await userEvent.click(apply);
  await waitFor(() => expect(approvals()).toHaveLength(1));
});
it("names where a new note lands, keeps ids and the action in its details, and lists a new roadmap's steps", () => {
  renderWithClient(
    <>
      <OperationDiff
        number={1}
        action="note.create"
        payload={{ ownerType: "roadmap", ownerId: OTHER_ID, text: "Decided in the review" }}
        preview={current({
          state: "new",
          related: [{ type: "roadmap", id: OTHER_ID, title: "UI fixes" }],
        })}
      />
      <OperationDiff
        number={2}
        action="roadmap.create"
        payload={{
          title: "Plan",
          steps: [
            { id: "@phase", title: "Phase 1" },
            { id: "@leaf", parentId: "@phase", title: "1.1 First" },
            { id: "@next", title: "Phase 2" },
          ],
        }}
        preview={current({ state: "new" })}
      />
    </>,
  );
  const note = screen.getByRole("heading", { name: /^Change 1: Add note/ }).closest("article") as HTMLElement;
  expect(within(note).getByRole("link", { name: "UI fixes" })).toHaveAttribute(
    "href",
    `#roadmaps/${OTHER_ID}`,
  );
  expect(within(note).getByText("On").closest("p")).toHaveTextContent("On UI fixes");
  // The owner's type and id are not fields; they wait in the details with the action.
  expect(within(note).queryByText("Owner type")).toBeNull();
  const details = within(note).getByText("Details").closest("details") as HTMLElement;
  expect(details).not.toHaveAttribute("open");
  expect(details).toHaveTextContent("note.create");
  expect(details).toHaveTextContent(OTHER_ID);
  const roadmap = screen.getByRole("heading", { name: /^Change 2: Add roadmap/ }).closest("article") as HTMLElement;
  const steps = roadmap.querySelector(".new-roadmap-steps") as HTMLElement;
  expect(steps).toHaveTextContent("3 steps");
  const top = [...steps.querySelectorAll(":scope > ol > li")];
  expect(top.map((item) => item.firstChild?.textContent)).toEqual(["Phase 1", "Phase 2"]);
  expect(within(top[0] as HTMLElement).getByText("1.1 First")).toBeVisible();
  expect(roadmap).not.toHaveTextContent('"parentId"');
});
it("gives a long value the full width instead of a small box", () => {
  const long = "A description that runs on. ".repeat(12);
  show(
    "step.update",
    { id: ID, revision: 1, description: long + "And then some." },
    { currentRevision: 1, current: { id: ID, revision: 1, description: long } },
  );
  const row = document.querySelector(".diff-row") as HTMLElement;
  expect(row).toHaveClass("long");
  expect(row.querySelector("strong")).toHaveTextContent("Description");
});
it("counts each listed proposal's changes from the list's operationCount", async () => {
  // Audit 3.4 (P2): the list answered every proposal whole, 12.6 MB a page, for this count.
  requestMock.mockImplementation(async (path: string) => {
    if (path === "/settings") return { requireProposalApproval: true };
    if (path === "/proposals?status=submitted&limit=50&offset=0")
      return {
        items: [
          {
            id: ID,
            title: "Seven changes",
            status: "submitted",
            revision: 2,
            autoApproved: false,
            supersedesId: null,
            actorId: "credential-1",
            actorLabel: "Parser agent",
            actorDirectory: null,
            createdAt: "2026-11-20T10:00:00Z",
            submittedAt: "2026-11-20T11:00:00Z",
            updatedAt: "2026-11-20T11:00:00Z",
            operationCount: 7,
            scope: {
              record: { type: "roadmap", id: OTHER_ID, title: "UI fixes", roadmapId: OTHER_ID },
              others: 0,
            },
          },
        ],
        total: 1,
      };
    throw new ApiError(404, "Not found", "not_found");
  });
  renderWithClient(<Review />);
  const row = (
    await screen.findByRole("link", { name: "Seven changes" })
  ).closest("article") as HTMLElement;
  // A waiting row names what it changes and how long it has waited, in place of a status badge.
  expect(row.querySelector("p")).toHaveTextContent(/^Parser agent, 7 changes to UI fixes · submitted \S/);
  expect(within(row).getByRole("link", { name: "UI fixes" })).toHaveAttribute("href", `#roadmaps/${OTHER_ID}`);
  expect(row.querySelector(".badge")).toBeNull();
});

it("marks added and removed words with non-colour cues and hides unchanged fields", () => {
  show(
    "step.update",
    {
      id: ID,
      revision: 3,
      title: "Ship fast reliable cache",
      outcome: "Unchanged outcome",
    },
    {
      currentRevision: 3,
      current: {
        id: ID,
        revision: 3,
        title: "Ship slow legacy cache",
        outcome: "Unchanged outcome",
      },
    },
  );
  const article = screen.getByRole("article");
  expect(within(article).queryByText("Unchanged outcome")).toBeNull();
  expect(within(article).queryByText("outcome")).toBeNull();
  // A short change reads on one line; struck and underlined words carry it without colour,
  // and a screen reader hears "changes from … to …".
  const line = article.querySelector(".diff-line");
  expect(line).toHaveTextContent(
    "Title changes from Ship slow legacy cache → to Ship fast reliable cache",
  );
  expect(article.querySelector("del.diff-del")).toHaveTextContent("slow legacy");
  expect(article.querySelector("ins.diff-ins")).toHaveTextContent("fast reliable");
  expect(article.querySelector(".diff-old")).toHaveTextContent("Ship slow legacy cache");
  expect(article.querySelector(".diff-new")).toHaveTextContent("Ship fast reliable cache");
});

it("stages multi-step edits (A -> B -> C), @ref updates, and keeps warnings on no-op ops", async () => {
  const proposal = {
    id: ID,
    title: "Multi-stage edits",
    rationale: "",
    status: "submitted",
    revision: 2,
    actorLabel: "Planner",
    attachments: [],
    operations: [
      { action: "step.update", payload: { id: OTHER_ID, revision: 1, title: "Draft beta" } },
      { action: "step.update", payload: { id: OTHER_ID, revision: 2, title: "Final gamma" } },
      { action: "step.update", payload: { id: OTHER_ID, revision: 3, title: "Final gamma" } },
      { action: "person.create", payload: { id: "@alex", name: "Alex One", team: "Core" } },
      { action: "person.update", payload: { id: "@alex", revision: 1, name: "Alex Two", team: "Core" } },
      { action: "step.update", payload: { id: "11111111-1111-4111-8111-111111111111", revision: 1, title: "Stale same" } },
    ],
  };
  requestMock.mockImplementation(async (path: string) => {
    if (path === `/proposals/${ID}`) return proposal;
    if (path === `/proposals/${ID}/current`) {
      return snapshot(2, [
        { currentRevision: 1, current: { id: OTHER_ID, revision: 1, title: "Initial alpha" } },
        { currentRevision: 2, current: { id: OTHER_ID, revision: 1, title: "Initial alpha" } },
        { currentRevision: 3, current: { id: OTHER_ID, revision: 1, title: "Initial alpha" } },
        { state: "new" },
        { state: "staged", createdBy: 4, currentRevision: 1 },
        { conflict: true, currentRevision: 5, current: { id: "11111111-1111-4111-8111-111111111111", revision: 5, title: "Stale same" } },
      ]);
    }
    if (path === `/proposals/${ID}/guardrails`) return { repositories: [], multiRepoSteps: [] };
    if (path === "/settings") return { requireProposalApproval: true };
    return { items: [], total: 0 };
  });
  renderWithClient(<Review selectedId={ID} />);
  const op1 = (await screen.findByRole("heading", { name: /^Change 1: Edit step/ })).closest("article") as HTMLElement;
  const op2 = screen.getByRole("heading", { name: /^Change 2: Edit step/ }).closest("article") as HTMLElement;
  const op3 = screen.getByRole("heading", { name: /^Change 3: Edit step/ }).closest("article") as HTMLElement;
  const op5 = screen.getByRole("heading", { name: /^Change 5: Edit person/ }).closest("article") as HTMLElement;
  const op6 = screen.getByRole("heading", { name: /^Change 6: Edit step/ }).closest("article") as HTMLElement;

  // A -> B on Change 1, then B -> C on Change 2 (not A -> C).
  expect(op1.querySelector(".diff-old")).toHaveTextContent("Initial alpha");
  expect(op1.querySelector(".diff-new")).toHaveTextContent("Draft beta");
  expect(op2.querySelector(".diff-old")).toHaveTextContent("Draft beta");
  expect(op2.querySelector(".diff-new")).toHaveTextContent("Final gamma");
  // Change 3 matches Change 2's staged state -> no field rows, keeps Change 3 heading.
  expect(within(op3).getByText(/No field changes/)).toBeVisible();
  // Change 5 compares against @alex created in Change 4, hiding unchanged team.
  expect(within(op5).queryByText("Core")).toBeNull();
  expect(op5.querySelector("del.diff-del")).toHaveTextContent("One");
  expect(op5.querySelector("ins.diff-ins")).toHaveTextContent("Two");
  expect(within(op5).getByText("@alex: created by change 4")).toBeVisible();
  // Change 6 has unchanged title but stale revision -> warning stays visible.
  expect(within(op6).getByText(/This record changed after this proposal was written \(revision 1 then, 5 now\)/)).toBeVisible();
});

it("diffs roadmap.revise step by step (added, changed, moved, retired, unchanged hidden)", () => {
  const phase1 = "11111111-1111-4111-8111-111111111111";
  const phase2 = "22222222-2222-4222-8222-222222222222";
  const stepStay = "33333333-3333-4333-8333-333333333333";
  const stepEdit = "44444444-4444-4444-8444-444444444444";
  const stepMove = "55555555-5555-4555-8555-555555555555";
  const stepRetire = "66666666-6666-4666-8666-666666666666";
  const stepAdd = "77777777-7777-4777-8777-777777777777";
  show(
    "roadmap.revise",
    {
      id: ID,
      revision: 4,
      title: "Delivery plan",
      steps: [
        { id: phase1, title: "Phase 1", parentId: null, position: 0 },
        { id: phase2, title: "Phase 2", parentId: null, position: 1 },
        { id: stepStay, title: "Untouched step", parentId: phase1, position: 0 },
        { id: stepEdit, title: "Updated API contract", outcome: "v2 ready", parentId: phase1, position: 1 },
        { id: stepMove, title: "Moved task", parentId: phase2, position: 0 },
        { id: stepAdd, title: "Brand new check", outcome: "CI green", parentId: phase2, position: 1 },
      ],
    },
    {
      currentRevision: 4,
      current: {
        id: ID,
        revision: 4,
        title: "Delivery plan",
        steps: [
          { id: phase1, title: "Phase 1", parentId: null, position: 0, retired: false, outcome: "", description: "", workClass: "", repositoryIds: [] },
          { id: phase2, title: "Phase 2", parentId: null, position: 1, retired: false, outcome: "", description: "", workClass: "", repositoryIds: [] },
          { id: stepStay, title: "Untouched step", parentId: phase1, position: 0, retired: false, outcome: "", description: "", workClass: "", repositoryIds: [] },
          { id: stepEdit, title: "Old API contract", outcome: "v1 ready", parentId: phase1, position: 1, retired: false, description: "", workClass: "", repositoryIds: [] },
          { id: stepMove, title: "Moved task", parentId: phase1, position: 2, retired: false, outcome: "", description: "", workClass: "", repositoryIds: [] },
          { id: stepRetire, title: "Legacy step", parentId: phase1, position: 3, retired: false, outcome: "", description: "", workClass: "", repositoryIds: [] },
        ],
      },
    },
  );
  const section = screen.getByRole("region", { name: "Roadmap step changes" });
  expect(within(section).getByText(/1 added · 1 changed · 1 moved · 1 retired \(3 unchanged hidden\)/)).toBeVisible();
  expect(within(section).queryByText("Untouched step")).toBeNull();
  expect(within(section).getByText("+ Added")).toBeVisible();
  expect(within(section).getByText("Brand new check")).toBeVisible();
  expect(within(section).getByText("~ Changed")).toBeVisible();
  expect(section.querySelector(".revise-step-changed del.diff-del")).toHaveTextContent("Old");
  expect(section.querySelector(".revise-step-changed ins.diff-ins")).toHaveTextContent("Updated");
  expect(within(section).getByText("↕ Moved")).toBeVisible();
  expect(section.querySelector(".revise-step-moved .revise-step-move")).toHaveTextContent(
    "Moved from Phase 1 to Phase 2",
  );
  expect(within(section).getByText("− Retired")).toBeVisible();
  expect(section.querySelector(".revise-step-retired del.diff-del")).toHaveTextContent("Legacy step");
});

it("integrates blocker, deliverable, step.split, and step.move previews cleanly", () => {
  renderWithClient(
    <>
      <OperationDiff
        number={1}
        action="blocker.resolve"
        payload={{ id: ID, revision: 2, resolutionNote: "Fix merged in #277" }}
        preview={current({ currentRevision: 2, current: { id: ID, revision: 2, title: "CI timeout" } })}
      />
      <OperationDiff
        number={2}
        action="step.move"
        payload={{ id: OTHER_ID, revision: 5, parentId: ID, position: 2 }}
        preview={current({
          currentRevision: 5,
          approvalTarget: { type: "roadmap", id: ID, title: "Plan" },
          current: { id: OTHER_ID, parentId: null, position: 0, title: "Move me" },
        })}
      />
    </>,
  );
  expect(screen.getByText("Resolves a roadmap blocker: CI timeout")).toBeVisible();
  expect(screen.getByText("Fix merged in #277")).toBeVisible();
  const moveOp = screen.getByRole("heading", { name: /^Change 2: Move step/ }).closest("article") as HTMLElement;
  expect(within(moveOp).getByText("Parent")).toBeVisible();
  expect(within(moveOp).getByText("Position")).toBeVisible();
  expect(within(moveOp).queryByText("revision")).toBeNull();
});

it("summarizes mixed changes, counts canonical record/fields once, and keeps collapsed warnings visible", async () => {
  const stepA = "11111111-1111-4111-8111-111111111111";
  const stepStale = "22222222-2222-4222-8222-222222222222";
  const stepMissing = "33333333-3333-4333-8333-333333333333";
  const operations = [
    // Two edits to the same record & field count as 1 record and 1 distinct field change (excluding id/revision).
    { action: "step.update", payload: { id: stepA, revision: 1, title: "Step A v2" } },
    { action: "step.update", payload: { id: stepA, revision: 2, title: "Step A v3", outcome: "Clear result" } },
    // Named @ref create + update group into 1 canonical record.
    { action: "person.create", payload: { id: "@sam", name: "Sam" } },
    { action: "person.update", payload: { id: "@sam", revision: 1, team: "Infra" } },
    // Structural/lifecycle action.
    { action: "progress.set", payload: { id: stepA, revision: 3, status: "doing" } },
    // Stale target and unavailable target.
    { action: "step.update", payload: { id: stepStale, revision: 1, title: "Stale edit" } },
    { action: "step.update", payload: { id: stepMissing, revision: 1, title: "Missing edit" } },
    // Pad to >10 operations so the proposal opens collapsed by default.
    ...Array.from({ length: 4 }, (_, idx) => ({
      action: "step.update",
      payload: {
        id: `44444444-4444-4444-8444-00000000000${idx + 1}`,
        revision: 1,
        title: `Extra updated ${idx + 1}`,
      },
    })),
  ];
  requestMock.mockImplementation(async (path: string) => {
    if (path === `/proposals/${ID}`) {
      return {
        id: ID,
        title: "Mixed summary fixture",
        rationale: "",
        status: "submitted",
        revision: 2,
        actorLabel: "Planner",
        attachments: [],
        operations,
      };
    }
    if (path === `/proposals/${ID}/current`) {
      return snapshot(2, [
        { target: { type: "step", id: stepA, title: "Step A" }, currentRevision: 1, current: { id: stepA, revision: 1, title: "Step A", outcome: "" } },
        { target: { type: "step", id: stepA, title: "Step A" }, currentRevision: 2, current: { id: stepA, revision: 1, title: "Step A", outcome: "" } },
        { state: "new" },
        { state: "staged", createdBy: 3, currentRevision: 1 },
        { target: { type: "step", id: stepA, title: "Step A" }, currentRevision: 3, current: { id: stepA, revision: 1, status: "open" } },
        { target: { type: "step", id: stepStale, title: "Stale step" }, conflict: true, currentRevision: 9, current: { id: stepStale, revision: 9, title: "Current stale" } },
        { state: "unavailable", issue: "Step not found" },
        ...Array.from({ length: 4 }, (_, idx) => ({
          target: { type: "step", id: `44444444-4444-4444-8444-00000000000${idx + 1}`, title: `Extra ${idx + 1}` },
          currentRevision: 1,
          current: { title: `Extra ${idx + 1}` },
        })),
      ]);
    }
    if (path === `/proposals/${ID}/guardrails`) return { repositories: [], multiRepoSteps: [] };
    if (path === "/settings") return { requireProposalApproval: true };
    return { items: [], total: 0 };
  });
  renderWithClient(<Review selectedId={ID} />);
  const summaryRegion = await screen.findByRole("region", { name: "Proposal summary" });
  // 11 ops across 8 canonical records (stepA x3, @sam x2, stepStale, stepMissing, 4 extras).
  expect(summaryRegion).toHaveTextContent("11 operations");
  expect(summaryRegion).toHaveTextContent("8 records");
  // Distinct fields: stepA(title, outcome, status)=3 + @sam(name, team)=2 + stepStale(title)=1 + stepMissing(title)=1 + 4 extras(title)=4 => 11.
  expect(summaryRegion).toHaveTextContent("11 changed fields");
  // Structural: person.create + progress.set = 2.
  expect(summaryRegion).toHaveTextContent("2 structural/lifecycle");
  expect(summaryRegion).toHaveTextContent("1 stale");
  expect(summaryRegion).toHaveTextContent("1 unavailable");
  expect(summaryRegion).toHaveTextContent(/Counts incomplete/);

  // Stale and unavailable warnings stay visible while groups are collapsed.
  expect(screen.getByText(/Change 6: changed after this proposal was written \(revision 1 then, 9 now\)/)).toBeVisible();
  expect(screen.getByText(/Change 7: Step not found/)).toBeVisible();

  // Keyboard toggle expands the grouped Step A row preserving Changes 1, 2, 5 in order.
  const stepAButton = screen.getByRole("button", { name: /Step A.*Changes 1, 2, 5/ });
  expect(stepAButton).toHaveAttribute("aria-expanded", "false");
  stepAButton.focus();
  await userEvent.keyboard("{Enter}");
  expect(stepAButton).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("heading", { name: /^Change 1: Edit step/ })).toBeVisible();
  expect(screen.getByRole("heading", { name: /^Change 2: Edit step/ })).toBeVisible();
  expect(screen.getByRole("heading", { name: /^Change 5: Set progress/ })).toBeVisible();
});

it("keeps a list's status and page in the address and goes back to it from a proposal", async () => {
  requestMock.mockImplementation(async (path: string) => {
    if (path === "/settings") return { requireProposalApproval: true };
    if (path.startsWith("/proposals?"))
      return { items: [{ ...dated("Shipped", "approved", SUBMITTED, CHANGED), operationCount: 1 }], total: 120 };
    if (path === "/proposals/Shipped") return dated("Shipped", "approved", SUBMITTED, CHANGED);
    if (path === "/proposals/Shipped/current") return snapshot(2, []);
    return { items: [], total: 0 };
  });
  // #review/approved/50 opens the approved list's second page.
  const { unmount } = renderWithClient(<Review selectedId="approved" page="50" />);
  await screen.findByRole("link", { name: "Shipped" });
  expect(requestMock).toHaveBeenCalledWith("/proposals?status=approved&limit=50&offset=50");
  expect(screen.getByRole("combobox", { name: "Proposal status" })).toHaveValue("approved");
  expect(screen.getByText("Engineer, 1 proposed change")).toBeInTheDocument();
  // Another status or page rewrites the address in place.
  await userEvent.selectOptions(screen.getByRole("combobox", { name: "Proposal status" }), "rejected");
  expect(location.hash).toBe("#review/rejected");
  await userEvent.selectOptions(screen.getByRole("combobox", { name: "Proposal status" }), "approved");
  await userEvent.click(await screen.findByRole("button", { name: /^Next/ }));
  expect(location.hash).toBe("#review/approved/50");
  // Opened from there, its "Proposal list" goes back there.
  await userEvent.click(await screen.findByRole("link", { name: "Shipped" }));
  unmount();
  renderWithClient(<Review selectedId="Shipped" />);
  // The list's filter stays with the list: beside a proposal it would read as that proposal's status.
  await screen.findByRole("button", { name: "Proposal list" });
  expect(screen.queryByRole("combobox", { name: "Proposal status" })).toBeNull();
  await userEvent.click(await screen.findByRole("button", { name: "Proposal list" }));
  expect(location.hash).toBe("#review/approved/50");
});

it("renders a roadmap.reorder proposal with roadmap titles and prior ranks", async () => {
  const ID = "00000000-0000-4000-8000-000000000222";
  const PARENT = "00000000-0000-4000-8000-000000000223";
  const CHILD_A = "00000000-0000-4000-8000-000000000224";
  const CHILD_B = "00000000-0000-4000-8000-000000000225";
  const proposal = {
    ...dated(ID, "submitted", SUBMITTED, CHANGED),
    title: "Reorder Asset Allocation sub-roadmaps",
    operations: [
      {
        action: "roadmap.reorder",
        payload: { parentId: PARENT, roadmapIds: [CHILD_B, CHILD_A] },
      },
    ],
  };
  requestMock.mockImplementation(async (path: string) => {
    if (path === "/settings") return { requireProposalApproval: true };
    if (path === `/proposals/${ID}`) return proposal;
    if (path === `/proposals/${ID}/current`) {
      return snapshot(proposal.revision, [
        {
          number: 1,
          target: { type: "roadmap", id: PARENT, title: "Asset Allocation" },
          related: [
            { type: "roadmap", id: PARENT, title: "Asset Allocation" },
            { type: "roadmap", id: CHILD_B, title: "Postgres Modernization" },
            { type: "roadmap", id: CHILD_A, title: "First Unattended Trade" },
          ],
          current: { parentId: PARENT, roadmapIds: [CHILD_A, CHILD_B] },
          approvalTarget: null,
          currentRevision: null,
          conflict: false,
          state: "ready",
          issue: null,
          createdBy: null,
          registeredRepository: null,
          scratchpadExists: null,
        },
      ]);
    }
    if (path === `/proposals/${ID}/guardrails`) return { repositories: [], multiRepoSteps: [] };
    return { items: [], total: 0 };
  });
  renderWithClient(<Review selectedId={ID} />);
  expect(
    await screen.findByRole("link", { name: "Postgres Modernization" }),
  ).toHaveAttribute("href", `#roadmaps/${CHILD_B}`);
  expect(
    screen.getByRole("heading", { name: /^Change 1: Reorder roadmaps/ }),
  ).toBeInTheDocument();
  expect(screen.getByText("Proposed order (2 roadmaps)")).toBeInTheDocument();
  expect(screen.getByText("(was #2)")).toBeInTheDocument();
  expect(screen.getByText("(was #1)")).toBeInTheDocument();
});
