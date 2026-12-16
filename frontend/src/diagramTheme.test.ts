import { describe, expect, it } from "vitest";
import { themes } from "../diagram.js";
import base from "./styles/base.css?raw";

// The canvas carries its own copy of Worklog's colours, so an exported diagram draws as the app
// does with no style sheet beside it. Each one must stay the token it copies.
const TOKENS: Record<string, string> = {
  paper: "--paper",
  paper2: "--paper-2",
  bg: "--bg",
  ink: "--ink",
  muted: "--muted",
  line: "--line",
  edge: "--field-edge",
  teal: "--teal",
  wash: "--teal-wash",
  danger: "--danger",
  amber: "--amber",
  doing: "--status-doing-border",
  waiting: "--status-waiting-border",
  waitingInk: "--status-waiting-ink",
  active: "--status-active-border",
  activeInk: "--status-active-ink",
  parked: "--status-parked-border",
  done: "--status-done-border",
};

function tokens(selector: string): Record<string, string> {
  const start = base.indexOf(selector + " {");
  expect(start, selector).toBeGreaterThanOrEqual(0);
  const body = base.slice(start, base.indexOf("}", start));
  return Object.fromEntries(
    [...body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)].map((m) => [
      m[1],
      m[2].trim(),
    ]),
  );
}

describe("diagram colours", () => {
  it.each([
    ["light", ":root"],
    ["dark", ':root[data-theme="dark"]'],
  ] as const)("draws the %s theme in Worklog's tokens", (name, selector) => {
    const sheet = tokens(selector);
    expect(Object.keys(themes[name]).sort()).toEqual(
      Object.keys(TOKENS).sort(),
    );
    for (const [key, token] of Object.entries(TOKENS))
      expect(themes[name][key], token).toBe(sheet[token]);
  });
});
