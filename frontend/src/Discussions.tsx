import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getDataContext } from "./api";
import { Empty, ErrorMessage } from "./ui/Messages";
import { Pager } from "./ui/Pager";
import {
  ContextPicker,
  ContextReference,
  useContextSearch,
  type ContextChoice,
  type ContextRef,
} from "./discussionContexts";
import { Composer } from "./DiscussionComposer";
import { DiscussionRolesPanel } from "./DiscussionRoles";
import { DiscussionThread } from "./DiscussionThread";
import { formatDiscussionDate } from "./discussionFormatting";
import { useData, useWrites } from "./hooks";
import { commands } from "./commands";
import type {
  Answer,
  DiscussionList,
  DiscussionParticipants,
  DiscussionRoles,
  DiscussionSummary,
  Schema,
} from "./apiTypes";

const PAGE = 50;
const ROLE_PAGE = 100;
const REFRESH_MS = 30_000;
const VIEWS = [
  ["all", "All"],
  ["for_you", "For you"],
  ["waiting", "Waiting on you"],
  ["archived", "Archived"],
] as const;

type View = (typeof VIEWS)[number][0];

const EMPTY_BY_VIEW: Partial<Record<View, string>> = {
  for_you: "No active discussions with messages for you.",
  waiting:
    "Nothing here waits on you: no approval to decide, and no agent waiting on your answer.",
  archived: "No archived discussions.",
};

function when(iso: string | null | undefined) {
  return formatDiscussionDate(iso);
}

function viewPath(
  view: View,
  query: string,
  context: ContextRef | null,
  repo: string,
  offset: number,
  roadmapId: string | undefined,
  limit = PAGE,
) {
  const params = new URLSearchParams({
    view,
    q: query,
    limit: String(limit),
    offset: String(offset),
  });
  if (roadmapId) params.set("roadmapId", roadmapId);
  if (context) {
    params.set("contextType", context.type);
    params.set("contextId", context.id);
  }
  if (repo.trim()) params.set("repo", repo.trim());
  return "/discussions?" + params.toString();
}

/**
 * The Discussions page's address for its "Waiting on you" view, which Today and the sidebar link
 * to. It sits where a thread's ID would, which is never this word.
 */
export const WAITING_ADDRESS = "#discussions/waiting";

/** The roadmap a Discussions view sits in, when it is a roadmap's view rather than its own page. */
export type DiscussionsRoadmap = { id: string; title: string };

/** Where a thread opens: on the Discussions page, or in the roadmap's Discussions view. */
const discussionAddress = (id: string, roadmapId?: string) =>
  roadmapId ? `#roadmaps/${roadmapId}/discussions/${id}` : "#discussions/" + id;

/** Wide enough to show the open thread beside the list; narrower, an open thread comes first. */
const SIDE_BY_SIDE = "(min-width: 900px) and (min-height: 560px)";
const sideBySide = () =>
  typeof window.matchMedia === "function" &&
  window.matchMedia(SIDE_BY_SIDE).matches;

/** The most recently active thread, wherever pinning puts it in the list. */
function newest(items: DiscussionSummary[]) {
  return items.reduce<DiscussionSummary | undefined>(
    (best, item) => (!best || item.updatedAt > best.updatedAt ? item : best),
    undefined,
  );
}

/**
 * The Discussions page, or a roadmap's Discussions view: the same threads, filters and composer,
 * kept to the threads within the roadmap and the roadmaps under it, a new post tagged with the
 * roadmap, and threads opened at the roadmap's address. Roles are managed on the page.
 */
export function Discussions({
  selected,
  message,
  roadmap,
}: {
  selected?: string;
  /** A message of the selected thread to bring into view, as a search result names it. */
  message?: string;
  roadmap?: DiscussionsRoadmap;
}) {
  // On the page, the address can name the waiting view; a roadmap's view keeps its view to itself.
  const addressed = !roadmap && "#discussions/" + selected === WAITING_ADDRESS;
  const thread = addressed ? undefined : selected;
  const [view, setView] = useState<View>(addressed ? "waiting" : "all");
  const [query, setQuery] = useState("");
  const [stableQuery, setStableQuery] = useState("");
  const [contextFilter, setContextFilter] = useState<ContextChoice | null>(
    null,
  );
  const [repoFilter, setRepoFilter] = useState("");
  const [offset, setOffset] = useState(0);
  const [roleOffset, setRoleOffset] = useState(0);
  const [selectedId, setSelectedId] = useState(thread ?? "");
  const [newPostOpen, setNewPostOpen] = useState(false);
  const action = useWrites();
  const queryClient = useQueryClient();
  const list = useData<DiscussionList>(
    viewPath(view, stableQuery, contextFilter, repoFilter, offset, roadmap?.id),
    REFRESH_MS,
  );
  const participants = useData<DiscussionParticipants>(
    "/discussions/participants",
    REFRESH_MS,
  );
  const roles = useData<DiscussionRoles>(
    `/discussions/roles?limit=${ROLE_PAGE}&offset=${roleOffset}`,
    REFRESH_MS,
  );
  const chats = useData<Answer<"/api/v1/chats">>("/chats?archived=false");
  const [contextQuery, setContextQuery] = useState("");
  const contextSearch = useContextSearch(contextQuery);
  const items = list.data?.items ?? [];
  const unfiltered =
    view === "all" && !stableQuery && !contextFilter && !repoFilter.trim();
  // With nothing open beside the list, the first thread waiting on the person opens, else the most
  // recently active one. Opening it reads the thread as a click would and leaves the address alone.
  const choosing =
    !selectedId && !newPostOpen && !list.isPending && sideBySide();
  const firstWaiting = useData<DiscussionList>(
    viewPath("waiting", "", null, "", 0, roadmap?.id, 1),
    REFRESH_MS,
    { enabled: choosing && unfiltered },
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setStableQuery(query.trim());
      setOffset(0);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    setSelectedId(thread ?? "");
  }, [thread]);

  const waitingFirst = unfiltered ? firstWaiting.data?.items[0]?.id : undefined;
  const choice =
    !choosing || (unfiltered && firstWaiting.isPending)
      ? undefined
      : (waitingFirst ?? newest(items)?.id);
  useEffect(() => {
    if (choice) setSelectedId(choice);
  }, [choice]);

  // Following a link to the waiting view shows it, even when another view was chosen here.
  useEffect(() => {
    if (addressed) {
      setView("waiting");
      setOffset(0);
    }
  }, [addressed]);

  const repoOptions = useMemo(
    () => [...new Set(items.flatMap((item) => item.repos))].sort(),
    [items],
  );

  function refresh() {
    void queryClient.invalidateQueries({
      predicate: (queryInfo) =>
        queryInfo.queryKey[0] === getDataContext() &&
        typeof queryInfo.queryKey[1] === "string" &&
        queryInfo.queryKey[1].startsWith("/discussions"),
    });
  }

  async function createDiscussion(body: Schema["DiscussionCreate"]) {
    const result = await action.mutateAsync(() =>
      commands.startDiscussion(body),
    );
    setNewPostOpen(false);
    setSelectedId(result.discussion.id);
    window.history.replaceState(
      null,
      "",
      discussionAddress(result.discussion.id, roadmap?.id),
    );
  }

  const selectedSummary = items.find(
    (discussion) => discussion.id === selectedId,
  );
  const total = list.data?.total ?? 0;
  const scopeFilters = [
    contextFilter && "context",
    repoFilter.trim() && "repository",
  ].filter(Boolean);

  const newPostContexts: ContextChoice[] = roadmap
    ? [
        {
          type: "roadmap",
          id: roadmap.id,
          title: roadmap.title,
          label: roadmap.title,
        },
      ]
    : [];
  const body = (
    <>
      <ErrorMessage error={list.error || participants.error || chats.error} />
      <div
        className={
          "split discussions-split" +
          (newPostOpen || selectedId ? " has-detail" : "")
        }
      >
        <section
          className="panel discussion-list-panel"
          role="region"
          aria-label="Discussion list"
        >
          <div className="panel-head">
            <h2>Threads</h2>
            <div className="toolbar compact">
              <button type="button" onClick={refresh}>
                Refresh
              </button>
              <button
                type="button"
                className="primary"
                onClick={() => setNewPostOpen(true)}
              >
                New post
              </button>
            </div>
          </div>
          <div className="discussion-filters">
            <div
              className="thread-filter"
              role="group"
              aria-label="Thread view"
            >
              {VIEWS.map(([value, label]) => (
                <button
                  type="button"
                  key={value}
                  aria-pressed={view === value}
                  onClick={() => {
                    setView(value);
                    setOffset(0);
                    // The page's address follows the waiting view in and out, so Back works.
                    if (roadmap) return;
                    if (value === "waiting") {
                      window.location.hash = WAITING_ADDRESS;
                    } else if (window.location.hash === WAITING_ADDRESS) {
                      window.location.hash = "#discussions";
                    }
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <label className="discussion-search">
              <span className="visually-hidden">Search discussions</span>
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search messages and titles…"
              />
            </label>
            <details
              className={
                "discussion-scope-filters" +
                (scopeFilters.length ? " filtered" : "")
              }
            >
              <summary>
                {scopeFilters.length
                  ? "Filtered by " + scopeFilters.join(" and ")
                  : "Filter by context or repository"}
              </summary>
              <ContextPicker
                label="Filter by context"
                query={contextQuery}
                onQueryChange={setContextQuery}
                selected={contextFilter ? [contextFilter] : []}
                onAdd={(choice) => {
                  setContextFilter(choice);
                  setOffset(0);
                  setContextQuery("");
                }}
                onRemove={() => {
                  setContextFilter(null);
                  setOffset(0);
                }}
                results={contextSearch.data?.items ?? []}
                loading={contextSearch.isFetching}
                single
              />
              <label>
                Filter by repository
                <input
                  type="search"
                  list="discussion-repositories"
                  value={repoFilter}
                  onChange={(event) => {
                    setRepoFilter(event.target.value);
                    setOffset(0);
                  }}
                  placeholder="Any repository"
                />
                <datalist id="discussion-repositories">
                  {repoOptions.map((repo) => (
                    <option key={repo} value={repo} />
                  ))}
                </datalist>
              </label>
            </details>
          </div>
          <div className="panel-body">
            {list.isPending ? (
              <p className="discussion-loading">Loading discussions…</p>
            ) : !items.length ? (
              <Empty>
                {EMPTY_BY_VIEW[view] ??
                  (roadmap
                    ? "No discussion is on this roadmap, its steps, work items or sub-roadmaps yet. Start a post when you have something to share or ask."
                    : "No discussions yet. Start a post when you have something to share or ask.")}
              </Empty>
            ) : (
              <ul className="discussion-list">
                {items.map((discussion) => (
                  <DiscussionListItem
                    key={discussion.id}
                    discussion={discussion}
                    selected={discussion.id === selectedId}
                    href={discussionAddress(discussion.id, roadmap?.id)}
                    onSelect={() => {
                      setSelectedId(discussion.id);
                      setNewPostOpen(false);
                    }}
                  />
                ))}
              </ul>
            )}
            <Pager
              offset={offset}
              total={total}
              limit={PAGE}
              onChange={setOffset}
              label="threads"
              className="discussion-pagination"
            />
          </div>
          {!roadmap && (
            <DiscussionRolesPanel
              roles={roles.data?.items ?? []}
              total={roles.data?.total ?? 0}
              offset={roleOffset}
              limit={ROLE_PAGE}
              onPage={setRoleOffset}
              onCreated={() => setRoleOffset(0)}
              participants={participants.data}
              error={roles.error}
              isPending={roles.isPending}
            />
          )}
        </section>
        <section
          className="pane detail discussion-detail"
          role="region"
          aria-label="Discussion"
        >
          {newPostOpen ? (
            <>
              <div className="discussion-detail-head">
                <h2>New post</h2>
                <button
                  type="button"
                  className="quiet"
                  onClick={() => setNewPostOpen(false)}
                >
                  Cancel
                </button>
              </div>
              <Composer
                key="new"
                scope={roadmap ? "new:roadmap:" + roadmap.id : "new"}
                initialContexts={newPostContexts}
                mode="new"
                participants={participants.data}
                roles={roles.data?.items ?? []}
                chats={chats.data?.items ?? []}
                onSubmit={createDiscussion}
              />
            </>
          ) : selectedId ? (
            <DiscussionThread
              key={selectedId}
              id={selectedId}
              summary={selectedSummary}
              participants={participants.data}
              roles={roles.data?.items ?? []}
              chats={chats.data?.items ?? []}
              message={selectedId === thread ? message : undefined}
            />
          ) : (
            <Empty>
              Select a discussion or start a new post. Threads keep their
              history even when archived.
            </Empty>
          )}
        </section>
      </div>
    </>
  );
  return roadmap ? (
    body
  ) : (
    <div className="bounded-screen">
      <header>
        <h1>Discussions</h1>
        <p className="lede">
          Durable messages across work, roadmaps, agent chats, and repositories.
        </p>
      </header>
      {body}
    </div>
  );
}

function DiscussionListItem({
  discussion,
  selected,
  href,
  onSelect,
}: {
  discussion: DiscussionSummary;
  selected: boolean;
  href: string;
  onSelect: () => void;
}) {
  return (
    <li className={selected ? "selected" : undefined}>
      <a
        className="discussion-list-link"
        href={href}
        aria-current={selected ? "true" : undefined}
        onClick={onSelect}
      >
        <strong title={discussion.title || undefined}>
          {discussion.title || "Untitled discussion"}
        </strong>
      </a>
      <div className="discussion-list-tags">
        {discussion.automatic && (
          <span
            className="discussion-archived-label"
            title="Worklog posted this notice itself"
          >
            Automatic
          </span>
        )}
        {discussion.archived && (
          <span className="discussion-archived-label">Archived</span>
        )}
        {discussion.contexts.length > 0 && (
          <div className="discussion-contexts" aria-label="Linked context">
            {/* The first tag, and how many more; the thread names them all. */}
            <ContextReference context={discussion.contexts[0]} />
            {discussion.contexts.length > 1 && (
              <span className="discussion-more-tags">
                +{discussion.contexts.length - 1}
                <span className="visually-hidden"> more</span>
              </span>
            )}
          </div>
        )}
        {discussion.repos.length > 0 && (
          <div className="discussion-repos" aria-label="Repositories">
            {discussion.repos.map((repo) => (
              <span className="repo-tag" key={repo}>
                {repo}
              </span>
            ))}
          </div>
        )}
        <small className="discussion-list-when">
          {when(discussion.updatedAt || discussion.createdAt)}
        </small>
      </div>
    </li>
  );
}
