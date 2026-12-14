import { beforeEach, expect, it, vi, type MockInstance } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { setDataContext } from "./api";
import { Today } from "./Today";

const state = vi.hoisted(() => ({
  day: null as unknown,
  work: null as unknown,
  detail: null as unknown,
  needs: null as unknown,
  paths: [] as string[],
}));
vi.mock("./hooks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./hooks")>()),
  useData: (path: string) => {
    state.paths.push(path);
    return {
      data: path.startsWith("/days/")
        ? state.day
        : path === "/needs-you"
          ? state.needs
          : path.startsWith("/work-items?")
            ? state.work
            : path.startsWith("/work-items/")
              ? state.detail
              : path.startsWith("/repositories/")
                ? { id: path.split("/")[2], name: "Platform", archived: false }
                : { items: [], total: 0 },
    };
  },
}));

const item = (id: string, title: string, status: string, archived = false) => ({
  id,
  title,
  status,
  archived,
  revision: 4,
});
const entry = (
  itemId: string,
  title: string,
  status: string,
  fields: Record<string, unknown> = {},
) => ({
  id: "entry-" + itemId,
  itemId,
  planned: true,
  worked: false,
  outcome: "",
  revision: 2,
  statusOnDay: status,
  item: item(itemId, title, status),
  ...fields,
});
const day = (date: string, entries: unknown[]) => ({
  date,
  revision: 7,
  entries,
  summary: { worked: [], completed: [], blocked: [] },
  nextItemId: null,
});
function view(today: string, date: string) {
  return (
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <Today today={today} initialDate={date} />
    </QueryClientProvider>
  );
}
const writes = (network: MockInstance<typeof fetch>) =>
  network.mock.calls.filter(([, init]) => (init?.method ?? "GET") !== "GET");
const openWork = () =>
  screen.getByRole("heading", { name: /^Open work/ }).closest("section")!;
const entryOf = (title: string) =>
  screen.getByRole("link", { name: title }).closest("article")!;
// An entry is one row until opened; this opens it, as its chevron does.
const openEntry = (title: string) =>
  fireEvent.click(screen.getByRole("button", { name: "Expand " + title }));

beforeEach(() => {
  vi.restoreAllMocks();
  setDataContext("today-test-" + crypto.randomUUID());
  state.paths = [];
  state.work = { items: [], total: 0 };
  state.needs = null;
});

const needs = (counts: Record<string, number>) => ({
  waitingProposals: 0,
  openQuestions: 0,
  pendingApprovals: 0,
  agentsAwaitingAnswer: 0,
  needsYou: Object.values(counts).reduce((sum, n) => sum + n, 0),
  ...counts,
});

it("opens with what waits on the person, each kind a link to where it is answered", () => {
  state.day = day("2026-10-28", []);
  state.needs = needs({
    waitingProposals: 2,
    openQuestions: 1,
    pendingApprovals: 1,
    agentsAwaitingAnswer: 3,
  });
  render(view("2026-10-28", "2026-10-28"));
  const line = document.querySelector(".waiting-line")!;
  expect(line).toHaveTextContent(
    "Waiting on you: 2 proposals to review, 1 open question, 1 approval to decide, 3 agents waiting on your answer",
  );
  expect(
    within(line as HTMLElement)
      .getAllByRole("link")
      .map((link) => [link.textContent, link.getAttribute("href")]),
  ).toEqual([
    ["2 proposals to review", "#review"],
    ["1 open question", "#roadmaps"],
    ["1 approval to decide", "#discussions/waiting"],
    ["3 agents waiting on your answer", "#discussions/waiting"],
  ]);
  // It comes before the day's quick add.
  const capture = screen.getAllByRole("textbox")[0];
  expect(
    line.compareDocumentPosition(capture) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
});

it("names only the kinds that wait, and has no line when nothing does", () => {
  state.day = day("2026-10-28", []);
  state.needs = needs({ agentsAwaitingAnswer: 1 });
  const { unmount } = render(view("2026-10-28", "2026-10-28"));
  expect(document.querySelector(".waiting-line")).toHaveTextContent(
    "Waiting on you: 1 agent waiting on your answer",
  );
  unmount();
  state.needs = needs({});
  render(view("2026-10-28", "2026-10-28"));
  expect(screen.getByRole("heading", { name: "Today" })).toBeInTheDocument();
  expect(document.querySelector(".waiting-line")).toBeNull();
});

it("uses historical API summary and makes archived actuals read only", () => {
  state.day = {
    ...day("2026-10-20", [
      entry("historical-item", "Archived work", "done", {
        id: "historical-entry",
        worked: true,
        outcome: "Recorded before archiving",
        revision: 1,
        item: item("historical-item", "Archived work", "done", true),
      }),
    ]),
    summary: { worked: [{}], completed: [], blocked: [] },
  };
  render(view("2026-10-28", "2026-10-20"));
  openEntry("Archived work");
  expect(
    [...document.querySelectorAll(".day-summary strong")].map(
      (el) => el.textContent,
    ),
  ).toEqual(["1", "0", "0"]);
  expect(screen.getByRole("combobox", { name: "Status" })).toBeDisabled();
  expect(screen.getByLabelText("Worked on", { exact: true })).toBeDisabled();
  expect(
    within(entryOf("Archived work")).getByText("Recorded before archiving"),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("textbox", { name: "Outcome / next action" }),
  ).toBeNull();
  expect(
    screen.getByRole("button", { name: "Reschedule Archived work" }),
  ).toBeDisabled();
  // Its entry stays on the day it recorded, named for that day.
  const weekday = new Date("2026-10-20T12:00:00").toLocaleDateString(
    undefined,
    { weekday: "long" },
  );
  const remove = screen.getByRole("button", {
    name: `Remove Archived work from ${weekday}`,
  });
  expect(remove).toHaveTextContent(`Remove from ${weekday}`);
  expect(remove).toBeDisabled();
  // An archived item's scratchpad, links and files stay on its own page.
  expect(screen.queryByRole("tablist")).toBeNull();
});

it("keeps what an entry records and its status on its row, its other actions where it opens, and the day's counts beside its heading", () => {
  state.day = day("2026-10-28", [
    entry("release", "Ship the release", "doing"),
  ]);
  render(view("2026-10-28", "2026-10-28"));
  const head = screen
    .getByRole("link", { name: "Ship the release" })
    .closest(".entry-head") as HTMLElement;
  expect(within(head).getByLabelText("Planned")).toBeVisible();
  expect(within(head).getByLabelText("Worked on")).toBeVisible();
  expect(within(head).getByRole("combobox", { name: "Status" })).toBeVisible();
  // Ordering, rescheduling and removing wait until the entry opens.
  for (const name of [
    "Move Ship the release down",
    "Reschedule Ship the release",
    "Remove Ship the release from today",
  ]) {
    expect(within(head).queryByRole("button", { name })).toBeNull();
    expect(
      screen.getByRole("button", { name, hidden: true }),
    ).not.toBeVisible();
  }
  openEntry("Ship the release");
  expect(
    screen.getByRole("button", { name: "Move Ship the release down" }),
  ).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Reschedule Ship the release" }),
  ).toBeVisible();
  // The outcome's Save now sits beside its label, not on a row of its own.
  const outcome = screen
    .getByRole("textbox", { name: "Outcome / next action" })
    .closest(".draft") as HTMLElement;
  expect(
    within(outcome.querySelector(".field-heading") as HTMLElement).getByRole(
      "button",
      { name: "Save now" },
    ),
  ).toBeInTheDocument();
  const heading = screen
    .getByRole("heading", { name: /^The day’s work/ })
    .closest(".day-heading") as HTMLElement;
  expect(heading.querySelector(".day-summary")).not.toBeNull();
});

const release = () => ({
  id: "release",
  notes: [
    {
      id: "pad",
      revision: 3,
      archived: false,
      title: "Scratchpad",
      text: "Release notes",
      ownerType: "item",
      ownerId: "release",
    },
  ],
  links: [],
  attachments: [],
  references: [],
});

it("shows an entry's outcome first and reads its work item only once another tab opens", async () => {
  state.day = day("2026-10-28", [
    entry("release", "Ship the release", "doing", {
      outcome: "Cut the branch",
      counts: { links: 3, files: 0, scratchpad: true },
    }),
  ]);
  state.detail = release();
  render(view("2026-10-28", "2026-10-28"));
  openEntry("Ship the release");
  const tabs = screen.getByRole("tablist", { name: "Ship the release" });
  // The counts say what each tab holds before anything is read.
  expect(
    within(tabs)
      .getAllByRole("tab")
      .map((tab) => tab.textContent),
  ).toEqual([
    "Outcome / next action",
    "Scratchpad•",
    "Links3",
    "Files",
    "Repositories",
  ]);
  expect(
    within(tabs).getByRole("tab", { name: "Scratchpad, has text" }),
  ).toHaveAttribute("aria-selected", "false");
  expect(
    within(tabs).getByRole("tab", { name: "Outcome / next action" }),
  ).toHaveAttribute("aria-selected", "true");
  expect(
    screen.getByRole("textbox", { name: "Outcome / next action" }),
  ).toHaveValue("Cut the branch");
  expect(state.paths).not.toContain("/work-items/release");
  await userEvent.click(
    within(tabs).getByRole("tab", { name: "Scratchpad, has text" }),
  );
  expect(
    screen.getByRole("textbox", { name: "Scratchpad (Markdown)" }),
  ).toHaveValue("Release notes");
  expect(state.paths).toContain("/work-items/release");
  // The outcome keeps its place, hidden, so a draft in it survives the switch.
  expect(
    screen.getByRole("textbox", {
      name: "Outcome / next action",
      hidden: true,
    }),
  ).not.toBeVisible();
  const panel = screen.getByRole("tabpanel", { name: "Scratchpad, has text" });
  expect(panel).toBeVisible();
  // The tab names the panel; it repeats no heading of its own.
  expect(within(panel).queryByRole("heading")).toBeNull();
});

it("moves between an entry's tabs with the arrow keys, Home and End", async () => {
  state.day = day("2026-10-28", [
    entry("release", "Ship the release", "doing"),
  ]);
  state.detail = release();
  render(view("2026-10-28", "2026-10-28"));
  openEntry("Ship the release");
  const tab = (name: string) => screen.getByRole("tab", { name });
  await userEvent.click(tab("Outcome / next action"));
  await userEvent.keyboard("{ArrowRight}");
  expect(tab("Scratchpad")).toHaveFocus();
  expect(tab("Scratchpad")).toHaveAttribute("aria-selected", "true");
  await userEvent.keyboard("{End}");
  expect(tab("Repositories")).toHaveAttribute("aria-selected", "true");
  expect(
    within(screen.getByRole("tabpanel", { name: "Repositories" })).getByRole(
      "button",
      { name: "Link repository" },
    ),
  ).toBeInTheDocument();
  await userEvent.keyboard("{ArrowLeft}");
  expect(tab("Files")).toHaveFocus();
  expect(
    within(screen.getByRole("tabpanel", { name: "Files" })).getByLabelText(
      "Attach a file",
    ),
  ).toBeInTheDocument();
  await userEvent.keyboard("{End}{ArrowRight}");
  expect(tab("Outcome / next action")).toHaveFocus();
  await userEvent.keyboard("{ArrowLeft}");
  expect(tab("Repositories")).toHaveFocus();
  await userEvent.keyboard("{Home}");
  expect(tab("Outcome / next action")).toHaveAttribute("aria-selected", "true");
  // Only the selected tab is in the page's tab order.
  expect(
    screen.getAllByRole("tab").map((t) => t.getAttribute("tabindex")),
  ).toEqual(["0", "-1", "-1", "-1", "-1"]);
});

it("shows the stack rank of the day's work and of open work", () => {
  state.day = day("2026-10-28", [
    entry("release", "Ship the release", "doing", {
      item: { ...item("release", "Ship the release", "doing"), rank: 2 },
    }),
  ]);
  state.work = {
    items: [{ ...item("runbook", "Write the runbook", "open"), rank: 5 }],
    total: 1,
  };
  render(view("2026-10-28", "2026-10-28"));
  const heading = screen
    .getByRole("link", { name: "Ship the release" })
    .closest<HTMLElement>(".entry-head")!;
  expect(within(heading).getByText("Stack rank 2")).toBeInTheDocument();
  expect(within(openWork()).getByText("Stack rank 5")).toBeInTheDocument();
});

it("marks the day's work an agent is on as Active, in its row and its dot", () => {
  state.day = day("2026-10-28", [
    entry("release", "Ship the release", "doing", {
      item: {
        ...item("release", "Ship the release", "doing"),
        agentActive: true,
      },
    }),
    entry("runbook", "Write the runbook", "doing"),
  ]);
  render(view("2026-10-28", "2026-10-28"));
  const heading = (title: string) =>
    screen
      .getByRole("link", { name: title })
      .closest<HTMLElement>(".entry-head")!;
  expect(within(heading("Ship the release")).getByText("Active")).toBeVisible();
  expect(
    heading("Ship the release").querySelector(".status-dot.active"),
  ).not.toBeNull();
  expect(within(heading("Write the runbook")).queryByText("Active")).toBeNull();
  expect(
    heading("Write the runbook").querySelector(".status-dot.doing"),
  ).not.toBeNull();
});

it("shows the repositories work links to, and links another from an entry's Repositories tab", async () => {
  state.day = day("2026-10-28", [
    entry("release", "Ship the release", "doing", {
      item: {
        ...item("release", "Ship the release", "doing"),
        repositoryIds: ["repo-a"],
      },
    }),
  ]);
  state.work = {
    items: [
      {
        ...item("runbook", "Write the runbook", "open"),
        repositoryIds: ["repo-a"],
      },
    ],
    total: 1,
  };
  state.detail = {
    ...item("release", "Ship the release", "doing"),
    repositoryIds: ["repo-a"],
    notes: [],
    links: [],
    attachments: [],
    references: [],
  };
  const network = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (_input, init) =>
      (init?.method ?? "GET") === "GET"
        ? new Response(
            JSON.stringify({
              items: [
                { id: "repo-a", name: "Platform", url: "", archived: false },
                { id: "repo-b", name: "Billing", url: "", archived: false },
              ],
              total: 2,
            }),
          )
        : new Response("{}"),
    );
  render(view("2026-10-28", "2026-10-28"));
  const day_ = screen
    .getByRole("link", { name: "Ship the release" })
    .closest("article")!;
  expect(within(day_).getByRole("link", { name: "Platform" })).toHaveAttribute(
    "href",
    "#repositories/repo-a",
  );
  expect(
    within(openWork()).getByRole("link", { name: "Platform" }),
  ).toBeInTheDocument();
  // Capturing from Today can link repositories too.
  expect(
    screen.getByRole("group", { name: "New work repositories" }),
  ).toBeInTheDocument();
  // The tab counts the item's repositories before the item is read.
  openEntry("Ship the release");
  await userEvent.click(
    within(day_).getByRole("tab", { name: "Repositories, 1" }),
  );
  const repositories = await within(
    within(day_).getByRole("tabpanel", { name: "Repositories, 1" }),
  ).findByRole("group", { name: "Repositories" });
  await userEvent.click(
    within(repositories).getByRole("button", { name: "Link repository" }),
  );
  await userEvent.click(
    await within(repositories).findByRole("button", { name: /Billing/ }),
  );
  await waitFor(() => expect(writes(network)).toHaveLength(1));
  const [url, init] = writes(network)[0];
  expect([url, init?.method]).toEqual(["/api/v1/work-items/release", "PATCH"]);
  expect(JSON.parse(String(init?.body))).toEqual({
    revision: 4,
    repositoryIds: ["repo-a", "repo-b"],
  });
});

it("offers open work that is not on the day and plans it there", async () => {
  state.day = day("2026-10-28", [entry("planned", "Already planned", "open")]);
  state.work = {
    items: [
      item("planned", "Already planned", "open"),
      item("doing", "Write the runbook", "doing"),
      item("waiting", "Hear back from review", "waiting"),
      item("blocked", "Fix the pipeline", "blocked"),
    ],
    total: 4,
  };
  const network = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async () => new Response("{}", { status: 200 }));
  render(view("2026-10-28", "2026-10-28"));
  // Anything not finished, waiting work included.
  expect(state.paths).toContain(
    "/work-items?view=all&archived=false&limit=100&status=open&status=doing&status=waiting&status=blocked&q=",
  );
  expect(within(openWork()).queryByText("Already planned")).toBeNull();
  for (const name of ["Hear back from review", "Fix the pipeline"])
    expect(within(openWork()).getByRole("link", { name })).toBeInTheDocument();
  await userEvent.click(
    within(openWork()).getByRole("button", {
      name: "Work on Write the runbook today",
    }),
  );
  await waitFor(() => expect(writes(network)).toHaveLength(1));
  const [url, init] = writes(network)[0];
  expect(url).toBe("/api/v1/days/2026-10-28/entries/doing");
  expect(init?.method).toBe("PUT");
  expect(JSON.parse(String(init?.body))).toEqual({
    revision: 0,
    planned: true,
  });
});

it("names the day it plans for when that day is not today", () => {
  state.day = day("2026-10-30", [entry("draft", "Draft the plan", "open")]);
  state.work = { items: [item("review", "Review the plan", "open")], total: 1 };
  render(view("2026-10-28", "2026-10-30"));
  const weekday = new Date("2026-10-30T12:00:00").toLocaleDateString(
    undefined,
    { weekday: "long" },
  );
  expect(
    screen.getByRole("button", {
      name: `Work on Review the plan on ${weekday}`,
    }),
  ).toHaveTextContent(`Work on ${weekday}`);
  // Taking work off the day names that day too.
  openEntry("Draft the plan");
  expect(
    screen.getByRole("button", {
      name: `Remove Draft the plan from ${weekday}`,
    }),
  ).toHaveTextContent(`Remove from ${weekday}`);
});

it("counts nothing on an empty day, and keeps the way on to open work", () => {
  state.day = day("2026-10-28", []);
  const { unmount } = render(view("2026-10-28", "2026-10-28"));
  expect(screen.getByText(/No work planned yet/)).toBeInTheDocument();
  expect(screen.queryByText("worked on")).toBeNull();
  expect(screen.queryByText("Nothing open to continue.")).toBeNull();
  unmount();
  state.day = { ...day("2026-10-28", []), nextItemId: "next" };
  render(view("2026-10-28", "2026-10-28"));
  expect(screen.queryByText("worked on")).toBeNull();
  expect(
    screen.getByRole("link", { name: "Continue your next open item" }),
  ).toHaveAttribute("href", "#work/next");
});

it("says when no other open work is left", () => {
  state.day = day("2026-10-28", [entry("only", "The only item", "open")]);
  state.work = { items: [item("only", "The only item", "open")], total: 1 };
  render(view("2026-10-28", "2026-10-28"));
  expect(
    within(openWork()).getByText("No other open work."),
  ).toBeInTheDocument();
});

it("moves an entry from the picker under its row, or cancels", async () => {
  state.day = day("2026-10-28", [
    entry("release", "Ship the release", "doing"),
  ]);
  const network = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(
      async (url) =>
        new Response(
          JSON.stringify(
            String(url).endsWith("/days/2026-10-31")
              ? day("2026-10-31", [])
              : {},
          ),
          { status: 200 },
        ),
    );
  render(view("2026-10-28", "2026-10-28"));
  openEntry("Ship the release");
  const reschedule = screen.getByRole("button", {
    name: "Reschedule Ship the release",
  });
  const picker = () => screen.queryByLabelText("New date for Ship the release");
  expect(picker()).toBeNull();
  await userEvent.click(reschedule);
  expect(reschedule).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("button", { name: "Move" })).toBeDisabled();
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(picker()).toBeNull();
  await userEvent.click(reschedule);
  fireEvent.change(picker()!, { target: { value: "2026-10-31" } });
  await userEvent.click(screen.getByRole("button", { name: "Move" }));
  await waitFor(() => expect(writes(network)).toHaveLength(1));
  const [url, init] = writes(network)[0];
  expect(url).toBe("/api/v1/days/2026-10-28/reschedule");
  expect(JSON.parse(String(init?.body))).toEqual({
    itemId: "release",
    targetDate: "2026-10-31",
    revision: 2,
    targetRevision: 0,
  });
  await waitFor(() => expect(picker()).toBeNull());
});

it("takes an entry that only plans its work off the day at once", async () => {
  state.day = day("2026-10-28", [
    entry("release", "Ship the release", "doing"),
  ]);
  const network = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(
      async () => new Response('{"ok":true}', { status: 200 }),
    );
  render(view("2026-10-28", "2026-10-28"));
  openEntry("Ship the release");
  const remove = screen.getByRole("button", {
    name: "Remove Ship the release from today",
  });
  expect(remove).toHaveTextContent("Remove from today");
  // Nothing recorded to discard, so nothing to confirm.
  await userEvent.click(remove);
  expect(screen.queryByRole("group", { name: /anyway\?$/ })).toBeNull();
  await waitFor(() => expect(writes(network)).toHaveLength(1));
  const [url, init] = writes(network)[0];
  expect([url, init?.method]).toEqual([
    "/api/v1/days/2026-10-28/entries/release/remove",
    "POST",
  ]);
  expect(JSON.parse(String(init?.body))).toEqual({ revision: 2 });
});

it("asks before taking off an entry the day records work on, and keeps it on Cancel", async () => {
  state.day = day("2026-10-28", [
    entry("release", "Ship the release", "doing", {
      worked: true,
      outcome: "Cut the branch",
    }),
    entry("runbook", "Write the runbook", "open", { outcome: "Outline only" }),
  ]);
  const network = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(
      async () => new Response('{"ok":true}', { status: 200 }),
    );
  render(view("2026-10-28", "2026-10-28"));
  openEntry("Ship the release");
  openEntry("Write the runbook");
  const question = () => screen.queryByRole("group", { name: /anyway\?$/ });
  const remove = screen.getByRole("button", {
    name: "Remove Ship the release from today",
  });
  await userEvent.click(remove);
  expect(question()).toHaveAccessibleName(
    "It is marked “Worked on” and has an outcome / next action. Remove it from today anyway?",
  );
  // Focus lands on the choice that keeps the record, and returns to the button after it.
  const cancel = within(question()!).getByRole("button", { name: "Cancel" });
  expect(cancel).toHaveFocus();
  await userEvent.click(cancel);
  expect(question()).toBeNull();
  expect(remove).toHaveFocus();
  // Escape closes the question too, and the reschedule picker replaces it.
  await userEvent.click(remove);
  await userEvent.keyboard("{Escape}");
  expect(question()).toBeNull();
  expect(remove).toHaveFocus();
  await userEvent.click(remove);
  await userEvent.click(
    screen.getByRole("button", { name: "Reschedule Ship the release" }),
  );
  expect(question()).toBeNull();
  expect(
    screen.getByLabelText("New date for Ship the release"),
  ).toBeInTheDocument();
  expect(writes(network)).toHaveLength(0);
  // An outcome alone is asked about as well, and the question closes the picker.
  await userEvent.click(
    screen.getByRole("button", { name: "Remove Write the runbook from today" }),
  );
  expect(screen.queryByLabelText("New date for Ship the release")).toBeNull();
  expect(question()).toHaveAccessibleName(
    "It has an outcome / next action. Remove it from today anyway?",
  );
  await userEvent.click(
    within(question()!).getByRole("button", { name: "Confirm remove" }),
  );
  await waitFor(() => expect(writes(network)).toHaveLength(1));
  const [url, init] = writes(network)[0];
  expect(url).toBe("/api/v1/days/2026-10-28/entries/runbook/remove");
  expect(JSON.parse(String(init?.body))).toEqual({ revision: 2 });
  await waitFor(() => expect(question()).toBeNull());
});

it("asks before discarding an outcome typed on the day and not saved yet", async () => {
  state.day = day("2026-10-28", [
    entry("release", "Ship the release", "doing"),
  ]);
  const network = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async () => new Response("{}", { status: 200 }));
  render(view("2026-10-28", "2026-10-28"));
  const removals = () =>
    writes(network).filter(([url]) => String(url).endsWith("/remove"));
  openEntry("Ship the release");
  await userEvent.type(
    screen.getByRole("textbox", { name: "Outcome / next action" }),
    "Blocked on infra, retry Monday",
  );
  // The click that leaves the field starts its save; the day's copy still has no outcome.
  await userEvent.click(
    screen.getByRole("button", { name: "Remove Ship the release from today" }),
  );
  const question = screen.getByRole("group", { name: /anyway\?$/ });
  expect(question).toHaveAccessibleName(
    "It has an outcome / next action that isn't saved yet. Remove it from today anyway?",
  );
  expect(removals()).toHaveLength(0);
  await userEvent.click(
    within(question).getByRole("button", { name: "Confirm remove" }),
  );
  await waitFor(() => expect(removals()).toHaveLength(1));
});

it("keeps the question open and says why when the day refuses the removal", async () => {
  state.day = day("2026-10-28", [
    entry("release", "Ship the release", "doing", { worked: true }),
  ]);
  vi.spyOn(globalThis, "fetch").mockImplementation(
    async () =>
      new Response(
        JSON.stringify({
          error: {
            code: "conflict",
            message: "This record changed. Reload and review your draft.",
          },
        }),
        { status: 409 },
      ),
  );
  render(view("2026-10-28", "2026-10-28"));
  openEntry("Ship the release");
  await userEvent.click(
    screen.getByRole("button", { name: "Remove Ship the release from today" }),
  );
  await userEvent.click(screen.getByRole("button", { name: "Confirm remove" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This record changed. Reload and review your draft.",
  );
  expect(
    screen.getByRole("group", {
      name: "It is marked “Worked on”. Remove it from today anyway?",
    }),
  ).toBeInTheDocument();
});

it("shows an entry as one row until opened, and keeps it open on any day", async () => {
  state.day = day("2026-10-28", [
    entry("release", "Ship the release", "doing"),
    entry("runbook", "Write the runbook", "open"),
  ]);
  const first = render(view("2026-10-28", "2026-10-28"));
  const release = entryOf("Ship the release");
  const toggle = within(release).getByRole("button", {
    name: "Expand Ship the release",
  });
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  // The row stays usable; the outcome, the tabs and the actions under it are hidden but still
  // mounted, so a draft keeps saving.
  expect(
    within(release).getByLabelText("Worked on", { exact: true }),
  ).toBeVisible();
  expect(
    within(release).getByRole("combobox", { name: "Status" }),
  ).toBeVisible();
  expect(
    within(release).getByRole("textbox", {
      name: "Outcome / next action",
      hidden: true,
    }),
  ).not.toBeVisible();
  expect(
    within(release).getByRole("tablist", { hidden: true }),
  ).not.toBeVisible();
  await userEvent.click(toggle);
  expect(
    within(release).getByRole("button", { name: "Collapse Ship the release" }),
  ).toHaveAttribute("aria-expanded", "true");
  expect(
    within(release).getByRole("textbox", { name: "Outcome / next action" }),
  ).toBeVisible();
  expect(
    within(release).getByRole("button", {
      name: "Reschedule Ship the release",
    }),
  ).toBeVisible();
  // Only the entry opened opens.
  expect(
    within(entryOf("Write the runbook")).getByRole("textbox", {
      name: "Outcome / next action",
      hidden: true,
    }),
  ).not.toBeVisible();
  // The same work item planned on another day opens open too.
  first.unmount();
  state.day = day("2026-10-29", [
    entry("release", "Ship the release", "doing", { id: "entry-release-29" }),
  ]);
  render(view("2026-10-28", "2026-10-29"));
  expect(
    screen.getByRole("textbox", { name: "Outcome / next action" }),
  ).toBeVisible();
  await userEvent.click(
    screen.getByRole("button", { name: "Collapse Ship the release" }),
  );
  expect(
    screen.getByRole("button", { name: "Expand Ship the release" }),
  ).toHaveAttribute("aria-expanded", "false");
});

it("expands and collapses every entry of the day at once", async () => {
  state.day = day("2026-10-28", [
    entry("release", "Ship the release", "doing"),
    entry("runbook", "Write the runbook", "open"),
  ]);
  render(view("2026-10-28", "2026-10-28"));
  const expandAll = screen.getByRole("button", { name: "Expand all" });
  const collapseAll = screen.getByRole("button", { name: "Collapse all" });
  expect(collapseAll).toBeDisabled();
  await userEvent.click(expandAll);
  for (const title of ["Ship the release", "Write the runbook"])
    expect(
      screen.getByRole("button", { name: "Collapse " + title }),
    ).toHaveAttribute("aria-expanded", "true");
  expect(expandAll).toBeDisabled();
  await userEvent.click(
    screen.getByRole("button", { name: "Collapse Write the runbook" }),
  );
  expect(expandAll).toBeEnabled();
  await userEvent.click(collapseAll);
  for (const title of ["Ship the release", "Write the runbook"])
    expect(
      screen.getByRole("button", { name: "Expand " + title }),
    ).toHaveAttribute("aria-expanded", "false");
  expect(collapseAll).toBeDisabled();
});

// jsdom has no scrollIntoView; these record which rows ask for it.
function recordScrolls() {
  const scrolled: [Element, unknown][] = [];
  Element.prototype.scrollIntoView = function (options) {
    scrolled.push([this, options]);
  };
  return scrolled;
}

it("scrolls work planned from Open work into view once its row is on the day, and marks it", async () => {
  const scrolled = recordScrolls();
  state.day = day("2026-10-28", [
    entry("release", "Ship the release", "doing"),
  ]);
  state.work = {
    items: [item("runbook", "Write the runbook", "open")],
    total: 1,
  };
  const network = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async () => new Response("{}", { status: 200 }));
  const { rerender } = render(view("2026-10-28", "2026-10-28"));
  await userEvent.click(
    within(openWork()).getByRole("button", {
      name: "Work on Write the runbook today",
    }),
  );
  await waitFor(() => expect(writes(network)).toHaveLength(1));
  expect(scrolled).toEqual([]);
  // The day read again holds the new entry, closed like the rest.
  state.day = day("2026-10-28", [
    entry("release", "Ship the release", "doing"),
    entry("runbook", "Write the runbook", "open"),
  ]);
  state.work = { items: [], total: 0 };
  rerender(view("2026-10-28", "2026-10-28"));
  await waitFor(() =>
    expect(scrolled).toEqual([
      [entryOf("Write the runbook"), { block: "nearest" }],
    ]),
  );
  expect(entryOf("Write the runbook")).toHaveClass("added");
  expect(entryOf("Ship the release")).not.toHaveClass("added");
  expect(
    screen.getByRole("button", { name: "Expand Write the runbook" }),
  ).toHaveAttribute("aria-expanded", "false");
  // Work that reaches the day some other way, from an agent say, moves nothing.
  state.day = day("2026-10-28", [
    entry("release", "Ship the release", "doing"),
    entry("runbook", "Write the runbook", "open"),
    entry("agent", "Agent's work", "doing"),
  ]);
  rerender(view("2026-10-28", "2026-10-28"));
  expect(scrolled).toHaveLength(1);
  delete (Element.prototype as Partial<Element>).scrollIntoView;
});

it("scrolls work added in the day's quick add into view once its row is on the day", async () => {
  const scrolled = recordScrolls();
  state.day = day("2026-10-28", [
    entry("release", "Ship the release", "doing"),
  ]);
  vi.spyOn(globalThis, "fetch").mockImplementation(
    async (_url, init) =>
      new Response(
        (init?.method ?? "GET") === "POST"
          ? JSON.stringify({ id: "notes", title: "Write the notes" })
          : "{}",
        { status: 200 },
      ),
  );
  const { rerender } = render(view("2026-10-28", "2026-10-28"));
  await userEvent.type(
    screen.getByRole("textbox", { name: "New work item" }),
    "Write the notes{Enter}",
  );
  await screen.findByText(/Write the notes/);
  state.day = day("2026-10-28", [
    entry("release", "Ship the release", "doing"),
    entry("notes", "Write the notes", "open"),
  ]);
  rerender(view("2026-10-28", "2026-10-28"));
  await waitFor(() =>
    expect(scrolled).toEqual([
      [
        screen
          .getAllByRole("link", { name: "Write the notes" })
          .map((link) => link.closest("article"))
          .find(Boolean),
        { block: "nearest" },
      ],
    ]),
  );
  delete (Element.prototype as Partial<Element>).scrollIntoView;
});

it("sums up the work done below the day's entries and above the open work", () => {
  state.day = day("2026-10-28", [
    entry("release", "Ship the release", "done", {
      worked: true,
      outcome: "Tagged the build",
      statusOnDay: "doing",
    }),
    entry("runbook", "Write the runbook", "open", { outcome: "Not reached" }),
  ]);
  render(view("2026-10-28", "2026-10-28"));
  const summary = screen.getByRole("region", { name: "The day’s summary" });
  // The day the page shows groups it, not the item's status now.
  expect(
    within(summary).getByRole("heading", { name: "Doing" }),
  ).toBeInTheDocument();
  expect(summary).toHaveTextContent("Ship the release");
  expect(summary).toHaveTextContent("Tagged the build");
  expect(summary).not.toHaveTextContent("Write the runbook");
  expect(
    entryOf("Write the runbook").compareDocumentPosition(summary) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(
    summary.compareDocumentPosition(openWork()) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
});

it("shows no summary on a day with no work", () => {
  state.day = day("2026-10-28", []);
  render(view("2026-10-28", "2026-10-28"));
  expect(
    screen.queryByRole("region", { name: "The day’s summary" }),
  ).toBeNull();
});
