import { describe, expect, it } from "vitest";
import { excerpt, plainText } from "./excerpt";

describe("plainText", () => {
  it("reads a heading, a bold label and a link as their text, not their syntax", () => {
    expect(
      plainText(
        "## Context\n\n**Owner:** see [the runbook](https://example.com/docs/runbook?x=1) first.",
      ),
    ).toBe("Context Owner: see the runbook first.");
  });
  it("drops emphasis, code and list markers, keeps image alt text, and hides raw HTML", () => {
    expect(
      plainText(
        "- _one_ `two`\n- ~~three~~ ![a chart](c.png)\n\n> quoted <b>bold</b>\n\n```\ncode line\n```",
      ),
    ).toBe("one two three a chart quoted bold code line");
  });
  it("reads a reference link by its text and leaves its definition out", () => {
    expect(
      plainText("Read [the spec][s].\n\n[s]: https://example.com/spec"),
    ).toBe("Read the spec.");
  });
  it("reads a bare URL as written, and a table cell by cell", () => {
    expect(plainText("At https://example.com today")).toBe(
      "At https://example.com today",
    );
    expect(plainText("| a | b |\n| - | - |\n| 1 | 2 |")).toBe("a b 1 2");
  });
});

describe("excerpt", () => {
  it("keeps a text that fits as it is, and reads nothing as empty", () => {
    expect(excerpt("**Short** note", 40)).toBe("Short note");
    expect(excerpt(null, 40)).toBe("");
    expect(excerpt("", 40)).toBe("");
  });
  it("cuts after the last whole word that fits, with an ellipsis", () => {
    expect(excerpt("The quick brown fox jumps over the lazy dog", 18)).toBe(
      "The quick brown…",
    );
    // The cut falls exactly at a word's end, so that word stays.
    expect(excerpt("The quick brown fox jumps", 15)).toBe("The quick brown…");
  });
  it("drops a comma or colon left before the ellipsis", () => {
    expect(excerpt("**Owner:** someone with a long name", 7)).toBe("Owner…");
    expect(excerpt("one, two, three", 9)).toBe("one, two…");
  });
  it("cuts one word longer than the room at the room", () => {
    expect(excerpt("Supercalifragilistic", 5)).toBe("Super…");
  });
  it("counts a link by its text, so the URL takes no room", () => {
    expect(
      excerpt("See [docs](https://example.com/a/very/long/path) now", 20),
    ).toBe("See docs now");
  });
  it("parses only the start of a very long text and marks that more follows", () => {
    const long = "word ".repeat(2000);
    expect(excerpt(long, 30)).toBe("word word word word word word…");
    // A link whose URL runs past the parsed start reads as one long word, which the cut leaves out.
    const url = "Intro [x](https://example.com/" + "a".repeat(5000) + ")";
    expect(excerpt(url, 10)).toBe("Intro…");
  });
});
