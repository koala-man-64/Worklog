import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";

async function bootstrapPerson(request: APIRequestContext, origin: string) {
  const boot = await request.post("/api/v1/session/bootstrap", {
    headers: { Origin: origin, "X-Worklog-Bootstrap": "1" },
    data: {},
  });
  expect(boot.ok()).toBeTruthy();
  const person = { Origin: origin, "X-CSRF-Token": (await boot.json()).csrfToken };
  async function create(path: string, data: object, headers: Record<string, string> = person) {
    const response = await request.post("/api/v1" + path, {
      headers: { ...headers, "Idempotency-Key": randomUUID() },
      data,
    });
    expect(response.ok(), path).toBeTruthy();
    return response.json();
  }
  return { person, create };
}

test("a 349-operation Review opens cold in under 2s median and <=5 API requests", async ({
  browser,
  page,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  const { create } = await bootstrapPerson(page.request, origin);
  const credential = await create("/credentials", { label: "Review request budget" });
  const agent = { Authorization: "Bearer " + credential.token };
  const item = await create("/work-items", { title: "Review request budget item" });
  await create("/notes", { ownerType: "item", ownerId: item.id, text: "Existing scratchpad" });
  const url = "https://github.com/example/" + randomUUID();
  await create("/repositories", { name: "Review budget repository", url });
  const roadmap = await create("/roadmaps", {
    title: "Review request budget roadmap",
    steps: Array.from({ length: 347 }, (_, index) => ({ title: "Current budget step " + (index + 1) })),
  });
  const proposal = await create("/proposals", {
    title: "349-operation Review fixture",
    rationale: "Check the request budget",
    operations: [
      { action: "repository.create", payload: { name: "Review budget repository", url } },
      { action: "note.create", payload: { ownerType: "item", ownerId: item.id, text: "A new section" } },
      ...roadmap.steps.map((step: { id: string; revision: number }, index: number) => ({
        action: "step.update",
        payload: { id: step.id, revision: step.revision, title: "Proposed budget step " + (index + 1) },
      })),
    ],
  }, agent);
  await create("/proposals/" + proposal.id + "/submit", { revision: proposal.revision }, agent);

  // Measure three cold-cache opens (fresh browser contexts) on /#review/{id}.
  const durations: number[] = [];
  for (let trial = 0; trial < 3; trial += 1) {
    const context = await browser.newContext({ baseURL });
    const trialPage = await context.newPage();
    const calls: string[] = [];
    trialPage.on("request", (req) => {
      const requested = new URL(req.url());
      if (requested.origin === origin && requested.pathname.startsWith("/api/v1/")) {
        calls.push(req.method() + " " + requested.pathname + requested.search);
      }
    });
    const started = Date.now();
    await trialPage.goto("/#review/" + proposal.id);
    const lastRow = trialPage.getByRole("button", { name: /Current budget step 347/ });
    await expect(lastRow).toBeVisible();
    const elapsedMs = Date.now() - started;
    durations.push(elapsedMs);
    await trialPage.waitForLoadState("networkidle");

    const reviewCalls = calls.filter(
      (call) =>
        call.includes("/proposals/" + proposal.id) ||
        call === "GET /api/v1/settings",
    );
    expect(reviewCalls.filter((call) => call === "GET /api/v1/proposals/" + proposal.id + "/current")).toHaveLength(1);
    expect(reviewCalls.length, "Review API requests on cold open").toBeLessThanOrEqual(5);

    if (trial === 0) {
      // Initial collapsed DOM stays compact and expanding makes zero extra API calls.
      const domCount = await trialPage.evaluate(() => document.querySelectorAll("*").length);
      expect(domCount).toBeLessThan(2000);
      const beforeExpand = calls.length;
      await lastRow.click();
      await expect(trialPage.getByRole("heading", { name: "Change 349: step.update", exact: true })).toBeVisible();
      await trialPage.getByRole("button", { name: /Change 1 · repository\.create/ }).click();
      await expect(trialPage.getByText(/^Already registered as/)).toContainText("Review budget repository");
      await trialPage.getByRole("button", { name: /Change 2 · note\.create/ }).click();
      await expect(trialPage.getByText(/^This work item has a scratchpad/)).toBeVisible();
      expect(calls.length).toBe(beforeExpand);
    }
    await context.close();
  }

  durations.sort((a, b) => a - b);
  const medianMs = durations[1];
  expect(medianMs, `cold-cache median (${durations.join(", ")} ms)`).toBeLessThan(2000);
});

test("500-op proposal expands without per-operation requests and supports keyboard-only expand and approve", async ({
  page,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  const { create } = await bootstrapPerson(page.request, origin);
  const credential = await create("/credentials", { label: "500-op reviewer" });
  const agent = { Authorization: "Bearer " + credential.token };
  const roadmap = await create("/roadmaps", {
    title: "500-op Review roadmap",
    steps: Array.from({ length: 500 }, (_, index) => ({ title: "Large step " + (index + 1) })),
  });
  const proposal = await create("/proposals", {
    title: "500-operation Review fixture",
    rationale: "Verify large proposal scale and keyboard flow",
    operations: roadmap.steps.map((step: { id: string; revision: number }, index: number) => ({
      action: "step.update",
      payload: { id: step.id, revision: step.revision, title: "Updated large step " + (index + 1) },
    })),
  }, agent);
  await create("/proposals/" + proposal.id + "/submit", { revision: proposal.revision }, agent);

  await page.goto("/#review/" + proposal.id);
  const firstRow = page.getByRole("button", { name: /Large step 1 ·|Large step 1\b/ }).first();
  await expect(firstRow).toBeVisible();
  await expect(page.getByRole("region", { name: "Proposal summary" })).toContainText("500 operations");
  await page.waitForLoadState("networkidle");

  const callsAfterOpen: string[] = [];
  page.on("request", (req) => {
    const requested = new URL(req.url());
    if (requested.origin === origin && requested.pathname.startsWith("/api/v1/")) {
      callsAfterOpen.push(req.method() + " " + requested.pathname);
    }
  });

  // Keyboard-only expand of the first collapsed group — zero extra API requests.
  await firstRow.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Change 1: step.update", exact: true })).toBeVisible();
  expect(callsAfterOpen).toHaveLength(0);

  // Keyboard-only approve flow: Approve proposal -> Confirm approve.
  const approveButton = page.getByRole("button", { name: "Approve proposal" });
  await approveButton.focus();
  await page.keyboard.press("Enter");
  const confirmButton = page.getByRole("button", { name: "Confirm approve" });
  await expect(confirmButton).toBeVisible();
  await confirmButton.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText(/approved, revision/)).toBeVisible();
});
