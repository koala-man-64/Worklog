import { readFile } from "node:fs/promises";
import { test, expect } from "@playwright/test";

test("create and reopen diagrams linked only to the originating roadmap or step", async ({
  page,
}) => {
  const title = "Diagram roadmap " + Date.now();
  const step = "Trace the order";
  await page.goto("/#roadmaps");
  await page.getByLabel("Roadmap title", { exact: true }).fill(title);
  await page
    .getByRole("button", { name: "Create roadmap", exact: true })
    .click();
  await page.getByRole("link", { name: title, exact: true }).first().click();
  await page.getByRole("button", { name: "Edit structure" }).click();
  await page.getByRole("button", { name: "Add step", exact: true }).click();
  await page.getByLabel("Step 1 title", { exact: true }).fill(step);
  await page.getByRole("button", { name: "Save new version" }).click();
  await expect(page.getByText(step, { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Status", exact: true }).click();
  const status = page.getByRole("region", { name: "Status" });
  await expect(status.getByRole("link", { name: step })).toBeVisible();

  async function createAndReopen(name: string, kind: string) {
    const source = page.url();
    const target = new URL(source).hash.slice(1);
    await page
      .getByRole("button", { name: "Create diagram", exact: true })
      .click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
    // The page names the record the diagram is linked to, and links back to it.
    await expect(
      page
        .locator(".diagram-refs")
        .getByRole("link", { name: kind + " · " + name }),
    ).toHaveAttribute("href", "#" + target);
    const diagram = page.url();
    const id = new URL(diagram).hash.split("/")[1];
    const saved = await page.request.get("/api/v1/diagrams/" + id);
    expect((await saved.json()).document.refs).toEqual([target]);

    await page.goto(source);
    const link = page.locator(".diagram-links a");
    await expect(link).toHaveText([name]);
    await link.click();
    await expect(page).toHaveURL(diagram);
    await expect(
      page
        .locator(".diagram-canvas")
        .getByRole("button", { name: "Edit", exact: true }),
    ).toBeVisible();
    await page.goto(source);
  }

  await createAndReopen(title, "Roadmap");
  await status.getByRole("link", { name: step }).click();
  await createAndReopen(step, "Step");
});

test("export a diagram as PNG", async ({ page }) => {
  await page.goto("/#diagrams");
  await page.getByLabel("Diagram name").fill("PNG " + Date.now());
  await page.getByRole("button", { name: "New diagram" }).click();
  const canvas = page.locator(".diagram-canvas");
  await canvas.getByRole("button", { name: "Edit", exact: true }).click();
  await canvas.getByRole("button", { name: "+ Card" }).click();
  const downloading = page.waitForEvent("download");
  await canvas.getByLabel("Export").selectOption("png");
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("diagram.png");
  const png = await readFile(await download.path());
  expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
});

test("author, trace and restore a diagram", async ({ page }) => {
  const title = "Map " + Date.now();
  await page.goto("/#diagrams");
  await page.getByLabel("Diagram name").fill(title);
  await page.getByRole("button", { name: "New diagram" }).click();
  const canvas = page.locator(".diagram-canvas");
  const click = async (name: string) =>
    canvas.getByRole("button", { name, exact: true }).click();
  await click("Edit");
  await click("+ Card");
  const input = canvas.getByLabel("Title", { exact: true });
  await input.fill("Gateway");
  await input.blur();
  await click("Save");
  await expect(canvas).toContainText("Saved revision 2");
  await click("+ Card");
  await input.fill("Database");
  await input.blur();
  await canvas.getByLabel("X", { exact: true }).fill("1200");
  await canvas.getByLabel("X", { exact: true }).blur();
  await click("Fit");
  await click("Connect to…");
  await canvas.locator("g[data-group=placements]").first().click();
  await click("Save");
  await expect(canvas).toContainText("Saved revision 3");
  await page.reload();
  await canvas.getByPlaceholder("Find a component…").fill("Gateway");
  await click("Gateway");
  await expect(canvas.getByRole("button", { name: "Database" })).toBeVisible();
  await page.getByRole("button", { name: "History", exact: true }).click();
  // The heading follows each save without redrawing the canvas.
  await expect(page.locator(".diagram-saved")).toContainText("Revision 3");
  await page.getByRole("button", { name: "Restore revision 2" }).click();
  await expect(page.locator(".diagram-saved")).toContainText("Revision 4");
  await expect(canvas.locator("g[data-group=placements]")).toHaveCount(1);
});

test("link a diagram to a record by searching, then unlink it", async ({
  page,
}) => {
  const repo = "diagram-link-" + crypto.randomUUID();
  await page.goto("/#repositories");
  await page.getByRole("button", { name: "Add repository" }).click();
  await page.getByLabel("Repository name").fill(repo);
  await page.getByRole("button", { name: "Add repository" }).click();
  await expect(
    page.getByRole("status").getByRole("link", { name: repo }),
  ).toBeVisible();

  await page.goto("/#diagrams");
  await page.getByLabel("Diagram name").fill("Linked " + Date.now());
  await page.getByRole("button", { name: "New diagram" }).click();
  const canvas = page.locator(".diagram-canvas");
  await canvas.getByRole("button", { name: "Edit", exact: true }).click();
  await canvas.getByRole("button", { name: "Link a record…" }).click();
  const search = page.getByRole("dialog", { name: "Link a record" });
  // The search takes what is typed as soon as it opens.
  await expect(search.getByLabel("Find a record to link")).toBeFocused();
  await page.keyboard.type(repo);
  const match = search.getByRole("button", { name: repo });
  await expect(match).toBeVisible();
  await expect(search.getByRole("listitem")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(search).toBeHidden();

  // The editor names the record at once; the page does once the link is saved.
  const name = "Repository · " + repo;
  await expect(canvas.getByRole("link", { name })).toBeVisible();
  await canvas.getByRole("button", { name: "Save", exact: true }).click();
  await expect(canvas).toContainText("Saved revision 2");
  await expect(
    page.locator(".diagram-refs").getByRole("link", { name }),
  ).toHaveAttribute("href", /^#repositories\//);

  // A linked record is not offered again.
  await canvas.getByRole("button", { name: "Link a record…" }).click();
  await search.getByLabel("Find a record to link").fill(repo);
  await expect(search).toContainText("Every match is already linked.");
  await search.getByRole("button", { name: "Close record search" }).click();

  await canvas.getByRole("button", { name: "Remove link to " + name }).click();
  await canvas.getByRole("button", { name: "Save", exact: true }).click();
  await expect(canvas).toContainText("Saved revision 3");
  await expect(page.locator(".diagram-refs")).toHaveCount(0);
});

test("start and link diagrams from a repository's page", async ({ page }) => {
  const repo = "diagram-repo-" + crypto.randomUUID();
  const other = "Existing map " + crypto.randomUUID();
  await page.goto("/#diagrams");
  await page.getByLabel("Diagram name").fill(other);
  await page.getByRole("button", { name: "New diagram" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(other);

  await page.goto("/#repositories");
  await page.getByRole("button", { name: "Add repository" }).click();
  await page.getByLabel("Repository name").fill(repo);
  await page.getByRole("button", { name: "Add repository" }).click();
  await page.getByRole("status").getByRole("link", { name: repo }).click();
  // The fold counts the diagrams linked to the repository before it is opened.
  await page.getByRole("button", { name: "Diagrams 0", exact: true }).click();
  const section = page.getByRole("region", { name: "Diagrams" });
  await expect(section).toContainText("No diagram is linked yet.");
  const source = page.url();

  // A new diagram takes the repository's name and its link.
  await section.getByRole("button", { name: "Create diagram" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(repo);
  await expect(
    page
      .locator(".diagram-refs")
      .getByRole("link", { name: "Repository · " + repo }),
  ).toHaveAttribute("href", "#" + new URL(source).hash.slice(1));

  // One that exists is found by name and linked without opening it.
  await page.goto(source);
  await expect(section.getByRole("link")).toHaveText([repo]);
  await expect(
    page.getByRole("button", { name: "Diagrams 1", exact: true }),
  ).toBeVisible();
  await section.getByRole("button", { name: "Link a diagram" }).click();
  await page.keyboard.type(other);
  await expect(
    section.getByRole("list", { name: "Diagram matches" }).getByRole("button"),
  ).toHaveText([other]);
  await page.keyboard.press("Enter");
  await expect(section.getByRole("link")).toHaveText([other, repo]);
  await expect(
    page.getByRole("button", { name: "Diagrams 2", exact: true }),
  ).toBeVisible();
});

test("style shapes, colors, AI and cloud icons, and connection styles", async ({
  page,
}) => {
  await page.goto("/#diagrams");
  await page.getByLabel("Diagram name").fill("Cloud AI " + Date.now());
  await page.getByRole("button", { name: "New diagram" }).click();
  const canvas = page.locator(".diagram-canvas");
  const click = async (name: string) =>
    canvas.getByRole("button", { name, exact: true }).click();
  await click("Edit");

  // First node: Hexagon, Purple, AI Orchestrator icon.
  await click("+ Card");
  const titleInput = canvas.getByLabel("Title", { exact: true });
  await titleInput.fill("Orchestrator");
  await titleInput.blur();
  await canvas.getByLabel("Shape", { exact: true }).selectOption("hexagon");
  await canvas.getByRole("button", { name: "Color: Purple", exact: true }).click();
  await click("Choose icon");
  await canvas.getByLabel("Filter icons").fill("orchestrator");
  await canvas.getByRole("button", { name: "Icon: Orchestrator", exact: true }).click();

  // Second node: Cylinder, GCP blue, BigQuery icon.
  await click("+ Card");
  await titleInput.fill("Warehouse");
  await titleInput.blur();
  await canvas.getByLabel("X", { exact: true }).fill("720");
  await canvas.getByLabel("X", { exact: true }).blur();
  await canvas.getByLabel("Shape", { exact: true }).selectOption("cylinder");
  await canvas.getByRole("button", { name: "Color: GCP", exact: true }).click();
  await click("Choose icon");
  await canvas.getByRole("button", { name: "GCP", exact: true }).click();
  await canvas.getByRole("button", { name: "Icon: BigQuery", exact: true }).click();

  // Third node: AWS Lambda using AWS category tab and AWS swatch, plus multi-term search check.
  await click("+ Card");
  await titleInput.fill("Worker");
  await titleInput.blur();
  await canvas.getByLabel("X", { exact: true }).fill("1160");
  await canvas.getByLabel("X", { exact: true }).blur();
  await canvas.getByRole("button", { name: "Color: AWS", exact: true }).click();
  await click("Choose icon");
  await canvas.getByRole("button", { name: "AWS", exact: true }).click();
  await canvas.getByRole("button", { name: "Icon: AWS Lambda", exact: true }).click();
  await canvas.getByRole("button", { name: "All", exact: true }).click();
  await canvas.getByLabel("Filter icons").fill("azure blob");
  await expect(
    canvas.getByRole("button", { name: "Icon: Blob Storage", exact: true }),
  ).toBeVisible();

  // Connect second card back to first, then style as curved dashed bidirectional Azure line.
  await click("Fit");
  await canvas.locator("g[data-group=placements]").nth(1).click();
  await click("Connect to…");
  await canvas.locator("g[data-group=placements]").first().click();
  await canvas.getByLabel("Line style", { exact: true }).selectOption("dashed");
  await canvas.getByLabel("Line path", { exact: true }).selectOption("curved");
  await canvas.getByLabel("Direction", { exact: true }).selectOption("both");
  await canvas.getByRole("button", { name: "Color: Azure", exact: true }).click();

  await click("Save");
  await expect(canvas).toContainText("Saved revision 2");

  // Verify persisted document and rendered SVG after a full reload.
  const id = new URL(page.url()).hash.split("/")[1];
  const saved = await (await page.request.get("/api/v1/diagrams/" + id)).json();
  const byTitle = Object.fromEntries(
    saved.document.components.map((c: { title: string }) => [c.title, c]),
  );
  expect(byTitle.Orchestrator).toMatchObject({
    shape: "hexagon",
    color: "purple",
    icon: "ai-orchestrator",
  });
  expect(byTitle.Warehouse).toMatchObject({
    shape: "cylinder",
    color: "gcp",
    icon: "gcp-bigquery",
  });
  expect(byTitle.Worker).toMatchObject({
    color: "aws",
    icon: "aws-lambda",
  });
  expect(saved.document.edges[0]).toMatchObject({
    color: "azure",
    lineStyle: "dashed",
    routing: "curved",
    direction: "both",
  });

  await page.reload();
  await expect(canvas.locator("g[data-group=placements] polygon")).toHaveCount(1);
  await expect(canvas.locator("g[data-group=placements] ellipse")).toHaveCount(1);
  await expect(canvas.locator("svg[viewBox='0 0 24 24']")).toHaveCount(3);
  const edge = canvas.locator("g[data-group=edges] path[marker-end]");
  await expect(edge).toHaveAttribute("marker-start", /^url\(#arr-start-/);
  await expect(edge).toHaveAttribute("marker-end", /^url\(#arr-end-/);

  // PNG export succeeds with embedded icons and shapes.
  const downloading = page.waitForEvent("download");
  await canvas.getByLabel("Export").selectOption("png");
  const png = await readFile(await (await downloading).path());
  expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
});
