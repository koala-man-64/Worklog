import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { setDataContext } from "./api";
import { Repositories } from "./Repositories";
import { pullRequestsUrl } from "./RepositoryArticle";
import { Coordination } from "./Coordination";
import { RepositoryPicker } from "./RepositoryControls";
import type {
  AgentRun,
  Answer,
  Attachment,
  Participation,
  Repository,
} from "./apiTypes";

const repo: Answer<"/api/v1/repositories">["items"][number] = {
  id: "repo-1",
  name: "Service",
  url: "https://github.com/a/service",
  remoteIdentity: "github.com/a/service",
  duplicateOf: null,
  mergedInto: null,
  description: "Shared API",
  wipCap: null,
  tier: null,
  registeredBy: null,
  reviewed: true,
  revision: 1,
  archived: false,
  createdAt: "2026-11-01T09:00:00Z",
  updatedAt: "2026-11-01T09:00:00Z",
  // As the list returns a row: nothing happening, and no slot policy.
  discussionId: null,
  upstreamIds: [],
  downstreamIds: [],
  slotSummary: {
    maxActiveLeases: 2,
    activeCount: 0,
    queuedCount: 0,
    dirtyCount: 0,
    rescuedCount: 0,
    baseReadonly: false,
    configured: false,
    revision: 0,
  },
  activeWriters: 0,
  doingCount: 0,
};
const run: AgentRun = {
  id: "run-1",
  agentId: "credential",
  credentialId: "credential",
  clientRunKey: "key",
  displayName: "API reviewer",
  provider: "OpenAI",
  externalChatId: "chat",
  revision: 2,
  createdAt: "2026-11-01T09:00:00Z",
  updatedAt: "2026-11-01T10:00:00Z",
  endedAt: null,
  endReason: null,
};
const report: Participation = {
  id: "p-1",
  runId: run.id,
  run,
  description: "Reviewing transactions",
  itemId: null,
  stepId: null,
  contexts: [
    {
      repositoryId: repo.id,
      repositoryName: repo.name,
      archived: false,
      checkoutPath: "",
      worktreePath: "C:/work/api",
      branch: "codex/api",
    },
  ],
  revision: 1,
  createdAt: "2026-11-01T09:00:00Z",
  updatedAt: "2026-11-01T10:00:00Z",
  lastSeenAt: "2026-11-01T10:00:00Z",
  stale: true,
  releasedAt: null,
  releaseReason: null,
};
function show(component: React.ReactNode) {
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
      {component}
    </QueryClientProvider>,
  );
}
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status });
beforeEach(() => {
  vi.restoreAllMocks();
  setDataContext("repo-test-" + crypto.randomUUID());
});

it("creates a repository by keyboard, and recovers an archived one at its acknowledged revision", async () => {
  let items: Repository[] = [];
  const writes: { path: string; body: unknown }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const path = String(input);
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      writes.push({ path, body });
      if (path.endsWith("/recover")) items = [];
      else items = [repo];
      return json(repo);
    }
    if (path.includes("archived=true")) {
      const archived = [{ ...repo, archived: true }];
      return json({ items: archived, total: 1 });
    }
    return json({ items, total: items.length });
  });
  show(<Repositories />);
  // Adding is behind a button, so the list starts at the top of the page.
  expect(screen.queryByRole("textbox", { name: "Repository name" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Add repository" }));
  const name = screen.getByRole("textbox", { name: "Repository name" });
  expect(name).toHaveFocus();
  // Escape puts the form away, and the keyboard back on the button that opened it.
  await userEvent.keyboard("{Escape}");
  expect(screen.queryByRole("textbox", { name: "Repository name" })).toBeNull();
  expect(screen.getByRole("button", { name: "Add repository" })).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await userEvent.type(
    screen.getByRole("textbox", { name: "Repository name" }),
    "Service",
  );
  await userEvent.type(
    screen.getByRole("textbox", { name: "Repository remote URL" }),
    repo.url,
  );
  await userEvent.keyboard("{Enter}");
  // The page names what it added and links to it: the list keeps its order, so the new row
  // may be off screen. The form is put away.
  const added = await screen.findByText(/^Added:/);
  expect(screen.queryByRole("form", { name: "Add a repository" })).toBeNull();
  expect(added).toHaveAttribute("role", "status");
  expect(within(added).getByRole("link", { name: "Service" })).toHaveAttribute(
    "href",
    "#repositories/repo-1",
  );
  expect(
    within(
      (await screen.findByRole("heading", { name: /github\.com\/a/ })).closest(
        "section",
      )!,
    ).getByRole("link", { name: "Service" }),
  ).toHaveAttribute("href", "#repositories/repo-1");
  // Archive is on the repository's own page; a row in the archive keeps Recover.
  expect(screen.queryByRole("button", { name: "Archive" })).toBeNull();
  await userEvent.click(screen.getByRole("checkbox", { name: "Show archive" }));
  await userEvent.click(await screen.findByRole("button", { name: "Recover" }));
  await waitFor(() =>
    expect(writes.at(-1)).toEqual({
      path: "/api/v1/repositories/repo-1/recover",
      body: { revision: 1 },
    }),
  );
  expect(writes[0].body).toEqual({
    name: "Service",
    url: repo.url,
    description: "",
  });
});

it("names the record that already holds a remote instead of adding another", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    if (init?.method === "POST") return json({ ...repo, created: false });
    if (String(input).endsWith("/repositories/repo-1")) return json(repo);
    return json({
      items: [
        repo,
        {
          ...repo,
          id: "repo-2",
          name: "Service over SSH",
          url: "git@github.com:a/service.git",
          duplicateOf: repo.id,
        },
      ],
      total: 2,
    });
  });
  show(<Repositories />);
  // A record an upgrade kept beside another for the same remote says so.
  const flagged = (await screen.findByText("Service over SSH")).closest(
    "article",
  )!;
  expect(
    await within(flagged).findByRole("link", { name: "Service" }),
  ).toHaveAttribute("href", "#repositories/repo-1");
  expect(flagged).toHaveTextContent("two records for one repository");
  await userEvent.click(screen.getByRole("button", { name: "Add repository" }));
  await userEvent.type(
    screen.getByRole("textbox", { name: "Repository name" }),
    "Service again",
  );
  await userEvent.type(
    screen.getByRole("textbox", { name: "Repository remote URL" }),
    "https://github.com/A/Service.git",
  );
  await userEvent.keyboard("{Enter}");
  const notice = await screen.findByText(/That remote is already registered/);
  expect(notice).toHaveAttribute("role", "status");
  expect(notice).toHaveTextContent(
    "That remote is already registered as Service.",
  );
  // Nothing was added, so nothing says so.
  expect(screen.queryByText(/^Added:/)).toBeNull();
  expect(within(notice).getByRole("link", { name: "Service" })).toHaveAttribute(
    "href",
    "#repositories/repo-1",
  );
});

it("merges a flagged duplicate into the record that holds its remote only after confirmation", async () => {
  const duplicate = {
    ...repo,
    id: "repo-2",
    name: "Service over SSH",
    url: "git@github.com:a/service.git",
    duplicateOf: repo.id,
    revision: 4,
  };
  const writes: { path: string; body: unknown }[] = [];
  const merged = { ...duplicate, archived: true, mergedInto: repo.id };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const path = String(input);
    if (init?.method === "POST") {
      writes.push({ path, body: JSON.parse(String(init.body)) });
      return json(merged);
    }
    // Once merged, the refetched record replaces the merge controls.
    if (path.endsWith("/repositories/repo-2"))
      return json(writes.length ? merged : duplicate);
    if (path.endsWith("/repositories/repo-1")) return json(repo);
    if (path.includes("/repositories?"))
      return json({ items: [repo, duplicate], total: 2 });
    return json({ items: [], total: 0 });
  });
  show(<Repositories selected="repo-2" />);
  await openTab("Settings");
  // A flagged duplicate opens the merge with the record that holds its remote chosen.
  expect(
    await screen.findByRole("combobox", { name: "Merge into" }),
  ).toHaveValue("repo-1");
  await userEvent.click(
    await screen.findByRole("button", { name: "Merge into Service…" }),
  );
  expect(writes).toHaveLength(0);
  expect(
    screen.getByText("Merge Service over SSH into Service?"),
  ).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Confirm merge" }));
  await waitFor(() =>
    expect(writes).toEqual([
      {
        path: "/api/v1/repositories/repo-2/merge",
        body: { revision: 4, intoId: "repo-1", intoRevision: 1 },
      },
    ]),
  );
  await waitFor(() => expect(location.hash).toBe("#repositories/repo-1"));
});

it("shows a merged record read-only, naming the record that answers for it", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
    String(input).endsWith("/repositories/repo-2")
      ? json({
          ...repo,
          id: "repo-2",
          name: "Old",
          archived: true,
          mergedInto: repo.id,
        })
      : String(input).endsWith("/repositories/repo-1")
        ? json(repo)
        : json({ items: [], total: 0 }),
  );
  show(<Repositories selected="repo-2" />);
  expect(await screen.findByRole("heading", { name: "Old" })).toBeVisible();
  expect(await screen.findByRole("link", { name: "Service" })).toHaveAttribute(
    "href",
    "#repositories/repo-1",
  );
  expect(screen.getByText(/now answers for its remote/)).toBeVisible();
  expect(screen.queryByRole("button", { name: /repository$/ })).toBeNull();
  expect(screen.queryByRole("textbox", { name: "Repository name" })).toBeNull();
  // Its article is read as it was left, and its work keeps only what it depended on.
  expect(screen.getByText("Shared API")).toBeVisible();
  expect(screen.queryByRole("button", { name: /^(Edit|Write) / })).toBeNull();
  // Nothing is left to set on it, and nothing counts in it.
  expect(screen.queryByRole("tab", { name: "Settings" })).toBeNull();
  expect(
    screen.queryByRole("navigation", { name: "Repository status" }),
  ).toBeNull();
  await openTab("Work");
  expect(
    await screen.findByRole("heading", { name: "Dependencies" }),
  ).toBeVisible();
  expect(screen.queryByRole("region", { name: "Linked work" })).toBeNull();
  expect(screen.queryByRole("region", { name: "Queue" })).toBeNull();
  await openTab("Article");
  // Its files went to the record that answers for it.
  expect(screen.queryByRole("heading", { name: /^Files/ })).toBeNull();
});

const runbook: Attachment = {
  id: "file-1",
  ownerType: "repository",
  ownerId: "repo-1",
  name: "runbook.md",
  mime: "text/markdown",
  size: 2048,
  sha256: "",
  revision: 1,
  archived: false,
  removed: false,
  createdAt: "2026-11-04T10:00:00+00:00",
};
const repoFiles = "/api/v1/attachments?ownerType=repository&ownerId=repo-1";
/** A repository's page opens on its article; its work, agents and settings are a tab away. */
async function openTab(name: string) {
  await userEvent.click(await screen.findByRole("tab", { name }));
}
/** Linked work is on the Work tab, its heading counting what it holds. */
async function linkedWork() {
  await openTab("Work");
  const section = await screen.findByRole("region", { name: "Linked work" });
  await within(section).findByRole("heading", { name: "Linked work 1" });
  return section;
}
/** Files is a fold on a repository's page: counted, and closed until asked for. */
async function filesSection(count = 0) {
  const heading = await screen.findByRole("heading", {
    name: "Files " + count,
    level: 2,
  });
  expect(within(heading).getByRole("button")).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await userEvent.click(within(heading).getByRole("button"));
  return heading.closest("section")!;
}

it("attaches a file to a repository, offers it for download and recovers an archived one", async () => {
  const design = {
    ...runbook,
    id: "file-2",
    name: "design.pdf",
    revision: 2,
    archived: true,
  };
  let active: Attachment[] = [];
  const writes: { path: string; body: unknown }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const path = String(input);
    if (init?.method === "POST") {
      writes.push({ path, body: init.body });
      if (path.startsWith(repoFiles)) active = [runbook];
      return json(path.startsWith(repoFiles) ? runbook : design);
    }
    if (path.endsWith("/repositories/repo-1")) return json(repo);
    if (path === repoFiles)
      return json({ items: active, total: active.length });
    if (path === repoFiles + "&archived=true")
      return json({ items: [design], total: 1 });
    return json({ items: [], total: 0 });
  });
  show(<Repositories selected={repo.id} />);
  const section = await filesSection();
  expect(
    await within(section).findByText("No files attached to this repository."),
  ).toBeVisible();
  await userEvent.upload(
    within(section).getByLabelText("Attach a file"),
    new File(["# Runbook"], "runbook.md", { type: "text/markdown" }),
  );
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0].path).toBe(repoFiles + "&name=runbook.md");
  expect(writes[0].body).toBeInstanceOf(File);
  // The fold's count follows what it holds.
  expect(
    await screen.findByRole("heading", { name: "Files 1", level: 2 }),
  ).toBeVisible();
  expect(
    await within(section).findByRole("link", { name: "runbook.md" }),
  ).toHaveAttribute("href", "/api/v1/attachments/file-1?download=1");
  expect(
    within(section).queryByText("No files attached to this repository."),
  ).toBeNull();
  // Archived files wait in the section's own recovery list.
  await userEvent.click(
    within(section).getByText("Archived supporting records (1)"),
  );
  await userEvent.click(
    within(section).getByRole("button", { name: "Recover" }),
  );
  await waitFor(() =>
    expect(writes.at(-1)).toEqual({
      path: "/api/v1/attachments/file-2/recover",
      body: JSON.stringify({ revision: 2 }),
    }),
  );
});

it("keeps an archived repository's files and their archive, but takes no new ones", async () => {
  const writes: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const path = String(input);
    if (init?.method === "POST") {
      writes.push(path);
      return json(runbook);
    }
    if (path.endsWith("/repositories/repo-1"))
      return json({ ...repo, archived: true });
    if (path === repoFiles) return json({ items: [runbook], total: 1 });
    // Archived before the repository was, it stays where search sends you.
    if (path === repoFiles + "&archived=true")
      return json({
        items: [{ ...runbook, id: "file-2", name: "old.md", archived: true }],
        total: 1,
      });
    return json({ items: [], total: 0 });
  });
  show(<Repositories selected={repo.id} />);
  // The count is of the files in use; the archived one is not in it.
  const section = await filesSection(1);
  expect(
    await within(section).findByRole("link", { name: "runbook.md" }),
  ).toHaveAttribute("href", "/api/v1/attachments/file-1?download=1");
  expect(within(section).queryByLabelText("Attach a file")).toBeNull();
  expect(
    screen.getByText(/Existing links, files and reports remain visible/),
  ).toBeVisible();
  expect(
    await within(section).findByText("Archived supporting records (1)"),
  ).toBeVisible();
  await userEvent.click(
    within(section).getByRole("button", { name: "Archive" }),
  );
  await waitFor(() =>
    expect(writes).toEqual(["/api/v1/attachments/file-1/archive"]),
  );
});

it("shows who registered a repository and lets the person confirm an agent's registration", async () => {
  const registered = {
    ...repo,
    id: "repo-3",
    name: "Parser",
    registeredBy: {
      kind: "agent" as const,
      label: "Parser agent",
      agentId: "agent-7",
    },
    reviewed: false,
    revision: 2,
  };
  const writes: { path: string; body: unknown }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    if (init?.method === "POST") {
      writes.push({ path: String(input), body: JSON.parse(String(init.body)) });
      return json({ ...registered, reviewed: true, revision: 3 });
    }
    return json({ items: [repo, registered], total: 2 });
  });
  show(<Repositories />);
  // What waits for the person is at the top of the page, not somewhere down the list.
  const strip = await screen.findByRole("region", {
    name: "Registrations to confirm",
  });
  expect(strip).toHaveTextContent(
    "1 registration to confirm" + "Parser, registered by Parser agent",
  );
  expect(
    within(strip).getByRole("link", { name: "Parser agent" }),
  ).toHaveAttribute("href", "#agents/agent-7");
  expect(within(strip).getByRole("link", { name: "Parser" })).toHaveAttribute(
    "href",
    "#repositories/repo-3",
  );
  // Its row is marked; the person's own registrations are not, and are not in the strip.
  const row = screen.getByText("Unreviewed").closest("article")!;
  expect(within(row).getByRole("link", { name: "Parser" })).toBeVisible();
  const own = screen.getByRole("link", { name: "Service" }).closest("article")!;
  expect(own).not.toHaveTextContent("Unreviewed");
  expect(screen.getAllByRole("button", { name: /^Confirm/ })).toHaveLength(1);
  await userEvent.click(
    within(strip).getByRole("button", { name: "Confirm Parser" }),
  );
  await waitFor(() =>
    expect(writes).toEqual([
      { path: "/api/v1/repositories/repo-3/confirm", body: { revision: 2 } },
    ]),
  );
});

it("keeps overlapping reports, marks staleness separately, and ends a run only after confirmation", async () => {
  const writes: { path: string; body: unknown }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const path = String(input);
    if (init?.method === "POST") {
      writes.push({ path, body: JSON.parse(String(init.body)) });
      return json({ ...run, endedAt: "2026-11-01T12:00:00Z" });
    }
    if (path.includes("/participations?"))
      return json({
        items: [
          report,
          {
            ...report,
            id: "p-2",
            stale: false,
            run: { ...run, id: "run-2", displayName: "API builder" },
          },
        ],
        total: 2,
      });
    if (path.includes("/coordination-updates?"))
      return json({
        items: [
          {
            id: "u",
            participationId: "p-1",
            runId: run.id,
            authorLabel: "API reviewer",
            kind: "blocker",
            text: "Awaiting schema review",
            itemId: null,
            contexts: [{ repositoryId: repo.id }],
            createdAt: "2026-11-01T10:00:00Z",
          },
        ],
        total: 1,
      });
    return json({ items: [repo], total: 1 });
  });
  show(<Coordination repositoryId={repo.id} />);
  expect(await screen.findByText("Stale report")).toBeVisible();
  expect(screen.getByRole("heading", { name: "API builder" })).toBeVisible();
  expect(screen.getAllByText("C:/work/api")).toHaveLength(2);
  expect(screen.getByText("Awaiting schema review")).toBeVisible();
  await userEvent.click(
    screen.getByRole("button", { name: "End run API reviewer" }),
  );
  expect(writes).toHaveLength(0);
  await userEvent.click(
    screen.getByRole("button", { name: "Confirm end run" }),
  );
  await waitFor(() =>
    expect(writes).toEqual([
      { path: "/api/v1/agent-runs/run-1/end", body: { revision: 2 } },
    ]),
  );
});

it("shows linked repositories as chips that unlink, and reads no list until asked", async () => {
  const reads: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const path = String(input);
    reads.push(path);
    if (path.endsWith("/repositories/old"))
      return json({ ...repo, id: "old", name: "Retired API", archived: true });
    return json({ error: { message: "Not found" } }, 404);
  });
  const change = vi.fn();
  show(<RepositoryPicker value={["missing", "old"]} onChange={change} />);
  const group = screen.getByRole("group", { name: "Repositories" });
  expect(
    await within(group).findByRole("link", { name: "Retired API (archived)" }),
  ).toHaveAttribute("href", "#repositories/old");
  // A link whose record can't be read still shows, and can still be removed.
  expect(
    within(group).getByRole("link", { name: "Repository (missing)" }),
  ).toBeVisible();
  await userEvent.click(
    within(group).getByRole("button", { name: "Unlink Retired API" }),
  );
  expect(change).toHaveBeenCalledWith(["missing"]);
  expect(reads.some((path) => path.includes("/repositories?"))).toBe(false);
});

it("links a repository from a search, telling same-name repositories apart by remote", async () => {
  const reads: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const path = String(input);
    reads.push(path);
    if (path.endsWith("/repositories/repo-1")) return json(repo);
    return json({
      items: [
        repo,
        { ...repo, id: "repo-2", url: "https://github.com/b/service" },
      ],
      total: 2,
    });
  });
  const change = vi.fn();
  show(<RepositoryPicker value={["repo-1"]} onChange={change} />);
  const group = screen.getByRole("group", { name: "Repositories" });
  const open = within(group).getByRole("button", { name: "Link repository" });
  await userEvent.click(open);
  expect(
    within(group).getByRole("textbox", { name: "Repositories search" }),
  ).toHaveFocus();
  const matches = await within(group).findByRole("list", {
    name: "Repositories matches",
  });
  // The linked record isn't offered again; its namesake shows its remote.
  expect(within(matches).getAllByRole("button")).toHaveLength(1);
  await userEvent.click(
    within(matches).getByRole("button", { name: /github\.com\/b\/service/ }),
  );
  expect(change).toHaveBeenCalledWith(["repo-1", "repo-2"]);
  expect(within(group).queryByRole("textbox")).toBeNull();
  expect(open).toHaveFocus();
  expect(reads).toContain("/api/v1/repositories?limit=20&q=");
});

it("says when every match is already linked", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
    String(input).endsWith("/repositories/repo-1")
      ? json(repo)
      : json({ items: [repo], total: 1 }),
  );
  show(<RepositoryPicker value={["repo-1"]} onChange={vi.fn()} />);
  await userEvent.click(
    screen.getByRole("button", { name: "Link repository" }),
  );
  expect(
    await screen.findByText("Every match is already linked."),
  ).toBeVisible();
});

it("closes the search on Escape, and a floating one on a click elsewhere", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    json({ items: [], total: 0 }),
  );
  show(
    <>
      <RepositoryPicker
        label="New work repositories"
        folded
        value={[]}
        onChange={vi.fn()}
      />
      <p>Elsewhere</p>
    </>,
  );
  const open = screen.getByRole("button", { name: "Link repository" });
  await userEvent.click(open);
  expect(open).toHaveAttribute("aria-expanded", "true");
  // With nothing registered, it says where to register one.
  expect(
    await screen.findByRole("link", { name: "Add a repository" }),
  ).toHaveAttribute("href", "#repositories");
  await userEvent.keyboard("{Escape}");
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(open).toHaveFocus();
  await userEvent.click(open);
  expect(screen.getByRole("textbox")).toBeVisible();
  await userEvent.click(screen.getByText("Elsewhere"));
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(open).toHaveAttribute("aria-expanded", "false");
});

it("renders released reports and feed failures without pretending they are empty", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const path = String(input);
    if (path.includes("/participations?"))
      return json({
        items: path.includes("includeReleased=true")
          ? [
              {
                ...report,
                releasedAt: "2026-11-01T11:00:00Z",
                releaseReason: "run-ended",
              },
            ]
          : [],
        total: 0,
      });
    if (path.includes("/coordination-updates?"))
      return json({ error: { message: "Feed unavailable" } }, 503);
    return json({ items: [repo], total: 1 });
  });
  show(<Coordination repositoryId={repo.id} />);
  expect(await screen.findByText("Feed unavailable")).toBeVisible();
  expect(
    screen.queryByText("No updates reported yet."),
  ).not.toBeInTheDocument();
  await userEvent.click(
    screen.getByRole("checkbox", { name: "Show released reports" }),
  );
  expect(await screen.findByText("Released", { exact: true })).toBeVisible();
});

it("narrows a long list by text and picks the first match with Enter, without submitting the form it sits in", async () => {
  const reads: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const path = String(input);
    reads.push(path);
    if (path.endsWith("/repositories/old"))
      return json({ ...repo, id: "old", name: "Retired API", archived: true });
    if (path.includes("q=target"))
      return json({
        items: [{ ...repo, id: "later", name: "Target API" }],
        total: 1,
      });
    return json({ items: [repo], total: 51 });
  });
  const change = vi.fn();
  const submit = vi.fn((e: React.FormEvent) => e.preventDefault());
  show(
    <form onSubmit={submit}>
      <RepositoryPicker
        label="New work repositories"
        folded
        value={["old"]}
        onChange={change}
      />
    </form>,
  );
  const group = screen.getByRole("group", { name: "New work repositories" });
  // Folded into a one-line form, the label names the picker without showing.
  expect(within(group).getByText("New work repositories")).toHaveClass(
    "visually-hidden",
  );
  await userEvent.click(
    within(group).getByRole("button", { name: "Link repository" }),
  );
  expect(
    await screen.findByText("Showing 1 of 51. Keep typing to narrow."),
  ).toBeVisible();
  await userEvent.type(
    screen.getByRole("textbox", { name: "New work repositories search" }),
    "target",
  );
  expect(
    await screen.findByRole("button", { name: /Target API/ }),
  ).toBeVisible();
  expect(reads).toContain("/api/v1/repositories?limit=20&q=target");
  await userEvent.keyboard("{Enter}");
  expect(change).toHaveBeenCalledWith(["old", "later"]);
  expect(submit).not.toHaveBeenCalled();
  // The archived link it already had stays.
  expect(
    within(group).getByRole("link", { name: "Retired API (archived)" }),
  ).toBeVisible();
});

it("closes a search that something else disabled, and leaves it closed", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    json({ items: [repo], total: 1 }),
  );
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const picker = (disabled: boolean) => (
    <QueryClientProvider client={client}>
      <RepositoryPicker value={[]} onChange={vi.fn()} disabled={disabled} />
    </QueryClientProvider>
  );
  const { rerender } = render(picker(false));
  await userEvent.click(
    screen.getByRole("button", { name: "Link repository" }),
  );
  expect(screen.getByRole("textbox")).toHaveFocus();
  rerender(picker(true));
  expect(screen.queryByRole("textbox")).toBeNull();
  // Enabled again, it doesn't reopen and take focus back.
  rerender(picker(false));
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(
    screen.getByRole("button", { name: "Link repository" }),
  ).toHaveAttribute("aria-expanded", "false");
});

const shipApi = {
  id: "w1",
  title: "Ship API",
  description: "",
  status: "doing" as const,
  adoUrl: null,
  stepId: null,
  archived: false,
  revision: 5,
  repositoryIds: [repo.id, "repo-9"],
};

it("links work to a repository from its page and unlinks it, each on the item's own revision", async () => {
  const writes: { path: string; body: unknown }[] = [];
  const parser = {
    ...shipApi,
    id: "w2",
    title: "Fix parser",
    status: "open" as const,
    revision: 2,
    repositoryIds: [],
  };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const path = String(input);
    if (init?.method === "PATCH") {
      writes.push({ path, body: JSON.parse(String(init.body)) });
      return json({});
    }
    if (path.endsWith("/repositories/repo-1")) return json(repo);
    if (path.includes("/work-items?repositoryId="))
      return json({ items: [shipApi], total: 1 });
    if (path.includes("/work-items?view=all"))
      return json({ items: [shipApi, parser], total: 2 });
    return json({ items: [], total: 0 });
  });
  show(<Repositories selected={repo.id} />);
  const section = await linkedWork();
  // A status reads as it does everywhere else, not as the stored word.
  expect(await within(section).findByText("Doing")).toBeVisible();
  expect(within(section).queryByText("doing")).toBeNull();
  await userEvent.click(
    await within(section).findByRole("button", { name: "Unlink Ship API" }),
  );
  await waitFor(() =>
    expect(writes).toEqual([
      {
        path: "/api/v1/work-items/w1",
        body: { revision: 5, repositoryIds: ["repo-9"] },
      },
    ]),
  );
  const link = within(section).getByRole("button", { name: "Link work item" });
  await waitFor(() => expect(link).toBeEnabled());
  await userEvent.click(link);
  const matches = await within(section).findByRole("list", {
    name: "Work to link matches",
  });
  // Work already linked here isn't offered again.
  expect(within(matches).getAllByRole("button")).toHaveLength(1);
  await userEvent.click(
    within(matches).getByRole("button", { name: /Fix parser/ }),
  );
  await waitFor(() =>
    expect(writes.at(-1)).toEqual({
      path: "/api/v1/work-items/w2",
      body: { revision: 2, repositoryIds: ["repo-1"] },
    }),
  );
});

it("keeps an archived repository's work links removable but takes no new ones", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const path = String(input);
    if (path.endsWith("/repositories/repo-1"))
      return json({ ...repo, archived: true });
    if (path.includes("/work-items?repositoryId="))
      return json({ items: [shipApi], total: 1 });
    return json({ items: [], total: 0 });
  });
  show(<Repositories selected={repo.id} />);
  await linkedWork();
  expect(
    await screen.findByRole("button", { name: "Unlink Ship API" }),
  ).toBeEnabled();
  expect(screen.queryByRole("button", { name: "Link work item" })).toBeNull();
});

it("shows the people tied to a repository, ties another, and keeps an archived one's ties without new ones", async () => {
  const maintainer = {
    id: "tie-1",
    personId: "person-1",
    name: "Dana Kim",
    personTitle: "Site Reliability Engineer",
    personTeam: "Platform",
    relationship: "Maintainer",
    archived: false,
    createdAt: "2026-11-01T10:00:00Z",
  };
  let archived = false;
  const writes: { path: string; body: unknown }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const path = String(input);
    if ((init?.method ?? "GET") !== "GET") {
      writes.push({ path, body: JSON.parse(String(init?.body)) });
      return json({ ...maintainer, id: "tie-2" });
    }
    if (path.endsWith("/repositories/repo-1"))
      return json({ ...repo, archived, people: [maintainer] });
    if (path.includes("/people?"))
      return json({
        items: [
          {
            id: "person-1",
            name: "Dana Kim",
            title: "",
            team: "",
            revision: 1,
          },
          {
            id: "person-2",
            name: "Eli Park",
            title: "Engineer",
            team: "",
            revision: 1,
          },
        ],
        total: 2,
      });
    return json({ items: [], total: 0 });
  });
  const { unmount } = show(<Repositories selected={repo.id} />);
  // People is a fold that carries its count; it stays open in this browser once opened.
  const people = await screen.findByRole("button", { name: "People 1" });
  expect(screen.queryByRole("link", { name: "Dana Kim" })).toBeNull();
  await userEvent.click(people);
  expect(screen.getByRole("link", { name: "Dana Kim" })).toHaveAttribute(
    "href",
    "#people/person-1",
  );
  expect(
    screen.getByText("Site Reliability Engineer · Platform"),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("textbox", { name: "Role for Dana Kim" }),
  ).toHaveValue("Maintainer");
  await userEvent.selectOptions(
    await screen.findByRole("combobox", { name: "Choose person" }),
    "person-2",
  );
  await userEvent.click(screen.getByRole("button", { name: "Tie person" }));
  await waitFor(() =>
    expect(writes).toEqual([
      {
        path: "/api/v1/person-links",
        body: {
          personId: "person-2",
          targetType: "repository",
          targetId: repo.id,
          relationship: "",
        },
      },
    ]),
  );
  unmount();

  archived = true;
  show(<Repositories selected={repo.id} />);
  expect(
    await screen.findByRole("button", { name: "Unlink Dana Kim" }),
  ).toBeEnabled();
  expect(screen.queryByRole("button", { name: "Tie person" })).toBeNull();
});

it("shows immutable update context names and paths instead of the repository's current name", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    if (String(input).includes("/coordination-updates?"))
      return json({
        items: [
          {
            id: "old-update",
            runId: run.id,
            participationId: report.id,
            authorLabel: "Reviewer",
            kind: "handoff",
            text: "Original checkout",
            itemId: null,
            contexts: [
              {
                repositoryId: repo.id,
                repositoryName: "Original repository name",
                branch: "old-branch",
                worktreePath: "C:/original",
              },
            ],
            createdAt: "2026-11-01T10:00:00Z",
          },
        ],
        total: 1,
      });
    if (String(input).includes("/repositories/")) return json(repo);
    return json({ items: [], total: 0 });
  });
  show(<Coordination repositoryId={repo.id} />);
  await userEvent.click(
    await screen.findByText("Reported context when posted"),
  );
  expect(
    screen.getByRole("link", { name: "Original repository name" }),
  ).toBeVisible();
  expect(screen.getByText("C:/original")).toBeVisible();
  expect(screen.getByText("old-branch")).toBeVisible();
});

it("lists repositories as an index: grouped by where their remote lives, foundations first, each with a line on what it is", async () => {
  const summary = {
    maxActiveLeases: 2,
    activeCount: 1,
    queuedCount: 0,
    dirtyCount: 0,
    rescuedCount: 0,
    baseReadonly: false,
    configured: true,
    revision: 1,
  };
  const entry = (id: string, name: string, url: string, more = {}) => ({
    ...repo,
    id,
    name,
    url,
    remoteIdentity: url
      .replace(/^https:\/\//, "")
      .replace(/\.git$/, "")
      .toLowerCase(),
    slotSummary: summary,
    activeWriters: 0,
    doingCount: 0,
    ...more,
  });
  const azure = "https://dev.azure.com/acme/AdaptiveAllocation/_git/";
  vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    json({
      items: [
        entry("r1", "helper", "https://github.com/Koala/helper.git", {
          description: "",
          registeredBy: { kind: "agent", label: "Builder", agentId: "a1" },
          reviewed: false,
        }),
        entry("r2", "ui", azure + "ui", {
          tier: 4,
          slotSummary: { ...summary, maxActiveLeases: 0, activeCount: 0 },
        }),
        entry("r3", "contracts", azure + "contracts", {
          tier: 1,
          activeWriters: 3,
          doingCount: 6,
          slotSummary: { ...summary, queuedCount: 1, dirtyCount: 2 },
          description:
            "Shared **contracts** for the family.\n\nSecond paragraph.",
        }),
        entry("r4", "scratch", azure + "scratch"),
        { ...entry("r5", "notes", ""), remoteIdentity: "" },
      ],
      total: 5,
    }),
  );
  show(<Repositories />);
  const groups = (await screen.findAllByRole("heading", { level: 2 })).map(
    (heading) => heading.closest("section")!,
  );
  expect(
    groups.map((group) => within(group).getByRole("heading").textContent),
  ).toEqual([
    "dev.azure.com/acme/AdaptiveAllocation 3",
    "github.com/Koala 1",
    "No remote 1",
  ]);
  // By tier, then the untiered ones.
  expect(
    within(groups[0])
      .getAllByRole("article")
      .map((row) => within(row).getAllByRole("link")[0].textContent),
  ).toEqual(["contracts", "ui", "scratch"]);
  const contracts = within(groups[0]).getAllByRole("article")[0];
  expect(within(contracts).getByText("Tier 1")).toBeVisible();
  // What is happening there now, each count a link to the tab that lists it.
  expect(contracts).toHaveTextContent(
    "3 agents · 6 doing · 1 waiting · 2 dirty",
  );
  const tab = (name: string) =>
    within(contracts).getByRole("link", { name }).getAttribute("href");
  expect([
    tab("3 agents"),
    tab("6 doing"),
    tab("1 waiting"),
    tab("2 dirty"),
  ]).toEqual([
    "#repositories/r3/agents",
    "#repositories/r3/work",
    "#repositories/r3/agents",
    "#repositories/r3/agents",
  ]);
  // A quiet repository says nothing: no slot count, whether or not it has a slot policy.
  const [, ui, scratch] = within(groups[0]).getAllByRole("article");
  expect(within(scratch).getAllByRole("link")).toHaveLength(1);
  expect(screen.queryByText(/Slots/)).toBeNull();
  // One that allows no checkouts says so, and links to where that is set.
  expect(within(ui).getByRole("link", { name: "frozen" })).toHaveAttribute(
    "href",
    "#repositories/r2/settings",
  );
  // The description reads as plain text, on one line.
  expect(
    within(contracts).getByText(
      "Shared contracts for the family. Second paragraph.",
    ),
  ).toBeVisible();
  // One an agent registered is marked, and waits in the strip at the top; one with nothing
  // written says so.
  const helper = within(groups[1]).getByRole("article");
  expect(within(helper).getByText("Unreviewed")).toBeVisible();
  expect(screen.getByRole("button", { name: "Confirm helper" })).toBeEnabled();
  expect(within(helper).getByText("No description yet.")).toBeVisible();
  // Running a repository is on its own page: the index sets nothing.
  expect(screen.queryByRole("spinbutton")).toBeNull();
});

it("manages a repository's slots: policy, base lock, force release and rescue", async () => {
  const slotSummary = {
    maxActiveLeases: 2,
    activeCount: 2,
    queuedCount: 1,
    dirtyCount: 1,
    rescuedCount: 0,
    baseReadonly: true,
    configured: true,
    revision: 1,
  };
  const slotsPayload = {
    repositoryId: repo.id,
    repositoryName: repo.name,
    policy: {
      repositoryId: repo.id,
      maxActiveLeases: 2,
      defaultTtlSeconds: 1800,
      baseCheckoutPath: "C:\\Projects\\service",
      slotRootPath: "",
      defaultBranch: "main",
      baseReadonly: false,
      autoRescueDirty: true,
      revision: 1,
      updatedAt: "2026-11-24T00:00:00Z",
      configured: true,
    },
    activeCount: 1,
    queuedCount: 1,
    dirtyCount: 1,
    availableSlots: 0,
    slots: [
      {
        slotIndex: 1,
        expectedWorktreePath: "C:\\Projects\\.worklog-slots\\service\\slot-1",
        state: "active" as const,
        lease: {
          id: "lease-1",
          repositoryId: repo.id,
          repositoryName: repo.name,
          agentId: "agent-1",
          credentialId: "cred-1",
          runId: null,
          provider: "claude",
          chatId: "chat-1",
          holderLabel: "Claude Worker",
          slotIndex: 1,
          worktreePath: "C:\\Projects\\.worklog-slots\\service\\slot-1",
          branch: "claude/fix",
          mode: "shared" as const,
          state: "active" as const,
          priority: "normal" as const,
          queueSeq: 1,
          queuePosition: null,
          reason: "Fix bug",
          requestedAt: "2026-11-24T00:00:00Z",
          offeredAt: "2026-11-24T00:00:00Z",
          acquiredAt: "2026-11-24T00:00:00Z",
          lastHeartbeatAt: "2026-11-24T00:00:00Z",
          expiresAt: "2099-11-24T01:00:00Z",
          releasedAt: null,
          releaseReason: null,
          rescueRef: "",
          revision: 3,
          fetchWarning: "",
        },
      },
      {
        slotIndex: 2,
        expectedWorktreePath: "C:\\Projects\\.worklog-slots\\service\\slot-2",
        state: "expired_dirty" as const,
        lease: {
          id: "lease-2",
          repositoryId: repo.id,
          repositoryName: repo.name,
          agentId: "agent-2",
          credentialId: "cred-2",
          runId: null,
          provider: "codex",
          chatId: "chat-2",
          holderLabel: "Codex Worker",
          slotIndex: 2,
          worktreePath: "C:\\Projects\\.worklog-slots\\service\\slot-2",
          branch: "codex/wip",
          mode: "shared" as const,
          state: "expired_dirty" as const,
          priority: "normal" as const,
          queueSeq: 2,
          queuePosition: null,
          reason: "",
          requestedAt: "2026-11-24T00:00:00Z",
          offeredAt: "2026-11-24T00:00:00Z",
          acquiredAt: "2026-11-24T00:00:00Z",
          lastHeartbeatAt: "2026-11-24T00:00:00Z",
          expiresAt: "2020-01-01T00:00:00Z",
          releasedAt: null,
          releaseReason: "ttl_expired",
          rescueRef: "",
          revision: 4,
          fetchWarning: "",
        },
      },
    ],
    activeLeases: [],
    queuedLeases: [
      {
        id: "lease-3",
        repositoryId: repo.id,
        repositoryName: repo.name,
        agentId: "agent-3",
        credentialId: "cred-3",
        runId: null,
        provider: "antigravity",
        chatId: "chat-3",
        holderLabel: "Antigravity Waiter",
        slotIndex: null,
        worktreePath: "",
        branch: "ag/next",
        mode: "shared" as const,
        state: "queued" as const,
        priority: "normal" as const,
        queueSeq: 3,
        queuePosition: 1,
        reason: "",
        requestedAt: "2026-11-24T00:05:00Z",
        offeredAt: null,
        acquiredAt: null,
        lastHeartbeatAt: "2026-11-24T00:05:00Z",
        expiresAt: null,
        releasedAt: null,
        releaseReason: null,
        rescueRef: "",
        revision: 1,
        fetchWarning: "",
      },
    ],
    recentLeases: [],
  };
  const writes: { path: string; method: string; body: unknown }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    if (method !== "GET") {
      writes.push({ path, method, body: JSON.parse(String(init?.body)) });
      return json({});
    }
    if (path.includes("/repositories?"))
      return json({ items: [{ ...repo, slotSummary }], total: 1 });
    if (path.endsWith("/repositories/repo-1"))
      return json({ ...repo, slotSummary, people: [] });
    if (path.endsWith("/repositories/repo-1/slots")) return json(slotsPayload);
    return json({ items: [], total: 0 });
  });

  show(<Repositories selected={repo.id} />);
  await openTab("Agents");
  const section = await screen.findByRole("region", {
    name: "Checkout slots",
  });
  expect(await within(section).findByText("Claude Worker")).toBeVisible();
  expect(within(section).getByText("Codex Worker")).toBeVisible();
  expect(within(section).getByText("Antigravity Waiter")).toBeVisible();
  // Taking a slot from an agent asks first, and the answer that keeps the lease has the focus.
  await userEvent.click(
    within(section).getByRole("button", { name: "Force release" }),
  );
  expect(section).toHaveTextContent(
    "Take slot 1 from Claude Worker? Its lease ends now.",
  );
  const keep = within(section).getByRole("button", { name: "Keep lease" });
  expect(keep).toHaveFocus();
  await userEvent.click(keep);
  expect(
    within(section).queryByRole("button", { name: "Confirm force release" }),
  ).toBeNull();
  expect(writes).toHaveLength(0);
  await userEvent.click(
    within(section).getByRole("button", { name: "Force release" }),
  );
  await userEvent.click(
    within(section).getByRole("button", { name: "Confirm force release" }),
  );
  await userEvent.click(
    within(section).getByRole("button", { name: "Rescue & release" }),
  );
  await waitFor(() => expect(writes).toHaveLength(2));
  expect(writes[0]).toEqual({
    path: "/api/v1/leases/lease-1/release",
    method: "POST",
    body: {
      revision: 3,
      force: true,
      reason: "Force-released from Worklog UI",
    },
  });
  expect(writes[1]).toEqual({
    path: "/api/v1/leases/lease-2/rescue",
    method: "POST",
    body: {
      revision: 4,
      reason: "Rescued from Worklog UI",
    },
  });
  // So does taking a waiter out of the queue.
  await userEvent.click(
    within(section).getByRole("button", { name: "Cancel" }),
  );
  expect(section).toHaveTextContent(
    "Take Antigravity Waiter out of the wait queue?",
  );
  expect(writes).toHaveLength(2);
  await userEvent.click(
    within(section).getByRole("button", { name: "Confirm cancel" }),
  );
  await waitFor(() => expect(writes).toHaveLength(3));
  expect(writes[2]).toEqual({
    path: "/api/v1/leases/lease-3/release",
    method: "POST",
    body: { revision: 1, force: true, reason: "Cancelled from Worklog UI" },
  });
  // The policy the slots follow, and the base checkout's lock, are settings.
  await openTab("Settings");
  const settings = await screen.findByRole("region", {
    name: "Repository settings",
  });
  // The form's bounds are the server's, so the browser refuses what the server would.
  const max = await within(settings).findByRole("spinbutton", {
    name: "Max active slots",
  });
  expect(max).toHaveAttribute("max", "32");
  expect(max).toBeRequired();
  const ttl = within(settings).getByRole("spinbutton", {
    name: "Lease length (minutes)",
  });
  expect(ttl).toHaveAttribute("min", "5");
  expect(ttl).toHaveAttribute("max", "240");
  expect(ttl).toBeRequired();
  await userEvent.click(
    within(settings).getByRole("button", { name: "Lock base read-only" }),
  );
  await waitFor(() => expect(writes).toHaveLength(4));
  expect(writes[3]).toEqual({
    path: "/api/v1/repositories/repo-1/base-lock",
    method: "POST",
    body: { locked: true },
  });
  // A path's example reads as a path, and what an empty slot root means is said under it.
  expect(
    within(settings).getByRole("textbox", { name: "Base checkout path" }),
  ).toHaveAttribute("placeholder", "C:\\Projects\\my-repo");
  expect(
    within(settings).getByRole("textbox", { name: "Slot root path" }),
  ).toHaveAccessibleDescription(
    "Left empty, slots go in .worklog-slots beside the base checkout.",
  );
});

it("says when Find matches nothing, instead of that nothing is registered", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const q = new URL(String(input), "http://x").searchParams.get("q");
    return q
      ? json({ items: [], total: 0 })
      : json({ items: [repo], total: 1 });
  });
  show(<Repositories />);
  await screen.findByRole("link", { name: "Service" });
  await userEvent.type(
    screen.getByRole("textbox", { name: "Find repositories" }),
    "carburettor",
  );
  expect(
    await screen.findByText(/No repositories match “carburettor”/),
  ).toBeVisible();
  expect(screen.queryByText(/No repositories registered/)).toBeNull();
  await userEvent.click(screen.getByRole("checkbox", { name: "Show archive" }));
  expect(
    await screen.findByText(/No archived repositories match “carburettor”/),
  ).toBeVisible();
});

it("lists the queue under its work classes and moves a step only within its own", async () => {
  const step = (id: string, title: string, workClass: string) => ({
    id,
    title,
    workClass,
    roadmapId: "r1",
    roadmapTitle: "Decomposition",
    status: "open",
    revision: 1,
    queuePosition: null,
    multiRepo: false,
    blockerSummary: null,
  });
  const writes: { path: string; body: unknown }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const path = String(input);
    if (init?.method === "POST") {
      writes.push({ path, body: JSON.parse(String(init.body)) });
      return json({});
    }
    if (path.endsWith("/repositories/repo-1"))
      return json({ ...repo, people: [], sections: [] });
    if (path.endsWith("/repositories/repo-1/queue"))
      return json({
        doing: [],
        queued: [
          step("s1", "Fix the flaky build", "stabilization"),
          step("s2", "Pin the runner image", "stabilization"),
          step("s4", "Quarantine the slow test", "stabilization"),
          step("s3", "Split the facade", "critical_path"),
        ],
        blocked: [],
        wipCap: null,
        activeWriters: 0,
        effectiveWipCap: null,
        overWipCap: false,
        doingCount: 0,
        parkedCount: 0,
      });
    return json({ items: [], total: 0 });
  });
  show(<Repositories selected={repo.id} view="work" />);
  const queue = await screen.findByRole("region", { name: "Queue" });
  const button = (name: string) => within(queue).getByRole("button", { name });
  await within(queue).findByRole("heading", { name: "Stabilization 3" });
  expect(
    within(queue).getByRole("heading", { name: "Critical path 1" }),
  ).toBeVisible();
  // The server runs the queue by class first, so an arrow that would cross into another class
  // is off: pressed, it used to save an order the page then showed unchanged.
  expect(button("Move Fix the flaky build up")).toBeDisabled();
  expect(button("Move Quarantine the slow test down")).toBeDisabled();
  expect(button("Move Split the facade up")).toBeDisabled();
  expect(button("Move Split the facade down")).toBeDisabled();
  // The head of a class is already at its top.
  expect(button("Move Fix the flaky build to the top")).toBeDisabled();
  expect(button("Move Split the facade to the top")).toBeDisabled();
  await userEvent.click(button("Move Fix the flaky build down"));
  await waitFor(() =>
    expect(writes).toEqual([
      {
        path: "/api/v1/repositories/repo-1/queue/reorder",
        body: { stepIds: ["s2", "s1", "s4", "s3"] },
      },
    ]),
  );
  // A step goes to the head of its own class in one write, however far down it was.
  await userEvent.click(button("Move Quarantine the slow test to the top"));
  await waitFor(() =>
    expect(writes[1]).toEqual({
      path: "/api/v1/repositories/repo-1/queue/reorder",
      body: { stepIds: ["s4", "s1", "s2", "s3"] },
    }),
  );
});

it("opens a repository on its article: summary, sections and facts, with the rest a tab away", async () => {
  const paths: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const path = String(input);
    paths.push(path);
    if (path.endsWith("/repositories/repo-1"))
      return json({
        ...repo,
        tier: 2,
        upstreamIds: ["repo-7"],
        downstreamIds: [],
        registeredBy: { kind: "agent", label: "Builder", agentId: "agent-1" },
        people: [],
        sections: [
          {
            section: "guardrails",
            body: "No business logic in the **facade**.",
            verifiedAt: "2026-12-01T15:00:00+00:00",
          },
        ],
      });
    if (path.endsWith("/repositories/repo-7"))
      return json({ ...repo, id: "repo-7", name: "Contracts" });
    if (path === "/api/v1/diagrams?target=repositories%2Frepo-1")
      return json([
        {
          id: "d1",
          title: "Service map",
          document: {
            refs: ["repositories/repo-1"],
            components: [
              { id: "c1", title: "API", refs: ["repositories/repo-1"] },
              { id: "c2", title: "Queue", refs: [] },
            ],
          },
        },
        { id: "d2", title: "Elsewhere", document: { refs: [] } },
      ]);
    if (path.endsWith("/repositories/repo-1/slots"))
      return json({
        policy: {
          configured: true,
          defaultBranch: "main",
          baseCheckoutPath: "C:/src/service",
        },
        slots: [],
        activeLeases: [],
        queuedLeases: [],
        recentLeases: [],
      });
    if (path.endsWith("/repositories/repo-1/queue"))
      return json({
        doing: [
          {
            id: "s1",
            title: "Split the facade",
            roadmapId: "r1",
            roadmapTitle: "Decomposition",
          },
        ],
        queued: [
          {
            id: "s2",
            title: "Move the routes",
            roadmapId: "r1",
            roadmapTitle: "Decomposition",
          },
          {
            id: "s3",
            title: "Scan the lock file",
            roadmapId: "r2",
            roadmapTitle: "Scanner",
          },
        ],
        blocked: [],
        wipCap: null,
        activeWriters: 1,
        effectiveWipCap: null,
        overWipCap: false,
        doingCount: 1,
        parkedCount: 0,
      });
    return json({ items: [], total: 0 });
  });
  show(<Repositories selected={repo.id} />);
  expect(await screen.findByRole("tab", { name: "Article" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(screen.getByText("Shared API")).toBeVisible();
  // A written section is read, with the day it was last checked; the others say what they are for.
  const guardrails = screen
    .getByRole("heading", { name: "Guardrails", level: 2 })
    .closest("section")!;
  expect(within(guardrails).getByText("facade")).toBeVisible();
  expect(within(guardrails).getByText(/^Checked .*2026/)).toBeVisible();
  // While it is read, its field says so, which puts "Edit" on the heading's line with
  // "Still true".
  expect(guardrails.querySelector(".draft")).toHaveClass("is-reading");
  await userEvent.click(
    within(guardrails).getByRole("button", { name: "Edit Guardrails" }),
  );
  expect(guardrails.querySelector(".draft")).not.toHaveClass("is-reading");
  await userEvent.click(
    within(guardrails).getByRole("button", {
      name: "Done editing Guardrails",
    }),
  );
  for (const name of [
    "What lives here",
    "Upstream dependencies",
    "Downstream dependencies",
    "Build and ship",
    "Gotchas",
  ])
    expect(
      within(
        screen.getByRole("heading", { name, level: 2 }).closest("section")!,
      ).getByText(/Not written yet/),
    ).toBeVisible();
  const facts = within(
    screen.getByRole("complementary", { name: "Repository facts" }),
  );
  expect(
    facts.getByRole("link", { name: "https://github.com/a/service" }),
  ).toBeVisible();
  expect(facts.getByText("2")).toBeVisible();
  expect(facts.getByRole("link", { name: "Open on GitHub" })).toHaveAttribute(
    "href",
    "https://github.com/a/service/pulls",
  );
  expect(await facts.findByRole("link", { name: "Contracts" })).toHaveAttribute(
    "href",
    "#repositories/repo-7",
  );
  expect(await facts.findByText("main")).toBeVisible();
  expect(facts.getByText("C:/src/service")).toBeVisible();
  expect(facts.getByRole("link", { name: "Builder" })).toHaveAttribute(
    "href",
    "#agents/agent-1",
  );
  // Each fold says how many it holds while it is closed: here a diagram and one of its cards.
  expect(
    await screen.findByRole("button", { name: "Diagrams 2" }),
  ).toHaveAttribute("aria-expanded", "false");
  expect(screen.getByRole("button", { name: "Files 0" })).toBeVisible();
  expect(screen.getByRole("button", { name: "People 0" })).toBeVisible();
  // Nothing of the other tabs is drawn or read until one opens.
  expect(screen.queryByRole("heading", { name: /^Roadmaps/ })).toBeNull();
  expect(screen.queryByRole("heading", { name: "Queue" })).toBeNull();
  expect(paths.some((path) => path.includes("/participations"))).toBe(false);
  expect(paths.some((path) => path.includes("/dispatch-queue"))).toBe(false);
  // The roadmaps with open steps here head the work, most steps first.
  await openTab("Work");
  const roadmaps = within(
    (await screen.findByRole("heading", { name: "Roadmaps 2" })).closest(
      "section",
    )!,
  ).getAllByRole("listitem");
  expect(roadmaps.map((row) => row.textContent)).toEqual([
    "Decomposition 2 open steps",
    "Scanner 1 open step",
  ]);
  await openTab("Agents");
  await waitFor(() =>
    expect(paths.some((path) => path.includes("/participations"))).toBe(true),
  );
});

it("writes a section, and confirms one that is still true, on the repository's revision", async () => {
  const writes: unknown[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const path = String(input);
    if (init?.method === "PATCH") {
      writes.push(JSON.parse(String(init.body)));
      return json({ ...repo, revision: repo.revision + writes.length });
    }
    if (path.endsWith("/repositories/repo-1"))
      return json({
        ...repo,
        people: [],
        sections: [
          {
            section: "delivery",
            body: "CI builds; main deploys.",
            verifiedAt: "2026-12-01T15:00:00+00:00",
          },
        ],
      });
    return json({ items: [], total: 0 });
  });
  show(<Repositories selected={repo.id} />);
  await userEvent.click(
    await screen.findByRole("button", { name: "Build and ship is still true" }),
  );
  await waitFor(() =>
    expect(writes).toEqual([
      { revision: 1, sections: { delivery: "CI builds; main deploys." } },
    ]),
  );
  // The day beside it can stay the same, so the section says the confirmation went through.
  expect(await screen.findByText(/Confirmed just now/)).toHaveAttribute(
    "role",
    "status",
  );
  // An unwritten section opens its editor only when asked.
  expect(screen.queryByRole("textbox", { name: "Gotchas" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Write Gotchas" }));
  const field = screen.getByRole("textbox", { name: "Gotchas" });
  // The caret is in the field it opened, ready to type.
  expect(field).toHaveFocus();
  await userEvent.keyboard("Tests need a free port.");
  await userEvent.click(
    within(field.closest("section")!).getByRole("button", { name: "Save now" }),
  );
  await waitFor(() => expect(writes).toHaveLength(2));
  expect(writes[1]).toMatchObject({
    sections: { gotchas: "Tests need a free port." },
  });
  // Upstream and downstream dependency sections save independently on the repository's revision.
  await userEvent.click(
    screen.getByRole("button", { name: "Write Upstream dependencies" }),
  );
  const upstream = screen.getByRole("textbox", {
    name: "Upstream dependencies",
  });
  expect(upstream).toHaveFocus();
  await userEvent.keyboard("Reads tenant config from Identity API.");
  await userEvent.click(
    within(upstream.closest("section")!).getByRole("button", {
      name: "Save now",
    }),
  );
  await waitFor(() => expect(writes).toHaveLength(3));
  expect(writes[2]).toMatchObject({
    sections: { upstream: "Reads tenant config from Identity API." },
  });
  await userEvent.click(
    screen.getByRole("button", { name: "Write Downstream dependencies" }),
  );
  const downstream = screen.getByRole("textbox", {
    name: "Downstream dependencies",
  });
  expect(downstream).toHaveFocus();
  await userEvent.keyboard("Publishes events consumed by Billing.");
  await userEvent.click(
    within(downstream.closest("section")!).getByRole("button", {
      name: "Save now",
    }),
  );
  await waitFor(() => expect(writes).toHaveLength(4));
  expect(writes[3]).toMatchObject({
    sections: { downstream: "Publishes events consumed by Billing." },
  });
});

it("opens the tab its address names, and names the tab pressed in the address", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
    String(input).endsWith("/repositories/repo-1")
      ? json({ ...repo, people: [], sections: [] })
      : json({ items: [], total: 0 }),
  );
  show(<Repositories selected={repo.id} view="settings" />);
  expect(await screen.findByRole("tab", { name: "Settings" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  // Nothing is typed yet, so there is nothing to save.
  expect(
    await screen.findByRole("button", { name: "Save settings" }),
  ).toBeDisabled();
  await openTab("Agents");
  expect(location.hash).toBe("#repositories/repo-1/agents");
  await openTab("Work");
  expect(location.hash).toBe("#repositories/repo-1/work");
  await openTab("Article");
  expect(location.hash).toBe("#repositories/repo-1");
});

it.each(["operations", "activity"])(
  "sends the old %s address to the Agents tab",
  async (old) => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
      String(input).endsWith("/repositories/repo-1")
        ? json({ ...repo, people: [], sections: [] })
        : json({ items: [], total: 0 }),
    );
    location.hash = "repositories/repo-1/" + old;
    show(<Repositories selected={repo.id} view={old} />);
    expect(await screen.findByRole("tab", { name: "Agents" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await waitFor(() =>
      expect(location.hash).toBe("#repositories/repo-1/agents"),
    );
  },
);

it("counts what is happening under the title, each count a link to the tab that lists it", async () => {
  const slotSummary = {
    maxActiveLeases: 2,
    activeCount: 2,
    queuedCount: 1,
    dirtyCount: 0,
    rescuedCount: 0,
    baseReadonly: false,
    configured: true,
    revision: 1,
  };
  let configured = true;
  const step = (id: string) => ({
    id,
    title: "Step " + id,
    roadmapId: "r1",
    roadmapTitle: "Decomposition",
    workClass: "standard",
    blockerSummary: null,
  });
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const path = String(input);
    if (path.endsWith("/repositories/repo-1"))
      return json({
        ...repo,
        people: [],
        sections: [],
        slotSummary: configured
          ? slotSummary
          : { ...slotSummary, activeCount: 0, queuedCount: 0, configured },
      });
    if (path.endsWith("/repositories/repo-1/queue"))
      return json({
        doing: [step("s1")],
        queued: [step("s2"), step("s3")],
        blocked: configured ? [step("s4")] : [],
        wipCap: null,
        activeWriters: 3,
        effectiveWipCap: configured ? 2 : null,
        overWipCap: configured,
        doingCount: 1,
        parkedCount: 0,
      });
    if (path.includes("/work-items?repositoryId="))
      return json({ items: [shipApi], total: 1 });
    return json({ items: [], total: 0 });
  });
  const page = show(<Repositories selected={repo.id} />);
  const strip = await screen.findByRole("navigation", {
    name: "Repository status",
  });
  const link = (name: string) => within(strip).findByRole("link", { name });
  expect(await link("Slots 2/2 · 1 waiting")).toHaveAttribute(
    "href",
    "#repositories/repo-1/agents",
  );
  // The cap counts the agents writing here, so that is what it stands beside.
  expect(await link("3 agents here · cap 2")).toHaveClass("is-warning");
  expect(await link("1 doing")).toHaveAttribute(
    "href",
    "#repositories/repo-1/work",
  );
  expect(await link("2 queued")).toBeVisible();
  expect(await link("1 blocked")).toHaveClass("is-warning");
  expect(await link("1 work item")).toBeVisible();
  page.unmount();

  // A repository with no slot policy and no slot in use says nothing about slots.
  configured = false;
  setDataContext("repo-test-" + crypto.randomUUID());
  show(<Repositories selected={repo.id} />);
  const bare = await screen.findByRole("navigation", {
    name: "Repository status",
  });
  expect(
    await within(bare).findByRole("link", { name: "3 agents here" }),
  ).not.toHaveClass("is-warning");
  expect(within(bare).getByRole("link", { name: "0 blocked" })).toHaveClass(
    "is-zero",
  );
  expect(within(bare).queryByRole("link", { name: /^Slots/ })).toBeNull();
});

it("lists each agent's report on the Agents tab as a row, marks a blocker, and ends a run only after confirmation", async () => {
  const writes: { path: string; body: unknown }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const path = String(input);
    if (init?.method === "POST") {
      writes.push({ path, body: JSON.parse(String(init.body)) });
      return json({ ...run, endedAt: "2026-11-01T12:00:00Z" });
    }
    if (path.endsWith("/repositories/repo-1"))
      return json({ ...repo, people: [], sections: [] });
    if (path.includes("/participations?"))
      return json({
        items: [
          { ...report, itemId: "w1" },
          {
            ...report,
            id: "p-2",
            stale: false,
            run: { ...run, id: "run-2", displayName: "API builder" },
          },
        ],
        total: 2,
      });
    if (path.includes("/coordination-updates?"))
      return json({
        items: [
          {
            id: "u",
            participationId: "p-1",
            runId: run.id,
            authorLabel: "API reviewer",
            kind: "blocker",
            text: "Awaiting schema review",
            itemId: null,
            contexts: [{ repositoryId: repo.id, branch: "codex/api" }],
            createdAt: "2026-11-01T10:00:00Z",
          },
          {
            id: "u2",
            participationId: "p-2",
            runId: "run-2",
            authorLabel: "API builder",
            kind: "update",
            text: "Routes are moved",
            itemId: null,
            contexts: [{ repositoryId: repo.id, branch: "" }],
            createdAt: "2026-11-01T11:00:00Z",
          },
        ],
        total: 2,
      });
    return json({ items: [], total: 0 });
  });
  show(<Repositories selected={repo.id} view="agents" />);
  const reports = await screen.findByRole("region", { name: "Agent reports" });
  const rows = await within(reports).findAllByRole("article");
  expect(rows).toHaveLength(2);
  // Who, how fresh, and on which branch, on one line; the page's own repository is not repeated.
  expect(within(rows[0]).getByText("API reviewer")).toBeVisible();
  expect(within(rows[0]).getByText("Stale report")).toBeVisible();
  expect(within(rows[0]).getByText("codex/api")).toBeVisible();
  expect(within(rows[0]).getByText("Reviewing transactions")).toBeVisible();
  expect(
    within(rows[0]).getByRole("link", { name: "Linked work item" }),
  ).toHaveAttribute("href", "#work/w1");
  expect(within(rows[0]).queryByRole("link", { name: "Service" })).toBeNull();
  expect(within(rows[1]).getByText("Reported")).toBeVisible();
  // The time is how long ago, with the moment itself on hover.
  expect(rows[0].querySelector("time")).toHaveAttribute(
    "datetime",
    "2026-11-01T10:00:00Z",
  );
  const updates = await screen.findByRole("region", { name: "Agent updates" });
  const blocker = (
    await within(updates).findByText("Awaiting schema review")
  ).closest("article")!;
  expect(blocker).toHaveClass("is-blocker");
  expect(within(blocker).getByText("Blocker")).toBeVisible();
  expect(
    within(updates).getByText("Routes are moved").closest("article"),
  ).not.toHaveClass("is-blocker");

  await userEvent.click(
    within(rows[0]).getByRole("button", { name: "End run API reviewer" }),
  );
  expect(writes).toHaveLength(0);
  await userEvent.click(
    within(rows[0]).getByRole("button", { name: "Confirm end run" }),
  );
  await waitFor(() =>
    expect(writes).toEqual([
      { path: "/api/v1/agent-runs/run-1/end", body: { revision: 2 } },
    ]),
  );
});

it("saves a repository's settings with one button, sending only what was changed", async () => {
  const writes: { path: string; method: string; body: unknown }[] = [];
  const policy = {
    repositoryId: repo.id,
    configured: false,
    maxActiveLeases: 2,
    defaultTtlSeconds: 3600,
    defaultBranch: "main",
    baseCheckoutPath: "",
    slotRootPath: "",
    autoRescueDirty: true,
    baseReadonly: false,
    revision: 0,
  };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    if (method !== "GET") {
      writes.push({ path, method, body: JSON.parse(String(init?.body)) });
      return json({});
    }
    if (path.endsWith("/repositories/repo-1"))
      return json({ ...repo, people: [], sections: [] });
    if (path.endsWith("/repositories/repo-1/slots"))
      return json({
        policy,
        activeCount: 0,
        queuedCount: 0,
        dirtyCount: 0,
        slots: [],
        activeLeases: [],
        queuedLeases: [],
        recentLeases: [],
      });
    if (path.endsWith("/repositories/repo-1/queue"))
      return json({
        doing: [],
        queued: [],
        blocked: [],
        wipCap: null,
        activeWriters: 0,
        effectiveWipCap: null,
        overWipCap: false,
        doingCount: 0,
        parkedCount: 0,
      });
    return json({ items: [], total: 0 });
  });
  show(<Repositories selected={repo.id} view="settings" />);
  const settings = await screen.findByRole("region", {
    name: "Repository settings",
  });
  const save = within(settings).getByRole("button", { name: "Save settings" });
  // The slot fields show the defaults a repository without a policy would get.
  expect(await within(settings).findByText(/No slot policy yet/)).toBeVisible();
  expect(
    within(settings).getByRole("spinbutton", {
      name: "Lease length (minutes)",
    }),
  ).toHaveValue(60);
  // The cap counts agents, and with no policy and no cap of its own there is none.
  const cap = within(settings).getByRole("spinbutton", { name: "WIP cap" });
  expect(cap).toHaveAccessibleDescription(
    /It counts agents .* not Doing steps/,
  );
  await waitFor(() =>
    expect(cap).toHaveAccessibleDescription(/In effect now: no cap\./),
  );
  expect(save).toBeDisabled();

  const name = within(settings).getByRole("textbox", {
    name: "Repository name",
  });
  await userEvent.clear(name);
  await userEvent.type(name, "Service API");
  await userEvent.selectOptions(
    within(settings).getByRole("combobox", { name: "Dependency tier" }),
    "2",
  );
  await userEvent.click(save);
  // Only the record changed, so only the record is written: saving does not turn the slot
  // defaults into a policy, which would give the repository a WIP cap nobody set.
  await waitFor(() =>
    expect(writes).toEqual([
      {
        path: "/api/v1/repositories/repo-1",
        method: "PATCH",
        body: { revision: 1, name: "Service API", tier: 2 },
      },
    ]),
  );
  expect(await within(settings).findByText("Saved.")).toHaveAttribute(
    "role",
    "status",
  );

  // A slot field that was changed is saved with the rest of the policy, minutes as seconds.
  const ttl = within(settings).getByRole("spinbutton", {
    name: "Lease length (minutes)",
  });
  await userEvent.clear(ttl);
  await userEvent.type(ttl, "90");
  await userEvent.type(
    within(settings).getByRole("spinbutton", { name: "WIP cap" }),
    "3",
  );
  await userEvent.click(save);
  await waitFor(() => expect(writes).toHaveLength(3));
  expect(writes.slice(1)).toEqual([
    {
      path: "/api/v1/repositories/repo-1",
      method: "PATCH",
      body: { revision: 1, wipCap: 3 },
    },
    {
      path: "/api/v1/repositories/repo-1/slot-policy",
      method: "PATCH",
      body: {
        revision: 0,
        maxActiveLeases: 2,
        defaultTtlSeconds: 5400,
        baseCheckoutPath: "",
        slotRootPath: "",
        defaultBranch: "main",
        autoRescueDirty: true,
      },
    },
  ]);
});

it("keeps what was typed when a save is refused, and drops it on Discard changes", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const path = String(input);
    if ((init?.method ?? "GET") !== "GET")
      return json(
        { error: { code: "conflict", message: "Changed elsewhere." } },
        409,
      );
    if (path.endsWith("/repositories/repo-1"))
      return json({ ...repo, people: [], sections: [] });
    return json({ items: [], total: 0 });
  });
  show(<Repositories selected={repo.id} view="settings" />);
  const settings = await screen.findByRole("region", {
    name: "Repository settings",
  });
  const url = within(settings).getByRole("textbox", { name: "Remote URL" });
  await userEvent.clear(url);
  await userEvent.type(url, "https://github.com/a/api");
  await userEvent.click(
    within(settings).getByRole("button", { name: "Save settings" }),
  );
  expect(await within(settings).findByRole("alert")).toHaveTextContent(
    "Changed elsewhere.",
  );
  expect(url).toHaveValue("https://github.com/a/api");
  expect(within(settings).queryByText("Saved.")).toBeNull();
  await userEvent.click(
    within(settings).getByRole("button", { name: "Discard changes" }),
  );
  expect(url).toHaveValue("https://github.com/a/service");
  expect(
    within(settings).getByRole("button", { name: "Save settings" }),
  ).toBeDisabled();
});

it("archives from Settings, and recovers an archived repository from the notice under its title", async () => {
  let archived = false;
  const writes: { path: string; body: unknown }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const path = String(input);
    if (init?.method === "POST") {
      writes.push({ path, body: JSON.parse(String(init.body)) });
      archived = path.endsWith("/archive");
      return json({});
    }
    if (path.endsWith("/repositories/repo-1"))
      return json({
        ...repo,
        archived,
        revision: archived ? 2 : 1,
        people: [],
        sections: [],
      });
    return json({ items: [], total: 0 });
  });
  show(<Repositories selected={repo.id} view="settings" />);
  await userEvent.click(
    await screen.findByRole("button", { name: "Archive repository" }),
  );
  await waitFor(() =>
    expect(writes).toEqual([
      { path: "/api/v1/repositories/repo-1/archive", body: { revision: 1 } },
    ]),
  );
  // Archived, its settings are read only, and the way back is under the title on every tab.
  expect(
    await screen.findByText(/Archived repository\. Existing links/),
  ).toBeVisible();
  expect(
    screen.getByRole("textbox", { name: "Repository name" }),
  ).toBeDisabled();
  expect(screen.queryByRole("button", { name: "Save settings" })).toBeNull();
  await openTab("Article");
  await userEvent.click(
    screen.getAllByRole("button", { name: "Recover repository" })[0],
  );
  await waitFor(() =>
    expect(writes.at(-1)).toEqual({
      path: "/api/v1/repositories/repo-1/recover",
      body: { revision: 2 },
    }),
  );
});

it("finds where a remote lists its pull requests, only for hosts whose address says so", () => {
  const at = (url: string, remoteIdentity: string | null = null) =>
    pullRequestsUrl({ url, remoteIdentity });
  expect(at("https://github.com/a/service", "github.com/a/service")).toBe(
    "https://github.com/a/service/pulls",
  );
  // An SSH remote has the same identity as its HTTPS address.
  expect(at("git@github.com:a/service.git", "github.com/a/service")).toBe(
    "https://github.com/a/service/pulls",
  );
  expect(at("https://dev.azure.com/org/project/_git/service/")).toBe(
    "https://dev.azure.com/org/project/_git/service/pullrequests",
  );
  // An organisation is not a repository, and another host's layout is not guessed.
  expect(at("https://github.com/a", "github.com/a")).toBeNull();
  expect(at("https://dev.azure.com/org/project")).toBeNull();
  expect(
    at("https://git.example.com/a/service", "git.example.com/a/service"),
  ).toBeNull();
  expect(at("")).toBeNull();
});
