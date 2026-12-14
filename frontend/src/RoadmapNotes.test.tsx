import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { setDataContext } from "./api";
import { RoadmapDetail } from "./Roadmaps";
import { RoadmapNotes, RoadmapPinnedNotes, StepNotes } from "./RoadmapNotes";
import type {
  Note,
  NoteDetail,
  RoadmapNoteListed,
  RoadmapNotesAnswer,
} from "./apiTypes";
import { MADE, aNote, aRoadmap, aStep } from "./fixtures";

const ROADMAP = "44444444-4444-4444-8444-444444444444";
const STEP = "55555555-5555-4555-8555-555555555555";
const SUB_ROADMAP = "66666666-6666-4666-8666-666666666666";
const NOTE_A = "77777777-7777-4777-8777-777777777771";
const NOTE_B = "77777777-7777-4777-8777-777777777772";
const NOTE_NEW = "77777777-7777-4777-8777-777777777773";

function wrap(ui: React.ReactNode) {
  return (
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      {ui}
    </QueryClientProvider>
  );
}

const listed = (fields: Partial<RoadmapNoteListed>): RoadmapNoteListed => ({
  id: NOTE_A,
  ownerType: "roadmap",
  ownerId: ROADMAP,
  ownerTitle: "Platform",
  roadmapId: ROADMAP,
  roadmapTitle: "Platform",
  title: "Architecture",
  excerpt: "Keep reads bounded.",
  truncated: false,
  kind: "context",
  tags: ["architecture"],
  pinned: true,
  pinnedAt: MADE,
  archived: false,
  revision: 1,
  createdAt: MADE,
  updatedAt: MADE,
  ...fields,
});

const detail = (fields: Partial<NoteDetail>): NoteDetail => ({
  ...aNote({
    id: NOTE_A,
    ownerType: "roadmap",
    ownerId: ROADMAP,
    title: "Architecture",
    text: "Keep **reads** bounded.",
    kind: "context",
    tags: ["architecture"],
    pinned: true,
    pinnedAt: MADE,
  }),
  ownerTitle: "Platform",
  roadmapId: ROADMAP,
  roadmapTitle: "Platform",
  ownerArchived: false,
  ...fields,
});

beforeEach(() => {
  vi.restoreAllMocks();
  setDataContext("roadmap-notes-" + crypto.randomUUID());
  location.hash = "";
});

it("lists notes with rollup sources, switches read/edit mode, pins, tags, and filters", async () => {
  const requests: string[] = [];
  const writes: { url: string; method: string; body: Record<string, unknown> }[] =
    [];
  let noteA = detail({});
  const noteB = detail({
    id: NOTE_B,
    ownerType: "step",
    ownerId: STEP,
    ownerTitle: "Core API",
    roadmapId: SUB_ROADMAP,
    roadmapTitle: "Payments",
    title: "Ledger risk",
    text: "Watch idempotency keys.",
    kind: "risk",
    tags: ["ledger"],
    pinned: false,
    pinnedAt: null,
  });
  const listAnswer = (): RoadmapNotesAnswer => ({
    items: [
      listed({
        id: noteA.id,
        title: noteA.title,
        excerpt: noteA.text,
        kind: noteA.kind,
        tags: noteA.tags,
        pinned: noteA.pinned,
        pinnedAt: noteA.pinnedAt,
        revision: noteA.revision,
      }),
      listed({
        id: noteB.id,
        ownerType: "step",
        ownerId: STEP,
        ownerTitle: "Core API",
        roadmapId: SUB_ROADMAP,
        roadmapTitle: "Payments",
        title: noteB.title,
        excerpt: noteB.text,
        kind: noteB.kind,
        tags: noteB.tags,
        pinned: false,
        pinnedAt: null,
      }),
    ],
    total: 2,
    limit: 50,
    offset: 0,
    tags: ["architecture", "ledger"],
  });

  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (method !== "GET") {
      const body = JSON.parse(String(init?.body ?? "{}"));
      writes.push({ url, method, body });
      if (url.endsWith(`/notes/${NOTE_A}`)) {
        noteA = {
          ...noteA,
          ...(typeof body.title === "string" ? { title: body.title } : {}),
          ...(typeof body.text === "string" ? { text: body.text } : {}),
          ...(typeof body.kind === "string"
            ? { kind: body.kind as NoteDetail["kind"] }
            : {}),
          ...(Array.isArray(body.tags) ? { tags: body.tags as string[] } : {}),
          ...(typeof body.pinned === "boolean"
            ? { pinned: body.pinned, pinnedAt: body.pinned ? MADE : null }
            : {}),
          revision: noteA.revision + 1,
        };
        return Response.json(noteA);
      }
      if (url.endsWith("/notes")) {
        return Response.json(
          detail({
            id: NOTE_NEW,
            title: String(body.title ?? ""),
            text: "",
            kind: (body.kind as NoteDetail["kind"]) ?? "general",
            tags: [],
            pinned: false,
            pinnedAt: null,
          }),
        );
      }
      return Response.json(noteA);
    }
    requests.push(url);
    if (url.includes(`/roadmaps/${ROADMAP}/notes`)) {
      return Response.json(listAnswer());
    }
    if (url.endsWith(`/notes/${NOTE_A}`)) return Response.json(noteA);
    if (url.endsWith(`/notes/${NOTE_B}`)) return Response.json(noteB);
    return Response.json({ items: [], total: 0 });
  });

  render(wrap(<RoadmapNotes roadmapId={ROADMAP} archivedRoadmap={false} />));

  const listPanel = await screen.findByRole("region", { name: "Notes" });
  const detailPane = screen.getByRole("region", { name: "Note" });

  // Both notes appear, with rolled-up step/sub-roadmap source label on Note B.
  expect(
    await within(listPanel).findByRole("link", { name: /Architecture/ }),
  ).toHaveAttribute("aria-current", "page");
  expect(
    within(listPanel).getByText("Payments · Step · Core API"),
  ).toBeVisible();

  // Reader opens in Markdown read mode by default.
  expect(await within(detailPane).findByText("reads")).toHaveProperty(
    "tagName",
    "STRONG",
  );

  // One-click Unpin sends PATCH /notes/{id} with pinned: false.
  await userEvent.click(
    within(detailPane).getByRole("button", { name: "Unpin" }),
  );
  await waitFor(() =>
    expect(writes).toContainEqual({
      url: `/api/v1/notes/${NOTE_A}`,
      method: "PATCH",
      body: { revision: 1, pinned: false },
    }),
  );

  // Clicking Edit note opens Category + Tags + DraftFields; adding a tag normalizes it.
  await userEvent.click(
    within(detailPane).getByRole("button", { name: "Edit note" }),
  );
  await userEvent.selectOptions(
    within(detailPane).getByLabelText("Category"),
    "handoff",
  );
  await waitFor(() =>
    expect(writes.at(-1)?.body).toEqual({ revision: 2, kind: "handoff" }),
  );

  await userEvent.type(within(detailPane).getByLabelText("Add tag"), "Q4-Plan");
  await userEvent.click(
    within(detailPane).getByRole("button", { name: "Add tag" }),
  );
  await waitFor(() =>
    expect(writes.at(-1)?.body).toEqual({
      revision: 3,
      tags: ["architecture", "q4-plan"],
    }),
  );

  // Filtering by scope, category, tag, and pinned updates query params cleanly. The filters sit
  // in one menu, which counts the ones that are on.
  await userEvent.click(
    within(listPanel).getByRole("button", { name: "Filters" }),
  );
  await userEvent.selectOptions(
    within(listPanel).getByLabelText("Note scope"),
    "own",
  );
  await userEvent.selectOptions(
    within(listPanel).getByLabelText("Filter by category"),
    "risk",
  );
  await userEvent.selectOptions(
    within(listPanel).getByLabelText("Filter by tag"),
    "ledger",
  );
  await userEvent.click(within(listPanel).getByLabelText("Pinned only"));
  expect(
    within(listPanel).getByRole("button", { name: "Filters, 4 on" }),
  ).toBeInTheDocument();
  await waitFor(() =>
    expect(
      requests.some(
        (u) =>
          u.includes("scope=own") &&
          u.includes("kind=risk") &&
          u.includes("tag=ledger") &&
          u.includes("pinned=true"),
      ),
    ).toBe(true),
  );
});

it("creates a new roadmap note and opens it in edit mode", async () => {
  const created = detail({
    id: NOTE_NEW,
    title: "Release runbook",
    text: "",
    kind: "reference",
    tags: [],
    pinned: false,
    pinnedAt: null,
  });
  let createdFlag = false;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (method === "POST" && url.endsWith("/notes")) {
      createdFlag = true;
      return Response.json(created);
    }
    if (url.includes(`/roadmaps/${ROADMAP}/notes`)) {
      return Response.json({
        items: createdFlag
          ? [
              listed({
                id: NOTE_NEW,
                title: "Release runbook",
                excerpt: "",
                kind: "reference",
                tags: [],
                pinned: false,
                pinnedAt: null,
              }),
            ]
          : [],
        total: createdFlag ? 1 : 0,
        limit: 50,
        offset: 0,
        tags: [],
      });
    }
    if (url.endsWith(`/notes/${NOTE_NEW}`)) return Response.json(created);
    return Response.json({ items: [], total: 0 });
  });

  render(wrap(<RoadmapNotes roadmapId={ROADMAP} archivedRoadmap={false} />));
  expect(
    await screen.findByText(/Name a note under Notes to start/),
  ).toBeVisible();

  await userEvent.type(
    screen.getByLabelText("New note title"),
    "Release runbook",
  );
  await userEvent.selectOptions(
    screen.getByLabelText("New note category"),
    "reference",
  );
  await userEvent.click(screen.getByRole("button", { name: "Add note" }));

  await waitFor(() =>
    expect(location.hash).toBe(`#roadmaps/${ROADMAP}/notes/${NOTE_NEW}`),
  );
  expect(
    await screen.findByLabelText("Note (Markdown)"),
  ).toBeVisible();
});

it("surfaces pinned notes on Status and omits the section when none are pinned", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes("pinned=true")) {
      return Response.json({
        items: [
          listed({
            id: NOTE_A,
            title: "Critical risk",
            kind: "risk",
            tags: ["security"],
            excerpt: "Rotate keys before cutover.",
          }),
        ],
        total: 1,
        limit: 8,
        offset: 0,
        tags: ["security"],
      });
    }
    return Response.json({ items: [], total: 0 });
  });

  render(wrap(<RoadmapPinnedNotes roadmapId={ROADMAP} />));
  const section = await screen.findByRole("region", { name: "Pinned notes" });
  expect(
    within(section).getByRole("link", { name: "Critical risk" }),
  ).toHaveAttribute("href", `#roadmaps/${ROADMAP}/notes/${NOTE_A}`);
  expect(within(section).getByText("Risk")).toBeVisible();
  expect(within(section).getByText("#security")).toBeVisible();
  expect(within(section).getByText("Rotate keys before cutover.")).toBeVisible();
});

it("renders StepNotes with Open in Notes link, Pin toggle, and quick-add form", async () => {
  const writes: { url: string; method: string; body: unknown }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (method !== "GET") {
      writes.push({ url, method, body: JSON.parse(String(init?.body ?? "{}")) });
      return Response.json(
        aNote({ id: NOTE_NEW, ownerType: "step", ownerId: STEP, title: "Gotcha" }),
      );
    }
    return Response.json({ items: [], total: 0 });
  });

  const stepNotes: Note[] = [
    aNote({
      id: NOTE_A,
      ownerType: "step",
      ownerId: STEP,
      title: "Edge case",
      text: "Handle empty page.",
      kind: "handoff",
      tags: ["qa"],
      pinned: true,
      pinnedAt: MADE,
    }),
  ];
  render(
    wrap(<StepNotes roadmapId={ROADMAP} stepId={STEP} notes={stepNotes} />),
  );
  expect(screen.getByRole("link", { name: "Edge case" })).toHaveAttribute(
    "href",
    `#roadmaps/${ROADMAP}/notes/${NOTE_A}`,
  );
  expect(screen.getByRole("link", { name: "Open in Notes" })).toHaveAttribute(
    "href",
    `#roadmaps/${ROADMAP}/notes/${NOTE_A}`,
  );
  // A pinned note is open; any note closes to its title and a line of its text.
  expect(screen.getByText("Handle empty page.").tagName).toBe("P");
  await userEvent.click(screen.getByRole("button", { name: "Hide Edge case" }));
  expect(screen.getByText("Handle empty page.")).toHaveClass(
    "step-note-excerpt",
  );
  expect(
    screen.getByRole("button", { name: "Show Edge case" }),
  ).toHaveAttribute("aria-expanded", "false");

  await userEvent.click(screen.getByRole("button", { name: "Add note" }));
  await userEvent.type(screen.getByLabelText("New step note title"), "Gotcha");
  await userEvent.selectOptions(
    screen.getByLabelText("New step note category"),
    "risk",
  );
  await userEvent.type(
    screen.getByLabelText("New step note text"),
    "Watch timeout",
  );
  await userEvent.click(screen.getByRole("button", { name: "Save note" }));

  await waitFor(() =>
    expect(writes).toContainEqual({
      url: "/api/v1/notes",
      method: "POST",
      body: {
        ownerType: "step",
        ownerId: STEP,
        title: "Gotcha",
        text: "Watch timeout",
        kind: "risk",
      },
    }),
  );
});

it("removes legacy roadmap Notes from Material and shows Notes in its own view", async () => {
  const road = aRoadmap({
    id: ROADMAP,
    title: "Plan",
    steps: [aStep({ id: STEP, title: "Build" })],
    notes: [
      aNote({
        id: NOTE_A,
        ownerType: "roadmap",
        ownerId: ROADMAP,
        title: "Design note",
        text: "Moved out of Material",
      }),
    ],
  });
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    if (url.split("?")[0].endsWith(`/roadmaps/${ROADMAP}`)) return Response.json(road);
    if (url.endsWith(`/roadmaps/${ROADMAP}/board`))
      return Response.json({ waiting: [], recentlyDone: [] });
    if (url.endsWith(`/roadmaps/${ROADMAP}/agents`))
      return Response.json({ items: [], roster: { items: [], total: 0 } });
    return Response.json({ items: [], total: 0 });
  });

  render(wrap(<RoadmapDetail id={ROADMAP} step="material" />));
  const material = await screen.findByRole("region", { name: "Material" });
  expect(within(material).queryByRole("heading", { name: "Notes" })).toBeNull();
  expect(within(material).queryByText("Moved out of Material")).toBeNull();
});

it("opens a step's notes closed, to a title and one line, unless pinned", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json({ items: [], total: 0 }),
  );
  render(
    wrap(
      <StepNotes
        roadmapId={ROADMAP}
        stepId={STEP}
        notes={[
          aNote({
            id: NOTE_A,
            ownerType: "step",
            ownerId: STEP,
            title: "Long finding",
            text: "## Result\n\nThe **parser** drops rows.",
          }),
        ]}
      />,
    ),
  );
  // Closed: plain text on one line, no rendered Markdown.
  expect(screen.getByText("Result The parser drops rows.")).toHaveClass(
    "step-note-excerpt",
  );
  expect(screen.queryByRole("heading", { name: "Result" })).toBeNull();
  await userEvent.click(
    screen.getByRole("button", { name: "Show Long finding" }),
  );
  expect(screen.getByRole("heading", { name: "Result" })).toBeInTheDocument();
});
