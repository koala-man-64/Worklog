import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { contextStorageKey, setDataContext } from "./api";
import {
  DiscussionsLink,
  ReviewLink,
  RoadmapNav,
  RoadmapsLink,
} from "./RoadmapNav";

const A = "22222222-2222-4222-8222-222222222221";
const B = "22222222-2222-4222-8222-222222222222";

function mockRoadmaps(
  items: {
    id: string;
    title: string;
    parentId?: string | null;
    openQuestions?: number;
  }[],
) {
  vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json({ items, total: items.length }),
  );
}
function view(selected?: string) {
  return (
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <RoadmapNav selected={selected} />
    </QueryClientProvider>
  );
}
beforeEach(() => {
  vi.restoreAllMocks();
  setDataContext("roadmap-nav-" + crypto.randomUUID());
});

it("links each roadmap and marks only the selected one as current", async () => {
  mockRoadmaps([
    { id: A, title: "Platform" },
    { id: B, title: "" },
  ]);
  render(view(B));
  const platform = await screen.findByRole("link", { name: "Platform" });
  expect(platform).toHaveAttribute("href", "#roadmaps/" + A);
  expect(platform).not.toHaveAttribute("aria-current");
  const untitled = screen.getByRole("link", { name: "Untitled" });
  expect(untitled).toHaveAttribute("href", "#roadmaps/" + B);
  expect(untitled).toHaveAttribute("aria-current", "page");
});

it("nests sub-roadmaps under their parents and lifts orphans to the top", async () => {
  const C = "22222222-2222-4222-8222-222222222223";
  mockRoadmaps([
    { id: A, title: "Platform", parentId: null },
    { id: B, title: "Storage", parentId: A },
    {
      id: C,
      title: "Orphan",
      parentId: "22222222-2222-4222-8222-999999999999",
    },
  ]);
  render(view(B));
  const storage = await screen.findByRole("link", { name: "Storage" });
  expect(storage).toHaveAttribute("aria-current", "page");
  const top = screen.getByRole("list", { name: "Roadmaps" });
  expect(
    [...top.children].map((li) => li.querySelector("a")?.textContent),
  ).toEqual(["Platform", "Orphan"]);
  const nested = storage.closest("ul");
  expect(nested).not.toBe(top);
  expect(nested?.parentElement?.querySelector("a")).toHaveTextContent(
    "Platform",
  );
});

it("renders nothing when there are no roadmaps", async () => {
  mockRoadmaps([]);
  const { container } = render(view());
  await vi.waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
  expect(container).toBeEmptyDOMElement();
});

it("hides the list but keeps it addressable when closed", async () => {
  mockRoadmaps([{ id: A, title: "Platform" }]);
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <RoadmapNav open={false} />
    </QueryClientProvider>,
  );
  await vi.waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
  const list = await screen.findByRole("list", { hidden: true });
  expect(list).toHaveAttribute("id", "roadmap-subnav");
  expect(list).not.toBeVisible();
});

it("collapses a parent's sub-roadmaps and remembers it", async () => {
  mockRoadmaps([
    { id: A, title: "Platform" },
    { id: B, title: "Storage", parentId: A },
  ]);
  const { unmount } = render(view());
  await screen.findByRole("link", { name: "Storage" });
  await userEvent.click(
    screen.getByRole("button", { name: "Collapse Platform" }),
  );
  expect(screen.queryByRole("link", { name: "Storage" })).toBeNull();
  expect(
    screen.getByRole("button", { name: "Expand Platform" }),
  ).toHaveAttribute("aria-expanded", "false");
  unmount();
  render(view());
  await screen.findByRole("link", { name: "Platform" });
  expect(screen.queryByRole("link", { name: "Storage" })).toBeNull();
});

it("shows the selected roadmap inside a collapsed parent without forgetting the choice", async () => {
  const C = "22222222-2222-4222-8222-222222222223";
  const key = contextStorageKey("roadmaps-collapsed", "nav");
  localStorage.setItem(key, JSON.stringify([A, B]));
  mockRoadmaps([
    { id: A, title: "Platform" },
    { id: B, title: "Storage", parentId: A },
    { id: C, title: "Disks", parentId: B },
  ]);
  const { unmount } = render(view(C));
  const disks = await screen.findByRole("link", { name: "Disks" });
  expect(disks).toHaveAttribute("aria-current", "page");
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual([A, B]);
  unmount();
  render(view());
  await screen.findByRole("link", { name: "Platform" });
  expect(screen.queryByRole("link", { name: "Storage" })).toBeNull();
});

function sidebar(current?: "page" | "true") {
  return (
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <RoadmapsLink current={current} icon="roadmaps" label="Roadmaps" />
      <RoadmapNav />
    </QueryClientProvider>
  );
}

it("counts the questions open on every roadmap beside the Roadmaps link", async () => {
  mockRoadmaps([
    { id: A, title: "Platform", openQuestions: 2 },
    { id: B, title: "Storage", parentId: A, openQuestions: 1 },
  ]);
  render(sidebar("page"));
  const link = screen.getByRole("link", { name: "Roadmaps" });
  expect(await within(link).findByText("3")).toHaveClass("nav-count");
  expect(link).toHaveAccessibleDescription("3 open questions");
  expect(link).toHaveAttribute("href", "#roadmaps");
  expect(link).toHaveAttribute("aria-current", "page");
});

function review(total: number) {
  vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json({ items: [], total }),
  );
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ReviewLink icon="review" label="Review" />
    </QueryClientProvider>,
  );
  return screen.getByRole("link", { name: "Review" });
}

it("counts the proposals waiting for a decision beside the Review link", async () => {
  const link = review(4);
  expect(await within(link).findByText("4")).toHaveClass("nav-count");
  expect(link).toHaveAccessibleDescription("4 waiting proposals");
  expect(link).toHaveAttribute("href", "#review");
  const url = String(vi.mocked(globalThis.fetch).mock.calls[0][0]);
  expect(url).toContain("/proposals?status=submitted&limit=1");
});

it("says one waiting proposal in the singular", async () => {
  const link = review(1);
  await within(link).findByText("1");
  expect(link).toHaveAccessibleDescription("1 waiting proposal");
});

it("shows no Review count when nothing waits", async () => {
  const link = review(0);
  await vi.waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
  expect(link.querySelector(".nav-count")).toBeNull();
  expect(link).not.toHaveAttribute("aria-describedby");
});

function discussions(pendingApprovals: number, agentsAwaitingAnswer: number) {
  vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json({
      waitingProposals: 5,
      openQuestions: 7,
      pendingApprovals,
      agentsAwaitingAnswer,
      needsYou: 12 + pendingApprovals + agentsAwaitingAnswer,
    }),
  );
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <DiscussionsLink icon="chats" label="Discussions" />
    </QueryClientProvider>,
  );
  return screen.getByRole("link", { name: "Discussions" });
}

it("counts approvals and agents waiting on an answer beside the Discussions link", async () => {
  const link = discussions(1, 2);
  expect(await within(link).findByText("3")).toHaveClass("nav-count");
  expect(link).toHaveAccessibleDescription(
    "1 approval to decide, 2 agents waiting on your answer",
  );
  expect(link).toHaveAttribute("href", "#discussions");
  const url = String(vi.mocked(globalThis.fetch).mock.calls[0][0]);
  expect(url).toContain("/needs-you");
});

it("leaves proposals and questions out of the Discussions count, and shows none at zero", async () => {
  const link = discussions(0, 0);
  await vi.waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
  expect(link.querySelector(".nav-count")).toBeNull();
  expect(link).not.toHaveAttribute("aria-describedby");
});

it("shows no count when no question is open", async () => {
  mockRoadmaps([{ id: A, title: "Platform", openQuestions: 0 }]);
  render(sidebar());
  await screen.findByRole("link", { name: "Platform" });
  const link = screen.getByRole("link", { name: "Roadmaps" });
  expect(link.querySelector(".nav-count")).toBeNull();
  expect(link).not.toHaveAttribute("aria-describedby");
  expect(link).not.toHaveAttribute("aria-current");
});

it("asks to start collapsed, once, when the sidebar leaves the list fewer than four rows", async () => {
  // jsdom lays nothing out: the list's room and a row's height are stubbed (UI roadmap step 3.1).
  let room = 60;
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.classList.contains("subnav") ? room : 0;
    },
  );
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.classList.contains("subnav") ? 300 : 0;
    },
  );
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
    height: 25,
  } as DOMRect);
  const many = Array.from({ length: 12 }, (_, n) => ({
    id: `22222222-2222-4222-8222-${String(n).padStart(12, "0")}`,
    title: "Roadmap " + n,
  }));
  mockRoadmaps(many);
  const cramped = vi.fn();
  const nav = (open: boolean, onCramped = cramped) => (
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <RoadmapNav open={open} onCramped={onCramped} />
    </QueryClientProvider>
  );
  const first = render(nav(true));
  await screen.findByRole("link", { name: "Roadmap 0" });
  expect(cramped).toHaveBeenCalledTimes(1);
  // Measured once: later renders, such as the person opening it again, leave it be.
  first.rerender(nav(true));
  expect(cramped).toHaveBeenCalledTimes(1);
  first.unmount();
  // Four rows of room (100 px at 25 px a row) or more: the list stays open.
  room = 100;
  const roomy = vi.fn();
  render(nav(true, roomy));
  await screen.findByRole("link", { name: "Roadmap 0" });
  expect(roomy).not.toHaveBeenCalled();
});
