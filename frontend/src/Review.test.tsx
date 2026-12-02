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
  render(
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
  expect(
    await screen.findByText(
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
  await screen.findByText(CREATED_NOTE);
  const update = screen
    .getByRole("heading", { name: "Change 4: person.update" })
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
  renderWithClient(<Review selectedId={ID} />);
  expect(await screen.findByText("Current title 347")).toBeVisible();
  expect(screen.getByRole("heading", { name: "Change 349: step.update" })).toBeVisible();
  expect(screen.getByText(/^Already registered as/)).toHaveTextContent("Service");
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
  expect(await dates("Waiting")).toBe(`Submitted ${local(SUBMITTED)}`);
  expect(await dates("Waiting longer")).toBe(`Submitted ${local(SUBMITTED)}`);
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
  const time = await screen.findByText(local(CHANGED));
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
    .getByRole("heading", { name: "Change 3: repository.create" })
    .closest("article") as HTMLElement;
  expect(within(fresh).queryByText("Current")).toBeNull();
  expect(within(fresh).getAllByText("Proposed")).toHaveLength(2);
  const linked = screen
    .getByRole("heading", { name: "Change 1: repository.create" })
    .closest("article") as HTMLElement;
  expect(within(linked).getByText("https://github.com/a/service")).toBeVisible();
  expect(within(linked).getAllByText("Current")).toHaveLength(2);
  // Each change carries the number a failed approval names it by.
  expect(
    screen.getByRole("heading", { name: "Change 3: repository.create" }),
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
  requestMock.mockImplementation(
    async (path: string, method?: string, _body?: unknown) => {
      if (path === `/proposals/${ID}` && !method) return proposal;
      if (path === `/proposals/${ID}/current`)
        return snapshot(2, [{ conflict: true, currentRevision: 17, current: { id: roadmap, revision: 17 } }]);
      if (path === `/proposals/${ID}/reopen` && method === "POST")
        return { ...proposal, status: "draft", revision: 3 };
      if (path === "/settings") return { requireProposalApproval: true };
      return { items: [], total: 0 };
    },
  );
  renderWithClient(<Review selectedId={ID} />);
  expect(
    await screen.findByText(
      /Target record changed since this proposal was drafted: Change 1 \(roadmap\.revise: expected revision 15, current revision 17\)/,
    ),
  ).toBeInTheDocument();
  await userEvent.click(
    screen.getByRole("button", { name: "Return to draft" }),
  );
  expect(
    screen.getByText("Return this proposal to draft and notify its agent?"),
  ).toBeInTheDocument();
  await userEvent.click(
    screen.getByRole("button", { name: "Confirm return to draft" }),
  );
  await waitFor(() =>
    expect(requestMock).toHaveBeenCalledWith(
      `/proposals/${ID}/reopen`,
      "POST",
      { revision: 2 },
    ),
  );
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
  expect(
    within(row).getByText("Parser agent, 7 proposed changes"),
  ).toBeInTheDocument();
});

it("renders GateOperationSummary and chained gate revisions on Review", async () => {
  const stepId = "22222222-2222-4222-8222-222222222222";
  const proposal = {
    id: ID,
    title: "Add and pass verification gate",
    rationale: "Track soak test before completing step.",
    status: "submitted",
    revision: 1,
    autoApproved: false,
    supersedesId: null,
    actorId: "credential-1",
    actorLabel: "Builder",
    actorDirectory: null,
    createdAt: "2026-11-28T10:00:00Z",
    submittedAt: "2026-11-28T10:01:00Z",
    updatedAt: "2026-11-28T10:01:00Z",
    attachments: [],
    operations: [
      {
        action: "gate.create",
        payload: {
          id: "@soak",
          stepId,
          title: "24h soak test",
          kind: "verification",
        },
      },
      {
        action: "gate.pass",
        payload: {
          id: "@soak",
          revision: 1,
          note: "Zero errors over 24h",
        },
      },
    ],
  };
  requestMock.mockImplementation(async (path: string) => {
    if (path === `/proposals/${ID}`) return proposal;
    if (path === `/proposals/${ID}/guardrails`)
      return {
        proposalId: ID,
        warnings: [],
        blocked: false,
        repositories: [],
      };
    if (path === "/settings") return { requireProposalApproval: true };
    return { items: [], total: 0 };
  });
  renderWithClient(<Review selectedId={ID} />);
  expect(
    await screen.findByText(/Creates a pre-completion gate/),
  ).toBeInTheDocument();
  expect(
    screen.getByText(/Passes a manual pre-completion gate/),
  ).toBeInTheDocument();
  expect(
    screen.getByText(/Verification note: Zero errors over 24h/),
  ).toBeInTheDocument();
});
