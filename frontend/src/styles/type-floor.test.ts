import { describe, expect, it } from "vitest";
import live from "./live.css?raw";
import roadmaps from "./roadmaps.css?raw";

// The root font size in base.css: rem values are multiples of it.
const ROOT_PX = 14;

describe("text size floor", () => {
  it.each([
    ["live.css", live],
    ["roadmaps.css", roadmaps],
  ])("%s sets no font size under 12 px", (_sheet, text) => {
    const small = [...text.matchAll(/font-size:\s*(\d*\.?\d+)(rem|px|em)\s*;/g)]
      .filter(([, value, unit]) => unit === "em" || Number(value) * (unit === "rem" ? ROOT_PX : 1) < 12)
      .map(([declaration]) => declaration);
    expect(small).toEqual([]);
  });
});
