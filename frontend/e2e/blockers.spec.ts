import { expect, test } from "@playwright/test";

test("a phase blocker holds ready work until resolved from Step details", async ({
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
  const repo = await write("/repositories", { name: `Blocker demo ${tag}` });
  const phase = crypto.randomUUID();
  const held = crypto.randomUUID();
  const ready = crypto.randomUUID();
  const plan = await write("/roadmaps", {
    title: `Blocker acceptance ${tag}`,
    steps: [
      { id: phase, title: "Release phase", position: 0 },
      {
        id: held,
        title: "Scheduled rollout",
        parentId: phase,
        position: 0,
        repositoryIds: [repo.id],
      },
      { id: ready, title: "Publish README", position: 1 },
    ],
  });
  const roadmap = `/#roadmaps/${plan.id}`;
  const blockers = page.getByRole("region", { name: "Blockers", exact: true });
  const next = page.getByRole("heading", { name: /^Next\b/ }).locator("..");

  await page.goto(`${roadmap}/${phase}`);
  await blockers
    .getByRole("button", { name: "Add blocker", exact: true })
    .click();
  await blockers.getByLabel("Blocker title").fill("Await vendor access");
  await blockers
    .getByLabel("Blocker details")
    .fill("The release operator needs access.");
  const reported = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith(`/steps/${phase}/blockers`),
  );
  await blockers
    .getByRole("button", { name: "Report blocker", exact: true })
    .click();
  await expect(blockers.getByText("Await vendor access")).toBeVisible();
  const created = await (await reported).json();
  await expect(
    blockers.getByRole("button", { name: "Report blocker", exact: true }),
  ).toHaveCount(0);

  await blockers.getByRole("button", { name: "Edit blocker" }).click();
  await blockers.getByLabel("Blocker title").fill("Await vendor approval");
  const fromAnotherSession = await write(
    `/blockers/${created.id}`,
    {
      revision: created.revision,
      details: "The vendor requires a permit check.",
    },
    "PATCH",
  );
  await blockers.getByRole("button", { name: "Save blocker" }).click();
  await expect(
    blockers.getByText("The vendor requires a permit check."),
  ).toBeVisible();
  await blockers.getByRole("button", { name: "Use latest revision" }).click();
  await expect(blockers.getByLabel("Blocker title")).toHaveValue(
    "Await vendor approval",
  );
  await expect(blockers.getByLabel("Blocker details")).toHaveValue(
    "The vendor requires a permit check.",
  );
  await blockers.getByRole("button", { name: "Save blocker" }).click();
  await expect(blockers.getByText("Await vendor approval")).toBeVisible();

  await page.goto(roadmap);
  const open = page.getByRole("region", { name: "Open blockers", exact: true });
  await expect(
    open.getByRole("link", { name: "Await vendor approval" }),
  ).toHaveCount(1);
  await expect(
    next.getByRole("link", { name: "Publish README" }),
  ).toBeVisible();
  await expect(
    next.getByRole("link", { name: "Scheduled rollout" }),
  ).toHaveCount(0);

  await page.goto(`${roadmap}/execution`);
  await expect(
    page.getByRole("link", { name: "1 open blocker", exact: true }),
  ).toHaveAttribute("href", `#roadmaps/${plan.id}/${held}`);

  await page.goto(`/#repositories/${repo.id}`);
  await page.getByRole("tab", { name: "Operations", exact: true }).click();
  const reason = page.getByRole("link", {
    name: "1 open blocker",
    exact: true,
  });
  await expect(reason).toHaveAttribute("href", `#roadmaps/${plan.id}/${held}`);
  await reason.click();
  await expect(blockers.getByText("Await vendor approval")).toBeVisible();
  await expect(page.getByLabel("Progress for Scheduled rollout")).toHaveValue(
    "open",
  );

  await blockers
    .getByRole("link", { name: "Release phase", exact: true })
    .click();
  await blockers
    .getByRole("button", { name: "Resolve blocker", exact: true })
    .click();
  await blockers
    .getByLabel("Resolution note")
    .fill("The vendor granted access.");
  await write(
    `/blockers/${created.id}`,
    {
      revision: fromAnotherSession.revision + 1,
      details: "Permit verified.",
    },
    "PATCH",
  );
  await blockers.getByRole("button", { name: "Confirm resolution" }).click();
  await expect(blockers.getByText("Permit verified.")).toBeVisible();
  await blockers.getByRole("button", { name: "Use latest revision" }).click();
  await expect(blockers.getByLabel("Resolution note")).toHaveValue(
    "The vendor granted access.",
  );
  await blockers.getByRole("button", { name: "Confirm resolution" }).click();
  await expect(blockers.getByText("No open blockers.")).toBeVisible();
  await blockers.getByText("Resolved blockers (1)").click();
  await expect(blockers.getByText("The vendor granted access.")).toBeVisible();

  await page.goto(roadmap);
  await expect(
    next.getByRole("link", { name: "Scheduled rollout" }),
  ).toBeVisible();
  await expect(open).toHaveCount(0);
});
