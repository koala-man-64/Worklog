import { useId, useLayoutEffect, useRef, useState } from "react";
import { contextStorageKey } from "./api";
import { useCollapsed, useData } from "./hooks";
import { Icon, type IconName } from "./icons";
import type { Answer } from "./apiTypes";

/**
 * The sidebar's Roadmaps link, with how many questions are open on the person's roadmaps. It
 * shares the Roadmaps list query, so answering one counts again.
 */
export function RoadmapsLink({
  current,
  icon,
  label,
}: {
  current?: "page" | "true";
  icon: IconName;
  label: string;
}) {
  const roads = useData<Answer<"/api/v1/roadmaps">>("/roadmaps?archived=false");
  const open = roads.data?.items.reduce((n, r) => n + r.openQuestions, 0) ?? 0;
  return (
    <CountedLink
      route="roadmaps"
      current={current}
      icon={icon}
      label={label}
      count={open}
      noun="open question"
    />
  );
}

/** How often the Review link reads its count again: agents submit proposals from outside. */
export const REVIEW_COUNT_REFRESH_MS = 30_000;

/** The sidebar's Review link, with how many proposals wait for the person's decision. */
export function ReviewLink({
  current,
  icon,
  label,
}: {
  current?: "page" | "true";
  icon: IconName;
  label: string;
}) {
  const waiting = useData<Answer<"/api/v1/proposals">>(
    "/proposals?status=submitted&limit=1",
    REVIEW_COUNT_REFRESH_MS,
  );
  return (
    <CountedLink
      route="review"
      current={current}
      icon={icon}
      label={label}
      count={waiting.data?.total ?? 0}
      noun="waiting proposal"
    />
  );
}

/** How often what waits on the person is read again: agents ask and request from outside. */
export const NEEDS_YOU_REFRESH_MS = 30_000;

/** What waits on the person, as Live's summary counts it; Today and the sidebar share the read. */
export function useNeedsYou() {
  return useData<Answer<"/api/v1/needs-you">>(
    "/needs-you",
    NEEDS_YOU_REFRESH_MS,
  );
}

/** The sidebar's Discussions link, with how many approvals and agents' questions wait on the person. */
export function DiscussionsLink({
  current,
  icon,
  label,
}: {
  current?: "page" | "true";
  icon: IconName;
  label: string;
}) {
  const needs = useNeedsYou();
  const approvals = needs.data?.pendingApprovals ?? 0;
  const agents = needs.data?.agentsAwaitingAnswer ?? 0;
  return (
    <CountedLink
      route="discussions"
      current={current}
      icon={icon}
      label={label}
      count={approvals + agents}
      description={[
        approvals && plural(approvals, "approval") + " to decide",
        agents && plural(agents, "agent") + " waiting on your answer",
      ]
        .filter(Boolean)
        .join(", ")}
    />
  );
}

/** "1 approval", "2 approvals". */
export const plural = (count: number, noun: string) =>
  `${count} ${noun}${count === 1 ? "" : "s"}`;

/** A sidebar link with a count badge at its end, described in words; nothing shows at zero. */
function CountedLink({
  route,
  current,
  icon,
  label,
  count,
  noun,
  description: said,
}: {
  route: string;
  current?: "page" | "true";
  icon: IconName;
  label: string;
  count: number;
  /** What is counted, made plural as the count needs. */
  noun?: string;
  /** The count in words, when one noun can't say it. */
  description?: string;
}) {
  const description = useId();
  return (
    <a
      href={"#" + route}
      aria-current={current}
      aria-describedby={count ? description : undefined}
    >
      <Icon name={icon} size={18} />
      {label}
      {count > 0 && (
        <>
          <span className="nav-count" aria-hidden="true">
            {count}
          </span>
          <span id={description} hidden>
            {said ?? plural(count, noun ?? "")}
          </span>
        </>
      )}
    </a>
  );
}

/**
 * Groups roadmaps under their parents, keeping list order. A roadmap whose parent
 * is not in the list (archived, or filtered out) is shown at the top level.
 */
export function roadmapChildren<
  T extends { id: string; parentId?: string | null },
>(items: T[]) {
  const ids = new Set(items.map((r) => r.id));
  const children = new Map<string | null, T[]>();
  for (const r of items) {
    const parent = r.parentId && ids.has(r.parentId) ? r.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), r]);
  }
  return children;
}

// Shares the Roadmaps list query, so renames and archives refresh the nav too.
/** Fewer rows of room than this, and the sidebar starts with its roadmap list collapsed. */
const CRAMPED_ROWS = 4;
export function RoadmapNav({
  selected,
  open = true,
  onCramped,
}: {
  selected?: string;
  open?: boolean;
  /** Called once, when the list first shows, if it gets fewer than four rows of room. */
  onCramped?: () => void;
}) {
  const roads = useData<Answer<"/api/v1/roadmaps">>("/roadmaps?archived=false");
  const { collapsed, toggle, reveal } = useCollapsed(
    contextStorageKey("roadmaps-collapsed", "nav"),
  );
  const [revealed, setRevealed] = useState<string>();
  const items = roads.data?.items ?? [];
  // The fixed links keep their height and the list takes the room left (UI roadmap step 3.1).
  // Measured once, on the first render that shows roadmaps: a cramped list starts collapsed.
  const list = useRef<HTMLUListElement>(null);
  const measured = useRef(false);
  useLayoutEffect(() => {
    const ul = list.current;
    if (measured.current || !ul) return;
    measured.current = true;
    const row = ul.querySelector("a")?.getBoundingClientRect().height ?? 0;
    if (
      open &&
      row &&
      ul.scrollHeight > ul.clientHeight &&
      ul.clientHeight < CRAMPED_ROWS * row
    )
      onCramped?.();
  });
  // A roadmap opened from elsewhere shows in the tree: expand its collapsed ancestors once.
  if (items.length && selected !== revealed) {
    setRevealed(selected);
    const parents = new Map(items.map((r) => [r.id, r.parentId]));
    const ancestors: string[] = [];
    let parent = selected && parents.get(selected);
    while (parent && parents.has(parent) && !ancestors.includes(parent)) {
      ancestors.push(parent);
      parent = parents.get(parent);
    }
    if (ancestors.some((a) => collapsed.has(a))) reveal(ancestors);
  }
  if (items.length === 0) return null;
  const children = roadmapChildren(items);
  const render = (parent: string | null): React.ReactNode =>
    children.get(parent)?.map((r) => {
      const title = r.title || "Untitled";
      const closed = collapsed.has(r.id);
      const link = (
        <a
          href={"#roadmaps/" + r.id}
          title={title}
          aria-current={selected === r.id ? "page" : undefined}
        >
          {title}
        </a>
      );
      return (
        <li key={r.id}>
          {children.has(r.id) ? (
            <>
              <div className="nav-row">
                {link}
                <button
                  type="button"
                  className="nav-toggle"
                  aria-expanded={!closed}
                  aria-label={(closed ? "Expand " : "Collapse ") + title}
                  onClick={() => toggle(r.id)}
                >
                  <Icon name={closed ? "expand" : "collapse"} size={14} />
                </button>
              </div>
              {!closed && <ul>{render(r.id)}</ul>}
            </>
          ) : (
            link
          )}
        </li>
      );
    });
  return (
    <ul
      ref={list}
      className="subnav"
      id="roadmap-subnav"
      aria-label="Roadmaps"
      hidden={!open}
    >
      {render(null)}
    </ul>
  );
}
