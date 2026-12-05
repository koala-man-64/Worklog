import { expect, test } from "@playwright/test";

test("opens the exact approval directly and decides within a discussion", async ({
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
  const thread = await page.request.post("/api/v1/discussions", {
    headers: {
      Origin: origin,
      "X-CSRF-Token": csrfToken,
      "Idempotency-Key": crypto.randomUUID(),
    },
    data: {
      title: "Approval fixture discussion",
      text: "Ordinary discussion text.",
    },
  });
  expect(thread.ok(), await thread.text()).toBeTruthy();
  const { discussion } = await thread.json();

  await page.goto(`/#discussions/${discussion.id}`);
  await expect(page.getByText("Ordinary discussion text.")).toBeVisible();
  async function request(title: string, scope: string) {
    await page.getByRole("button", { name: "Request approval" }).click();
    await page.getByRole("textbox", { name: "Approval title" }).fill(title);
    await page.getByRole("textbox", { name: "Scope (Markdown)" }).fill(scope);
    await page.getByRole("button", { name: "Request approval" }).click();
    return page.getByRole("article", { name: title });
  }

  await request("Fixture approval", "Only **artifact A** at revision 2.");
  const second = await request(
    "Fixture rejection",
    "Only **artifact B** at revision 3.",
  );

  const firstLink = await page
    .getByRole("link", { name: "Fixture approval" })
    .getAttribute("href");
  expect(firstLink).toMatch(/^#approvals\//);
  const direct = await page.context().newPage();
  await direct.goto(`/${firstLink}`);
  const exact = direct.getByRole("region", { name: "Approval request" });
  await expect(
    exact.getByRole("heading", { name: "Fixture approval" }),
  ).toBeVisible();
  await expect(exact.getByText("artifact A", { exact: true })).toBeVisible();
  await expect(exact.getByRole("status")).toHaveText("Pending approval");
  await expect(
    exact.getByRole("button", { name: "Reject", exact: true }),
  ).toBeVisible();
  await exact.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(exact.getByRole("status")).toContainText("Approved");
  await direct.reload();
  await expect(exact.getByRole("status")).toContainText("Approved");
  await expect(
    exact.getByRole("button", { name: "Approve", exact: true }),
  ).toHaveCount(0);
  await expect(
    exact.getByRole("link", { name: "View discussion" }),
  ).toHaveAttribute("href", `#discussions/${discussion.id}`);

  await second.getByRole("button", { name: "Reject", exact: true }).click();
  await expect(second.getByRole("status")).toContainText("Rejected");
  await page.reload();
  await expect(second.getByRole("status")).toContainText("Rejected");
  await expect(second.getByText("artifact B", { exact: true })).toBeVisible();
  await expect(
    second.getByRole("button", { name: "Reject", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByText("Ordinary discussion text.")).toBeVisible();
});
