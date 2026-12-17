import { expect, test } from "@playwright/test";

test("sets and inherits the WIP cap alongside checkout-slot settings", async ({
  page,
}) => {
  const repoName = "WipCap-" + crypto.randomUUID().slice(0, 8);
  await page.goto("/#repositories");
  // Adding is behind a button; the form's own button then adds.
  await page.getByRole("button", { name: "Add repository" }).click();
  await page.getByRole("textbox", { name: "Repository name" }).fill(repoName);
  await page.getByRole("button", { name: "Add repository" }).click();
  // Other specs share the database, so the new row may be anywhere in the list: the page names
  // what it added, with a link.
  await page
    .getByRole("status")
    .filter({ hasText: "Added:" })
    .getByRole("link", { name: repoName, exact: true })
    .click();
  // The page opens on the repository's article; what is set once about it is a tab away, in
  // one form with one Save.
  await page.getByRole("tab", { name: "Settings", exact: true }).click();

  const settings = page.getByRole("region", { name: "Repository settings" });
  const strip = page.getByRole("navigation", { name: "Repository status" });
  const wipCap = settings.getByRole("spinbutton", {
    name: "WIP cap",
    exact: true,
  });
  const save = settings.getByRole("button", {
    name: "Save settings",
    exact: true,
  });
  const maxSlots = settings.getByRole("spinbutton", {
    name: "Max active slots",
  });
  const tier = settings.getByRole("combobox", { name: "Dependency tier" });
  const saved = settings.getByRole("status").filter({ hasText: "Saved." });

  await expect(settings).toContainText("No slot policy yet");
  await expect(settings).toContainText("In effect now: no cap.");
  await expect(wipCap).toHaveValue("");
  await expect(maxSlots).toHaveValue("2");
  await expect(save).toBeDisabled();

  // Saving another setting leaves the slot defaults unsaved: they would cap the repository.
  await tier.selectOption("2");
  await save.click();
  await expect(saved).toBeVisible();
  await expect(save).toBeDisabled();
  await expect(settings).toContainText("No slot policy yet");
  await expect(settings).toContainText("In effect now: no cap.");
  await expect(strip.getByRole("link", { name: /^Slots/ })).toHaveCount(0);

  await maxSlots.fill("4");
  await save.click();
  await expect(settings).toContainText("In effect now: 4.");
  await expect(settings).not.toContainText("No slot policy yet");
  await expect(
    strip.getByRole("link", { name: "Slots 0/4", exact: true }),
  ).toBeVisible();

  // The field's bounds are the server's: the browser refuses a cap over them.
  await wipCap.fill("101");
  await save.click();
  await expect(settings).toContainText("In effect now: 4.");
  await wipCap.fill("3");
  await save.click();
  await expect(settings).toContainText("In effect now: 3.");
  await expect(
    strip.getByRole("link", { name: "0 agents here · cap 3", exact: true }),
  ).toBeVisible();

  // The address names the tab, so a reload lands on it.
  await page.reload();
  await expect(wipCap).toHaveValue("3");
  await expect(settings).toContainText("In effect now: 3.");
  await expect(maxSlots).toHaveValue("4");
  await expect(tier).toHaveValue("2");

  // Emptied, the cap is the number of slots again.
  await wipCap.fill("");
  await save.click();
  await expect(settings).toContainText("In effect now: 4.");

  await page.reload();
  await expect(wipCap).toHaveValue("");
  await expect(settings).toContainText("In effect now: 4.");
  await expect(maxSlots).toHaveValue("4");
  await expect(tier).toHaveValue("2");

  await maxSlots.fill("0");
  await save.click();
  await expect(settings).toContainText("In effect now: 0.");
  await expect(
    strip.getByRole("link", { name: "Slots frozen", exact: true }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Agents", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Checkout slots" }),
  ).toContainText("Frozen (0 active slots)");
});

test("lists a repository in the index under where its remote lives, and sets its slots on its page", async ({
  page,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  const repoName = "SlotCount-" + crypto.randomUUID().slice(0, 8);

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
    data: { name: repoName, url: `https://github.com/example/${repoName}` },
  });
  expect(created.ok(), await created.text()).toBeTruthy();

  await page.goto("/#repositories");
  await page
    .getByRole("textbox", { name: "Find repositories", exact: true })
    .fill(repoName);
  const group = page.getByRole("region", {
    name: "github.com/example",
  });
  const row = group.locator("article").filter({
    has: page.getByRole("link", { name: repoName, exact: true }),
  });
  // Nothing is happening there, so the row says nothing of slots or agents.
  await expect(row).not.toContainText("Slots");
  await expect(row.getByRole("link")).toHaveCount(1);
  await expect(row).toContainText("No description yet.");
  // The index sets nothing: the count is on the repository's own page.
  await expect(group.getByRole("spinbutton")).toHaveCount(0);

  await row.getByRole("link", { name: repoName, exact: true }).click();
  await page.getByRole("tab", { name: "Settings", exact: true }).click();
  await expect(
    page.getByRole("spinbutton", { name: "Max active slots", exact: true }),
  ).toHaveValue("2");
});

test("repository checkout slots enforce cap, show queue, and promote on force release", async ({
  page,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  const suffix = crypto.randomUUID().slice(0, 8);
  const repoName = "SlotRepo-" + suffix;
  const workName = "SlotTask-" + suffix;

  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Today", exact: true }),
  ).toBeVisible();

  const boot = await page.request.post("/api/v1/session/bootstrap", {
    headers: { Origin: origin, "X-Worklog-Bootstrap": "1" },
    data: {},
  });
  const { csrfToken } = await boot.json();

  async function post(path: string, data: unknown, token?: string) {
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

  const repo = await post("/repositories", {
    name: repoName,
    url: `https://github.com/example/${repoName}`,
  });
  const work = await post("/work-items", {
    title: workName,
    repositoryIds: [repo.id],
  });

  // Issue 3 agents; acquire 2 active slots + 1 queued waiter.
  const a1 = await post("/credentials", { label: "Claude-" + suffix });
  const a2 = await post("/credentials", { label: "Codex-" + suffix });
  const a3 = await post("/credentials", { label: "Antigravity-" + suffix });

  const l1 = await post(
    "/leases/acquire",
    { repositoryId: repo.id, provider: "claude", branch: "claude/one" },
    a1.token,
  );
  const l2 = await post(
    "/leases/acquire",
    { repositoryId: repo.id, provider: "codex", branch: "codex/two" },
    a2.token,
  );
  const l3 = await post(
    "/leases/acquire",
    { repositoryId: repo.id, provider: "antigravity", branch: "ag/three" },
    a3.token,
  );
  expect([l1.state, l2.state, l3.state]).toEqual([
    "active",
    "active",
    "queued",
  ]);

  // The list's row says what is happening now: two agents hold slots and one waits.
  await page.goto("/#repositories");
  await page
    .getByRole("textbox", { name: "Find repositories", exact: true })
    .fill(repoName);
  const row = page.locator("article").filter({
    has: page.getByRole("link", { name: repoName, exact: true }),
  });
  await expect(row).toContainText("2 agents · 1 waiting");
  await expect(
    row.getByRole("link", { name: "2 agents", exact: true }),
  ).toHaveAttribute("href", `#repositories/${repo.id}/agents`);

  // Open repository detail: see both active slots, queued waiter, and force-release Slot 1.
  await row.getByRole("link", { name: repoName, exact: true }).click();
  // The strip under the title counts the slots before any tab is opened.
  await expect(
    page
      .getByRole("navigation", { name: "Repository status" })
      .getByRole("link", { name: "Slots 2/2 · 1 waiting", exact: true }),
  ).toBeVisible();
  const agentsTab = page.getByRole("tab", { name: "Agents", exact: true });
  const settingsTab = page.getByRole("tab", { name: "Settings", exact: true });
  await agentsTab.click();
  const slotsSection = page.getByRole("region", {
    name: "Checkout slots",
    exact: true,
  });
  const settings = page.getByRole("region", { name: "Repository settings" });
  await expect(slotsSection).toContainText("Claude-" + suffix);
  await expect(slotsSection).toContainText("Codex-" + suffix);
  await expect(slotsSection).toContainText("#1");
  await expect(slotsSection).toContainText("Antigravity-" + suffix);

  // Force-release Slot 1 -> Antigravity waiter promotes to Offered in Slot 1!
  const slot1 = slotsSection.locator("article.slot-card").first();
  await slot1.getByRole("button", { name: "Force release", exact: true }).click();
  // It asks first; nothing is released until the answer.
  await expect(slot1).toContainText(
    `Take slot 1 from Claude-${suffix}? Its lease ends now.`,
  );
  await slot1
    .getByRole("button", { name: "Confirm force release", exact: true })
    .click();
  await expect(slot1).toContainText("Antigravity-" + suffix);
  await expect(slot1).toContainText("Offered");

  // Update slot policy cap to 3 -> Slot 3 becomes available.
  await settingsTab.click();
  await settings.getByRole("spinbutton", { name: "Max active slots" }).fill("3");
  await settings
    .getByRole("button", { name: "Save settings", exact: true })
    .click();
  await agentsTab.click();
  await expect(slotsSection).toContainText("Slot 3");

  // Freeze slots (maxActiveLeases = 0) and queue a Work Item session dispatch, then cancel it.
  await settingsTab.click();
  await settings.getByRole("spinbutton", { name: "Max active slots" }).fill("0");
  await settings
    .getByRole("button", { name: "Save settings", exact: true })
    .click();
  await agentsTab.click();
  await expect(slotsSection).toContainText("Frozen (0/0)");

  await page.goto("/#work/" + work.id);
  await page.getByRole("button", { name: "Start session", exact: true }).click();
  await expect(
    page.getByText(/Frozen \(0\/0\) — session will queue/),
  ).toBeVisible();
  await page
    .getByRole("textbox", { name: "Working folder" })
    .fill(process.cwd());
  await page
    .getByRole("textbox", { name: "Model", exact: true })
    .fill("example-model");
  await page
    .getByRole("combobox", { name: "Reasoning effort" })
    .selectOption("xhigh");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page.getByText(/Queued for/i)).toBeVisible();
  await expect(page.getByText(/Requested model example-model/)).toBeVisible();
  await expect(page.getByText(/Requested effort xhigh/)).toBeVisible();
  await page
    .getByRole("button", { name: "Cancel queued dispatch", exact: true })
    .click();
  // Polling can replace the local confirmation with the stored cancellation reason.
  await expect(
    page.getByText(/^(Queued dispatch cancelled\.|Cancelled from Worklog UI)$/),
  ).toBeVisible();

  await page.getByRole("button", { name: "Start another session" }).click();
  await page
    .getByRole("combobox", { name: "Provider", exact: true })
    .selectOption("antigravity");
  await expect(
    page.getByRole("textbox", { name: "Model", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page.getByText(/Queued for/i)).toBeVisible();
  await page
    .getByRole("button", { name: "Cancel queued dispatch", exact: true })
    .click();
  await expect(page.getByText("Queued dispatch cancelled.")).toBeVisible();
});
