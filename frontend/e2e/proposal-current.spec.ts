import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

test("a 349-operation Review opens in five API requests including telemetry", async ({
  page,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  const boot = await page.request.post("/api/v1/session/bootstrap", {
    headers: { Origin: origin, "X-Worklog-Bootstrap": "1" },
    data: {},
  });
  expect(boot.ok()).toBeTruthy();
  const person = { Origin: origin, "X-CSRF-Token": (await boot.json()).csrfToken };
  async function create(path: string, data: object, headers: Record<string, string> = person) {
    const response = await page.request.post("/api/v1" + path, {
      headers: { ...headers, "Idempotency-Key": randomUUID() },
      data,
    });
    expect(response.ok(), path).toBeTruthy();
    return response.json();
  }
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

  // Measure the in-app navigation after the browser session and shell have loaded.
  await page.goto("/#today");
  await expect(page.getByRole("link", { name: "Review", exact: true })).toBeVisible();
  await page.waitForLoadState("networkidle");

  const calls: string[] = [];
  page.on("request", (request) => {
    const requested = new URL(request.url());
    if (requested.origin === origin && requested.pathname.startsWith("/api/v1/")) {
      calls.push(request.method() + " " + requested.pathname + requested.search);
    }
  });

  await page.goto("/#review/" + proposal.id);
  await expect(page.getByText("Current budget step 347", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Change 349: step.update", exact: true })).toBeVisible();
  await expect(page.getByText(/^Already registered as/)).toContainText("Review budget repository");
  await expect(page.getByText(/^This work item has a scratchpad/)).toBeVisible();
  await page.waitForLoadState("networkidle");

  const current = "GET /api/v1/proposals/" + proposal.id + "/current";
  expect(calls.filter((call) => call === current)).toHaveLength(1);
  expect(calls, "all API requests made during Review navigation").toHaveLength(5);
});
