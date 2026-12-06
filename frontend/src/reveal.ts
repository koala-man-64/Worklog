import { useEffect, useRef, useState } from "react";

/** The element id a revealable record carries, so a link can bring it into view. */
export const revealId = (id: string) => "record-" + id;

/**
 * Brings one record of a paged list into view once, as a search result that names a message or
 * comment asks. While the record is not on the loaded page and `back` is given, it reads the
 * previous page; once the record is loaded it scrolls to it and focuses it. Returns the id it
 * revealed, for the list to mark, or undefined.
 *
 * `settled` is false while the page on screen is not the one asked for (pending or a placeholder),
 * so a stale page is never searched and `back` runs once per page.
 */
export function useReveal(
  target: string | undefined,
  settled: boolean,
  loadedIds: readonly string[],
  back: (() => void) | null,
) {
  const [revealed, setRevealed] = useState<string>();
  const finished = useRef(false);
  const found = target !== undefined && loadedIds.includes(target);
  useEffect(() => {
    if (!target || finished.current || !settled) return;
    if (found) {
      finished.current = true;
      setRevealed(target);
    } else if (back) {
      back();
    } else {
      // On the first page and still missing: archived, removed or never there. Leave the list as it is.
      finished.current = true;
    }
    // `back` is a new function each render and is left out: the page it reads follows from the others.
  }, [target, settled, found]);
  useEffect(() => {
    if (!revealed) return;
    const element = document.getElementById(revealId(revealed));
    // Optional: test DOMs (jsdom) have no scrollIntoView.
    element?.scrollIntoView?.({ block: "center" });
    element?.focus({ preventScroll: true });
  }, [revealed]);
  return revealed;
}
