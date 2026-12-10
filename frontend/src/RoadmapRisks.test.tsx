import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { setDataContext } from "./api";
import { RoadmapDetail } from "./Roadmaps";
import type { Roadmap, RoadmapRisk } from "./apiTypes";
import { aRoadmap, aStep, MADE } from "./fixtures";

const ROADMAP = "33333333-3333-4333-8333-333333333333";
const STEP = "44444444-0000-4000-8000-000000000001";
const GONE = "44444444-0000-4000-8000-000000000002";
const SEVERE = "ffffffff-0000-4000-8000-000000000001";
const MILD = "ffffffff-0000-4000-8000-000000000002";
const DONE = "ffffffff-0000-4000-8000-000000000003";
const risk = (
  id: string,
  title: string,
  fields: Partial<RoadmapRisk> = {},
): RoadmapRisk => ({
  id,
  roadmapId: ROADMAP,
  stepId: null,
  title,
  details: "",
  mitigation: "",
  severity: "medium",
  status: "open",
  revision: 1,
  archived: false,
  createdAt: MADE,
  updatedAt: MADE,
  ...fields,
});
const road: Roadmap = {
  ...aRoadmap({ id: ROADMAP, title: "Storage" }),
  steps: [
    aStep({ id: STEP, title: "Migrate data" }),
    aStep({ id: GONE, title: "Old step", retired: true, position: 1 }),
  ],
  // As the server orders them: open first, most severe first.
  risks: [
    risk(SEVERE, "Migration loses rows", {
      severity: "high",
      stepId: STEP,
      details: "Nullable **keys**.",
      mitigation: "Dry-run on a copy.",
      revision: 2,
    }),
    risk(MILD, "Docs lag", { severity: "low" }),
    risk(DONE, "Vendor lock-in", {
      status: "accepted",
      stepId: GONE,
      revision: 5,
    }),
  ],
};
let writes: { url: string; method: string; body: unknown }[] = [];
beforeEach(() => {
  vi.restoreAllMocks();
  setDataContext("roadmap-risks-" + crypto.randomUUID());
  writes = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const method = init?.method ?? "GET";
    if (method !== "GET")
      writes.push({
        url: String(input).replace(/^.*\/api\/v1/, ""),
        method,
        body: JSON.parse(String(init?.body)),
      });
    return Response.json(
      String(input)
        .split("?")[0]
        .endsWith("/roadmaps/" + ROADMAP)
        ? road
        : { items: [], total: 0 },
    );
  });
});
const view = (step: string) =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <RoadmapDetail id={ROADMAP} step={step} />
    </QueryClientProvider>,
  );
const section = async (name: string) =>
  (
    await screen.findByRole("heading", {
      level: 3,
      name: new RegExp("^" + name),
    })
  ).parentElement as HTMLElement;

it("lists open risks by severity with their step and mitigation, then the handled ones", async () => {
  view("risks");
  const open = await section("Open risks");
  const titles = within(open)
    .getAllByRole("article")
    .map((a) => a.querySelector("strong")?.textContent);
  expect(titles).toEqual(["Migration loses rows", "Docs lag"]);
  expect(within(open).getByText("High", { selector: ".badge" })).toHaveClass(
    "risk-severity",
    "high",
  );
  expect(
    within(open).getByRole("link", { name: "Migrate data" }),
  ).toHaveAttribute("href", `#roadmaps/${ROADMAP}/${STEP}`);
  expect(within(open).getByText("keys")).toBeVisible();
  expect(within(open).getByText("Dry-run on a copy.")).toBeVisible();

  const handled = await section("Handled");
  expect(within(handled).getByText("Vendor lock-in")).toBeVisible();
  expect(
    within(handled).getByText("Old step (removed from the plan)"),
  ).toBeVisible();
  // The tab says how many are open.
  expect(
    screen.getAllByRole("link", { name: "Risks, 2 open" }).length,
  ).toBeGreaterThan(0);
});

it("adds a risk on a step, offering only steps still in the plan", async () => {
  view("risks");
  const open = await section("Open risks");
  const stepSelect = within(open).getByRole("combobox", {
    name: "New risk step",
  });
  expect(
    within(stepSelect)
      .getAllByRole("option")
      .map((o) => o.textContent),
  ).toEqual(["No step", "Migrate data"]);
  await userEvent.type(
    within(open).getByRole("textbox", { name: "New risk" }),
    "  Cutover overruns  ",
  );
  await userEvent.selectOptions(
    within(open).getByRole("combobox", { name: "New risk severity" }),
    "high",
  );
  await userEvent.selectOptions(stepSelect, STEP);
  await userEvent.type(
    within(open).getByRole("textbox", { name: "New risk mitigation" }),
    "Rehearse twice",
  );
  await userEvent.click(within(open).getByRole("button", { name: "Add risk" }));
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0]).toEqual({
    url: "/risks",
    method: "POST",
    body: {
      roadmapId: ROADMAP,
      title: "Cutover overruns",
      severity: "high",
      status: "open",
      stepId: STEP,
      details: "",
      mitigation: "Rehearse twice",
    },
  });
});

it("changes a risk's status in place and archives one", async () => {
  view("risks");
  const open = await section("Open risks");
  await userEvent.selectOptions(
    within(open).getByRole("combobox", {
      name: "Status of risk Migration loses rows",
    }),
    "mitigated",
  );
  await userEvent.click(
    within(open).getByRole("button", { name: "Archive risk Docs lag" }),
  );
  await waitFor(() => expect(writes).toHaveLength(2));
  expect(writes).toEqual([
    {
      url: "/risks/" + SEVERE,
      method: "PATCH",
      body: { revision: 2, status: "mitigated" },
    },
    { url: `/risks/${MILD}/archive`, method: "POST", body: { revision: 1 } },
  ]);
});

it("edits a risk and can take it off its step", async () => {
  view("risks");
  const open = await section("Open risks");
  await userEvent.click(
    within(open).getByRole("button", {
      name: "Edit risk Migration loses rows",
    }),
  );
  await userEvent.selectOptions(
    within(open).getByRole("combobox", { name: "Risk step" }),
    "",
  );
  await userEvent.click(
    within(open).getByRole("button", { name: "Save risk" }),
  );
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0]).toMatchObject({
    url: "/risks/" + SEVERE,
    method: "PATCH",
    body: { revision: 2, stepId: "", severity: "high", status: "open" },
  });
});

it("shows a step's open risks on the step's page", async () => {
  view(STEP);
  const risks = await section("Open risks");
  expect(
    within(risks).getByRole("link", { name: "Migration loses rows" }),
  ).toHaveAttribute("href", `#roadmaps/${ROADMAP}/risks`);
  expect(within(risks).queryByText("Docs lag")).toBeNull();
});
