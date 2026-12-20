import { expect, test } from "@playwright/test";

test("navigate saved views and refresh without publishing drafts", async ({
  page,
}) => {
  const identity = crypto.randomUUID();
  const path = "/api/v1/diagrams/" + identity;
  const frames = ["overview", "pipeline", "ingest"].map((id, i) => ({
    id,
    title: id,
    x: i * 800,
    y: 0,
    w: 700,
    h: 400,
    description: "",
    hidden: [],
  }));
  const components = ["pipeline", "ingest", "worker"].map((id) => ({
    id,
    title: id,
    refs: [],
    shape: "card",
    kind: "Service",
    repo: "",
    status: "",
    description: "",
    trigger: "",
    cron: "",
    event: "",
    source: "",
    output: "",
    icon: "",
    color: "",
    workload: false,
  }));
  const doc = {
    format: 1,
    title: "Example",
    description: "",
    refs: [],
    views: frames,
    components,
    placements: components.map(({ id }, i) => ({
      id,
      component: id,
      x: i * 800 + 100,
      y: 100,
      w: 400,
      h: 160,
    })),
    edges: [],
    sections: [],
    annotations: [],
  };
  let revision = 1,
    previews = 0;
  await page.route("**" + path, async (route) => {
    if (route.request().method() === "PATCH") {
      const data = route.request().postDataJSON();
      expect(data.revision).toBe(revision);
      expect(data.document.description).toBe("Updated");
      revision++;
      await route.fulfill({ json: { revision, id: identity } });
    } else
      await route.fulfill({
        json: {
          id: identity,
          title: doc.title,
          document: doc,
          revision,
          archived: false,
          refTitles: {},
          updatedAt: new Date().toISOString(),
          refreshAvailable: true,
        },
      });
  });
  await page.route("**" + path + "/evidence/preview", async (route) => {
    previews++;
    const data = route.request().postDataJSON();
    await route.fulfill({ json: { ...data.document, description: "Updated" } });
  });
  await page.goto("/#diagrams/" + identity);
  const canvas = page.locator(".diagram-canvas");
  const button = (name: string) =>
    canvas.getByRole("button", { name, exact: true }).first();
  for (const id of ["pipeline", "ingest"])
    await canvas
      .locator('g[data-group="placements"][data-key="' + id + '"]')
      .click();
  await expect(canvas.getByText("›", { exact: true })).toHaveCount(2);
  await button("pipeline").click();
  await expect(canvas.getByText("›", { exact: true })).toHaveCount(1);
  await button("overview").click();
  await button("Refresh architecture").click();
  await expect(canvas).toContainText("Refreshed.");
  expect(revision).toBe(2);
  await button("Edit").click();
  await button("+ Card").click();
  await button("Refresh architecture").click();
  await expect(canvas).toContainText("refreshed in draft");
  expect(previews).toBe(2);
  expect(revision).toBe(2);
  await expect(canvas.locator('g[data-group="placements"]')).toHaveCount(4);
});
