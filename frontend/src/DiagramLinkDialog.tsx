import { useEffect, useId, useRef, useState } from "react";
import { useData } from "./hooks";
import type { Answer } from "./apiTypes";

/** A record a diagram or one of its cards can link to, by the path the diagram stores. */
export type LinkChoice = { ref: string; kind: string; title: string };

const LIMIT = 8;

/**
 * Finds a roadmap, step, ticket or repository to link a diagram to. With nothing typed it offers
 * roadmaps and repositories; steps and tickets appear once there are words to find them by.
 * Enter picks the first match, and Escape or Close picks nothing.
 */
export function DiagramLinkDialog({
  linked,
  onPick,
  onClose,
}: {
  /** Records already linked are not offered again. */
  linked: string[];
  onPick: (choice: LinkChoice) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const box = useRef<HTMLInputElement>(null);
  const heading = useId();
  const [typed, setTyped] = useState("");
  // The lists follow once typing pauses.
  const [q, setQ] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQ(typed.trim()), 200);
    return () => clearTimeout(timer);
  }, [typed]);
  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (typeof el.showModal === "function") {
      if (!el.open) el.showModal();
    } else el.setAttribute("open", "");
    // An opening dialog gives focus to its first control, the Close button: typing should search.
    box.current?.focus();
    el.addEventListener("close", onClose);
    return () => el.removeEventListener("close", onClose);
  }, [onClose]);

  const word = encodeURIComponent(q);
  const roadmaps = useData<Answer<"/api/v1/roadmaps">>(
    "/roadmaps?archived=false",
  );
  const repositories = useData<Answer<"/api/v1/repositories">>(
    `/repositories?archived=false&limit=${LIMIT}&q=${word}`,
    undefined,
    { keepPrevious: true },
  );
  const tickets = useData<Answer<"/api/v1/tickets">>(
    `/tickets?status=all&limit=${LIMIT}&q=${word}`,
    undefined,
    { keepPrevious: true, enabled: q !== "" },
  );
  const steps = useData<Answer<"/api/v1/search">>(
    `/search?q=${word}&archived=false&limit=${LIMIT}&type=step`,
    undefined,
    { keepPrevious: true, enabled: q !== "" },
  );
  const roadmapTitles = new Map(
    (roadmaps.data?.items ?? []).map((r) => [r.id, r.title] as const),
  );
  const choices: (LinkChoice & { note?: string })[] = [
    ...(roadmaps.data?.items ?? [])
      .filter((r) => r.title.toLowerCase().includes(q.toLowerCase()))
      .slice(0, LIMIT)
      .map((r) => ({
        ref: "roadmaps/" + r.id,
        kind: "Roadmap",
        title: r.title || "Untitled roadmap",
      })),
    ...(q ? (steps.data?.items ?? []) : [])
      .filter((s) => s.routeId)
      .map((s) => ({
        ref: `roadmaps/${s.routeId}/${s.id}`,
        kind: "Step",
        title: s.title || "Untitled step",
        note: roadmapTitles.get(s.routeId!),
      })),
    ...(q ? (tickets.data?.items ?? []) : []).map((t) => ({
      ref: "tickets/" + t.id,
      kind: "Ticket",
      title: `${t.key} ${t.title}`,
    })),
    ...(repositories.data?.items ?? [])
      .filter((r) => !r.mergedInto)
      .map((r) => ({
        ref: "repositories/" + r.id,
        kind: "Repository",
        title: r.name,
      })),
  ];
  const offered = choices.filter((c) => !linked.includes(c.ref));
  const sources = [roadmaps, repositories, ...(q ? [tickets, steps] : [])];
  const failed = sources.some((s) => s.error);
  const loading = sources.some((s) => s.isPending);
  // Only matches for what is typed now, not ones left over from the last search.
  const settled =
    q === typed.trim() &&
    !sources.some((s) => s.isPlaceholderData || s.isPending);
  // Enter pressed before the matches for what was typed arrived picks the first once they do.
  const entered = useRef(false);
  const first = settled ? offered[0] : undefined;
  useEffect(() => {
    if (!entered.current || !settled) return;
    entered.current = false;
    if (first) onPick(first);
  });
  return (
    <dialog
      ref={dialog}
      className="exec-dialog diagram-link-dialog"
      aria-labelledby={heading}
    >
      <div className="exec-dialog-head">
        <h1 id={heading}>Link a record</h1>
        <button
          type="button"
          className="quiet"
          aria-label="Close record search"
          onClick={() =>
            dialog.current?.open && typeof dialog.current.close === "function"
              ? dialog.current.close()
              : onClose()
          }
        >
          Close
        </button>
      </div>
      <div className="link-search">
        <input
          type="search"
          aria-label="Find a record to link"
          placeholder="Find a roadmap, step, ticket or repository…"
          ref={box}
          value={typed}
          onChange={(e) => {
            entered.current = false;
            setTyped(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            if (settled && offered[0]) onPick(offered[0]);
            else if (!settled) entered.current = true;
          }}
        />
        {failed ? (
          <p role="alert">Could not load every match. Try the search again.</p>
        ) : null}
        {offered.length ? (
          <ul aria-label="Records to link">
            {offered.map((c) => (
              <li key={c.ref}>
                <button type="button" onClick={() => onPick(c)}>
                  <small>{c.kind}</small>
                  <span>{c.title}</span>
                  {c.note && <small>in {c.note}</small>}
                </button>
              </li>
            ))}
          </ul>
        ) : loading ? (
          <p className="muted">Searching…</p>
        ) : (
          <p className="muted">
            {choices.length
              ? "Every match is already linked."
              : q
                ? "Nothing matches this search."
                : "No roadmaps or repositories yet."}
          </p>
        )}
        {!q && (
          <small className="muted">
            Type to find a step or a ticket as well.
          </small>
        )}
      </div>
    </dialog>
  );
}
