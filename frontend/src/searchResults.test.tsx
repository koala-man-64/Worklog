import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import {
  markMatches,
  parseSearchRoute,
  RESULT_GROUPS,
  RESULT_KINDS,
  resultHref,
  searchHash,
} from "./searchResults";

const base = { title: "T", snippet: "", ownerId: "owner" };

describe("resultHref", () => {
  it("opens a step on its roadmap with the step selected", () => {
    expect(resultHref({ ...base, id: "s1", type: "step", routeType: "roadmaps", routeId: "r1" })).toBe("#roadmaps/r1/s1");
  });
  it("opens a discussion message in its thread at the message", () => {
    expect(
      resultHref({ ...base, id: "m1", type: "discussion_message", routeType: "discussions", routeId: "d1" }),
    ).toBe("#discussions/d1/m1");
  });
  it("opens a ticket comment on its ticket at the comment", () => {
    expect(resultHref({ ...base, id: "c1", type: "ticket_comment", routeType: "tickets", routeId: "t1" })).toBe(
      "#tickets/t1/c1",
    );
  });
  it("keeps the other routes as they were", () => {
    expect(resultHref({ ...base, id: "n1", type: "note", routeType: "roadmaps", routeId: "r1" })).toBe(
      "#roadmaps/r1/notes/n1",
    );
    expect(resultHref({ ...base, id: "q1", type: "question", routeType: "roadmaps", routeId: "r1" })).toBe("#roadmaps/r1");
    expect(resultHref({ ...base, id: "i1", type: "item", routeType: "work", routeId: "i1" })).toBe("#work/i1");
    expect(resultHref({ ...base, id: "r9", type: "roadmap", routeType: "roadmaps", routeId: null })).toBe("#roadmaps/r9");
  });
  it("opens a repository on its own page", () => {
    expect(
      resultHref({ ...base, id: "p1", type: "repository", routeType: "repositories", routeId: "p1" }),
    ).toBe("#repositories/p1");
    expect(RESULT_KINDS.repository).toBe("Repository");
    expect(RESULT_GROUPS.find((group) => group.id === "repositories")?.types).toEqual(["repository"]);
  });
});

it("names every kind of result in words", () => {
  for (const label of Object.values(RESULT_KINDS)) expect(label).toMatch(/^[A-Z][A-Za-z ]+$/);
  expect(RESULT_KINDS.discussion_message).toBe("Discussion message");
  expect(RESULT_KINDS.ticket_comment).toBe("Ticket comment");
});

describe("markMatches", () => {
  const marks = (text: string, query: string) =>
    [...render(<p>{markMatches(text, query)}</p>).container.querySelectorAll("mark")].map((m) => m.textContent);

  it("marks the searched prefix at the start of each word, in any case", () => {
    expect(marks("Parser rewrite: the parsing pass reparses", "pars")).toEqual(["Pars", "pars"]);
  });
  it("marks every searched word", () => {
    expect(marks("Retry the vendor sync tonight", "sync vendor")).toEqual(["vendor", "sync"]);
  });
  it("leaves text without a match unmarked", () => {
    expect(marks("Nothing here", "absent")).toEqual([]);
    expect(marks("Nothing here", "  ")).toEqual([]);
  });
});

describe("search addresses", () => {
  it("holds the query, then the offset and archive choice only when they differ from the first page", () => {
    expect(searchHash({ query: "vendor contract", offset: 0, archived: false })).toBe("#search/vendor%20contract");
    expect(searchHash({ query: "a/b", offset: 50, archived: false })).toBe("#search/a%2Fb/50");
    expect(searchHash({ query: "x", offset: 0, archived: true })).toBe("#search/x/0/archived");
    expect(searchHash({ query: "x", offset: 100, archived: true })).toBe("#search/x/100/archived");
  });
  it("reads back what it writes", () => {
    for (const route of [
      { query: "vendor contract", offset: 0, archived: false },
      { query: "50% / done #4", offset: 50, archived: true },
    ]) {
      const [, query, offset, archived] = searchHash(route).slice(1).split("/");
      expect(parseSearchRoute(query, offset, archived)).toEqual(route);
    }
  });
  it("holds the kind of result after the archive choice, and reads it back", () => {
    expect(searchHash({ query: "x", offset: 0, archived: false, kind: "tickets" })).toBe("#search/x/0/active/tickets");
    expect(searchHash({ query: "x", offset: 50, archived: true, kind: "work" })).toBe("#search/x/50/archived/work");
    expect(parseSearchRoute("x", "0", "active", "tickets")).toEqual({ query: "x", offset: 0, archived: false, kind: "tickets" });
    expect(parseSearchRoute("x", "50", "archived", "work")).toEqual({ query: "x", offset: 50, archived: true, kind: "work" });
    // A kind the page does not know reads as every kind.
    expect(parseSearchRoute("x", "0", "active", "nonsense")).toEqual({ query: "x", offset: 0, archived: false });
  });
  it("puts every kind of result in one group", () => {
    const grouped = RESULT_GROUPS.flatMap((group) => group.types);
    expect([...grouped].sort()).toEqual(Object.keys(RESULT_KINDS).sort());
    expect(new Set(grouped).size).toBe(grouped.length);
  });
  it("reads a malformed query or offset as none", () => {
    expect(parseSearchRoute("100%", "-5", "yes")).toEqual({ query: "", offset: 0, archived: false });
    expect(parseSearchRoute(undefined, "2.5")).toEqual({ query: "", offset: 0, archived: false });
  });
});
