import { Fragment, useEffect, useSyncExternalStore } from "react";

/**
 * The waiting proposals the person's latest plan edit left stale, whose agents Worklog told
 * (UI roadmap step 2.1). The next plan edit replaces it, and the person can dismiss it.
 */
export type StaleEdit = {
  /** The record the edit saved: a step, or a roadmap for a roadmap-wide edit. */
  record: string;
  title: string;
  proposals: { id: string; title: string }[];
};
let latest: StaleEdit | null = null;
// The records whose line is on screen beside them, so the page-wide line leaves them out.
let beside: readonly string[] = [];
let snapshot: { latest: StaleEdit | null; beside: readonly string[] } = {
  latest,
  beside,
};
const listeners = new Set<() => void>();
function set(next: StaleEdit | null, nextBeside = beside) {
  latest = next;
  beside = nextBeside;
  snapshot = { latest, beside };
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
type Saved = {
  id?: string;
  title?: string;
  parent?: { id: string; title: string };
  staleProposals?: { id: string; title: string }[];
};
/** Reads a write's answer: only a plan edit's says which waiting proposals it left stale. */
export function noteWrite(answer: unknown) {
  if (!answer || typeof answer !== "object" || !("staleProposals" in answer))
    return;
  const saved = answer as Saved;
  // A split saves its parent step.
  const record = saved.parent ?? saved;
  const proposals = saved.staleProposals ?? [];
  set(
    proposals.length && record.id
      ? { record: record.id, title: record.title ?? "", proposals }
      : null,
  );
}
/** Forgets the latest edit's proposals, as after the person dismisses them. */
export function dismissStaleProposals() {
  set(null);
}
/**
 * Says which waiting proposals the latest edit of one of `records` sent back. A line `beside`
 * its record, under the saved fields, takes it from the page-wide line, which names the record.
 */
export function StaleProposals({
  records,
  beside: placed = false,
}: {
  records: readonly string[];
  beside?: boolean;
}) {
  const key = records.join(" ");
  useEffect(() => {
    if (!placed) return;
    const mine = key.split(" ");
    set(latest, [...beside, ...mine]);
    return () => {
      const left = [...beside];
      for (const record of mine) {
        const at = left.indexOf(record);
        if (at >= 0) left.splice(at, 1);
      }
      set(latest, left);
    };
  }, [placed, key]);
  const { latest: edit, beside: placedRecords } = useSyncExternalStore(
    subscribe,
    () => snapshot,
  );
  if (
    !edit ||
    !records.includes(edit.record) ||
    (!placed && placedRecords.includes(edit.record))
  )
    return null;
  const named = !placed;
  const one = edit.proposals.length === 1;
  return (
    <p className="stale-proposals" role="status">
      <span>
        {named && edit.title && <>Saved {edit.title}. </>}
        {edit.proposals.length} waiting{" "}
        {one ? "proposal was" : "proposals were"} written against the old
        version and went back to {one ? "its agent" : "their agents"}:{" "}
        {edit.proposals.map((proposal, index) => (
          <Fragment key={proposal.id}>
            {index > 0 && ", "}
            <a href={`#review/${proposal.id}`}>{proposal.title}</a>
          </Fragment>
        ))}
        .
      </span>
      <button type="button" className="quiet" onClick={dismissStaleProposals}>
        Dismiss
      </button>
    </p>
  );
}
