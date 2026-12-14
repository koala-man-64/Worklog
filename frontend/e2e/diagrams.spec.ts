import { readFile } from "node:fs/promises";
import { test, expect } from "@playwright/test";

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
  const input = canvas.getByLabel("title", { exact: true });
  await input.fill("Gateway");
  await input.blur();
  await click("Save");
  await expect(canvas).toContainText("Saved revision 2");
  await click("+ Card");
  await input.fill("Database");
  await input.blur();
  await canvas.getByLabel("x", { exact: true }).fill("1200");
  await canvas.getByLabel("x", { exact: true }).blur();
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
  await page.getByRole("button", { name: "Restore v2" }).click();
  await expect(canvas.locator("g[data-group=placements]")).toHaveCount(1);
});
