import { expect, test } from "@playwright/test";

test("choosing the search result for the page already open closes search on that page", async ({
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
  // The result points at the page already open, so choosing it changes no hash.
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
