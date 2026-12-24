import { useId, useState } from "react";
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
export function RoadmapNav({
  selected,
  open = true,
}: {
  selected?: string;
  open?: boolean;
}) {
  const roads = useData<Answer<"/api/v1/roadmaps">>("/roadmaps?archived=false");
  const { collapsed, toggle, reveal } = useCollapsed(
    contextStorageKey("roadmaps-collapsed", "nav"),
  );
  const [revealed, setRevealed] = useState<string>();
  const items = roads.data?.items ?? [];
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
  // Count every branch before rendering so collapsing it never changes its totals.
  type Progress = { total: number; done: number; doing: number };
  const progressById = new Map<string, Progress>();
  function collect(road: (typeof items)[number]): Progress {
    const counts = road.stepCounts;
    const progress = {
      total: counts ? counts.total - counts.parked : 0,
      done: counts?.done ?? 0,
      doing: counts?.doing ?? 0,
    };
    for (const child of children.get(road.id) ?? []) {
      const nested = collect(child);
      progress.total += nested.total;
      progress.done += nested.done;
      progress.doing += nested.doing;
    }
    progressById.set(road.id, progress);
    return progress;
  }
  for (const root of children.get(null) ?? []) collect(root);

  function activePaths(parent: string, prefix = ""): string[] {
    const paths: string[] = [];
    for (const child of children.get(parent) ?? []) {
      if (!progressById.get(child.id)?.doing) continue;
      const path = prefix + (child.title || "Untitled");
      if (child.stepCounts?.doing) paths.push("• " + path);
      paths.push(...activePaths(child.id, path + " › "));
    }
    return paths;
  }

  const render = (parent: string | null): React.ReactNode =>
    children.get(parent)?.map((r) => {
      const title = r.title || "Untitled";
      const closed = collapsed.has(r.id);
      const { total, done, doing } = progressById.get(r.id)!;
      const progress = total
        ? `${done} of ${total} steps done · ${total - done} left · ${doing} in progress`
        : undefined;
      const paths = closed && doing ? activePaths(r.id) : [];
      const details = paths.length
        ? [progress, "Active sub-roadmaps", ...paths].join("\n")
        : progress;
      const tooltip = details ? `${title} — ${details}` : title;
      const link = (
        <a
          href={"#roadmaps/" + r.id}
          title={tooltip}
          aria-description={details}
          className={doing ? "roadmap-working" : undefined}
          aria-current={selected === r.id ? "page" : undefined}
        >
          {total > 0 && (
            <span
              aria-hidden="true"
              className="roadmap-nav-progress"
              style={{ width: `${(100 * done) / total}%` }}
            />
          )}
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
                  title={closed ? tooltip : undefined}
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
      className="subnav"
      id="roadmap-subnav"
      aria-label="Roadmaps"
      hidden={!open}
    >
      {render(null)}
    </ul>
  );
}
