import { expect, test } from "@playwright/test";

test("choosing the search result for the page that was open closes search on that page", async ({
  page,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Today", exact: true }),
  ).toBeVisible();
  const boot = await page.request.post("/api/v1/session/bootstrap", {
    headers: { Origin: origin, "X-Worklog-Bootstrap": "1" },
    data: {},
  });
  expect(boot.ok()).toBeTruthy();
  const { csrfToken } = await boot.json();
  // A word of this run's own, so search finds only the item made here.
  const title = `Wombat${Date.now()} renews the vendor contract`;
  const created = await page.request.post("/api/v1/work-items", {
    headers: {
      Origin: origin,
      "X-CSRF-Token": csrfToken,
      "Idempotency-Key": crypto.randomUUID(),
    },
    data: { title },
  });
  expect(created.ok()).toBeTruthy();
  const item = await created.json();

  await page.goto(`/#work/${item.id}`);
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  const box = page.getByRole("searchbox", { name: "Search all work" });
  await box.fill(title.split(" ")[0]);
  const results = page.getByRole("heading", { name: "Search", exact: true });
  await expect(results).toBeVisible();
  // The result points at the page search started from; choosing it opens that page again.
  await page.getByRole("link", { name: title }).click();
  await expect(results).toBeHidden();
  await expect(box).toHaveValue("");
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
});

test("a step result opens that step and a comment result opens its ticket at the comment", async ({
  page,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Today", exact: true }),
  ).toBeVisible();
  const boot = await page.request.post("/api/v1/session/bootstrap", {
    headers: { Origin: origin, "X-Worklog-Bootstrap": "1" },
    data: {},
  });
  const { csrfToken } = await boot.json();
  const write = (path: string, data: unknown) =>
    page.request.post(path, {
      headers: {
        Origin: origin,
        "X-CSRF-Token": csrfToken,
        "Idempotency-Key": crypto.randomUUID(),
      },
      data,
    });
  // Words of this run's own, found only in a step's description and in a ticket comment.
  const run = Date.now();
  const stepWord = `Quokka${run}`;
  const commentWord = `Numbat${run}`;
  const roadmapTitle = `Search plan ${run}`;
  const roadmap = await write("/api/v1/roadmaps", {
    title: roadmapTitle,
    steps: [
      { title: "Leaf one" },
      { title: "Leaf two", description: `The ${stepWord} migration runs here.` },
    ],
  });
  expect(roadmap.ok()).toBeTruthy();
  const { id: roadmapId, steps } = await roadmap.json();
  const ticket = await write("/api/v1/tickets", { title: `Search ticket ${run}` });
  expect(ticket.ok()).toBeTruthy();
  const { id: ticketId } = await ticket.json();
  const comment = await write(`/api/v1/tickets/${ticketId}/comments`, {
    text: `Seen again: ${commentWord} in the nightly log.`,
  });
  expect(comment.ok()).toBeTruthy();

  const box = page.getByRole("searchbox", { name: "Search all work" });
  await box.fill(stepWord);
  const stepResult = page.locator(".search-result", { hasText: "Leaf two" });
  await expect(stepResult.locator("small")).toHaveText(`Step · in ${roadmapTitle}`);
  await expect(stepResult.locator("mark")).toHaveText(stepWord);
  await stepResult.getByRole("link", { name: "Leaf two" }).click();
  await expect(page).toHaveURL(new RegExp(`#roadmaps/${roadmapId}/${steps[1].id}$`));
  await expect(page.getByRole("heading", { name: "Leaf two" })).toBeVisible();

  await box.fill(commentWord);
  const commentResult = page.locator(".search-result", { hasText: commentWord });
  await expect(commentResult.locator("small")).toHaveText("Ticket comment");
  await commentResult.getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`#tickets/${ticketId}/`));
  const opened = page.locator(".ticket-comment.is-revealed");
  await expect(opened).toContainText(commentWord);
  await expect(opened).toBeFocused();
});

test("a search has an address: Back from a result and reload show the same results", async ({
  page,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  await page.goto("/#today");
  await expect(
    page.getByRole("heading", { name: "Today", exact: true }),
  ).toBeVisible();
  const boot = await page.request.post("/api/v1/session/bootstrap", {
    headers: { Origin: origin, "X-Worklog-Bootstrap": "1" },
    data: {},
  });
  const { csrfToken } = await boot.json();
  const write = (path: string, data: unknown) =>
    page.request.post(path, {
      headers: {
        Origin: origin,
        "X-CSRF-Token": csrfToken,
        "Idempotency-Key": crypto.randomUUID(),
      },
      data,
    });
  // A word of this run's own, in one active and one archived item.
  const word = `Bilby${Date.now()}`;
  const kept = await write("/api/v1/work-items", { title: `${word} kept item` });
  expect(kept.ok()).toBeTruthy();
  const { id: keptId } = await kept.json();
  const old = await write("/api/v1/work-items", { title: `${word} archived item` });
  const oldItem = await old.json();
  const archived = await write(`/api/v1/work-items/${oldItem.id}/archive`, {
    revision: oldItem.revision,
  });
  expect(archived.ok()).toBeTruthy();

  const box = page.getByRole("searchbox", { name: "Search all work" });
  await box.fill(word);
  const results = page.getByRole("heading", { name: "Search", exact: true });
  await expect(results).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`#search/${word}$`));
  // No sidebar page is current while results show.
  await expect(
    page.getByRole("navigation", { name: "Main navigation" }).locator("[aria-current]"),
  ).toHaveCount(0);
  await expect(page.getByText(`1 results for “${word}”`)).toBeVisible();

  await page.getByRole("link", { name: `${word} kept item` }).click();
  await expect(page).toHaveURL(new RegExp(`#work/${keptId}$`));
  await expect(box).toHaveValue("");
  await page.goBack();
  await expect(results).toBeVisible();
  await expect(box).toHaveValue(word);
  await expect(page.getByRole("link", { name: `${word} kept item` })).toBeVisible();

  // The kind of result is part of the address: Tickets leaves no work item, and All brings it back.
  const kinds = page.getByRole("group", { name: "Kind of result" });
  await kinds.getByRole("button", { name: "Tickets", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`#search/${word}/0/active/tickets$`));
  await expect(page.getByText(`0 results for “${word}”`)).toBeVisible();
  await kinds.getByRole("button", { name: "Work", exact: true }).click();
  await expect(page.getByRole("link", { name: `${word} kept item` })).toBeVisible();
  await kinds.getByRole("button", { name: "All", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`#search/${word}$`));

  // The archive choice is part of the address too, and survives a reload.
  await page.getByRole("checkbox", { name: "Search archived records" }).check();
  await expect(page).toHaveURL(new RegExp(`#search/${word}/0/archived$`));
  const archivedLink = page.getByRole("link", { name: `${word} archived item` });
  await expect(archivedLink).toBeVisible();
  await page.reload();
  await expect(archivedLink).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Search archived records" })).toBeChecked();
  await expect(box).toHaveValue(word);
  await archivedLink.click();
  await page.goBack();
  await expect(archivedLink).toBeVisible();

  // Clearing the box closes search on the page it was opened from: Today, before the reload.
  await box.fill("");
  await expect(results).toBeHidden();
  await expect(page).toHaveURL(/#today$/);
});
