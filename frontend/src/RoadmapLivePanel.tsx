import {
  Fragment,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { Avatar } from "./Avatar";
import { LiveDependencyWaits } from "./Dependencies";
import { useData } from "./hooks";
import {
  LIVE_REFRESH_MS,
  RepoChips,
  STATES,
  WINDOWS,
  formatTime,
  liveAddress,
  sessionText,
  workGroups,
  type WindowMinutes,
} from "./Live";
import { Empty, ErrorMessage } from "./ui/Messages";
import type { LiveSnapshot } from "./apiTypes";

// The panel shows this many of the latest pulses; the Live tab has the whole tape.
const PULSES = 8;

export type RoadmapPanelTab = "live" | "details" | "sessions";

export type RoadmapPanelDetailTab = {
  /** Tab label: "Step details", "Structure editor", or "Sessions" on the Outline view. */
  label: string;
  /** Optional count badge shown beside the tab label. */
  badge?: number;
  /** Drawn when the tab first opens, then kept while switching back to Live. */
  render: () => ReactNode;
};

/**
 * Live beside a roadmap's other views: the agents, work and repositories moving on this roadmap and
 * the roadmaps nested under it, as a column narrow enough to sit next to the outline. On Outline,
 * step details, step sessions, and the structure editor share this panel as tabs so the outline stays wide.
 */
export function RoadmapLivePanel({
  id,
  roadmapId,
  stepId,
  stepTitle,
  panelRef,
  onClose,
  detailTab,
  sessionsTab,
  activeTab = "live",
  onTabChange,
}: {
  id?: string;
  roadmapId: string;
  stepId?: string;
  stepTitle?: string;
  panelRef?: RefObject<HTMLElement | null>;
  onClose: () => void;
  detailTab?: RoadmapPanelDetailTab;
  sessionsTab?: RoadmapPanelDetailTab;
  activeTab?: RoadmapPanelTab;
  onTabChange?: (tab: RoadmapPanelTab) => void;
}) {
  const base = useId();
  const [windowMinutes, setWindowMinutes] = useState<WindowMinutes>(60);
  const [paused, setPaused] = useState(false);
  const [wholeRoadmapForStep, setWholeRoadmapForStep] = useState<string | null>(
    null,
  );
  const [internalTab, setInternalTab] = useState<RoadmapPanelTab>(activeTab);
  const liveTabRef = useRef<HTMLButtonElement>(null);
  const detailsTabRef = useRef<HTMLButtonElement>(null);
  const sessionsTabRef = useRef<HTMLButtonElement>(null);
  const scopedStepId =
    stepId && wholeRoadmapForStep !== stepId ? stepId : undefined;
  const toggleScope = () =>
    setWholeRoadmapForStep((previous) =>
      previous === stepId ? null : (stepId ?? null),
    );
  const hasTabs = Boolean(detailTab || sessionsTab);
  const tabOrder: RoadmapPanelTab[] = [
    "live",
    ...(detailTab ? (["details"] as const) : []),
    ...(sessionsTab ? (["sessions"] as const) : []),
  ];
  const requestedTab: RoadmapPanelTab = onTabChange ? activeTab : internalTab;
  const currentTab: RoadmapPanelTab = tabOrder.includes(requestedTab)
    ? requestedTab
    : "live";
  const [openedLive, setOpenedLive] = useState(() => currentTab === "live");
  const [openedDetails, setOpenedDetails] = useState(
    () => currentTab === "details",
  );
  const [openedSessions, setOpenedSessions] = useState(
    () => currentTab === "sessions",
  );
  if (currentTab === "live" && !openedLive) setOpenedLive(true);
  if (currentTab === "details" && !openedDetails) setOpenedDetails(true);
  if (currentTab === "sessions" && !openedSessions) setOpenedSessions(true);

  const selectTab = (tab: RoadmapPanelTab) => {
    if (tab === "live" && !openedLive) setOpenedLive(true);
    if (tab === "details" && !openedDetails) setOpenedDetails(true);
    if (tab === "sessions" && !openedSessions) setOpenedSessions(true);
    if (onTabChange) onTabChange(tab);
    else setInternalTab(tab);
  };

  const tabRefFor = (tab: RoadmapPanelTab) =>
    tab === "live"
      ? liveTabRef
      : tab === "details"
        ? detailsTabRef
        : sessionsTabRef;

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const idx = tabOrder.indexOf(currentTab);
    let next: RoadmapPanelTab | null = null;
    if (event.key === "ArrowRight") {
      next = tabOrder[(idx + 1) % tabOrder.length];
    } else if (event.key === "ArrowLeft") {
      next = tabOrder[(idx - 1 + tabOrder.length) % tabOrder.length];
    } else if (event.key === "Home") {
      next = tabOrder[0];
    } else if (event.key === "End") {
      next = tabOrder[tabOrder.length - 1];
    }
    if (!next) return;
    event.preventDefault();
    selectTab(next);
    tabRefFor(next).current?.focus();
  };

  return (
    <aside
      id={id}
      ref={panelRef}
      className={"panel roadmap-live-panel" + (hasTabs ? " has-tabs" : "")}
      aria-label="Live activity"
    >
      <div className="panel-head">
        {hasTabs ? (
          <div
            className="tab-list roadmap-live-tabs"
            role="tablist"
            aria-label="Live panel views"
          >
            <button
              ref={liveTabRef}
              type="button"
              role="tab"
              id={`${base}-tab-live`}
              aria-selected={currentTab === "live"}
              aria-controls={`${base}-panel-live`}
              tabIndex={currentTab === "live" ? 0 : -1}
              onClick={() => selectTab("live")}
              onKeyDown={onTabKeyDown}
            >
              Live
            </button>
            {detailTab && (
              <button
                ref={detailsTabRef}
                type="button"
                role="tab"
                id={`${base}-tab-details`}
                aria-selected={currentTab === "details"}
                aria-controls={`${base}-panel-details`}
                tabIndex={currentTab === "details" ? 0 : -1}
                onClick={() => selectTab("details")}
                onKeyDown={onTabKeyDown}
              >
                {detailTab.label}
              </button>
            )}
            {sessionsTab && (
              <button
                ref={sessionsTabRef}
                type="button"
                role="tab"
                id={`${base}-tab-sessions`}
                aria-selected={currentTab === "sessions"}
                aria-controls={`${base}-panel-sessions`}
                tabIndex={currentTab === "sessions" ? 0 : -1}
                onClick={() => selectTab("sessions")}
                onKeyDown={onTabKeyDown}
              >
                {sessionsTab.label}
                {sessionsTab.badge ? (
                  <span className="tab-badge">{sessionsTab.badge}</span>
                ) : null}
              </button>
            )}
          </div>
        ) : (
          <>
            <h2>Live</h2>
            <span className={`live-beacon${paused ? " is-paused" : ""}`}>
              {paused ? "Paused" : "Updating"}
            </span>
          </>
        )}
        <button
          type="button"
          className="quiet"
          aria-label="Hide Live panel"
          onClick={onClose}
        >
          Hide
        </button>
      </div>
      {hasTabs ? (
        <>
          <div
            className="roadmap-live-tab-panel"
            role="tabpanel"
            id={`${base}-panel-live`}
            aria-labelledby={`${base}-tab-live`}
            hidden={currentTab !== "live"}
            tabIndex={0}
          >
            {(openedLive || currentTab === "live") && (
              <LiveTabBody
                key={scopedStepId ?? "roadmap"}
                roadmapId={roadmapId}
                selectedStepId={stepId}
                selectedStepTitle={stepTitle}
                scopedStepId={scopedStepId}
                onToggleScope={toggleScope}
                windowMinutes={windowMinutes}
                setWindowMinutes={setWindowMinutes}
                paused={paused}
                setPaused={setPaused}
                active={currentTab === "live"}
                showBeacon
              />
            )}
          </div>
          {detailTab && (
            <div
              className="roadmap-live-tab-panel"
              role="tabpanel"
              id={`${base}-panel-details`}
              aria-labelledby={`${base}-tab-details`}
              hidden={currentTab !== "details"}
              tabIndex={0}
            >
              {(openedDetails || currentTab === "details") && detailTab.render()}
            </div>
          )}
          {sessionsTab && (
            <div
              className="roadmap-live-tab-panel"
              role="tabpanel"
              id={`${base}-panel-sessions`}
              aria-labelledby={`${base}-tab-sessions`}
              hidden={currentTab !== "sessions"}
              tabIndex={0}
            >
              {(openedSessions || currentTab === "sessions") &&
                sessionsTab.render()}
            </div>
          )}
        </>
      ) : (
        <LiveTabBody
          key={scopedStepId ?? "roadmap"}
          roadmapId={roadmapId}
          selectedStepId={stepId}
          selectedStepTitle={stepTitle}
          scopedStepId={scopedStepId}
          onToggleScope={toggleScope}
          windowMinutes={windowMinutes}
          setWindowMinutes={setWindowMinutes}
          paused={paused}
          setPaused={setPaused}
          active
          showBeacon={false}
        />
      )}
    </aside>
  );
}

function LiveTabBody({
  roadmapId,
  selectedStepId,
  selectedStepTitle,
  scopedStepId,
  onToggleScope,
  windowMinutes,
  setWindowMinutes,
  paused,
  setPaused,
  active,
  showBeacon,
}: {
  roadmapId: string;
  selectedStepId?: string;
  selectedStepTitle?: string;
  scopedStepId?: string;
  onToggleScope: () => void;
  windowMinutes: WindowMinutes;
  setWindowMinutes: (value: WindowMinutes) => void;
  paused: boolean;
  setPaused: (value: boolean | ((previous: boolean) => boolean)) => void;
  active: boolean;
  showBeacon: boolean;
}) {
  const polling = active && !paused;
  const query = useData<LiveSnapshot>(
    liveAddress(roadmapId, windowMinutes, false, undefined, scopedStepId),
    polling ? LIVE_REFRESH_MS : undefined,
    { keepPrevious: true },
  );
  // A kept answer for another roadmap says nothing about this one.
  const snapshot = query.data?.roadmapId === roadmapId ? query.data : undefined;
  return (
    <>
      <div className="roadmap-live-controls">
        {showBeacon && (
          <span className={`live-beacon${paused ? " is-paused" : ""}`}>
            {paused ? "Paused" : "Updating"}
          </span>
        )}
        <select
          aria-label="Activity window"
          value={windowMinutes}
          onChange={(event) =>
            setWindowMinutes(Number(event.target.value) as WindowMinutes)
          }
        >
          {WINDOWS.map((window) => (
            <option key={window.value} value={window.value}>
              {window.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          aria-pressed={paused}
          onClick={() => setPaused((value) => !value)}
        >
          {paused ? "Resume live updates" : "Pause live updates"}
        </button>
        <a href={`#roadmaps/${roadmapId}/live`}>Open full Live</a>
      </div>
      {selectedStepId && (
        <div className="roadmap-live-scope">
          <span title={selectedStepTitle}>
            {scopedStepId ? (
              <>
                Scoped to <strong>{selectedStepTitle || "selected step"}</strong>
              </>
            ) : (
              "Showing whole roadmap"
            )}
          </span>
          <button type="button" className="quiet" onClick={onToggleScope}>
            {scopedStepId ? "Show whole roadmap" : "Scope to step"}
          </button>
        </div>
      )}
      <div className="panel-body">
        <LiveDependencyWaits
          roadmapId={roadmapId}
          stepId={scopedStepId}
          paused={!polling}
          refreshMs={LIVE_REFRESH_MS}
        />
        <ErrorMessage error={query.error} />
        {!snapshot && query.isPending && (
          <p className="muted">Reading current activity…</p>
        )}
        {snapshot && (
          <Activity
            snapshot={snapshot}
            roadmapId={roadmapId}
            scopedToStep={Boolean(scopedStepId)}
          />
        )}
      </div>
    </>
  );
}

function Activity({
  snapshot,
  roadmapId,
  scopedToStep = false,
}: {
  snapshot: LiveSnapshot;
  roadmapId: string;
  scopedToStep?: boolean;
}) {
  const summary = snapshot.summary;
  // The page is this roadmap's, and every agent here is tied to it: its own card adds nothing.
  const work = snapshot.work.filter((node) => node.id !== roadmapId);
  const workById = new Map(work.map((node) => [node.id, node]));
  const repoById = new Map(
    snapshot.repositories.map((repo) => [repo.id, repo]),
  );
  const groups = workGroups(work);
  const metrics: { label: string; value: number; warning?: boolean }[] = [
    { label: "Needs you", value: summary.needsYou },
    { label: "Active agents", value: summary.activeAgents },
    {
      label: "Work in flight",
      value: summary.activeWorkItems + summary.activeSteps,
    },
    { label: "Repositories", value: summary.activeRepos },
    { label: "Overlaps", value: summary.repoOverlaps, warning: true },
    { label: "Over-cap repos", value: summary.overCapRepos, warning: true },
    {
      label: "Waiting on agents",
      value: summary.waitingOnAgents,
      warning: true,
    },
  ];
  const pulses = snapshot.pulses.slice(0, PULSES);
  const quiet =
    work.length === 0 &&
    snapshot.agents.length === 0 &&
    snapshot.repositories.length === 0;
  return (
    <>
      <dl className="roadmap-live-summary">
        {metrics
          .filter((metric) => !metric.warning || metric.value > 0)
          .map((metric) => (
            <div
              key={metric.label}
              className={metric.warning ? "is-warning" : undefined}
            >
              <dt>{metric.label}</dt>
              <dd>{metric.value}</dd>
            </div>
          ))}
      </dl>
      {quiet && (
        <Empty>
          <strong>
            {scopedToStep
              ? "Nothing is moving on this step or its nested work in this window."
              : "Nothing is moving on this roadmap in this window."}
          </strong>
          <span>
            {" "}
            {scopedToStep
              ? "Choose a longer Activity window, or switch to the whole roadmap."
              : "Choose a longer Activity window, or open full Live to show idle agents."}
          </span>
        </Empty>
      )}
      {snapshot.agents.length > 0 && (
        <section className="roadmap-live-section">
          <h3>
            Agents <span className="count">{snapshot.agents.length}</span>
          </h3>
          <ul className="roadmap-live-list">
            {snapshot.agents.map((agent) => {
              const ties = snapshot.workEdges.flatMap((edge) => {
                const node =
                  edge.agentId === agent.id
                    ? workById.get(edge.workId)
                    : undefined;
                return node ? [{ edge, node }] : [];
              });
              const repos = snapshot.repoEdges.flatMap((edge) => {
                const repo =
                  edge.agentId === agent.id
                    ? repoById.get(edge.repositoryId)
                    : undefined;
                return repo ? [{ edge, repo }] : [];
              });
              const chats = [...agent.chats].sort(
                (a, b) => Number(b.working) - Number(a.working),
              );
              return (
                <li key={agent.id} className="roadmap-live-agent">
                  <div className="roadmap-live-row">
                    <Avatar name={agent.avatar} size={24} />
                    <a
                      className="item-title"
                      href={agent.href}
                      title={agent.label}
                    >
                      {agent.label}
                    </a>
                    <span className={`live-state state-${agent.state}`}>
                      {STATES[agent.state]}
                    </span>
                  </div>
                  <p className="roadmap-live-meta">
                    Session: {sessionText(agent)}
                  </p>
                  {(ties.length > 0 || repos.length > 0) && (
                    <ul
                      className="roadmap-live-ties"
                      aria-label={`${agent.label} works on`}
                    >
                      {ties.map(({ edge, node }) => (
                        <li
                          key={edge.id}
                          className={edge.stale ? "is-stale" : undefined}
                        >
                          <span className="roadmap-live-kind">{node.kind}</span>
                          <a href={node.href} title={node.title}>
                            {node.title}
                          </a>
                        </li>
                      ))}
                      {repos.map(({ edge, repo }) => (
                        <li
                          key={edge.id}
                          className={edge.stale ? "is-stale" : undefined}
                        >
                          <span className="roadmap-live-kind">repo</span>
                          <a href={repo.href} title={repo.name}>
                            {repo.name}
                          </a>
                          {edge.branch && (
                            <code title={edge.branch}>{edge.branch}</code>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                  {chats.length > 0 && (
                    <p className="roadmap-live-meta">
                      {chats.length === 1 ? "Chat: " : "Chats: "}
                      {chats.map((chat, index) => (
                        <Fragment key={chat.id}>
                          {index > 0 && ", "}
                          <a href={chat.href}>{chat.title}</a>
                        </Fragment>
                      ))}
                    </p>
                  )}
                  {agent.latestNote && (
                    <p className="live-note" title={agent.latestNote}>
                      {agent.latestNote}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {work.length > 0 && (
        <section className="roadmap-live-section">
          <h3>
            Plans &amp; work <span className="count">{work.length}</span>
          </h3>
          {groups.map((group) => (
            <div key={group.id || "outside"} className="roadmap-live-group">
              {/* A sub-roadmap's own card heads its group; one shown without it is named here. */}
              {group.id !== roadmapId &&
                !group.nodes.some((node) => node.kind === "roadmap") && (
                  <p className="roadmap-live-caption">
                    {group.title ?? "Outside roadmaps"}
                  </p>
                )}
              <ul className="roadmap-live-list">
                {group.nodes.map((node) => (
                  <li
                    key={node.id}
                    className={`roadmap-live-work work-${node.kind}`}
                  >
                    <div className="roadmap-live-row">
                      <span className={`live-status status-${node.status}`}>
                        <i />
                        {node.kind}
                      </span>
                      <a
                        className="item-title"
                        href={node.href}
                        title={node.title}
                      >
                        {node.title}
                      </a>
                      {node.needsYou && (
                        <span className="live-warning">Needs you</span>
                      )}
                    </div>
                    <p className="roadmap-live-meta">
                      {node.agentCount} connected{" "}
                      {node.agentCount === 1 ? "agent" : "agents"}
                      {node.kind === "item" && node.stepTitle && (
                        <> · under {node.stepTitle}</>
                      )}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}
      {snapshot.repositories.length > 0 && (
        <section className="roadmap-live-section">
          <h3>
            Repositories{" "}
            <span className="count">{snapshot.repositories.length}</span>
          </h3>
          <ul className="roadmap-live-list">
            {snapshot.repositories.map((repo) => (
              <li key={repo.id} className="roadmap-live-repo">
                <div className="roadmap-live-row">
                  <a className="item-title" href={repo.href} title={repo.name}>
                    {repo.name}
                  </a>
                  {repo.unreviewed && (
                    <span className="live-neutral">unreviewed</span>
                  )}
                </div>
                <RepoChips repo={repo} />
                {repo.branches.length > 0 && (
                  <div className="live-branches">
                    {repo.branches.map((branch) => (
                      <code key={branch} title={branch}>
                        {branch}
                      </code>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {pulses.length > 0 && (
        <section className="roadmap-live-section">
          <h3>Recent pulses</h3>
          <ol className="roadmap-live-pulses">
            {pulses.map((pulse) => (
              <li key={pulse.id}>
                <a href={pulse.href}>
                  <time dateTime={pulse.at}>{formatTime(pulse.at)}</time>
                  <strong>{pulse.actorLabel}</strong>
                  <span>{pulse.summary}</span>
                </a>
              </li>
            ))}
          </ol>
        </section>
      )}
    </>
  );
}
