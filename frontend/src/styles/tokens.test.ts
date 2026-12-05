import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const dir = join(__dirname);
const sheets = readdirSync(dir).filter((name) => name.endsWith(".css"));
const base = readFileSync(join(dir, "base.css"), "utf8");

// Set from script as inline styles, so no sheet defines them.
const RUNTIME = new Set(["--sidebar-width", "--live-panel-width", "--columns"]);

function block(selector: string): Record<string, string> {
  const start = base.indexOf(selector + " {");
  expect(start, selector).toBeGreaterThanOrEqual(0);
  const body = base.slice(start, base.indexOf("}", start));
  return Object.fromEntries(
    [...body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]),
  );
}

const light = block(":root");
const dark = block(':root[data-theme="dark"]');
const systemDark = block(':root:not([data-theme="light"])');

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// color-mix(in srgb, fg N%, transparent) over a surface, as the status chips draw it.
function wash(fg: string, surface: string, share: number): string {
  return (
    "#" +
    [1, 3, 5]
      .map((i) => {
        const value = parseInt(fg.slice(i, i + 2), 16) * share + parseInt(surface.slice(i, i + 2), 16) * (1 - share);
        return Math.round(value).toString(16).padStart(2, "0");
      })
      .join("")
  );
}

describe("colour tokens", () => {
  it("defines every custom property the style sheets read", () => {
    const defined = new Set<string>();
    const read = new Map<string, string>();
    for (const sheet of sheets) {
      const text = readFileSync(join(dir, sheet), "utf8");
      for (const m of text.matchAll(/(--[a-z0-9-]+)\s*:/g)) defined.add(m[1]);
      for (const m of text.matchAll(/var\(\s*(--[a-z0-9-]+)/g)) read.set(m[1], sheet);
    }
    const missing = [...read].filter(([name]) => !defined.has(name) && !RUNTIME.has(name));
    expect(missing).toEqual([]);
  });

  it("gives the dark theme and the system dark theme the same tokens", () => {
    expect(systemDark).toEqual(dark);
    const themed = Object.keys(dark).sort();
    expect(themed.filter((name) => !(name in light))).toEqual([]);
  });

  it.each([
    ["light", light],
    ["dark", dark],
  ])("keeps amber and warning text at 4.5:1 in the %s theme", (_theme, tokens) => {
    for (const surface of [tokens["--paper"], tokens["--bg"], tokens["--paper-2"]]) {
      expect(contrast(tokens["--amber"], surface)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(tokens["--warning"], surface)).toBeGreaterThanOrEqual(4.5);
    }
    // Queued and ready session chips: amber text on a 16% amber wash.
    expect(contrast(tokens["--amber"], wash(tokens["--amber"], tokens["--paper"], 0.16))).toBeGreaterThanOrEqual(4.5);
  });
});
