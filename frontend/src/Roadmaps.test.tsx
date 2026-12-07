import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { contextStorageKey, setDataContext } from "./api";
import { RoadmapDetail, Roadmaps, StructureEditor } from "./Roadmaps";
import type { Item, Roadmap, Step } from "./apiTypes";
import { anItem, aRoadmap, aStep } from "./fixtures";

const ROADMAP = "22222222-2222-4222-8222-222222222222";
function step(id: string, title: string, position: number): Step {
  return aStep({ id, title, position });
}
const A = step("aaaaaaaa-0000-4000-8000-000000000001", "Alpha", 0);
const B = step("aaaaaaaa-0000-4000-8000-000000000002", "Beta", 1);
const C = step("aaaaaaaa-0000-4000-8000-000000000003", "Gamma", 2);
function roadmap(revision: number, steps: Step[]): Roadmap {
  return aRoadmap({ id: ROADMAP, revision, title: "Plan", steps });
}
const draftKey = () => contextStorageKey("roadmap-structure", ROADMAP);
const storeDraft = (draft: object) =>
  localStorage.setItem(draftKey(), JSON.stringify(draft));
function view(road: Roadmap) {
  return (
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <StructureEditor roadmap={road} onDone={() => undefined} />
    </QueryClientProvider>
  );
}
/** The structure editor's rows, by title: a saved step's as text, a new step's in its field. */
const stepTitles = () =>
  [
    ...document.querySelectorAll<HTMLElement>(
      ".structure-row .structure-title",
    ),
  ].map((title) =>
    title instanceof HTMLInputElement
      ? title.value
      : (title.lastChild?.textContent ?? ""),
  );
beforeEach(() => {
  vi.restoreAllMocks();
  setDataContext("roadmap-test-" + crypto.randomUUID());
});
it("flags a draft whose base revision is behind the roadmap and blocks saving", () => {
  storeDraft({
    title: "Plan",
    overview: "",
    steps: [A],
    revision: 3,
    baseStepIds: [A.id],
  });
  render(view(roadmap(4, [A])));
  expect(screen.getByText(/based on revision 3/)).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Save new version" }),
  ).toBeDisabled();
});
it("discards a stale draft and loads the current structure", async () => {
  storeDraft({
    title: "Old title",
    overview: "",
    steps: [A],
    revision: 3,
    baseStepIds: [A.id],
  });
  render(view(roadmap(4, [A, B])));
  await userEvent.click(screen.getByRole("button", { name: "Discard draft" }));
  expect(localStorage.getItem(draftKey())).toBeNull();
  expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Plan");
  expect(stepTitles()).toEqual(["Alpha", "Beta"]);
  expect(screen.queryByText(/based on revision/)).toBeNull();
});
it("rebases onto the current revision, keeping steps added elsewhere", async () => {
  const network = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async () => new Response("{}", { status: 200 }));
  // The user retired Gamma and renamed Alpha; Beta was added on the server since.
  storeDraft({
    title: "Plan",
    overview: "",
    steps: [{ ...A, title: "Alpha edited" }],
    revision: 3,
    baseStepIds: [A.id, C.id],
  });
  render(view(roadmap(4, [A, B, C])));
  await userEvent.click(
    screen.getByRole("button", { name: "Rebase onto current" }),
  );
  expect(stepTitles()).toEqual(["Alpha edited", "Beta"]);
  await userEvent.click(
    screen.getByRole("button", { name: "Save new version" }),
  );
  await waitFor(() => expect(network).toHaveBeenCalled());
  const body = JSON.parse(String(network.mock.calls.at(-1)?.[1]?.body));
  expect(body.revision).toBe(4);
  expect(body.steps.map((s: Step) => s.title)).toEqual([
    "Alpha edited",
    "Beta",
  ]);
});
it("rebases keeping the current text of what the draft left as it found it", async () => {
  const network = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async () => new Response("{}", { status: 200 }));
  // The user renamed Alpha. Since, Alpha was renamed elsewhere too (the user's name wins), an
  // agent's step.update gave Beta a description, Gamma moved under Alpha, and the roadmap was
  // retitled.
  storeDraft({
    title: "Plan",
    overview: "",
    steps: [{ ...A, title: "Alpha edited" }, B, C],
    revision: 3,
    baseStepIds: [A.id, B.id, C.id],
    base: {
      title: "Plan",
      overview: "",
      steps: Object.fromEntries(
        [A, B, C].map((s) => [
          s.id,
          { title: s.title, description: s.description, parentId: s.parentId },
        ]),
      ),
    },
  });
  render(
    view({
      ...roadmap(5, [
        { ...A, title: "Alpha from elsewhere", revision: 2 },
        {
          ...B,
          description: "AB#1559 is the predecessor",
          outcome: "Releases ship with notes",
          revision: 2,
        },
        { ...C, parentId: A.id },
      ]),
      title: "Plan, retitled",
    }),
  );
  expect(
    screen.getByText(
      /a title, outcome, description or parent you didn't change/,
    ),
  ).toBeInTheDocument();
  await userEvent.click(
    screen.getByRole("button", { name: "Rebase onto current" }),
  );
  expect(stepTitles()).toEqual(["Alpha edited", "Beta", "Gamma"]);
  expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue(
    "Plan, retitled",
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Save new version" }),
  );
  await waitFor(() => expect(network).toHaveBeenCalled());
  const body = JSON.parse(String(network.mock.calls.at(-1)?.[1]?.body));
  expect(body.revision).toBe(5);
  expect(body.title).toBe("Plan, retitled");
  expect(
    body.steps.map((s: Step) => [s.title, s.description, s.parentId]),
  ).toEqual([
    ["Alpha edited", "", null],
    ["Beta", "AB#1559 is the predecessor", null],
    ["Gamma", "", A.id],
  ]);
  // The draft was saved before steps had outcomes, so Beta takes the one given since.
  expect(body.steps.map((s: Step) => s.outcome)).toEqual([
    "",
    "Releases ship with notes",
    "",
  ]);
});
it("rebases leaving a step retired elsewhere retired, unless the draft changed it", async () => {
  const network = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async () => new Response("{}", { status: 200 }));
  // Since the draft started, Beta and Gamma were retired elsewhere; the draft renamed Gamma.
  storeDraft({
    title: "Plan",
    overview: "",
    steps: [A, B, { ...C, title: "Gamma kept" }],
    revision: 3,
    baseStepIds: [A.id, B.id, C.id],
    base: {
      title: "Plan",
      overview: "",
      steps: Object.fromEntries(
        [A, B, C].map((s) => [
          s.id,
          { title: s.title, description: s.description, parentId: s.parentId },
        ]),
      ),
    },
  });
  render(
    view(roadmap(4, [A, { ...B, retired: true }, { ...C, retired: true }])),
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Rebase onto current" }),
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Save new version" }),
  );
  await waitFor(() => expect(network).toHaveBeenCalled());
  const body = JSON.parse(String(network.mock.calls.at(-1)?.[1]?.body));
  expect(body.steps.map((s: Step) => s.title)).toEqual(["Alpha", "Gamma kept"]);
});
it("keeps a legacy draft's own text, and says so", () => {
  storeDraft({
    title: "Plan",
    overview: "",
    steps: [A],
    revision: 3,
    baseStepIds: [A.id],
  });
  render(view(roadmap(4, [{ ...A, description: "From elsewhere" }])));
  expect(
    screen.getByText(/Rebase keeps your draft's version of every step/),
  ).toBeInTheDocument();
});
it("asks about server-only steps when a legacy draft has no recorded base", async () => {
  storeDraft({ title: "Plan", overview: "", steps: [A], revision: 3 });
  render(view(roadmap(4, [A, B, C])));
  expect(screen.getByRole("checkbox", { name: /Beta/ })).toBeChecked();
  await userEvent.click(screen.getByRole("checkbox", { name: /Gamma/ }));
  await userEvent.click(
    screen.getByRole("button", { name: "Rebase onto current" }),
  );
  expect(stepTitles()).toEqual(["Alpha", "Beta"]);
});
it("records the base revision and step ids with a new draft", async () => {
  render(view(roadmap(4, [A, B])));
  await userEvent.click(screen.getByRole("button", { name: "Move step 2 up" }));
  const stored = JSON.parse(localStorage.getItem(draftKey())!);
  expect(stored.revision).toBe(4);
  expect(stored.baseStepIds).toEqual([A.id, B.id]);
  // And the text it started from, which a rebase compares with.
  expect(stored.base.title).toBe("Plan");
  expect(stored.base.steps[A.id]).toEqual({
    title: "Alpha",
    outcome: "",
    description: "",
    parentId: null,
  });
});
it("shows one row a step, names only a new step, and keeps each step's text when saving", async () => {
  const network = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async () => new Response("{}", { status: 200 }));
  render(
    view(
      roadmap(4, [
        { ...A, outcome: "Alpha's goal", description: "Alpha's notes" },
        { ...B, parentId: A.id },
        C,
      ]),
    ),
  );
  // A saved step's text is changed with "Edit step" on its page, so its row has no text fields.
  expect(screen.getAllByRole("listitem")).toHaveLength(3);
  expect(stepTitles()).toEqual(["Alpha", "Beta", "Gamma"]);
  expect(screen.queryByRole("textbox", { name: /^Step \d/ })).toBeNull();
  expect(screen.getByRole("combobox", { name: "Step 2 parent" })).toHaveValue(
    A.id,
  );
  // Retiring Alpha puts Beta where Alpha was; a new step opens with its name ready to type over.
  await userEvent.click(screen.getByRole("button", { name: "Retire step 1" }));
  expect(stepTitles()).toEqual(["Beta", "Gamma"]);
  expect(screen.getByRole("combobox", { name: "Step 1 parent" })).toHaveValue(
    "",
  );
  await userEvent.click(screen.getByRole("button", { name: "Add step" }));
  const added = screen.getByRole("textbox", { name: "Step 3 title" });
  expect(added).toHaveFocus();
  await userEvent.keyboard("Delta");
  await userEvent.click(screen.getByRole("button", { name: "Move step 3 up" }));
  expect(stepTitles()).toEqual(["Beta", "Delta", "Gamma"]);
  await userEvent.click(
    screen.getByRole("button", { name: "Save new version" }),
  );
  await waitFor(() => expect(network).toHaveBeenCalled());
  const body = JSON.parse(String(network.mock.calls.at(-1)?.[1]?.body));
  expect(
    body.steps.map((s: Step) => [s.title, s.parentId, s.position]),
  ).toEqual([
    ["Beta", null, 0],
    ["Delta", null, 1],
    ["Gamma", null, 2],
  ]);
  expect(body.steps.map((s: Step) => s.outcome)).toEqual(["", "", ""]);
});
it("keeps each step's outcome and description, which the editor leaves alone, when saving", async () => {
  const network = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async () => new Response("{}", { status: 200 }));
  render(
    view(
      roadmap(4, [
        { ...A, outcome: "Alpha's goal", description: "Alpha's notes" },
        { ...B, outcome: "Beta's goal" },
      ]),
    ),
  );
  await userEvent.click(screen.getByRole("button", { name: "Move step 2 up" }));
  await userEvent.click(
    screen.getByRole("button", { name: "Save new version" }),
  );
  await waitFor(() => expect(network).toHaveBeenCalled());
  const body = JSON.parse(String(network.mock.calls.at(-1)?.[1]?.body));
  expect(
    body.steps.map((s: Step) => [s.title, s.outcome, s.description]),
  ).toEqual([
    ["Beta", "Beta's goal", ""],
    ["Alpha", "Alpha's goal", "Alpha's notes"],
  ]);
});
it("edits one step's text alone, with the step's own revision", async () => {
  const calls: { url: string; method: string; body: unknown }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const json = (data: unknown) =>
      new Response(JSON.stringify(data), { status: 200 });
    if (method !== "GET") {
      calls.push({ url, method, body: JSON.parse(String(init?.body)) });
      return json({
        ...B,
        title: "Beta, renamed",
        revision: 3,
        roadmapId: ROADMAP,
      });
    }
    if (url.includes(`/roadmaps/${ROADMAP}`))
      return json(roadmap(4, [A, { ...B, revision: 2 }, C]));
    return json({ items: [], total: 0 });
  });
  render(withClient(<RoadmapDetail id={ROADMAP} step={B.id} />));
  await userEvent.click(
    await screen.findByRole("button", { name: "Edit step" }),
  );
  const form = screen.getByRole("form", { name: "Edit step Beta" });
  const save = within(form).getByRole("button", { name: "Save step" });
  expect(save).toBeDisabled();
  const title = within(form).getByRole("textbox", { name: "Step title" });
  await userEvent.clear(title);
  await userEvent.type(title, "Beta, renamed ");
  await userEvent.type(
    within(form).getByRole("textbox", {
      name: "Outcome: what this step produces",
    }),
    "The parser handles every fixture",
  );
  await userEvent.type(
    within(form).getByRole("textbox", { name: "Description (Markdown)" }),
    "AB#1559",
  );
  await userEvent.click(save);
  await waitFor(() => expect(calls).toHaveLength(1));
  expect(calls[0].url).toContain(`/api/v1/steps/${B.id}`);
  expect(calls[0].method).toBe("PATCH");
  expect(calls[0].body).toEqual({
    revision: 2,
    title: "Beta, renamed",
    outcome: "The parser handles every fixture",
    description: "AB#1559",
  });
  // Saved, the form gives way to the step's heading: one or the other, never both.
  expect(
    await screen.findByRole("button", { name: "Edit step" }),
  ).toBeInTheDocument();
  expect(screen.queryByRole("form", { name: "Edit step Beta" })).toBeNull();
});
it("says under a saved step which waiting proposals the edit sent back", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    const json = (data: unknown) =>
      new Response(JSON.stringify(data), { status: 200 });
    if ((init?.method ?? "GET") !== "GET")
      return json({
        ...B,
        title: "Beta, renamed",
        revision: 3,
        roadmapId: ROADMAP,
        staleProposals: [
          { id: "p-1", title: "Start Beta" },
          { id: "p-2", title: "Finish Beta" },
        ],
      });
    if (url.includes(`/roadmaps/${ROADMAP}`))
      return json(roadmap(4, [A, { ...B, revision: 2 }, C]));
    return json({ items: [], total: 0 });
  });
  render(withClient(<RoadmapDetail id={ROADMAP} step={B.id} />));
  await userEvent.click(
    await screen.findByRole("button", { name: "Edit step" }),
  );
  const form = screen.getByRole("form", { name: "Edit step Beta" });
  await userEvent.type(
    within(form).getByRole("textbox", { name: "Step title" }),
    ", renamed",
  );
  await userEvent.click(within(form).getByRole("button", { name: "Save step" }));
  const line = await screen.findByRole("status");
  // Beside the step, where it was saved, and only there.
  expect(screen.getAllByRole("status")).toHaveLength(1);
  expect(line.closest('[aria-label="Step details"]')).not.toBeNull();
  expect(line).toHaveTextContent(
    "2 waiting proposals were written against the old version and went back to their agents: Start Beta, Finish Beta.",
  );
  expect(within(line).getByRole("link", { name: "Finish Beta" })).toHaveAttribute(
    "href",
    "#review/p-2",
  );
  await userEvent.click(within(line).getByRole("button", { name: "Dismiss" }));
  expect(screen.queryByRole("status")).toBeNull();
});
it("shows the step's new text before replacing it, when it changed meanwhile", async () => {
  const patches: unknown[] = [];
  let current = roadmap(4, [A, { ...B, revision: 2 }, C]);
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const json = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), { status });
    if (method !== "GET") {
      const body = JSON.parse(String(init?.body));
      patches.push(body);
      if (body.revision !== 3)
        return json(
          {
            error: {
              code: "conflict",
              message: "This record changed. Reload and review your draft.",
            },
          },
          409,
        );
      return json({ ...B, ...body, revision: 4, roadmapId: ROADMAP });
    }
    if (url.includes(`/roadmaps/${ROADMAP}`)) return json(current);
    return json({ items: [], total: 0 });
  });
  render(withClient(<RoadmapDetail id={ROADMAP} step={B.id} />));
  await userEvent.click(
    await screen.findByRole("button", { name: "Edit step" }),
  );
  await userEvent.type(
    screen.getByRole("textbox", { name: "Description (Markdown)" }),
    "Mine",
  );
  // An agent's step.update lands first.
  current = roadmap(5, [A, { ...B, description: "ADO rev 7", revision: 3 }, C]);
  await userEvent.click(screen.getByRole("button", { name: "Save step" }));
  expect(
    await screen.findByText(/text changed since you opened it/),
  ).toBeInTheDocument();
  expect(screen.getByText("ADO rev 7")).toBeInTheDocument();
  // What was typed here stays, and saving again replaces the new text knowingly.
  expect(
    screen.getByRole("textbox", { name: "Description (Markdown)" }),
  ).toHaveValue("Mine");
  await userEvent.click(screen.getByRole("button", { name: "Save step" }));
  await waitFor(() => expect(patches).toHaveLength(2));
  expect(patches).toEqual([
    { revision: 2, title: "Beta", outcome: "", description: "Mine" },
    { revision: 3, title: "Beta", outcome: "", description: "Mine" },
  ]);
});
it("preserves Edit step drafts across Live tab switches, step switches, and reload with conflict warning", async () => {
  const REPO_ID = "99999999-9999-4999-8999-999999999999";
  let current = roadmap(4, [A, { ...B, revision: 2 }, C]);
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    const path = url.split("?")[0];
    const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200 });
    if (path.endsWith(`/steps/${B.id}`)) {
      const stepB = current.steps.find((s) => s.id === B.id)!;
      return json({ ...stepB, notes: [], attachments: [], workItems: [], chats: [], history: [], blockers: [] });
    }
    if (path.endsWith(`/steps/${A.id}`)) {
      return json({ ...A, notes: [], attachments: [], workItems: [], chats: [], history: [], blockers: [] });
    }
    if (path.endsWith(`/roadmaps/${ROADMAP}/agents`))
      return json({ items: [], roster: { items: [], total: 0 } });
    if (path.endsWith(`/roadmaps/${ROADMAP}`)) return json(current);
    if (path.endsWith("/repositories"))
      return json({ items: [{ id: REPO_ID, name: "Worklog", url: "https://example.com/worklog" }], total: 1 });
    return json({ items: [], total: 0 });
  });

  const view = render(withClient(<RoadmapDetail id={ROADMAP} step={B.id} />));
  await userEvent.click(await screen.findByRole("button", { name: "Edit step" }));
  const form = screen.getByRole("form", { name: "Edit step Beta" });
  const titleInput = within(form).getByRole("textbox", { name: "Step title" });
  await userEvent.clear(titleInput);
  await userEvent.type(titleInput, "Beta draft title");
  await userEvent.type(
    within(form).getByRole("textbox", { name: "Outcome: what this step produces" }),
    "Draft outcome",
  );
  await userEvent.type(
    within(form).getByRole("textbox", { name: "Description (Markdown)" }),
    "Draft description",
  );
  await userEvent.selectOptions(
    within(form).getByRole("combobox", { name: "Work class" }),
    "critical_path",
  );
  await userEvent.click(within(form).getByRole("button", { name: "Link repository" }));
  await userEvent.click(within(form).getByRole("button", { name: /^Worklog/ }));

  // 1) Switch to Live tab and back to Step details -> all 5 fields stay intact.
  await userEvent.click(screen.getByRole("tab", { name: "Live" }));
  expect(screen.queryByRole("form", { name: "Edit step Beta" })).toBeNull();
  await userEvent.click(screen.getByRole("tab", { name: "Step details" }));
  const afterTab = screen.getByRole("form", { name: "Edit step Beta" });
  expect(within(afterTab).getByRole("textbox", { name: "Step title" })).toHaveValue("Beta draft title");
  expect(within(afterTab).getByRole("textbox", { name: "Outcome: what this step produces" })).toHaveValue("Draft outcome");
  expect(within(afterTab).getByRole("textbox", { name: "Description (Markdown)" })).toHaveValue("Draft description");
  expect(within(afterTab).getByRole("combobox", { name: "Work class" })).toHaveValue("critical_path");
  expect(afterTab.querySelector(`a[href="#repositories/${REPO_ID}"]`)).toBeVisible();

  // 2) Switch to another step, then simulate reload after a concurrent remote update on step B.
  view.rerender(withClient(<RoadmapDetail id={ROADMAP} step={A.id} />));
  await screen.findByRole("heading", { name: "Alpha" });
  view.unmount();
  current = roadmap(5, [A, { ...B, title: "Beta remote", revision: 3 }, C]);
  render(withClient(<RoadmapDetail id={ROADMAP} step={B.id} />));
  expect(await screen.findByText("Unsaved draft")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Edit step" }));
  const afterReturn = await screen.findByRole("form", { name: "Edit step Beta remote" });
  expect(within(afterReturn).getByRole("textbox", { name: "Step title" })).toHaveValue("Beta draft title");
  expect(within(afterReturn).getByRole("textbox", { name: "Outcome: what this step produces" })).toHaveValue("Draft outcome");
  expect(within(afterReturn).getByRole("textbox", { name: "Description (Markdown)" })).toHaveValue("Draft description");
  expect(within(afterReturn).getByRole("combobox", { name: "Work class" })).toHaveValue("critical_path");
  expect(afterReturn.querySelector(`a[href="#repositories/${REPO_ID}"]`)).toBeVisible();
  // Conflict warning fires because the saved step changed since the draft started.
  expect(within(afterReturn).getByText(/text changed since you opened it/)).toBeVisible();

  // 3) Cancel discards the draft cleanly.
  await userEvent.click(within(afterReturn).getByRole("button", { name: "Cancel" }));
  expect(screen.queryByText("Unsaved draft")).toBeNull();
});
it("offers a rebase, keeping the draft and note, when a save conflicts", async () => {
  let current = roadmap(4, [A, B]);
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    const json = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), { status });
    if ((init?.method ?? "GET") !== "GET")
      return json(
        {
          error: {
            code: "conflict",
            message: "This record changed. Reload and review your draft.",
          },
        },
        409,
      );
    if (url.includes(`/roadmaps/${ROADMAP}`)) return json(current);
    return json({ items: [], total: 0 });
  });
  render(withClient(<RoadmapDetail id={ROADMAP} />));
  await userEvent.click(
    await screen.findByRole("button", { name: "Edit structure" }),
  );
  await userEvent.click(
    await screen.findByRole("button", { name: "Move step 2 up" }),
  );
  await userEvent.type(
    screen.getByRole("textbox", { name: "Version note" }),
    "Beta first",
  );
  // The roadmap moves on elsewhere, e.g. progress set by an approved proposal.
  current = roadmap(5, [A, B, C]);
  await userEvent.click(
    screen.getByRole("button", { name: "Save new version" }),
  );
  expect(
    await screen.findByText(
      /based on revision 4, but the roadmap is now at revision 5/,
    ),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Rebase onto current" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Save new version" }),
  ).toBeDisabled();
  expect(stepTitles()).toEqual(["Beta", "Alpha"]);
  expect(screen.getByRole("textbox", { name: "Version note" })).toHaveValue(
    "Beta first",
  );
});
it("reorders steps without mutating the cached roadmap", async () => {
  const road = roadmap(4, [step(A.id, "Alpha", 0), step(B.id, "Beta", 1)]);
  render(view(road));
  await userEvent.click(screen.getByRole("button", { name: "Move step 2 up" }));
  expect(stepTitles()).toEqual(["Beta", "Alpha"]);
  expect(road.steps.map((s) => [s.title, s.position])).toEqual([
    ["Alpha", 0],
    ["Beta", 1],
  ]);
});
function serveWork(roadData: Roadmap, work: Item[]) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const json = (data: unknown) =>
      new Response(JSON.stringify(data), { status: 200 });
    if (method === "GET" && url.includes(`/roadmaps/${ROADMAP}`))
      return json(roadData);
    if (method === "GET" && url.includes("/work-items"))
      return json({ items: work, total: work.length });
    if (method === "GET") return json({ items: [], total: 0 });
    calls.push({
      url,
      method,
      body: init?.body ? JSON.parse(String(init.body)) : null,
    });
    return json({ id: "new", revision: 1 });
  });
  return calls;
}
function showRoadmap(step?: string) {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <RoadmapDetail id={ROADMAP} step={step} />
    </QueryClientProvider>,
  );
}
it("adds, attaches and unlinks work on a step's own page", async () => {
  const existingItem: Item = anItem({
    id: "bbbbbbbb-0000-4000-8000-000000000001",
    revision: 2,
    title: "Existing item",
  });
  const linkedItem = anItem({
    id: "bbbbbbbb-0000-4000-8000-000000000002",
    title: "Step item",
    roadmapId: ROADMAP,
    stepId: A.id,
  });
  const calls = serveWork({ ...roadmap(4, [A, B]), workItems: [linkedItem] }, [
    existingItem,
    linkedItem,
  ]);
  showRoadmap(A.id);
  expect(await screen.findByText("Step item")).toBeInTheDocument();
  // The step's own page needs no step picker: what it adds and attaches goes on this step.
  expect(
    screen.queryByRole("combobox", { name: /^Step for / }),
  ).not.toBeInTheDocument();

  await userEvent.type(
    screen.getByRole("textbox", { name: "New work item on this step" }),
    "Fresh step task",
  );
  await userEvent.click(screen.getByRole("button", { name: "Add work item" }));
  await waitFor(() =>
    expect(calls.at(-1)).toEqual({
      url: "/api/v1/work-items",
      method: "POST",
      body: {
        title: "Fresh step task",
        description: "",
        roadmapId: ROADMAP,
        stepId: A.id,
        worked: false,
      },
    }),
  );

  // Work already on this step isn't offered again.
  const choose = screen.getByRole("combobox", { name: "Choose existing work" });
  await waitFor(() =>
    expect(
      within(choose)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Attach existing work to this step…", "Existing item"]),
  );
  await userEvent.selectOptions(choose, existingItem.id);
  await userEvent.click(
    screen.getByRole("button", { name: "Attach work item" }),
  );
  await waitFor(() =>
    expect(calls.at(-1)).toEqual({
      url: `/api/v1/work-items/${existingItem.id}`,
      method: "PATCH",
      body: {
        revision: existingItem.revision,
        roadmapId: ROADMAP,
        stepId: A.id,
      },
    }),
  );

  await userEvent.click(
    screen.getByRole("button", { name: "Unlink Step item" }),
  );
  await waitFor(() =>
    expect(calls.at(-1)).toEqual({
      url: `/api/v1/work-items/${linkedItem.id}`,
      method: "PATCH",
      body: {
        revision: linkedItem.revision,
        roadmapId: null,
        stepId: null,
      },
    }),
  );
});
it("lists the roadmap's work under Material, each with its step and no form or picker", async () => {
  const onStep = anItem({
    id: "bbbbbbbb-0000-4000-8000-000000000003",
    title: "On Alpha",
    roadmapId: ROADMAP,
    stepId: A.id,
  });
  const onRoadmap = anItem({
    id: "bbbbbbbb-0000-4000-8000-000000000004",
    title: "On the roadmap",
    roadmapId: ROADMAP,
  });
  const onRetired = anItem({
    id: "bbbbbbbb-0000-4000-8000-000000000005",
    title: "On a retired step",
    roadmapId: ROADMAP,
    stepId: "aaaaaaaa-0000-4000-8000-0000000000ff",
  });
  serveWork(
    { ...roadmap(4, [A, B]), workItems: [onStep, onRoadmap, onRetired] },
    [],
  );
  showRoadmap("material");
  const row = (await screen.findByText("On Alpha")).closest(
    ".roadmap-work-item",
  ) as HTMLElement;
  expect(
    within(row).getByRole("link", { name: "Step: Alpha" }),
  ).toHaveAttribute("href", `#roadmaps/${ROADMAP}/${A.id}`);
  const plain = screen
    .getByText("On the roadmap")
    .closest(".roadmap-work-item") as HTMLElement;
  expect(within(plain).queryByText(/^Step: /)).not.toBeInTheDocument();
  expect(
    within(
      screen
        .getByText("On a retired step")
        .closest(".roadmap-work-item") as HTMLElement,
    ).getByText("On a step no longer in the plan"),
  ).toBeInTheDocument();
  for (const name of [
    "New roadmap work item",
    "New work item on this step",
    "Find existing work",
  ])
    expect(screen.queryByRole("textbox", { name })).not.toBeInTheDocument();
  expect(
    screen.queryByRole("combobox", { name: /^Step for / }),
  ).not.toBeInTheDocument();
});
const TOP = "33333333-3333-4333-8333-333333333331";
const CHILD = "33333333-3333-4333-8333-333333333332";
const OTHER = "33333333-3333-4333-8333-333333333333";
const DEEP = "33333333-3333-4333-8333-333333333334";
const NO_STEPS = { open: 0, doing: 0, blocked: 0, parked: 0, done: 0, total: 0 };
const nestedList = [
  { id: TOP, title: "Platform", parentId: null, revision: 1 },
  { id: ROADMAP, title: "Plan", parentId: TOP, revision: 4 },
  { id: CHILD, title: "Storage", parentId: ROADMAP, revision: 1 },
  { id: OTHER, title: "Other", parentId: null, revision: 1 },
  { id: DEEP, title: "Deep", parentId: OTHER, revision: 1 },
].map((r) => ({ ...r, stepCounts: NO_STEPS }));
function mockNested(roadData?: Roadmap) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const json = (data: unknown) =>
      new Response(JSON.stringify(data), { status: 200 });
    if (method === "GET" && roadData && url.includes(`/roadmaps/${ROADMAP}`))
      return json(roadData);
    if (method === "GET" && url.includes("/roadmaps?archived=false"))
      return json({ items: nestedList, total: nestedList.length });
    if (method === "GET") return json({ items: [], total: 0 });
    calls.push({
      url,
      method,
      body: init?.body ? JSON.parse(String(init.body)) : null,
    });
    return json({ id: "new", revision: 1 });
  });
  return calls;
}
function withClient(node: React.ReactNode) {
  return (
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      {node}
    </QueryClientProvider>
  );
}
it("lists sub-roadmaps nested under their parent roadmap", async () => {
  mockNested();
  render(withClient(<Roadmaps />));
  const storage = await screen.findByRole("link", { name: "Storage" });
  // The list filters by nothing but the archive.
  expect(screen.queryByRole("combobox")).toBeNull();
  const plan = screen.getByRole("link", { name: "Plan" });
  const platformItem = screen
    .getByRole("link", { name: "Platform" })
    .closest("li")!;
  expect(platformItem).toContainElement(plan);
  expect(plan.closest("li")).toContainElement(storage);
  expect(platformItem).not.toContainElement(
    screen.getByRole("link", { name: "Other" }),
  );
});
it("shows a Markdown overview in the list as plain text, cut at a word with an ellipsis", async () => {
  const overview =
    "# Source\n\n**Scope:** the [review notes](https://example.com/reviews/2026-12-05) cover " +
    "every page, measured at two window sizes in light and dark, with findings ranked by how " +
    "often they get in the way of real work.";
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
    new Response(
      JSON.stringify(
        String(input).includes("/roadmaps?archived=false")
          ? { items: [{ id: TOP, title: "Platform", parentId: null, revision: 1, overview, stepCounts: NO_STEPS }], total: 1 }
          : { items: [], total: 0 },
      ),
      { status: 200 },
    ),
  );
  render(withClient(<Roadmaps />));
  const title = await screen.findByRole("link", { name: "Platform" });
  const text = title.closest("article")!.querySelector("p")!.textContent!;
  expect(text).toMatch(/^Source Scope: the review notes cover every page/);
  expect(text).not.toMatch(/[#*[\]]|https:/);
  expect(text).toMatch(/ [a-z]+…$/);
  expect(text.length).toBeLessThanOrEqual(161);
});
it("leads each roadmaps row with its title and progress, and keeps Archive on the roadmap's page", async () => {
  const counts = { open: 4, doing: 2, blocked: 1, parked: 2, done: 3, total: 12 };
  const list = (archived: boolean) =>
    archived
      ? [{ id: OTHER, title: "Retired plan", parentId: null, revision: 2, archived: true, stepCounts: NO_STEPS }]
      : [
          { id: TOP, title: "Platform", parentId: null, revision: 1, stepCounts: counts },
          { id: CHILD, title: "Idea", parentId: null, revision: 1, stepCounts: NO_STEPS },
        ];
  const calls: { url: string; body: unknown }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if ((init?.method ?? "GET") !== "GET") {
      calls.push({ url, body: JSON.parse(String(init!.body)) });
      return new Response(JSON.stringify({ id: "new", revision: 1 }), { status: 200 });
    }
    const archived = url.includes("/roadmaps?archived=true");
    return new Response(
      JSON.stringify(
        url.includes("/roadmaps?archived=")
          ? { items: list(archived), total: 1 }
          : { items: [], total: 0 },
      ),
      { status: 200 },
    );
  });
  render(withClient(<Roadmaps />));
  const row = (await screen.findByRole("link", { name: "Platform" })).closest("article")!;
  // Parked steps are set aside: 3 of the 10 others are done.
  expect(row).toHaveTextContent("3 of 10 done · 1 blocked");
  expect(
    screen.getByRole("link", { name: "Idea" }).closest("article"),
  ).toHaveTextContent("No steps yet");
  expect(screen.queryByRole("button", { name: "Archive" })).toBeNull();
  // Starting a roadmap is one row above the list.
  const list_ = screen.getByRole("region", { name: "Your roadmaps" });
  const create = within(list_).getByRole("form", { name: "Start a roadmap" });
  await userEvent.type(within(create).getByRole("textbox", { name: "Roadmap title" }), "Exports");
  await userEvent.click(within(create).getByRole("button", { name: "Create roadmap" }));
  await waitFor(() => expect(calls).toHaveLength(1));
  expect(calls[0].body).toMatchObject({ title: "Exports" });
  // The archive keeps Recover on each row.
  await userEvent.click(screen.getByRole("checkbox", { name: "Show archive" }));
  await userEvent.click(await screen.findByRole("button", { name: "Recover" }));
  await waitFor(() => expect(calls).toHaveLength(2));
  expect(calls[1].url).toContain(`/roadmaps/${OTHER}/recover`);
  expect(calls[1].body).toEqual({ revision: 2 });
});
it("shows where a roadmap sits, adds sub-roadmaps, and moves it", async () => {
  const calls = mockNested({
    ...roadmap(4, []),
    parentId: TOP,
    ancestors: [{ id: TOP, title: "Platform", archived: false, position: 0 }],
    children: [
      { id: CHILD, title: "Storage", archived: false, position: 0 },
      { id: DEEP, title: "Retired idea", archived: true, position: 1 },
    ],
  });
  render(withClient(<RoadmapDetail id={ROADMAP} />));
  const crumbs = await screen.findByRole("navigation", {
    name: "Roadmap location",
  });
  expect(
    within(crumbs).getByRole("link", { name: "Platform" }),
  ).toHaveAttribute("href", "#roadmaps/" + TOP);
  // Its active sub-roadmaps sit in the header, whichever view shows; an archived one waits in the
  // Nesting menu, with where the roadmap sits and adding another.
  expect(screen.getByRole("link", { name: "Storage" })).toHaveAttribute(
    "href",
    "#roadmaps/" + CHILD,
  );
  expect(screen.queryByRole("link", { name: /Retired idea/ })).toBeNull();
  expect(screen.queryByRole("combobox", { name: "Nested under" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Nesting" }));
  const nesting = screen.getByRole("dialog", { name: "Nesting" });
  expect(
    within(nesting).getByRole("link", { name: "Retired idea" }),
  ).toHaveAttribute("href", "#roadmaps/" + DEEP);

  // Neither the roadmap itself nor anything below it can become its parent.
  const parent = within(nesting).getByRole("combobox", { name: "Nested under" });
  await waitFor(() =>
    expect(
      within(parent)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Top level", "Platform", "Other", "  Deep"]),
  );
  expect(parent).toHaveValue(TOP);
  await userEvent.selectOptions(parent, OTHER);
  await waitFor(() =>
    expect(calls.at(-1)).toEqual({
      url: `/api/v1/roadmaps/${ROADMAP}/move`,
      method: "POST",
      body: { revision: 4, parentId: OTHER },
    }),
  );

  await userEvent.type(
    within(nesting).getByRole("textbox", { name: "New sub-roadmap title" }),
    "Backups",
  );
  await userEvent.click(
    within(nesting).getByRole("button", { name: "Add sub-roadmap" }),
  );
  await waitFor(() =>
    expect(calls.at(-1)).toEqual({
      url: "/api/v1/roadmaps",
      method: "POST",
      body: { title: "Backups", overview: "", steps: [], parentId: ROADMAP },
    }),
  );
});
it("keeps an archived parent selectable instead of showing the top level", async () => {
  mockNested({
    ...roadmap(4, []),
    parentId: "33333333-3333-4333-8333-999999999999",
    ancestors: [
      {
        id: "33333333-3333-4333-8333-999999999999",
        title: "Old program",
        archived: true,
        position: 0,
      },
    ],
  });
  render(withClient(<RoadmapDetail id={ROADMAP} />));
  await userEvent.click(await screen.findByRole("button", { name: "Nesting" }));
  const parent = screen.getByRole("combobox", { name: "Nested under" });
  expect(parent).toHaveValue("33333333-3333-4333-8333-999999999999");
  expect(
    within(parent).getByRole("option", { name: "Old program (archived)" }),
  ).toBeInTheDocument();
});
it("collapses a parent roadmap's sub-roadmaps in the list and remembers it", async () => {
  mockNested();
  const { unmount } = render(withClient(<Roadmaps />));
  await screen.findByRole("link", { name: "Storage" });
  await userEvent.click(
    screen.getByRole("button", { name: "Collapse Platform" }),
  );
  expect(screen.queryByRole("link", { name: "Plan" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Storage" })).toBeNull();
  expect(screen.getByText("(1 sub-roadmap hidden)")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Deep" })).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Expand Platform" }),
  ).toHaveAttribute("aria-expanded", "false");
  unmount();
  render(withClient(<Roadmaps />));
  await screen.findByRole("link", { name: "Other" });
  expect(screen.queryByRole("link", { name: "Plan" })).toBeNull();
  await userEvent.click(
    screen.getByRole("button", { name: "Expand Platform" }),
  );
  expect(screen.getByRole("link", { name: "Storage" })).toBeInTheDocument();
});
it("shows a step Active once an agent starts on it, without a reload", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    let working = false;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      const json = (data: unknown) =>
        new Response(JSON.stringify(data), { status: 200 });
      if (url.split("?")[0].endsWith(`/roadmaps/${ROADMAP}`))
        return json(
          roadmap(4, [A, { ...B, status: "doing", agentActive: working }, C]),
        );
      return json({ items: [], total: 0 });
    });
    render(withClient(<RoadmapDetail id={ROADMAP} step={B.id} />));
    await screen.findAllByText("Beta");
    expect(screen.queryByTitle(/^Active: an agent/)).not.toBeInTheDocument();
    working = true; // An agent joins the step; nobody touches the page.
    await vi.advanceTimersByTimeAsync(30_000);
    expect(
      (await screen.findAllByTitle(/^Active: an agent/)).length,
    ).toBeGreaterThan(0);
  } finally {
    vi.useRealTimers();
  }
});
it("never shows the last roadmap's steps while another roadmap loads", async () => {
  const OTHER = "33333333-3333-4333-8333-333333333333";
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    if (url.split("?")[0].endsWith(`/roadmaps/${OTHER}`))
      return new Promise<Response>(() => undefined);
    const json = (data: unknown) =>
      new Response(JSON.stringify(data), { status: 200 });
    if (url.split("?")[0].endsWith(`/roadmaps/${ROADMAP}`))
      return json(roadmap(4, [A, B, C]));
    return json({ items: [], total: 0 });
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const at = (id: string) => (
    <QueryClientProvider client={client}>
      <RoadmapDetail id={id} />
    </QueryClientProvider>
  );
  const { rerender } = render(at(ROADMAP));
  expect(
    await screen.findByRole("heading", { name: "Plan" }),
  ).toBeInTheDocument();
  rerender(at(OTHER));
  await waitFor(() =>
    expect(
      screen.queryByRole("heading", { name: "Plan" }),
    ).not.toBeInTheDocument(),
  );
});
it("reorders top-level roadmaps from the roadmaps list and sub-roadmaps from Nesting", async () => {
  const FIRST = "44444444-4444-4444-8444-444444444441";
  const SECOND = "44444444-4444-4444-8444-444444444442";
  const calls = mockNested({
    ...roadmap(4, []),
    children: [
      { id: FIRST, title: "Alpha child", archived: false, position: 0 },
      { id: SECOND, title: "Beta child", archived: false, position: 1 },
      { id: DEEP, title: "Retired child", archived: true, position: 2 },
    ],
  });
  const { unmount } = render(withClient(<Roadmaps />));
  const movePlatformDown = await screen.findByRole("button", {
    name: "Move Platform down",
  });
  expect(screen.getByRole("button", { name: "Move Platform up" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Move Other down" })).toBeDisabled();
  await userEvent.click(movePlatformDown);
  await waitFor(() =>
    expect(calls.at(-1)).toEqual({
      url: "/api/v1/roadmaps/reorder",
      method: "POST",
      body: { parentId: null, roadmapIds: [OTHER, TOP] },
    }),
  );
  unmount();

  render(withClient(<RoadmapDetail id={ROADMAP} />));
  await userEvent.click(await screen.findByRole("button", { name: "Nesting" }));
  const nesting = screen.getByRole("dialog", { name: "Nesting" });
  expect(within(nesting).getByText("Sub-roadmap order")).toBeInTheDocument();
  expect(
    within(nesting).getByRole("button", { name: "Move Alpha child up" }),
  ).toBeDisabled();
  await userEvent.click(
    within(nesting).getByRole("button", { name: "Move Beta child up" }),
  );
  await waitFor(() =>
    expect(calls.at(-1)).toEqual({
      url: "/api/v1/roadmaps/reorder",
      method: "POST",
      body: { parentId: ROADMAP, roadmapIds: [SECOND, FIRST] },
    }),
  );
});
