import { chromium } from "@playwright/test";
import { writeFile } from "node:fs/promises";
const [url, fmt, path] = process.argv.slice(2);
const browser = await chromium
  .launch({ channel: "msedge" })
  .catch(() => chromium.launch());
try {
  const page = await browser.newPage();
  await page.goto(url);
  const result = JSON.parse(
    await page.locator("#result").textContent({ timeout: 10000 }),
  );
  if (fmt === "svg") await writeFile(path, result.svg);
  if (fmt === "png") {
    const [width, height] = result.size.split(",").map(Number);
    await page.setViewportSize({ width, height });
    await page.screenshot({ path, type: "png", timeout: 60000 });
  }
  process.stdout.write(JSON.stringify(result.issues));
} finally {
  await browser.close();
}
