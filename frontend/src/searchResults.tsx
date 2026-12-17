import type { ReactNode } from "react";
import type { Answer } from "./apiTypes";

type SearchResult = Answer<"/api/v1/search">["items"][number];

/** Each kind of search result, in the words the page shows it by. */
export const RESULT_KINDS: Record<SearchResult["type"], string> = {
  item: "Work item",
  step: "Step",
  roadmap: "Roadmap",
  note: "Note",
  attachment: "File",
  link: "Link",
  chat: "Chat",
  github: "GitHub reference",
  question: "Question",
  decision: "Decision",
  risk: "Risk",
  person: "Person",
  ticket: "Ticket",
  ticket_comment: "Ticket comment",
  discussion: "Discussion",
  discussion_message: "Discussion message",
  diagram: "Diagram",
  reminder: "Reminder",
  resource: "Resource",
  repository: "Repository",
};

/**
 * Where a result opens: the record that matched where it has a page of its own, so a step opens
 * on its roadmap with the step selected, and a message or comment opens its thread or ticket
 * scrolled to it. Otherwise the page of the record it belongs to.
 */
export function resultHref(r: SearchResult): string {
  if (r.routeId) {
    if (r.type === "step" && r.routeType === "roadmaps") return `#roadmaps/${r.routeId}/${r.id}`;
    if (r.type === "note" && r.routeType === "roadmaps") return `#roadmaps/${r.routeId}/notes/${r.id}`;
    if (r.type === "discussion_message" && r.routeType === "discussions") return `#discussions/${r.routeId}/${r.id}`;
    if (r.type === "ticket_comment" && r.routeType === "tickets") return `#tickets/${r.routeId}/${r.id}`;
    return `#${r.routeType}/${r.routeId}`;
  }
  if (r.type === "roadmap") return "#roadmaps/" + r.id;
  if (r.type === "person") return "#people/" + r.id;
  return "#work/" + (r.ownerId ?? r.id);
}

/**
 * The kinds of result the Search page narrows to, a few to a group so the choices fit one row.
 * Every kind of result is in one group.
 */
export const RESULT_GROUPS: readonly {
  id: string;
  label: string;
  types: readonly SearchResult["type"][];
}[] = [
  { id: "work", label: "Work", types: ["item"] },
  {
    id: "roadmaps",
    label: "Roadmaps",
    types: ["roadmap", "step", "note", "question", "decision", "risk"],
  },
  { id: "tickets", label: "Tickets", types: ["ticket", "ticket_comment"] },
  {
    id: "discussions",
    label: "Discussions",
    types: ["discussion", "discussion_message"],
  },
  { id: "chats", label: "Chats", types: ["chat"] },
  {
    id: "files",
    label: "Files and links",
    types: ["attachment", "link", "github", "diagram", "resource"],
  },
  { id: "repositories", label: "Repositories", types: ["repository"] },
  { id: "other", label: "People and reminders", types: ["person", "reminder"] },
];

/** A search as its address holds it, so Back and reload show the same results. */
export type SearchRoute = {
  query: string;
  offset: number;
  archived: boolean;
  /** The group of kinds the results are narrowed to; absent for every kind. */
  kind?: string;
};

/**
 * The address of a search: `#search/<query>`, then the page's offset when it isn't the first or
 * anything follows it, then `archived` (or `active`, when a kind follows), then the kind.
 */
export function searchHash({
  query,
  offset,
  archived,
  kind,
}: SearchRoute): string {
  const rest = kind
    ? `/${offset}/${archived ? "archived" : "active"}/${kind}`
    : archived
      ? `/${offset}/archived`
      : offset
        ? `/${offset}`
        : "";
  return "#search/" + encodeURIComponent(query) + rest;
}

/** The search a `#search/…` address names; a malformed query or offset reads as none. */
export function parseSearchRoute(
  query = "",
  offset = "",
  archived = "",
  kind = "",
): SearchRoute {
  let text = "";
  try {
    text = decodeURIComponent(query);
  } catch {
    // An address typed by hand can hold a lone %; it opens an empty search, not an error.
  }
  const page = /^\d+$/.test(offset) ? Number(offset) : 0;
  const route = { query: text, offset: page, archived: archived === "archived" };
  return RESULT_GROUPS.some((g) => g.id === kind) ? { ...route, kind } : route;
}

// The words search matched on: what the backend's prefix_match takes from the query (\w+).
function words(query: string): string[] {
  return [...new Set(query.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [])];
}

/** The text with each word that starts with a searched word marked, as search matched it. */
export function markMatches(text: string, query: string): ReactNode {
  const terms = words(query).sort((a, b) => b.length - a.length);
  if (!terms.length || !text) return text;
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}_])(${terms.join("|")})`, "giu");
  const parts = text.split(pattern);
  // split with one capture group alternates text and match: odd indexes are matches.
  return parts.map((part, index) =>
    index % 2 === 1 ? <mark key={index}>{part}</mark> : part,
  );
}
