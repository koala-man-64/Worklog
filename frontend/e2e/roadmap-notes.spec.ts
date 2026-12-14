import { expect, test } from "@playwright/test";

test("roadmap notes support creating, categorizing, tagging, pinning to Status, step rollup, and archiving", async ({
  page,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  const boot = await page.request.post("/api/v1/session/bootstrap", {
    headers: { Origin: origin, "X-Worklog-Bootstrap": "1" },
    data: {},
  });
  expect(boot.ok(), await boot.text()).toBeTruthy();
  const { csrfToken } = await boot.json();

  async function write(
    path: string,
    data: unknown,
    method = "POST",
  ): Promise<{ id: string; revision: number }> {
    const response = await page.request.fetch("/api/v1" + path, {
      method,
      headers: {
        Origin: origin,
        "X-CSRF-Token": csrfToken,
        "Idempotency-Key": crypto.randomUUID(),
      },
      data,
    });
    expect(response.ok(), await response.text()).toBeTruthy();
    return response.json();
  }

  const tag = crypto.randomUUID().slice(0, 8);
  const stepId = crypto.randomUUID();
  const plan = await write("/roadmaps", {
    title: `Notes acceptance ${tag}`,
    steps: [{ id: stepId, title: "Rollout step", position: 0 }],
  });
  const roadmap = `/#roadmaps/${plan.id}`;

  // Open Notes tab and create a categorized roadmap note.
  await page.goto(`${roadmap}/notes`);
  const listPanel = page.getByRole("region", { name: "Notes", exact: true });
  const detailPane = page.getByRole("region", { name: "Note", exact: true });

  await listPanel.getByLabel("New note title").fill("Launch architecture");
  await listPanel.getByLabel("New note category").selectOption("context");
  await listPanel.getByRole("button", { name: "Add note" }).click();

  // Editor opens automatically; write Markdown, add a tag, save, finish editing, and pin.
  const bodyField = detailPane.getByLabel("Note (Markdown)");
  const bodyDraft = detailPane.locator("section.draft").filter({
    has: page.getByLabel("Note (Markdown)"),
  });
  await bodyField.fill("Use **single-writer** SQLite transactions.");
  await bodyDraft.getByRole("button", { name: "Save now" }).click();
  await expect(bodyDraft.getByRole("status")).toHaveText("Saved");

  await detailPane.getByLabel("Add tag").fill("architecture");
  await detailPane.getByRole("button", { name: "Add tag" }).click();
  await expect(detailPane.getByText("#architecture")).toBeVisible();

  await detailPane.getByRole("button", { name: "Done", exact: true }).click();
  await expect(detailPane.locator("strong", { hasText: "single-writer" })).toBeVisible();

  await detailPane.getByRole("button", { name: "Pin", exact: true }).click();
  await expect(
    detailPane.getByRole("button", { name: "Unpin", exact: true }),
  ).toBeVisible();

  // Verify the pinned note surfaces on the roadmap's Status view and links back to Notes.
  await page.getByRole("link", { name: "Status", exact: true }).click();
  const pinnedSection = page.getByRole("region", {
    name: "Pinned notes",
    exact: true,
  });
  await expect(
    pinnedSection.getByRole("link", { name: "Launch architecture" }),
  ).toBeVisible();
  await expect(pinnedSection.getByText("Context")).toBeVisible();
  await expect(pinnedSection.getByText("#architecture")).toBeVisible();

  // Add a step-level note from Outline Step details and verify it rolls up into Notes.
  await page.goto(`${roadmap}/${stepId}`);
  const stepDetails = page.getByRole("region", {
    name: "Step details",
    exact: true,
  });
  await stepDetails.getByRole("button", { name: "Add note" }).click();
  await stepDetails.getByLabel("New step note title").fill("Rollout risk");
  await stepDetails.getByLabel("New step note category").selectOption("risk");
  await stepDetails
    .getByLabel("New step note text")
    .fill("Check backup disk space first.");
  await stepDetails.getByRole("button", { name: "Save note" }).click();
  await expect(
    stepDetails.getByRole("link", { name: "Rollout risk" }),
  ).toBeVisible();

  await stepDetails.getByRole("link", { name: "Open in Notes" }).click();
  await expect(page).toHaveURL(new RegExp(`/#roadmaps/${plan.id}/notes/`));
  await expect(
    detailPane.getByRole("heading", { name: "Rollout risk" }),
  ).toBeVisible();
  await expect(detailPane.getByText("On step")).toBeVisible();
  await expect(
    listPanel.getByText("Step · Rollout step"),
  ).toBeVisible();

  // Filter by category and archive/recover round-trip.
  // The filters sit in one menu, which counts the ones that are on.
  await listPanel.getByRole("button", { name: "Filters", exact: true }).click();
  await listPanel.getByLabel("Filter by category").selectOption("risk");
  await expect(
    listPanel.getByRole("button", { name: "Filters, 1 on" }),
  ).toBeVisible();
  await expect(
    listPanel.getByRole("link", { name: /Rollout risk/ }),
  ).toBeVisible();
  await expect(
    listPanel.getByRole("link", { name: /Launch architecture/ }),
  ).toHaveCount(0);

  await detailPane.getByRole("button", { name: "Archive", exact: true }).click();
  await expect(detailPane.getByText(/Archived:/)).toBeVisible();

  await listPanel.getByLabel("Show archive").check();
  await expect(
    listPanel.getByRole("link", { name: /Rollout risk/ }),
  ).toBeVisible();
  await detailPane.getByRole("button", { name: "Recover", exact: true }).click();
  await expect(
    detailPane.getByRole("button", { name: "Archive", exact: true }),
  ).toBeVisible();
});
