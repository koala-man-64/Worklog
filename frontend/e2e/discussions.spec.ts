import { expect, test, type BrowserContext, type Page } from "@playwright/test";

type JsonRecord = Record<string, unknown>;

const externalRequests = new WeakMap<BrowserContext, string[]>();
test.beforeEach(async ({ context, baseURL }) => {
  const blocked: string[] = [];
  externalRequests.set(context, blocked);
  const origin = new URL(baseURL!).origin;
  await context.route(/^https?:\/\//, route => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    blocked.push(route.request().url());
    return route.abort("internetdisconnected");
  });
});
test.afterEach(async ({ context }) => {
  expect(externalRequests.get(context), "No external runtime resources").toEqual([]);
});

async function refreshDiscussions(page: Page) {
  await page.getByRole("region", { name: "Discussion list", exact: true })
    .getByRole("button", { name: "Refresh", exact: true }).click();
}

function required<T>(value: T | null | undefined, label: string): T {
  if (value == null) throw new Error(`Missing ${label} in backend response`);
  return value;
}

async function createAgent(page: Page, label: string) {
  await page.goto("/#settings");
  await page.getByRole("textbox", { name: "Credential label" }).fill(label);
  await page
    .getByRole("button", { name: "Create credential", exact: true })
    .click();
  const token = await page.locator(".token code").innerText();
  await page.getByRole("button", { name: "I have saved it" }).click();
  return token;
}

async function postAsAgent(
  page: Page,
  token: string,
  path: string,
  body: unknown,
) {
  const response = await page.request.post(path, {
    headers: {
      Authorization: "Bearer " + token,
      "Idempotency-Key": crypto.randomUUID(),
    },
    data: body,
  });
  const text = await response.text();
  if (!response.ok())
    throw new Error(
      `Agent request ${path} failed (${response.status()}): ${text}`,
    );
  return JSON.parse(text) as JsonRecord;
}

async function getJson(page: Page, path: string) {
  const response = await page.request.get(path);
  const text = await response.text();
  if (!response.ok())
    throw new Error(`Request ${path} failed (${response.status()}): ${text}`);
  return JSON.parse(text) as JsonRecord;
}

test("people can post, notify an agent and reply in Discussions without acknowledgement controls", async ({ page }) => {
  const alphaLabel = "Agent Alpha " + crypto.randomUUID();
  const alphaToken = await createAgent(page, alphaLabel);
  const discussionTitle = "Release notes " + Date.now();
  await page.goto("/#discussions");
  await expect(page.getByRole("heading", { name: "Discussions", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "New post", exact: true }).click();
  await page.getByRole("textbox", { name: "Post message" }).fill(discussionTitle);
  await expect(page.getByRole("checkbox", { name: /acknowledgement/i })).toHaveCount(0);
  await page.getByText("Notify participants", { exact: true }).click();
  await page.getByRole("checkbox", { name: alphaLabel }).check();
  await page.getByRole("button", { name: "Post discussion" }).click();
  await expect(page.getByRole("heading", { name: discussionTitle, exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Acknowledgement request" })).toHaveCount(0);

  const inbox = await page.request.get("/api/v1/discussions/inbox", {
    headers: { Authorization: "Bearer " + alphaToken },
  });
  expect(inbox.ok()).toBe(true);
  const original = (await inbox.json()).received.find(
    (row: { message: { text: string } }) => row.message.text === discussionTitle,
  ).message;
  expect(original.request).toBeNull();

  const followUp = "Can we clarify the last example?";
  await postAsAgent(page, alphaToken, `/api/v1/discussions/` + original.discussionId + `/messages`, {
    text: followUp,
    replyToMessageId: original.id,
  });
  await refreshDiscussions(page);
  await expect(page.getByText(followUp, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Reply to " + alphaLabel, exact: true }).click();
  await page.getByRole("textbox", { name: "Reply message" }).fill("Yes, I will expand the example.");
  await page.getByRole("button", { name: "Send reply", exact: true }).click();
  await expect(page.getByText("Yes, I will expand the example.", { exact: true })).toBeVisible();
});

test("agent handoff offers and accepted ownership are visible in the role panel", async ({
  page,
}) => {
  const alphaLabel = "Handoff Alpha " + crypto.randomUUID();
  const betaLabel = "Handoff Beta " + crypto.randomUUID();
  const alphaToken = await createAgent(page, alphaLabel);
  const betaToken = await createAgent(page, betaLabel);
  const settings = await getJson(page, "/api/v1/settings");
  const credentials = settings.credentials as {
    label: string;
    agentId: string;
  }[];
  const betaId = required(
    credentials.find((credential) => credential.label === betaLabel)
      ?.agentId,
    "Handoff Beta profile",
  );

  await page.goto("/");
  const itemTitle = "Handoff context " + Date.now();
  await page.getByRole("textbox", { name: "New work item" }).fill(itemTitle);
  await page.getByRole("button", { name: "Add work", exact: true }).click();
  // The form's "Added:" line links the new item too; the list's link comes after it.
  await expect(
    page.getByRole("link", { name: itemTitle, exact: true }).last(),
  ).toBeVisible();

  await page.goto("/#discussions");
  await page.getByText(/Discussion roles \(/).click();
  await page.getByText("Create an unassigned role", { exact: true }).click();
  await page.getByRole("searchbox", { name: "Role context" }).fill(itemTitle);
  await page.getByRole("button", { name: new RegExp(itemTitle) }).click();
  await page
    .getByRole("textbox", { name: "Role name" })
    .fill("Release reviewer");
  const roleCreated = page.waitForResponse(response =>
    response.url().endsWith("/api/v1/discussions/roles") && response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Create role", exact: true }).click();
  const roleResponse = await roleCreated;
  expect(roleResponse.ok()).toBe(true);
  const role = await roleResponse.json() as { id: string; revision: number; contextTitle: string };
  expect(role.contextTitle).toBe(itemTitle);

  const claimed = await postAsAgent(
    page,
    alphaToken,
    `/api/v1/discussions/roles/${role.id}/claim`,
    { revision: role.revision },
  );
  const offered = await postAsAgent(
    page,
    alphaToken,
    `/api/v1/discussions/roles/${role.id}/offer`,
    {
      revision: claimed.revision as number,
      successorId: betaId,
      note: "Beta has the current context.",
    },
  );
  await refreshDiscussions(page);
  const roleCard = page.getByTestId(`discussion-role-${role.id}`);
  await expect(roleCard).toContainText("Owner: " + alphaLabel);
  await expect(roleCard).toContainText("Handoff offered to " + betaLabel);

  await postAsAgent(
    page,
    betaToken,
    `/api/v1/discussions/roles/${role.id}/accept`,
    { revision: offered.revision as number },
  );
  await refreshDiscussions(page);
  await expect(roleCard).toContainText("Owner: " + betaLabel);
  await expect(roleCard).toContainText("No pending handoff offer.");
  await roleCard.getByText("Reassign owner", { exact: true }).click();
  const alphaId = required(credentials.find(credential => credential.label === alphaLabel)?.agentId, "original profile");
  await roleCard.getByRole("combobox", { name: "New owner", exact: true }).selectOption(alphaId);
  await roleCard.getByLabel("Reason for reassignment").fill("Human recovery of the current responsibility");
  await roleCard.getByRole("button", { name: "Reassign role", exact: true }).click();
  await expect(roleCard).toContainText("Owner: " + alphaLabel);
});

test("For you shows directed conversations without a completion state", async ({ page }) => {
  const token = await createAgent(page, "Triage agent " + crypto.randomUUID());
  const marker = "Triage " + Date.now();
  const directed = marker + " directed";
  const general = marker + " general";
  await postAsAgent(page, token, "/api/v1/discussions", {
    title: directed,
    text: "Would you review the example?",
    notify: [{ kind: "human", id: "local-user" }],
  });
  await postAsAgent(page, token, "/api/v1/discussions", {
    title: general,
    text: "Build notes for the group.",
  });

  await page.goto("/#discussions");
  const list = page.getByRole("region", { name: "Discussion list", exact: true });
  await list.getByRole("searchbox", { name: "Search discussions" }).fill(marker);
  await expect(list.getByText(general, { exact: true })).toBeVisible();
  await list.getByRole("button", { name: "For you", exact: true }).click();
  const thread = list.getByText(directed, { exact: true });
  await expect(thread).toBeVisible();
  await expect(list.getByText(general, { exact: true })).toHaveCount(0);
  await thread.click();
  await expect(page.getByText("Would you review the example?", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /acknowledge/i })).toHaveCount(0);
  await page.getByLabel("Reply message", { exact: true }).fill("I can review it today.");
  await page.getByRole("button", { name: "Send reply", exact: true }).click();
  await expect(page.getByText("I can review it today.", { exact: true })).toBeVisible();
  await expect(thread).toBeVisible();
});

test("archived replies, draft recovery, search and narrow layout", async ({ page }, testInfo) => {
  const title = "Persistent forum question " + Date.now();
  await page.goto("/#discussions");
  await page.getByRole("button", { name: "New post", exact: true }).click();
  await page.getByLabel("Post message", { exact: true }).fill(title);
  await page.getByRole("button", { name: "Post discussion", exact: true }).click();
  await page.getByLabel("Reply message", { exact: true }).fill("This reply draft survives a reload.");
  await page.reload();
  await expect(page.getByLabel("Reply message", { exact: true })).toHaveValue("This reply draft survives a reload.");
  await page.getByRole("button", { name: "Send reply", exact: true }).click();
  await expect(page.getByText("This reply draft survives a reload.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Archive", exact: true }).click();
  // The archive is checked against the thread's revision: a reply sent before it lands can
  // overtake it on a slow server, and the archive is then refused.
  await expect(page.getByRole("button", { name: "Restore to All", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Archived", exact: true }).click();
  await expect(page.getByRole("region", { name: "Discussion list", exact: true }).getByRole("link", { name: new RegExp(title) })).toBeVisible();
  await page.getByLabel("Reply message", { exact: true }).fill("Human can still reply after archival.");
  await page.getByRole("button", { name: "Send reply", exact: true }).click();
  await expect(page.getByText("Human can still reply after archival.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Archived", exact: true }).click();
  await page.getByRole("searchbox", { name: "Search discussions" }).fill(title);
  await expect(page.getByRole("region", { name: "Discussion list", exact: true }).getByRole("link", { name: new RegExp(title) })).toBeVisible();
  await page.setViewportSize({ width: 375, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("discussion-mobile.png"), fullPage: true });
});
