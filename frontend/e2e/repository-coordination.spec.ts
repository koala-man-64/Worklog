import { expect, test, type Page } from "@playwright/test";

/** Links a repository through the picker the group names, and waits for its chip. */
async function linkRepository(page: Page, group: string, name: string) {
  const picker = page.getByRole("group", { name: group, exact: true });
  await picker
    .getByRole("button", { name: "Link repository", exact: true })
    .click();
  await picker
    .getByRole("textbox", { name: group + " search", exact: true })
    .fill(name);
  await picker
    .getByRole("list", { name: group + " matches", exact: true })
    .getByRole("button", { name: new RegExp(name) })
    .click();
  await expect(picker.getByRole("link", { name, exact: true })).toBeVisible();
}

test("repositories connect work, named agent reports, chat badges and human run cleanup", async ({
  page,
}) => {
  const suffix = crypto.randomUUID();
  const repoName = "Coordination " + suffix;
  const workName = "Review shared API " + suffix;
  const chatId = crypto.randomUUID();
  const reviewerName = "API reviewer " + suffix;
  const builderName = "API builder " + suffix;
  const unattachedName = "Unattached run " + suffix;
  await page.goto("/");
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "Repositories", exact: true })
    .click();
  await expect(page).toHaveURL(/#repositories$/);
  await expect(
    page.getByRole("heading", { name: "Repositories", exact: true }),
  ).toBeVisible();
  // Adding is behind a button, and the keyboard lands in the form's first field.
  const addRepository = page.getByRole("button", {
    name: "Add repository",
    exact: true,
  });
  await addRepository.click();
  await expect(
    page.getByRole("textbox", { name: "Repository name", exact: true }),
  ).toBeFocused();
  await page
    .getByRole("textbox", { name: "Repository name", exact: true })
    .fill(repoName);
  await page
    .getByRole("textbox", { name: "Repository remote URL" })
    .fill(`https://github.com/example/${suffix}`);
  await page
    .getByRole("textbox", { name: "Repository remote URL" })
    .press("Enter");
  // The page names what it added, wherever its row landed in the list, and puts the form away.
  await expect(
    page.getByRole("status").filter({ hasText: "Added:" }),
  ).toHaveText("Added: " + repoName);
  await expect(
    page.getByRole("textbox", { name: "Repository name", exact: true }),
  ).toHaveCount(0);
  await expect(addRepository).toBeFocused();
  // Another address of the same remote links to its record instead of adding one.
  await addRepository.click();
  await page
    .getByRole("textbox", { name: "Repository name", exact: true })
    .fill(repoName + " over SSH");
  await page
    .getByRole("textbox", { name: "Repository remote URL" })
    .fill(`git@github.com:Example/${suffix}.git`);
  await page
    .getByRole("textbox", { name: "Repository remote URL" })
    .press("Enter");
  await expect(
    page.getByRole("status").filter({ hasText: "already registered" }),
  ).toHaveText(`That remote is already registered as ${repoName}.`);
  await expect(
    page.getByRole("status").filter({ hasText: "Added:" }),
  ).toHaveCount(0);
  await page
    .getByRole("textbox", { name: "Find repositories", exact: true })
    .fill(repoName);
  // The list row's link: the notice above links to the same record by the same name.
  const repositoryLink = page
    .getByRole("article")
    .getByRole("link", { name: repoName, exact: true });
  const repoHref = await repositoryLink.getAttribute("href");
  expect(repoHref).toBeTruthy();
  const repositoryId = repoHref!.split("/")[1];

  await page.goto("/#work");
  await page.getByRole("textbox", { name: "New work item" }).fill(workName);
  await linkRepository(page, "New work repositories", repoName);
  await page.getByRole("button", { name: "Add work", exact: true }).click();
  // The repository filter is in the Filters menu.
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Find repository filter" })
    .fill(repoName);
  await page
    .getByRole("combobox", { name: "Filter work by repository" })
    .selectOption(repositoryId);
  // The form's "Added:" line links the new item too; the list's link comes after it.
  const workLink = page
    .getByRole("link", { name: workName, exact: true })
    .last();
  const workHref = await workLink.getAttribute("href");
  const itemId = workHref!.split("/")[1];
  await workLink.click();
  // Agent chats is a fold on the work item's page.
  await page.getByRole("button", { name: "Agent chats 0", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Agent chat title", exact: true })
    .fill("Shared API chat");
  await page
    .getByRole("textbox", { name: "Agent chat ID", exact: true })
    .fill(chatId);
  await linkRepository(page, "Agent chat registered repositories", repoName);
  await page.getByRole("button", { name: "Add chat", exact: true }).click();
  await expect(
    page.getByRole("link", { name: "Messages of Shared API chat" }),
  ).toBeVisible();

  await page.goto("/#settings");
  await page
    .getByRole("textbox", { name: "Credential label" })
    .fill("Coordination browser agent");
  await page
    .getByRole("button", { name: "Create credential", exact: true })
    .click();
  const token = await page.locator(".token code").innerText();
  await page.getByRole("button", { name: "I have saved it" }).click();
  async function post(path: string, data: unknown) {
    const response = await page.request.post("/api/v1" + path, {
      headers: {
        Authorization: "Bearer " + token,
        "Idempotency-Key": crypto.randomUUID(),
      },
      data,
    });
    expect(response.ok(), `${path}: ${await response.text()}`).toBeTruthy();
    return response.json();
  }
  const run = await post("/agent-runs", {
    clientRunKey: crypto.randomUUID(),
    displayName: reviewerName,
    provider: "OpenAI",
    externalChatId: chatId,
  });
  const peer = await post("/agent-runs", {
    clientRunKey: crypto.randomUUID(),
    displayName: builderName,
  });
  await post("/agent-runs", {
    clientRunKey: crypto.randomUUID(),
    displayName: unattachedName,
  });
  const participation = await post("/participations", {
    runId: run.id,
    description: "Reviewing shared transactions",
    contexts: [
      {
        repositoryId,
        worktreePath: "C:/review/shared-api",
        branch: "codex/review",
      },
    ],
  });
  await post("/participations", {
    runId: peer.id,
    itemId,
    description: "Implementing API",
    contexts: [{ repositoryId, branch: "codex/implementation" }],
  });
  await post(`/participations/${participation.id}/updates`, {
    kind: "blocker",
    text: "Waiting for contract review",
  });

  // What agents report in a repository is on its "Agents" tab, which the address can name. The
  // address the tab had before the tabs were regrouped still opens it.
  await page.goto("/" + repoHref + "/activity");
  await expect(page).toHaveURL(new RegExp(repoHref + "/agents$"));
  await expect(
    page.getByRole("tab", { name: "Agents", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  const reports = page.getByRole("region", { name: "Agent reports" });
  await expect(reports.getByText(reviewerName, { exact: true })).toBeVisible();
  await expect(reports.getByText(builderName, { exact: true })).toBeVisible();
  await expect(
    reports
      .locator("article")
      .filter({ hasText: "Reviewing shared transactions" })
      .getByText("C:/review/shared-api", { exact: true }),
  ).toBeVisible();
  // A blocker stands out among the updates.
  await expect(
    page.getByRole("region", { name: "Agent updates" }).locator(".is-blocker"),
  ).toContainText("Waiting for contract review");
  await expect(
    page.getByText("Reviewing shared transactions", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "Activity of API reviewer" }),
  ).toHaveCount(0);
  // The work linked to the repository is on its Work tab, and counted under its title.
  await expect(
    page
      .getByRole("navigation", { name: "Repository status" })
      .getByRole("link", { name: "1 work item", exact: true }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Work", exact: true }).click();
  await expect(
    page
      .getByRole("region", { name: "Linked work" })
      .getByRole("link", { name: workName, exact: true }),
  ).toBeVisible();

  // The blocker predates the work association: its immutable feed target stays
  // repository-only, but the participation history must remain reachable.
  const attached = await page.request.patch(
    `/api/v1/participations/${participation.id}`,
    {
      headers: { Authorization: "Bearer " + token },
      data: { revision: participation.revision + 1, itemId },
    },
  );
  expect(attached.ok(), await attached.text()).toBeTruthy();

  await page.goto("/" + workHref);
  await expect(
    page.getByRole("heading", { name: builderName, exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("group", { name: "Repositories", exact: true })
      .getByRole("link", { name: repoName, exact: true }),
  ).toBeVisible();
  const reviewerCard = page.locator("article.coordination-report").filter({
    has: page.getByRole("heading", { name: reviewerName, exact: true }),
  });
  await reviewerCard
    .getByText("Participation history", { exact: true })
    .click();
  await expect(
    reviewerCard.getByText("Waiting for contract review", { exact: true }),
  ).toBeVisible();
  await reviewerCard
    .getByText("Reported context when posted", { exact: true })
    .click();
  await expect(
    reviewerCard.getByText("C:/review/shared-api", { exact: true }),
  ).toHaveCount(2);
  await page.goto("/#chats");
  const chatActivity = page.getByRole("region", {
    name: "Who is working on what",
  });
  const chatRow = chatActivity.getByRole("listitem").filter({
    has: page.getByRole("link", { name: workName, exact: true }),
  });
  await expect(chatRow.getByText(reviewerName, { exact: true })).toBeVisible();
  await expect(
    chatRow.getByRole("link", { name: repoName, exact: true }),
  ).toBeVisible();
  await chatActivity
    .getByRole("group", { name: "Show activity by" })
    .getByRole("button", { name: "Work item", exact: true })
    .click();
  const group = chatActivity.getByRole("list", {
    name: "Chats in " + workName,
    exact: true,
  });
  await expect(
    group.getByRole("link", { name: repoName, exact: true }),
  ).toBeVisible();
  await expect(group.getByText(reviewerName, { exact: true })).toBeVisible();

  // Every open run, whichever repository it reports in, is under the agents.
  await page.goto("/#agents");
  await page.getByText("Open agent runs", { exact: true }).click();
  await page
    .getByRole("button", { name: "End run " + unattachedName, exact: true })
    .click();
  await page
    .getByRole("button", { name: "Confirm end run", exact: true })
    .click();
  await expect(
    page.getByRole("button", {
      name: "End run " + unattachedName,
      exact: true,
    }),
  ).toHaveCount(0);
  await page
    .getByText("Reported activity across repositories", { exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: reviewerName, exact: true }),
  ).toBeVisible();
});

test("a person merges a moved repository's record and its old remote follows", async ({
  page,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  const suffix = crypto.randomUUID();
  const oldName = "Old home " + suffix;
  const newName = "New home " + suffix;
  await page.goto("/");
  // Bootstrap after the page has its session, so both share one CSRF token.
  await expect(
    page.getByRole("heading", { name: "Today", exact: true }),
  ).toBeVisible();
  const boot = await page.request.post("/api/v1/session/bootstrap", {
    headers: { Origin: origin, "X-Worklog-Bootstrap": "1" },
    data: {},
  });
  const { csrfToken } = await boot.json();
  async function write(path: string, data: unknown) {
    const response = await page.request.post("/api/v1" + path, {
      headers: {
        "Idempotency-Key": crypto.randomUUID(),
        Origin: origin,
        "X-CSRF-Token": csrfToken,
      },
      data,
    });
    expect(response.ok(), `${path}: ${await response.text()}`).toBeTruthy();
    return response.json();
  }
  const old = await write("/repositories", {
    name: oldName,
    url: `https://github.com/old-owner/${suffix}`,
  });
  const moved = await write("/repositories", {
    name: newName,
    url: `https://github.com/new-owner/${suffix}`,
  });
  const work = await write("/work-items", {
    title: "Work on the old home " + suffix,
    repositoryIds: [old.id],
  });

  await page.goto("/#repositories/" + old.id);
  await page.getByRole("tab", { name: "Settings", exact: true }).click();
  await page.getByText("Merge into another repository").click();
  await page
    .getByRole("textbox", { name: "Find a repository to merge into" })
    .fill(newName);
  await page
    .getByRole("combobox", { name: "Merge into" })
    .selectOption(moved.id);
  await page
    .getByRole("button", { name: `Merge into ${newName}…`, exact: true })
    .click();
  await expect(
    page.getByText(`Merge ${oldName} into ${newName}?`),
  ).toBeVisible();
  await page.getByRole("button", { name: "Confirm merge" }).click();

  // The survivor now holds the work, and the merged record names it.
  await expect(page).toHaveURL(new RegExp(`#repositories/${moved.id}$`));
  await expect(page.getByRole("heading", { name: newName })).toBeVisible();
  await page.getByRole("tab", { name: "Work", exact: true }).click();
  await expect(
    page
      .getByRole("region", { name: "Linked work" })
      .getByRole("link", { name: work.title, exact: true }),
  ).toBeVisible();
  await page.goto("/#repositories/" + old.id);
  await expect(page.getByText(/now answers for its remote/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Recover repository" }),
  ).toHaveCount(0);
  // Registering the old remote again links to the survivor.
  const again = await write("/repositories", {
    name: oldName,
    url: `git@github.com:old-owner/${suffix}.git`,
  });
  expect([again.id, again.created]).toEqual([moved.id, false]);
});

test("an agent registers the repository it reports in, and the person confirms it", async ({
  page,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  const suffix = crypto.randomUUID();
  await page.goto("/");
  // Bootstrap after the page has its session, so both share one CSRF token.
  await expect(
    page.getByRole("heading", { name: "Today", exact: true }),
  ).toBeVisible();
  const boot = await page.request.post("/api/v1/session/bootstrap", {
    headers: { Origin: origin, "X-Worklog-Bootstrap": "1" },
    data: {},
  });
  const { csrfToken } = await boot.json();
  async function write(path: string, data: unknown, token?: string) {
    const response = await page.request.post("/api/v1" + path, {
      headers: {
        "Idempotency-Key": crypto.randomUUID(),
        ...(token
          ? { Authorization: "Bearer " + token }
          : { Origin: origin, "X-CSRF-Token": csrfToken }),
      },
      data,
    });
    expect(response.ok(), `${path}: ${await response.text()}`).toBeTruthy();
    return response.json();
  }
  const label = "Registrar " + suffix;
  const { token } = await write("/credentials", { label });
  const run = await write(
    "/agent-runs",
    { clientRunKey: suffix, displayName: "Registration run" },
    token,
  );
  // Reported by address, the remote is registered on the way, named after it.
  await write(
    "/participations",
    {
      runId: run.id,
      contexts: [
        {
          repositoryUrl: `git@github.com:agents/${suffix}.git`,
          branch: "claude/register",
        },
      ],
    },
    token,
  );

  await page.goto("/#repositories");
  await page
    .getByRole("textbox", { name: "Find repositories", exact: true })
    .fill(suffix);
  const row = page.locator("article").filter({
    has: page.getByRole("link", { name: suffix, exact: true }),
  });
  await expect(row).toContainText("Unreviewed");
  // What waits for the person is at the top of the list.
  const strip = page.getByRole("region", {
    name: "Registrations to confirm",
    exact: true,
  });
  await expect(strip).toContainText(`${suffix}, registered by ${label}`);
  await strip
    .getByRole("button", { name: "Confirm " + suffix, exact: true })
    .click();
  // Nothing else matches the search, so the strip goes with it.
  await expect(strip).toHaveCount(0);
  await expect(row).not.toContainText("Unreviewed");
});

test("a person links work and repositories from either side and from Today", async ({
  page,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  const suffix = crypto.randomUUID();
  const repoName = "Linkable " + suffix;
  const title = "Linked from the repository " + suffix;
  const captured = "Captured on Today " + suffix;
  await page.goto("/");
  // Bootstrap after the page has its session, so both share one CSRF token.
  await expect(
    page.getByRole("heading", { name: "Today", exact: true }),
  ).toBeVisible();
  const boot = await page.request.post("/api/v1/session/bootstrap", {
    headers: { Origin: origin, "X-Worklog-Bootstrap": "1" },
    data: {},
  });
  const { csrfToken } = await boot.json();
  async function write(path: string, data: unknown) {
    const response = await page.request.post("/api/v1" + path, {
      headers: {
        "Idempotency-Key": crypto.randomUUID(),
        Origin: origin,
        "X-CSRF-Token": csrfToken,
      },
      data,
    });
    expect(response.ok(), `${path}: ${await response.text()}`).toBeTruthy();
    return response.json();
  }
  const repository = await write("/repositories", {
    name: repoName,
    url: `https://github.com/links/${suffix}`,
  });
  await write("/work-items", { title });

  // From the repository's page, link the work; the item shows the link.
  await page.goto("/#repositories/" + repository.id);
  // Linked work is on the repository's Work tab, counted in its heading.
  await page.getByRole("tab", { name: "Work", exact: true }).click();
  const linkedWork = page.getByRole("region", { name: "Linked work" });
  await expect(
    linkedWork.getByRole("heading", { name: "Linked work 0", exact: true }),
  ).toBeVisible();
  await expect(
    linkedWork.getByText("No work linked to this repository."),
  ).toBeVisible();
  await linkedWork
    .getByRole("button", { name: "Link work item", exact: true })
    .click();
  await linkedWork
    .getByRole("textbox", { name: "Work to link search", exact: true })
    .fill(title);
  await linkedWork
    .getByRole("list", { name: "Work to link matches", exact: true })
    .getByRole("button", { name: new RegExp(title) })
    .click();
  await linkedWork.getByRole("link", { name: title, exact: true }).click();
  const repositories = page.getByRole("group", {
    name: "Repositories",
    exact: true,
  });
  await expect(
    repositories.getByRole("link", { name: repoName, exact: true }),
  ).toBeVisible();

  // Unlinking on the item takes it off the repository's page.
  await repositories
    .getByRole("button", { name: "Unlink " + repoName, exact: true })
    .click();
  await expect(
    repositories.getByRole("link", { name: repoName, exact: true }),
  ).toHaveCount(0);
  await page.goto("/#repositories/" + repository.id + "/work");
  await expect(
    linkedWork.getByText("No work linked to this repository."),
  ).toBeVisible();

  // Today captures work with a repository, and its entry shows it.
  await page.goto("/#today");
  await page.getByRole("textbox", { name: "New work item" }).fill(captured);
  await linkRepository(page, "New work repositories", repoName);
  await page.getByRole("button", { name: "Add work", exact: true }).click();
  const entry = page
    .locator(".day-entry")
    .filter({ has: page.getByRole("link", { name: captured, exact: true }) });
  await expect(
    entry.getByRole("link", { name: repoName, exact: true }),
  ).toBeVisible();
});

test("a person keeps a document with a repository, and search opens the repository", async ({
  page,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  const suffix = crypto.randomUUID();
  const repoName = "Documented " + suffix;
  // A word of this run's own, so search finds only the file made here.
  const file = "runbook" + suffix.replaceAll("-", "") + ".md";
  const text = "# On call\n\nRestart the worker.";
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Today", exact: true }),
  ).toBeVisible();
  const boot = await page.request.post("/api/v1/session/bootstrap", {
    headers: { Origin: origin, "X-Worklog-Bootstrap": "1" },
    data: {},
  });
  const { csrfToken } = await boot.json();
  const created = await page.request.post("/api/v1/repositories", {
    headers: {
      "Idempotency-Key": crypto.randomUUID(),
      Origin: origin,
      "X-CSRF-Token": csrfToken,
    },
    data: { name: repoName, url: `https://github.com/docs-owner/${suffix}` },
  });
  expect(created.ok(), await created.text()).toBeTruthy();
  const repository = await created.json();

  await page.goto("/#repositories/" + repository.id);
  const files = page.locator("section").filter({
    has: page.getByRole("heading", { name: "Files", level: 2 }),
  });
  // Files is a fold: counted, closed until asked for, then left open in this browser.
  await files.getByRole("button", { name: "Files 0", exact: true }).click();
  await expect(
    files.getByText("No files attached to this repository."),
  ).toBeVisible();
  await files.getByLabel("Attach a file").setInputFiles({
    name: file,
    mimeType: "text/markdown",
    buffer: Buffer.from(text),
  });
  const link = files.getByRole("link", { name: file, exact: true });
  await expect(link).toBeVisible();
  await expect(
    files.getByRole("button", { name: "Files 1", exact: true }),
  ).toBeVisible();
  // Its name downloads what was attached.
  const download = await page.request.get((await link.getAttribute("href"))!);
  expect(download.ok()).toBeTruthy();
  expect(await download.text()).toBe(text);

  // Search from another page finds the file by name and opens its repository.
  await page.goto("/#today");
  await page.getByRole("searchbox", { name: "Search all work" }).fill(file);
  const result = page
    .locator(".search-result")
    .filter({ has: page.locator("small", { hasText: /^File$/ }) });
  await expect(result).toBeVisible();
  await result.getByRole("link", { name: file, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`#repositories/${repository.id}$`));
  await expect(page.getByRole("heading", { name: repoName })).toBeVisible();

  // An archived file waits under the section's recovery list.
  await files.getByRole("button", { name: "Archive", exact: true }).click();
  await expect(link).toHaveCount(0);
  await files.getByText("Archived supporting records (1)").click();
  await files.getByRole("button", { name: "Recover", exact: true }).click();
  await expect(link).toBeVisible();
});

test("a person writes and confirms upstream and downstream dependency sections on a repository's article", async ({
  page,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  const suffix = crypto.randomUUID().replaceAll("-", "");
  const repoName = "Dependencies " + suffix;
  const upstreamToken = "meridianfeed" + suffix;
  const downstreamToken = "treasuryportal" + suffix;
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Today", exact: true }),
  ).toBeVisible();
  const boot = await page.request.post("/api/v1/session/bootstrap", {
    headers: { Origin: origin, "X-Worklog-Bootstrap": "1" },
    data: {},
  });
  const { csrfToken } = await boot.json();
  const created = await page.request.post("/api/v1/repositories", {
    headers: {
      "Idempotency-Key": crypto.randomUUID(),
      Origin: origin,
      "X-CSRF-Token": csrfToken,
    },
    data: { name: repoName, url: `https://github.com/deps-owner/${suffix}` },
  });
  expect(created.ok(), await created.text()).toBeTruthy();
  const repository = await created.json();

  await page.goto("/#repositories/" + repository.id);
  const upstream = page.getByRole("region", {
    name: "Upstream dependencies",
    exact: true,
  });
  await upstream
    .getByRole("button", { name: "Write Upstream dependencies", exact: true })
    .click();
  await upstream
    .getByRole("textbox", { name: "Upstream dependencies", exact: true })
    .fill(`Reads pricing from ${upstreamToken}.`);
  await upstream
    .getByRole("button", { name: "Save now", exact: true })
    .click();
  await upstream
    .getByRole("button", { name: "Done editing Upstream dependencies", exact: true })
    .click();
  await expect(
    upstream.getByText(`Reads pricing from ${upstreamToken}.`),
  ).toBeVisible();
  await upstream
    .getByRole("button", {
      name: "Upstream dependencies is still true",
      exact: true,
    })
    .click();
  await expect(upstream.getByText(/Confirmed just now/)).toBeVisible();

  const downstream = page.getByRole("region", {
    name: "Downstream dependencies",
    exact: true,
  });
  await downstream
    .getByRole("button", { name: "Write Downstream dependencies", exact: true })
    .click();
  await downstream
    .getByRole("textbox", { name: "Downstream dependencies", exact: true })
    .fill(`Publishes settlement events to ${downstreamToken}.`);
  await downstream
    .getByRole("button", { name: "Save now", exact: true })
    .click();
  await downstream
    .getByRole("button", {
      name: "Done editing Downstream dependencies",
      exact: true,
    })
    .click();
  await expect(
    downstream.getByText(`Publishes settlement events to ${downstreamToken}.`),
  ).toBeVisible();

  // Reloading keeps both sections in place, and global search finds the repository through them.
  await page.reload();
  await expect(
    page
      .getByRole("region", { name: "Upstream dependencies", exact: true })
      .getByText(`Reads pricing from ${upstreamToken}.`),
  ).toBeVisible();
  await expect(
    page
      .getByRole("region", { name: "Downstream dependencies", exact: true })
      .getByText(`Publishes settlement events to ${downstreamToken}.`),
  ).toBeVisible();
  await page
    .getByRole("searchbox", { name: "Search all work" })
    .fill(downstreamToken);
  const hit = page
    .locator(".search-result")
    .filter({ has: page.locator("small", { hasText: /^Repository$/ }) });
  await expect(hit.getByRole("link", { name: repoName, exact: true })).toBeVisible();
});
