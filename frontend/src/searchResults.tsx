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
  person: "Person",
  ticket: "Ticket",
  ticket_comment: "Ticket comment",
  discussion: "Discussion",
  discussion_message: "Discussion message",
  resource: "Resource",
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
