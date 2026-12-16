import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { localStore } from "./storage";
import { useQuery } from "@tanstack/react-query";
import { bootstrap } from "./api";
import { useData, useStoredWidth } from "./hooks";
import { ErrorMessage } from "./ui/Messages";
import { ResizeHandle } from "./ui/ResizeHandle";
import { Pager } from "./ui/Pager";
import { Today } from "./Today";
import { Work } from "./Work";
import { Roadmaps } from "./Roadmaps";
import {
  DiscussionsLink,
  ReviewLink,
  RoadmapNav,
  RoadmapsLink,
} from "./RoadmapNav";
import { Diagrams } from "./Diagrams";
import { Repositories } from "./Repositories";
import { PullRequests } from "./PullRequests";
import { Reminders, RemindersLink } from "./Reminders";
import { Tickets } from "./Tickets";
import { People } from "./People";
import { Resources } from "./Resources";
import { Agents } from "./Agents";
import { Live } from "./Live";
import { Chats } from "./Chats";
import { Discussions } from "./Discussions";
import { ApprovalPage } from "./DiscussionApprovals";
import { Review } from "./Review";
import { Settings } from "./Settings";
import { Usage } from "./UsagePage";
import { Guide, guideRoutes } from "./Guide";
import { Icon, type IconName } from "./icons";
import { sections } from "./navigation";
import type { Answer } from "./apiTypes";
import { countPageView } from "./usage";
import { excerpt } from "./ui/excerpt";
import {
  markMatches,
  parseSearchRoute,
  RESULT_GROUPS,
  RESULT_KINDS,
  resultHref,
  searchHash,
  type SearchRoute,
} from "./searchResults";
// The narrowest sidebar still fits the brand; the widest leaves the workspace room.
const SIDEBAR_MIN = 190;
const SIDEBAR_MAX = 420;
// What the search box holds on a page: the query on a search's address, and nothing elsewhere.
function boxText(route: string) {
  const [page, query] = route.split("/");
  return page === "search" ? parseSearchRoute(query).query : "";
}
export default function App() {
  const [route, setRoute] = useState(location.hash.slice(1) || "today");
  const [search, setSearch] = useState(() => boxText(route));
  // Whether this visit's search was entered from another page, which Back then returns to.
  const searchEntered = useRef(false);
  const [roadmapsOpen, setRoadmapsOpen] = useState(
    () => localStore.read("nav-roadmaps").value !== "closed",
  );
  const sidebar = useStoredWidth("sidebar-width", SIDEBAR_MIN, SIDEBAR_MAX);
  const sidebarRef = useRef<HTMLElement>(null);
  const session = useQuery({
    queryKey: ["session"],
    queryFn: bootstrap,
    retry: false,
    staleTime: Infinity,
  });
  useEffect(() => {
    const change = () => {
      const next = location.hash.slice(1) || "today";
      setRoute(next);
      setSearch(boxText(next));
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);
  // Refining a search replaces its address and shows it at once: a hashchange would come a task
  // later, after the box or checkbox had already drawn its old value.
  const replaceRoute = (hash: string) => {
    history.replaceState(history.state, "", hash);
    const next = hash.slice(1);
    setRoute(next);
    setSearch(boxText(next));
  };
  // Typing opens a search as a new page, so Back returns to the page it started from; refining it
  // replaces that address. Clearing the box goes back to that page. The current address is read,
  // not the route, because the next key can come before the first key's hashchange.
  const typeSearch = (text: string) => {
    setSearch(text);
    const [page, query, offset, archived, kind] = location.hash
      .slice(1)
      .split("/");
    const open =
      page === "search"
        ? parseSearchRoute(query, offset, archived, kind)
        : null;
    if (!open) {
      if (!text) return;
      searchEntered.current = true;
      location.hash = searchHash({ query: text, offset: 0, archived: false });
    } else if (text) {
      replaceRoute(
        searchHash({
          query: text,
          offset: 0,
          archived: open.archived,
          kind: open.kind,
        }),
      );
    } else if (searchEntered.current) {
      searchEntered.current = false;
      history.back();
    } else {
      replaceRoute("#today");
    }
  };
  const [page, id, sub, part, more] = route.split("/");
  // The agent guide is the Guide page's other view, so the sidebar marks Guide for it too.
  const destination = guideRoutes.includes(page) ? "guide" : page;
  const dataId = session.data?.dataId;
  // Each page the person opens counts once, by its name alone, and each Guide view on its own;
  // moving between a page's records or sections doesn't.
  useEffect(() => {
    if (dataId) countPageView(page);
  }, [page, dataId]);
  const current = (route: string) =>
    destination !== route
      ? undefined
      : route === "roadmaps" && id
        ? "true"
        : "page";
  const link = (route: string, icon: IconName, label: string) => (
    <a href={"#" + route} aria-current={current(route)}>
      <Icon name={icon} size={18} />
      {label}
    </a>
  );
  useEffect(() => {
    document.documentElement.dataset.theme =
      localStore.read("theme").value ?? "system";
  }, []);
  return (
    <div
      className="app"
      style={
        sidebar.width === null
          ? undefined
          : ({ "--sidebar-width": sidebar.width + "px" } as CSSProperties)
      }
    >
      <a
        className="skip-link"
        href="#main"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById("main")?.focus();
          document.getElementById("main")?.scrollIntoView({ block: "start" });
        }}
      >
        Skip to content
      </a>
      <aside className="sidebar" ref={sidebarRef}>
        <a className="brand" href="#today">
          <span className="brand-mark">w.</span>
          <span>
            worklog<small>A clear record of progress</small>
          </span>
        </a>
        <div className="sidebar-scroll">
          <nav aria-label="Main navigation">
            {sections.map((section) => (
              // Each section is a group its label names, so a screen reader announces it on entry.
              <div
                key={section.label}
                className="nav-section"
                role="group"
                aria-labelledby={`nav-section-${section.label.toLowerCase()}`}
              >
                <p
                  className="nav-section-label"
                  id={`nav-section-${section.label.toLowerCase()}`}
                >
                  {section.label}
                </p>
                {section.destinations.map(({ route, icon, label }) => (
                  <Fragment key={route}>
                    {route === "roadmaps" ? (
                      <div className="nav-row">
                        {/* Counting open questions needs the session. */}
                        {session.data ? (
                          <RoadmapsLink
                            current={current(route)}
                            icon={icon}
                            label={label}
                          />
                        ) : (
                          link(route, icon, label)
                        )}
                        <button
                          type="button"
                          className="nav-toggle"
                          aria-expanded={roadmapsOpen}
                          aria-controls="roadmap-subnav"
                          aria-label={
                            roadmapsOpen
                              ? "Collapse roadmaps"
                              : "Expand roadmaps"
                          }
                          onClick={() => {
                            localStore.write(
                              "nav-roadmaps",
                              roadmapsOpen ? "closed" : "open",
                            );
                            setRoadmapsOpen(!roadmapsOpen);
                          }}
                        >
                          <Icon
                            name={roadmapsOpen ? "collapse" : "expand"}
                            size={14}
                          />
                        </button>
                      </div>
                    ) : route === "reminders" && session.data ? (
                      <RemindersLink
                        key={session.data.dataId}
                        current={page === route}
                      />
                    ) : route === "review" && session.data ? (
                      <ReviewLink
                        current={current(route)}
                        icon={icon}
                        label={label}
                      />
                    ) : route === "discussions" && session.data ? (
                      <DiscussionsLink
                        current={current(route)}
                        icon={icon}
                        label={label}
                      />
                    ) : (
                      link(route, icon, label)
                    )}
                    {route === "roadmaps" && session.data && (
                      <RoadmapNav
                        key={session.data.dataId}
                        open={roadmapsOpen}
                        selected={page === "roadmaps" ? id : undefined}
                      />
                    )}
                  </Fragment>
                ))}
              </div>
            ))}
          </nav>
          <div className="sidebar-note">
            On this machine. Private by default.
          </div>
        </div>
        <ResizeHandle
          label="Resize sidebar"
          panel={sidebarRef}
          min={SIDEBAR_MIN}
          max={() => SIDEBAR_MAX}
          onResize={sidebar.resize}
          onReset={sidebar.reset}
        />
      </aside>
      <div className="workspace">
        <div className="topbar">
          <span>
            {page === "today" && id ? id : (session.data?.today ?? "Worklog")}
          </span>
          <label className="search">
            <Icon name="search" size={15} />
            <input
              aria-label="Search all work"
              placeholder="Search your work…"
              value={search}
              onChange={(e) => typeSearch(e.target.value)}
              type="search"
            />
          </label>
        </div>
        <main id="main" tabIndex={-1} key={session.data?.dataId}>
          {session.isPending ? (
            <p>Opening your worklog…</p>
          ) : session.error ? (
            <div>
              <ErrorMessage error={session.error} />
              <button onClick={() => session.refetch()}>Reconnect</button>
            </div>
          ) : page === "search" ? (
            <Search
              {...parseSearchRoute(id, sub, part, more)}
              onReplace={replaceRoute}
            />
          ) : page === "today" ? (
            <Today
              key={id ?? "today"}
              today={session.data!.today}
              initialDate={id}
            />
          ) : page === "work" ? (
            <Work key={id ?? "list"} selected={id} />
          ) : page === "tickets" ? (
            <Tickets key={id ?? "list"} selected={id} comment={sub} />
          ) : page === "diagrams" ? (
            <Diagrams key={id || "library"} id={id} focus={sub} />
          ) : page === "reminders" ? (
            <Reminders selected={id} />
          ) : page === "roadmaps" ? (
            <Roadmaps key={id ?? "list"} selected={id} step={sub} chat={part} />
          ) : page === "repositories" ? (
            <Repositories key={id ?? "list"} selected={id} view={sub} />
          ) : page === "pull-requests" ? (
            <PullRequests />
          ) : page === "people" ? (
            <People key={id ?? "list"} selected={id} />
          ) : page === "resources" ? (
            <Resources selected={id} section={sub} />
          ) : page === "agents" ? (
            <Agents key={id ?? "list"} selected={id} />
          ) : page === "live" ? (
            <Live openRoadmapId={id} />
          ) : page === "chats" ? (
            <Chats selected={id} />
          ) : page === "approvals" && id ? (
            <ApprovalPage key={id} id={id} />
          ) : page === "discussions" ? (
            <Discussions selected={id} message={sub} />
          ) : page === "review" ? (
            <Review key={id ?? "list"} selectedId={id} page={sub} />
          ) : page === "settings" ? (
            <Settings />
          ) : page === "usage" ? (
            <Usage />
          ) : guideRoutes.includes(page) ? (
            <Guide route={page} selected={id} />
          ) : (
            <>
              <h1>Page not found</h1>
              <a href="#today">Return to today</a>
            </>
          )}
        </main>
      </div>
    </div>
  );
}
function Search({
  query,
  offset,
  archived,
  kind,
  onReplace,
}: SearchRoute & { onReplace: (hash: string) => void }) {
  // The address follows each key; the results follow once typing pauses.
  const [stable, setStable] = useState(query);
  useEffect(() => {
    const timer = setTimeout(() => setStable(query), 250);
    return () => clearTimeout(timer);
  }, [query]);
  // Paging and the archive choice replace the address, so Back from a result returns to this page.
  const go = (next: Partial<SearchRoute>) =>
    onReplace(searchHash({ query, offset, archived, kind, ...next }));
  const types = (RESULT_GROUPS.find((g) => g.id === kind)?.types ?? [])
    .map((type) => "&type=" + type)
    .join("");
  const results = useData<Answer<"/api/v1/search">>(
    `/search?q=${encodeURIComponent(stable)}&archived=${archived}&limit=50&offset=${offset}${types}`,
    undefined,
    { enabled: stable !== "" },
  );
  // Step results name their roadmap. The sidebar already reads the active list; a step of an
  // archived roadmap shows only when archived records are searched.
  const active = useData<Answer<"/api/v1/roadmaps">>(
    "/roadmaps?archived=false",
  );
  const archivedRoadmaps = useData<Answer<"/api/v1/roadmaps">>(
    "/roadmaps?archived=true",
    undefined,
    { enabled: archived },
  );
  const roadmapTitles = new Map(
    [
      ...(active.data?.items ?? []),
      ...(archived ? (archivedRoadmaps.data?.items ?? []) : []),
    ].map((r) => [r.id, r.title] as const),
  );
  return (
    <>
      <header>
        <h1>Search</h1>
      </header>
      <label>
        <input
          type="checkbox"
          checked={archived}
          onChange={(e) => go({ archived: e.target.checked, offset: 0 })}
        />{" "}
        Search archived records
      </label>
      {/* One kind of record at a time, or all of them. */}
      <div
        className="status-toggles search-kinds"
        role="group"
        aria-label="Kind of result"
      >
        <button
          type="button"
          aria-pressed={!kind}
          onClick={() => go({ kind: undefined, offset: 0 })}
        >
          All
        </button>
        {RESULT_GROUPS.map((g) => (
          <button
            key={g.id}
            type="button"
            aria-pressed={kind === g.id}
            onClick={() => go({ kind: g.id, offset: 0 })}
          >
            {g.label}
          </button>
        ))}
      </div>
      <ErrorMessage error={results.error} />
      <p className="muted">
        {results.data?.total ?? 0} results for “{stable}”
      </p>
      {results.data?.items.map((r) => {
        const roadmap =
          r.type === "step" && r.routeId
            ? roadmapTitles.get(r.routeId)
            : undefined;
        return (
          <article className="search-result" key={r.type + r.id}>
            <small>
              {RESULT_KINDS[r.type] ?? r.type}
              {roadmap !== undefined && (
                <> · in {roadmap || "Untitled roadmap"}</>
              )}
            </small>
            <a className="item-title" href={resultHref(r)}>
              {r.title ? markMatches(r.title, stable) : "Untitled"}
            </a>
            {/* Plain text, as the lists show it: Markdown marks go and a link reads as its text. */}
            <p>{markMatches(excerpt(r.snippet, 220), stable)}</p>
          </article>
        );
      })}
      <Pager
        offset={offset}
        total={results.data?.total ?? 0}
        onChange={(next) => go({ offset: next })}
        label="results"
      />
    </>
  );
}
