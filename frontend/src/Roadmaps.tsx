import { createDiagram, DiagramLinks } from "./Diagrams";
import { RecordReminders } from "./RecordReminders";
import {
  Fragment,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { flushSync } from "react-dom";
import { useQueryClient } from "@tanstack/react-query";
import { localStore, readIdSet } from "./storage";
import { roadmapChildren } from "./RoadmapNav";
import { ApiError, contextStorageKey } from "./api";
import { commands } from "./commands";
import {
  refreshAfterWrite,
  useCollapsed,
  useCommand,
  useData,
  useStoredWidth,
  useWrites,
} from "./hooks";
import { StepAgentChats } from "./sections/AgentChats";
import { Files } from "./sections/Files";
import { GithubRefsSection } from "./sections/GithubRefs";
import { ChangeHistory } from "./sections/History";
import { LinksSection } from "./sections/Links";
import { PeopleLinks, PersonBadges } from "./sections/PeopleLinks";
import { RecoverRecords } from "./sections/RecoverRecords";
import { Markdown } from "./ui/Markdown";
import { Empty, ErrorMessage } from "./ui/Messages";
import { Popover, useFitted } from "./ui/Popover";
import { ResizeHandle } from "./ui/ResizeHandle";
import {
  ActiveBadge,
  ITEM_STATUSES,
  type ShownStatus,
  StalledBadge,
  STEP_STATUSES,
  shownStatus,
  StatusSelect,
  statusLabel,
} from "./ui/Status";
import { DecisionsSection, QuestionsSection } from "./QuestionsDecisions";
import { RisksSection, StepRisks, openRisks } from "./RoadmapRisks";
import { AgentChips, AgentRoster, rosterOn, workersOn } from "./RoadmapAgents";
import { AppliedProposals } from "./ProposalHistory";
import { DependenciesPanel, DependencyCount } from "./Dependencies";
import {
  applicableBlockers,
  BlockerBadge,
  RoadmapOpenBlockers,
  StepBlockersPanel,
  type RoadmapBlockers,
} from "./StepBlockers";
import { RoadmapChats } from "./RoadmapChats";
import {
  RoadmapExecution,
  StepSplitDialog,
  WORK_CLASS_OPTIONS,
  workClassLabel,
  type WorkClassValue,
} from "./RoadmapExecution";
import { RepositoryBadges, RepositoryPicker } from "./RepositoryControls";
import { Discussions } from "./Discussions";
import { RoadmapLivePanel, type RoadmapPanelTab } from "./RoadmapLivePanel";
import { StepSessions } from "./StepSessions";
import {
  RoadmapDeliverables,
  RoadmapDeliverablesSummary,
  StepDeliverables,
} from "./RoadmapDeliverables";
import {
  RoadmapNotes,
  RoadmapPinnedNotes,
  StepNotes,
} from "./RoadmapNotes";
import { RoadmapTodos } from "./RoadmapTodos";
import type {
  Answer,
  PlanStep,
  Roadmap,
  RoadmapAgents,
  RoadmapListed,
  RoadmapWorker,
  RoadmapWorkItem,
  Status,
  Step,
  StepDetail,
} from "./apiTypes";
import { Icon } from "./icons";
import { StaleProposals } from "./staleProposals";
import { excerpt } from "./ui/excerpt";
// Matches the Live panel's clamp in styles/roadmaps.css: the panel keeps 300px, the outline keeps
// 300px beside the 24px handle, and other views keep 624px when the panel sits beside them.
const OUTLINE_MIN = 300;
const HANDLE_WIDTH = 24;
const LIVE_PANEL_MIN = 300;
const LIVE_MAIN_MIN = 624;
// Whether the Live panel shows beside a roadmap's views: open unless closed, on every roadmap.
const LIVE_PANEL_KEY = "roadmap-live-panel";
const SHORT_WINDOW = "(max-height: 899.98px)";
// Agents report as they work, so who works where refreshes as on the Agents page.
const AGENTS_REFRESH = 30_000;
// Steps by the status they show, in the order a status bar fills: done first, then active (an
// agent at work, the calculated status), then in progress, then blocked. Open steps are the bar's
// empty track. The roadmap's counts and the Phases columns follow it.
const BAR_STATUSES: readonly ShownStatus<Status>[] = [
  "done",
  "active",
  "doing",
  "blocked",
];
const COUNTED_STATUSES: readonly ShownStatus<Status>[] = [
  ...BAR_STATUSES,
  "open",
];
/** Steps by status in one bar; the counts beside it say the same in numbers. */
function StatusBar({ steps }: { steps: Step[] }) {
  const counts: Partial<Record<string, number>> = {};
  for (const s of steps)
    counts[shownStatus(s)] = (counts[shownStatus(s)] ?? 0) + 1;
  return <CountsBar counts={counts} total={steps.length} />;
}
/** A roadmaps row's progress: its bar and how many of its steps are done, parked ones aside. */
function RowProgress({
  counts,
}: {
  counts: Answer<"/api/v1/roadmaps">["items"][number]["stepCounts"];
}) {
  const total = counts.total - counts.parked;
  if (!total)
    return <span className="roadmap-row-progress muted">No steps yet</span>;
  return (
    <span className="roadmap-row-progress">
      <CountsBar counts={counts} total={total} />
      <span>
        {counts.done} of {total} done
        {counts.blocked > 0 && ` · ${counts.blocked} blocked`}
      </span>
    </span>
  );
}
/** The same bar from counts alone, as the roadmaps list has them. */
function CountsBar({
  counts,
  total,
}: {
  counts: Partial<Record<string, number>>;
  total: number;
}) {
  return (
    <span className="status-bar" aria-hidden="true">
      {BAR_STATUSES.map((status) => {
        const share = (counts[status] ?? 0) / (total || 1);
        return (
          share > 0 && (
            <span
              key={status}
              className={status}
              style={{ width: `${share * 100}%` }}
            />
          )
        );
      })}
    </span>
  );
}
function swapOrder(ids: readonly string[], index: number, delta: number) {
  const target = index + delta;
  if (target < 0 || target >= ids.length) return null;
  const next = [...ids];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

export function Roadmaps({
  selected,
  step,
  chat,
}: {
  selected?: string;
  step?: string;
  chat?: string;
}) {
  const [archive, setArchive] = useState(false);
  const roads = useData<Answer<"/api/v1/roadmaps">>("/roadmaps?archived=false");
  const old = useData<Answer<"/api/v1/roadmaps">>("/roadmaps?archived=true");
  const action = useWrites();
  const [title, setTitle] = useState("");
  const { collapsed, toggle } = useCollapsed(
    contextStorageKey("roadmaps-collapsed", "list"),
  );
  if (selected) return <RoadmapDetail id={selected} step={step} chat={chat} />;
  const shown = (archive ? old : roads).data?.items ?? [];
  const tree = roadmapChildren(shown);
  // Rows keep one toggle column only when some roadmap has sub-roadmaps.
  const nested = tree.size > 1;
  const rows = (parent: string | null): React.ReactNode => {
    const siblings = tree.get(parent) ?? [];
    const siblingIds = siblings.map((s) => s.id);
    return siblings.map((r, index) => {
      const kids = tree.get(r.id)?.length ?? 0;
      const closed = kids > 0 && collapsed.has(r.id);
      return (
        <li key={r.id}>
          <article className="roadmap-row">
            <div className="roadmap-summary">
              {kids > 0 ? (
                <button
                  type="button"
                  className="tree-toggle"
                  aria-expanded={!closed}
                  aria-label={(closed ? "Expand " : "Collapse ") + r.title}
                  onClick={() => toggle(r.id)}
                >
                  <Icon name={closed ? "expand" : "collapse"} size={14} />
                </button>
              ) : (
                nested && <span className="tree-spacer" />
              )}
              <div className="roadmap-text">
                <a className="item-title" href={"#roadmaps/" + r.id}>
                  {r.title}
                </a>
                <PersonBadges people={r.people} />
                <p>{excerpt(r.overview, 160)}</p>
                {closed && (
                  <small>
                    ({kids} sub-roadmap{kids === 1 ? "" : "s"} hidden)
                  </small>
                )}
              </div>
            </div>
            <RowProgress counts={r.stepCounts} />
            {!archive && siblings.length > 1 && (
              <div className="reorder">
                <button
                  type="button"
                  aria-label={"Move " + r.title + " up"}
                  disabled={index === 0 || action.isPending}
                  onClick={() => {
                    const next = swapOrder(siblingIds, index, -1);
                    if (next)
                      action.mutate(() =>
                        commands.reorderRoadmaps({
                          parentId: parent,
                          roadmapIds: next,
                        }),
                      );
                  }}
                >
                  <Icon name="up" />
                </button>
                <button
                  type="button"
                  aria-label={"Move " + r.title + " down"}
                  disabled={index === siblings.length - 1 || action.isPending}
                  onClick={() => {
                    const next = swapOrder(siblingIds, index, 1);
                    if (next)
                      action.mutate(() =>
                        commands.reorderRoadmaps({
                          parentId: parent,
                          roadmapIds: next,
                        }),
                      );
                  }}
                >
                  <Icon name="down" />
                </button>
              </div>
            )}
            {/* Archive is on the roadmap's own page; the archive keeps Recover at hand. */}
            {archive && (
              <button
                className="quiet"
                onClick={() =>
                  action.mutate(() =>
                    commands.setRoadmapArchived(r.id, false, {
                      revision: r.revision,
                    }),
                  )
                }
              >
                Recover
              </button>
            )}
          </article>
          {kids > 0 && !closed && (
            <ul className="roadmap-tree">{rows(r.id)}</ul>
          )}
        </li>
      );
    });
  };
  return (
    <div className="bounded-screen">
      <header>
        <h1>Roadmaps</h1>
      </header>
      <ErrorMessage error={roads.error || old.error || action.error} />
      <div className="split roadmaps-split">
        <div
          className="panel roadmaps-list"
          role="region"
          aria-label="Your roadmaps"
        >
          {/* Starting a roadmap is one row above the list, beside the archive switch. */}
          <div className="panel-head">
            <form
              className="roadmap-create"
              aria-label="Start a roadmap"
              onSubmit={async (e) => {
                e.preventDefault();
                await action
                  .mutateAsync(() =>
                    commands.createRoadmap({ title, overview: "", steps: [] }),
                  )
                  .then(() => setTitle(""))
                  .catch(() => undefined);
              }}
            >
              <input
                aria-label="Roadmap title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Name a new roadmap"
                required
              />
              <button className="primary">Create roadmap</button>
            </form>
            <label>
              <input
                type="checkbox"
                checked={archive}
                onChange={(e) => setArchive(e.target.checked)}
              />{" "}
              Show archive
            </label>
          </div>
          <div className="panel-body">
            {!shown.length ? (
              <Empty>Your bigger picture starts here.</Empty>
            ) : (
              <ul className="roadmap-tree">{rows(null)}</ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
/**
 * The roadmap page's views, each at its own address: the status board at the roadmap's own, the
 * others after it. A step's address opens the outline with the step beside it.
 */
const VIEWS = [
  { id: "status", label: "Status" },
  { id: "outline", label: "Outline" },
  { id: "todos", label: "To-do" },
  { id: "notes", label: "Notes" },
  { id: "deliverables", label: "Deliverables" },
  { id: "execution", label: "Execution" },
  { id: "questions", label: "Questions and decisions" },
  { id: "risks", label: "Risks" },
  { id: "chats", label: "Chats" },
  { id: "discussions", label: "Discussions" },
  { id: "material", label: "Material" },
  { id: "history", label: "History" },
] as const;
type View = (typeof VIEWS)[number]["id"];
/**
 * The tabs the views sit under. A tab with more than one view opens on its first and lists them on
 * a second row, each still at its own address, so every old address opens where it did.
 */
const VIEW_GROUPS: readonly {
  id: string;
  label: string;
  views: readonly View[];
}[] = [
  { id: "status", label: "Status", views: ["status"] },
  { id: "outline", label: "Outline", views: ["outline"] },
  { id: "notes", label: "Notes", views: ["notes", "material"] },
  { id: "deliverables", label: "Deliverables", views: ["deliverables"] },
  { id: "execution", label: "Execution", views: ["execution", "chats"] },
  {
    id: "decisions",
    label: "Decisions",
    views: ["questions", "risks", "discussions"],
  },
  { id: "todos", label: "To-do", views: ["todos"] },
  { id: "history", label: "History", views: ["history"] },
];
type ViewGroup = (typeof VIEW_GROUPS)[number];
const viewAddress = (roadmapId: string, view: View) =>
  "#roadmaps/" + roadmapId + (view === "status" ? "" : "/" + view);
// Each list on the status board shows this many, then says how many more there are.
const BOARD_ROWS = 8;
type Tree = Map<string | null, Step[]>;
/**
 * Steps under their parent's ID, in position order; a step whose parent isn't among them sits at
 * the top, under null.
 */
function stepTree(steps: Step[]): Tree {
  const ids = new Set(steps.map((s) => s.id));
  const tree: Tree = new Map();
  for (const s of steps) {
    const parent = s.parentId && ids.has(s.parentId) ? s.parentId : null;
    const siblings = tree.get(parent);
    if (siblings) siblings.push(s);
    else tree.set(parent, [s]);
  }
  for (const siblings of tree.values())
    siblings.sort(
      (a, b) => a.position - b.position || a.id.localeCompare(b.id),
    );
  return tree;
}
/** The tree's steps depth-first, each before its children: the outline's order. */
function outlineOrder(tree: Tree): Step[] {
  const ordered: Step[] = [];
  const seen = new Set<string>();
  const walk = (s: Step) => {
    if (seen.has(s.id)) return;
    seen.add(s.id);
    ordered.push(s);
    for (const kid of tree.get(s.id) ?? []) walk(kid);
  };
  for (const top of tree.get(null) ?? []) walk(top);
  // Steps in a loop of parents have no top to reach them from: each starts a branch of its own.
  for (const siblings of tree.values()) for (const s of siblings) walk(s);
  return ordered;
}
export function RoadmapDetail({
  id,
  step: sub,
  chat,
}: {
  id: string;
  // After the roadmap, the address names a view or a step.
  step?: string;
  // After the Chats view, the chat it opens; after the Discussions view, the thread.
  chat?: string;
}) {
  const named = VIEWS.find((v) => v.id === sub)?.id;
  // The roadmap's Live view is gone; Live shows in its docked panel. Its old address opens the
  // roadmap with the panel showing.
  const oldLiveAddress = sub === "live";
  const step = named || oldLiveAddress ? undefined : sub;
  const addressed: View = named ?? (step ? "outline" : "status");
  // Read again while open: agents make steps Active (and stop) without anyone touching the page. The
  // view is not remounted for another roadmap, so its answer must never stand in for this one.
  const query = useData<Roadmap>(
    `/roadmaps/${id}?includeDone=true&includeParked=true&includeRetired=true`,
    AGENTS_REFRESH,
    {
      keepPrevious: false,
      conditional: true,
    },
  );
  const selectedStepQuery = useData<StepDetail>(
    step ? `/steps/${encodeURIComponent(step)}` : "",
    AGENTS_REFRESH,
    {
      keepPrevious: false,
      enabled: Boolean(step),
    },
  );
  const dependencies = useData<Answer<"/api/v1/dependencies/roadmaps/{identity}">>(
    `/dependencies/roadmaps/${encodeURIComponent(id)}`,
    AGENTS_REFRESH,
  );
  const openByStep = dependencies.data?.openByStep ?? {};
  const blockerQuery = useData<RoadmapBlockers>(
    `/roadmaps/${encodeURIComponent(id)}/blockers`,
    AGENTS_REFRESH,
  );
  const blockerRead = blockerQuery.isPlaceholderData
    ? undefined
    : blockerQuery.data;
  const blockerSummary = (step: Step) =>
    blockerRead?.summaries ? blockerRead.summaries[step.id] : step.blockerSummary;
  const action = useWrites();
  const [editing, setEditing] = useState(false);
  const editorQuery = useData<Roadmap>(
    `/roadmaps/${id}?includeDone=true&includeParked=true&includeRetired=true&includeText=true`,
    undefined,
    {
      keepPrevious: false,
      enabled: editing,
    },
  );
  // The step whose own text is being edited, alone, apart from the structure editor.
  const [editingStep, setEditingStep] = useState<string | null>(null);
  // Which field the step editor opens on: its title, or its outcome when the empty Outcome was pressed.
  const [editingField, setEditingField] = useState<"title" | "outcome">(
    "title",
  );
  const [addingChildStep, setAddingChildStep] = useState<string | null>(null);
  const [splittingStep, setSplittingStep] = useState<Step | null>(null);
  const [outlineRepoFilter, setOutlineRepoFilter] = useState("");
  const [outlineClassFilter, setOutlineClassFilter] = useState("");
  const [outlineMultiRepoOnly, setOutlineMultiRepoOnly] = useState(false);
  const hideDoneKey = contextStorageKey("roadmap-hide-done", "outline");
  const [hideDone, setHideDoneState] = useState(
    () => localStore.read(hideDoneKey).value !== "shown",
  );
  const hideParkedKey = contextStorageKey("roadmap-hide-parked", "outline");
  const [hideParked, setHideParkedState] = useState(
    () => localStore.read(hideParkedKey).value !== "shown",
  );
  const [routeKey, setRouteKey] = useState(() => `${id}:${sub ?? ""}`);
  const [showRetired, setShowRetired] = useState(false);
  // Collapsed steps persist per roadmap so a large plan reopens as it was left.
  const collapsedKey = contextStorageKey("roadmap-collapsed", id);
  const [collapsed, setCollapsedState] = useState<Set<string>>(() =>
    readIdSet(collapsedKey),
  );
  const [revealed, setRevealed] = useState<string | undefined>();
  const [subTitle, setSubTitle] = useState("");
  const roads = useData<Answer<"/api/v1/roadmaps">>("/roadmaps?archived=false");
  const reposCatalog = useData<Answer<"/api/v1/repositories">>(
    "/repositories?archived=false&limit=200",
  );
  const outlineRef = useRef<HTMLDivElement>(null);
  const detailRef = useRef<HTMLDivElement>(null);
  const viewHeading = useId();
  // In a window under 900 px tall the panel starts hidden, leaving the view the height; the toggle
  // and the old Live address still show it.
  const [liveOpen, setLiveOpenState] = useState(
    () =>
      localStore.read(LIVE_PANEL_KEY).value !== "closed" &&
      !(
        typeof window.matchMedia === "function" &&
        window.matchMedia(SHORT_WINDOW).matches
      ),
  );
  const [liveTab, setLiveTab] = useState<RoadmapPanelTab>(() =>
    step ? "details" : "live",
  );
  const [outlinePanelOpen, setOutlinePanelOpen] = useState(() => Boolean(step));
  const liveColumnsRef = useRef<HTMLDivElement>(null);
  const livePanelRef = useRef<HTMLElement>(null);
  const liveWidth = useStoredWidth("roadmap-live-width", LIVE_PANEL_MIN, 2000);
  const livePanelId = useId();
  const stepAgents = useData<RoadmapAgents>(
    `/roadmaps/${id}/agents`,
    AGENTS_REFRESH,
  );
  const road = query.data;
  const loaded = road !== undefined;
  // Panes scroll on their own; when stacked on a narrow window, the page scrolls to the detail.
  useEffect(() => {
    if (!step || !loaded) return;
    outlineRef.current
      ?.querySelector('[aria-current="true"]')
      ?.scrollIntoView?.({ block: "nearest" });
    detailRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [step, loaded]);
  // The old Live address shows the panel, as its toggle would, and gives way to the roadmap's own.
  useEffect(() => {
    if (!oldLiveAddress) return;
    setLiveOpenState(true);
    localStore.write(LIVE_PANEL_KEY, "open");
    location.replace(viewAddress(id, "status"));
  }, [oldLiveAddress, id]);
  // The header keeps to one line of sub-roadmaps and one of views; what does not fit is a menu away.
  const shownChildren = (road?.children ?? []).filter((c) => !c.archived);
  const childrenRow = useRef<HTMLSpanElement>(null);
  const childrenFit = useFitted(
    childrenRow,
    shownChildren.length,
    56,
    shownChildren.map((c) => c.title).join("\n"),
  );
  const viewsRow = useRef<HTMLElement>(null);
  const viewsFit = useFitted(
    viewsRow,
    VIEW_GROUPS.length,
    176,
    `${loaded}:${(road?.questions ?? []).length}:${(road?.risks ?? []).length}`,
  );
  // Another view closes the structure editor, keeping its draft. On Outline, opening a step opens
  // its details in the right panel.
  const currentRouteKey = `${id}:${sub ?? ""}`;
  if (currentRouteKey !== routeKey) {
    const sameRoadmap = routeKey.startsWith(id + ":");
    setRouteKey(currentRouteKey);
    if (addressed !== "outline") {
      setEditing(false);
      setOutlinePanelOpen(false);
    } else if (step) {
      setLiveTab((prev) => (prev === "sessions" ? "sessions" : "details"));
      setOutlinePanelOpen(true);
    } else if (!editing || !sameRoadmap) {
      if (!sameRoadmap) setEditing(false);
      setLiveTab("live");
      setOutlinePanelOpen(false);
    }
  }
  function setCollapsed(next: Set<string>) {
    setCollapsedState(next);
    localStore.write(collapsedKey, JSON.stringify([...next]));
  }
  function setHideDone(next: boolean) {
    setHideDoneState(next);
    localStore.write(hideDoneKey, next ? "hidden" : "shown");
  }
  function setHideParked(next: boolean) {
    setHideParkedState(next);
    localStore.write(hideParkedKey, next ? "hidden" : "shown");
  }
  function setLiveOpen(open: boolean) {
    setLiveOpenState(open);
    localStore.write(LIVE_PANEL_KEY, open ? "open" : "closed");
  }
  if (!road)
    return (
      <>
        <ErrorMessage error={query.error} />
        <p>Loading roadmap…</p>
      </>
    );
  const editor = editing && !road.archived;
  const view: View = editor ? "outline" : addressed;
  const active = road.steps.filter((s) => !s.retired);
  const tree = stepTree(active);
  const ordered = outlineOrder(tree);
  const leaves = active.filter((s) => !tree.has(s.id));
  const parentSteps = active.filter((s) => tree.has(s.id));
  // A parent's progress is derived: it is done only once all of its leaves are.
  const doneParents = parentSteps
    .filter((s) => s.status === "done")
    .map((s) => s.id);
  const roadWorkItems = road.workItems ?? [];
  const roadChats = road.chats ?? [];
  // Opening another roadmap keeps the last one's answer as a placeholder: its agents aren't this one's.
  const agents = stepAgents.isPlaceholderData ? undefined : stepAgents.data;
  const workers = agents?.items ?? [];
  const roster = agents?.roster;
  const titles = new Map(active.map((s) => [s.id, s.title]));
  const stepTitle = (stepId: string) =>
    titles.get(stepId) ?? "a step no longer in the plan";
  // A collapsed step shows who works on the sub-steps it hides.
  const subtree = (root: string) => {
    const ids = new Set([root]);
    for (const id of ids) for (const kid of tree.get(id) ?? []) ids.add(kid.id);
    return ids;
  };
  const selected = step ? active.find((s) => s.id === step) : undefined;
  const diagramTarget = selected
    ? `roadmaps/${id}/${selected.id}`
    : `roadmaps/${id}`;
  const createDiagramButton = (
    <button
      type="button"
      disabled={road.archived || action.isPending}
      onClick={() =>
        action.mutate(() =>
          createDiagram({
            // Roadmap and step names can exceed the diagram title limit.
            title: Array.from((selected ?? road).title)
              .slice(0, 250)
              .join(""),
            refs: [diagramTarget],
          }),
        )
      }
    >
      Create diagram
    </button>
  );
  // The records whose plan edits the page-wide line reports: the roadmap and every step.
  const roadmapRecords = [road.id, ...road.steps.map((s) => s.id)];
  // A step opened by link shows in the outline: expand its collapsed ancestors once.
  if (step !== revealed) {
    setRevealed(step);
    // Another step's page closes an unsaved edit of this one's text.
    setEditingStep(null);
    const ancestors = new Set<string>();
    let parent = active.find((s) => s.id === selected?.parentId);
    while (parent && !ancestors.has(parent.id)) {
      ancestors.add(parent.id);
      parent = active.find((s) => s.id === parent?.parentId);
    }
    if ([...ancestors].some((a) => collapsed.has(a)))
      setCollapsedState(
        new Set([...collapsed].filter((c) => !ancestors.has(c))),
      );
  }
  const parentStep = selected && active.find((s) => s.id === selected.parentId);
  const archivedChildren = (road.children ?? []).filter((c) => c.archived);
  // Any active roadmap outside this one's own subtree can become its parent.
  const family = roadmapChildren(roads.data?.items ?? []);
  const placements = (
    parent: string | null,
    depth: number,
  ): { r: RoadmapListed; depth: number }[] =>
    (family.get(parent) ?? []).flatMap((r) =>
      r.id === id ? [] : [{ r, depth }, ...placements(r.id, depth + 1)],
    );
  const parentOptions = placements(null, 0);
  // The current parent stays selectable while the list loads or once it is archived.
  const unlistedParent =
    road.parentId && !parentOptions.some(({ r }) => r.id === road.parentId)
      ? road.ancestors?.at(-1)
      : undefined;
  const selectedItems = selected
    ? roadWorkItems.filter((w) => w.stepId === selected.id)
    : [];
  // Work on a sub-step is work on the step above it. The roster holds a roadmap's first 200
  // agents, so past that a step lists only those among them.
  const stepRoster = selected
    ? rosterOn(roster?.items ?? [], subtree(selected.id))
    : [];
  const openQuestions = (road.questions ?? []).filter(
    (q) => q.status === "open" && !q.archived,
  ).length;
  const openRiskCount = openRisks(road.risks).length;
  const viewCount = (v: (typeof VIEWS)[number]) =>
    v.id === "questions" ? openQuestions : v.id === "risks" ? openRiskCount : 0;
  const viewName = (v: (typeof VIEWS)[number]) =>
    viewCount(v) > 0 ? `${v.label}, ${viewCount(v)} open` : undefined;
  const viewOf = (v: View) => VIEWS.find((known) => known.id === v)!;
  const groupCount = (g: ViewGroup) =>
    g.views.reduce((sum, v) => sum + viewCount(viewOf(v)), 0);
  const groupName = (g: ViewGroup) =>
    groupCount(g) > 0 ? `${g.label}, ${groupCount(g)} open` : undefined;
  const currentGroup = VIEW_GROUPS.find((g) => g.views.includes(view))!;
  const hiddenCurrent = VIEW_GROUPS.slice(viewsFit).find(
    (g) => g === currentGroup,
  );
  /** A work item's row. Material names the step it is on, which its page attaches work to. */
  const renderWorkItem = (item: RoadmapWorkItem, onStepPage = false) => (
    <div className="line roadmap-work-item" key={item.id}>
      <span className={"status-dot " + shownStatus(item)} />
      <a className="item-title" href={"#work/" + item.id}>
        {item.title}
      </a>
      <PersonBadges people={item.people} />
      <StatusSelect
        disabled={road.archived}
        label={"Status for " + item.title}
        value={item.status}
        options={ITEM_STATUSES}
        onChange={(status) =>
          action.mutate(() =>
            commands.updateItem(item.id, { revision: item.revision, status }),
          )
        }
      />
      <ActiveBadge active={item.agentActive} />
      {!onStepPage &&
        item.stepId &&
        (titles.has(item.stepId) ? (
          <a href={`#roadmaps/${id}/${item.stepId}`}>
            Step: {stepTitle(item.stepId)}
          </a>
        ) : (
          <small className="muted">On {stepTitle(item.stepId)}</small>
        ))}
      <button
        type="button"
        className="quiet"
        disabled={road.archived}
        aria-label={"Unlink " + item.title}
        onClick={() =>
          action.mutate(() =>
            commands.updateItem(item.id, {
              revision: item.revision,
              roadmapId: null,
              stepId: null,
            }),
          )
        }
      >
        Unlink
      </button>
    </div>
  );
  const hasRetired = road.steps.some((s) => s.retired);
  const catalogRepos = reposCatalog.data?.items ?? [];
  const repoNames = new Map(catalogRepos.map((r) => [r.id, r.name]));
  const outlineSearchFiltered = Boolean(
    outlineRepoFilter ||
      outlineClassFilter ||
      outlineMultiRepoOnly,
  );
  const outlineFiltered = outlineSearchFiltered || hideDone || hideParked;
  const outlineFilterCount = [
    outlineRepoFilter,
    outlineClassFilter,
    outlineMultiRepoOnly,
    hideDone,
    hideParked,
  ].filter(Boolean).length;
  // Asked for, retired steps show at their old places in the outline.
  const baseTree = showRetired && hasRetired ? stepTree(road.steps) : tree;
  const visibleStepIds = (() => {
    if (!outlineFiltered) return null;
    const byId = new Map(road.steps.map((s) => [s.id, s]));
    const keep = new Set<string>();
    const candidates =
      showRetired && hasRetired && !outlineSearchFiltered
        ? road.steps
        : active;
    for (const s of candidates) {
      if (hideDone && s.status === "done") continue;
      if (hideParked && s.status === "parked") continue;
      if (outlineSearchFiltered) {
        const repos = s.repositoryIds ?? [];
        const isLeaf = !tree.has(s.id);
        const matchRepo =
          !outlineRepoFilter || repos.includes(outlineRepoFilter);
        const matchClass =
          !outlineClassFilter || (s.workClass ?? "") === outlineClassFilter;
        const matchMulti =
          !outlineMultiRepoOnly ||
          (isLeaf && repos.length >= 2 && s.workClass !== "gate");
        if (!matchRepo || !matchClass || !matchMulti) continue;
      }
      let cur: Step | undefined = s;
      while (cur && !keep.has(cur.id)) {
        keep.add(cur.id);
        cur = cur.parentId ? byId.get(cur.parentId) : undefined;
      }
    }
    return keep;
  })();
  const shownTree = baseTree;
  // The steps the outline can fold: those it shows steps under.
  const foldable = [...shownTree.keys()].filter(
    (key): key is string => key !== null,
  );
  const visibleFoldable = visibleStepIds
    ? foldable.filter(
        (key) =>
          visibleStepIds.has(key) &&
          (shownTree.get(key) ?? []).some((k) => visibleStepIds.has(k.id)),
      )
    : foldable;
  const visibleDoneParents = visibleStepIds
    ? doneParents.filter((key) => visibleFoldable.includes(key))
    : doneParents;
  const visibleRoots = (shownTree.get(null) ?? []).filter(
    (s) => !visibleStepIds || visibleStepIds.has(s.id),
  );
  const toggle = (s: Step, closed: boolean) => (
    <button
      type="button"
      className="tree-toggle"
      aria-expanded={!closed}
      aria-label={(closed ? "Expand " : "Collapse ") + s.title}
      onClick={() => {
        const next = new Set(collapsed);
        if (closed) next.delete(s.id);
        else next.add(s.id);
        setCollapsed(next);
      }}
    >
      <Icon name={closed ? "expand" : "collapse"} size={14} />
    </button>
  );
  const render = (parent: string | null): React.ReactNode =>
    (shownTree.get(parent) ?? [])
      .filter((s) => !visibleStepIds || visibleStepIds.has(s.id))
      .map((s) => {
        const kids = (shownTree.get(s.id) ?? []).filter(
          (k) => !visibleStepIds || visibleStepIds.has(k.id),
        ).length;
        const closed = !outlineSearchFiltered && kids > 0 && collapsed.has(s.id);
        const head =
          kids > 0 ? toggle(s, closed) : <span className="tree-spacer" />;
        const below = kids > 0 && !closed && <ul>{render(s.id)}</ul>;
        if (s.retired)
          return (
            <li key={s.id} className="step retired">
              <div className="step-row">
                {head}
                <span className={"status-dot " + s.status} aria-hidden="true" />
                <span className="step-text">
                  <span className="step-name" title={s.title}>
                    {s.title}
                  </span>
                  <span className="step-meta">
                    <small>Retired · {statusLabel(s.status)}</small>
                  </span>
                </span>
              </div>
              {below}
            </li>
          );
        const items = roadWorkItems.filter((w) => w.stepId === s.id).length;
        const openDependencies = openByStep[s.id] ?? 0;
        const placed = workers.length
          ? workersOn(workers, closed ? subtree(s.id) : new Set([s.id]))
          : [];
        const stepRepos = s.repositoryIds ?? [];
        const isMultiRepoLeaf =
          !tree.has(s.id) && stepRepos.length >= 2 && s.workClass !== "gate";
        const current = s.id === selected?.id;
        return (
          <li key={s.id} className={"step status-" + shownStatus(s)}>
            <div className={"step-row" + (current ? " selected" : "")}>
              {head}
              <span
                className={"status-dot " + shownStatus(s)}
                aria-hidden="true"
              />
              <span className="step-text">
                <a
                  className="step-link"
                  href={`#roadmaps/${id}/${s.id}`}
                  title={s.title}
                  aria-current={current ? "true" : undefined}
                  onClick={() => {
                    setLiveTab((prev) =>
                      prev === "sessions" ? "sessions" : "details",
                    );
                    setOutlinePanelOpen(true);
                  }}
                >
                  {s.title}
                </a>
                {(closed ||
                  s.agentActive ||
                  Boolean(s.stalledSince) ||
                  items > 0 ||
                  placed.length > 0 ||
                  openDependencies > 0 ||
                  applicableBlockers(blockerSummary(s)) > 0 ||
                  (blockerSummary(s)?.descendantOpen ?? 0) > 0 ||
                  stepRepos.length > 0 ||
                  Boolean(s.workClass)) && (
                  <span className="step-meta">
                    <ActiveBadge active={s.agentActive} />
                    <StalledBadge since={s.stalledSince} />
                    {closed && (
                      <small>
                        ({kids} sub-step{kids === 1 ? "" : "s"} hidden)
                      </small>
                    )}
                    {items > 0 && (
                      <small>
                        {items} work item{items === 1 ? "" : "s"}
                      </small>
                    )}
                    <BlockerBadge summary={blockerSummary(s)} />
                    <DependencyCount count={openDependencies} />
                    {s.workClass && (
                      <span className={`exec-pill wc-${s.workClass}`}>
                        {workClassLabel(s.workClass)}
                      </span>
                    )}
                    {stepRepos.map((rid) => (
                      <span className="exec-pill" key={rid}>
                        {repoNames.get(rid) ?? rid.slice(0, 8)}
                      </span>
                    ))}
                    {isMultiRepoLeaf && (
                      <span className="exec-pill is-warning">Multi-repo</span>
                    )}
                    <AgentChips
                      placed={placed}
                      stepTitle={stepTitle}
                      here={s.id}
                    />
                  </span>
                )}
              </span>
              <StatusSelect
                disabled={road.archived || tree.has(s.id)}
                label={"Progress for " + s.title}
                value={s.status}
                options={STEP_STATUSES}
                onChange={(status) =>
                  action.mutate(() =>
                    commands.setStepProgress(s.id, {
                      revision: s.revision,
                      status,
                    }),
                  )
                }
              />
            </div>
            {below}
          </li>
        );
      });
  const selectedDetail =
    selected && selectedStepQuery.data?.id === selected.id
      ? selectedStepQuery.data
      : undefined;
  const selectedStepWithText: Step | undefined = selected
    ? {
        ...selected,
        description: selectedDetail?.description ?? selected.description,
        outcome: selectedDetail?.outcome ?? selected.outcome,
      }
    : undefined;
  const selectedNotes = selectedDetail?.notes ?? [];
  const selectedAttachments = selectedDetail?.attachments ?? [];
  const stepDetail = selected && selectedStepWithText && (
    <>
      {editingStep === selected.id && !road.archived ? (
        <StepTextForm
          step={selectedStepWithText}
          focus={editingField}
          onDone={() => setEditingStep(null)}
        />
      ) : (
        <>
          {/* A step's progress sits by its name; a parent's follows its children, as in the outline. */}
          <div className="step-title">
            <h2>{selected.title}</h2>
            <StatusSelect
              disabled={road.archived || tree.has(selected.id)}
              label="Step progress"
              value={selected.status}
              options={STEP_STATUSES}
              onChange={(status) =>
                action.mutate(() =>
                  commands.setStepProgress(selected.id, {
                    revision: selected.revision,
                    status,
                  }),
                )
              }
            />
            <StalledBadge since={selected.stalledSince} />
          </div>
          <div className="toolbar step-actions">
            <button
              type="button"
              disabled={road.archived}
              onClick={() => {
                setEditingField("title");
                setEditingStep(selected.id);
              }}
            >
              Edit step
            </button>
            {createDiagramButton}
            {!road.archived && hasStepEditDraft(selected.id) && (
              <span className="badge">Unsaved draft</span>
            )}
            {!road.archived && tree.has(selected.id) && (
              <button
                type="button"
                disabled={action.isPending}
                onClick={() =>
                  action.mutate(() =>
                    commands.setStepProgress(selected.id, {
                      revision: selected.revision,
                      status: selected.status === "parked" ? "open" : "parked",
                      cascade: true,
                    }),
                  )
                }
              >
                {selected.status === "parked" ? "Unpark subtree" : "Park subtree"}
              </button>
            )}
            {!road.archived && !tree.has(selected.id) && (
              <button type="button" onClick={() => setSplittingStep(selected)}>
                Split by repo
              </button>
            )}
            {!road.archived && (
              <button
                type="button"
                onClick={() =>
                  setAddingChildStep((cur) =>
                    cur === selected.id ? null : selected.id,
                  )
                }
              >
                {addingChildStep === selected.id
                  ? "Cancel child step"
                  : "Add child step"}
              </button>
            )}
          </div>
        </>
      )}
      <StaleProposals records={[selected.id]} beside />
      {parentStep && (
        <p className="muted">
          Part of{" "}
          <a href={`#roadmaps/${id}/${parentStep.id}`}>{parentStep.title}</a>
        </p>
      )}
      {(selected.workClass || (selected.repositoryIds?.length ?? 0) > 0) && (
        <div className="exec-pills">
          {selected.workClass && (
            <span className={`exec-pill wc-${selected.workClass}`}>
              {workClassLabel(selected.workClass)}
            </span>
          )}
          <RepositoryBadges ids={selected.repositoryIds ?? []} />
        </div>
      )}
      {addingChildStep === selected.id && !road.archived && (
        <AddChildStepForm
          roadmapId={id}
          roadmapRevision={road.revision}
          parentId={selected.id}
          onDone={() => setAddingChildStep(null)}
        />
      )}
      {editingStep === selected.id && !road.archived ? null : (
        <StepOutcome
          outcome={selectedStepWithText.outcome}
          onAdd={
            road.archived
              ? undefined
              : () => {
                  setEditingField("outcome");
                  setEditingStep(selected.id);
                }
          }
        />
      )}
      {editingStep === selected.id &&
      !road.archived ? null : selectedStepWithText.description ? (
        <Markdown text={selectedStepWithText.description} />
      ) : (
        <p className="muted">No description yet. Add one with Edit step.</p>
      )}
      <StepBlockersPanel
        key={`blockers-${selected.id}`}
        stepId={selected.id}
        disabled={road.archived || selected.retired}
      />
      <StepRisks roadmapId={id} stepId={selected.id} risks={road.risks} />
      <DiagramLinks target={diagramTarget} />
      <StepDeliverables roadmapId={id} stepId={selected.id} />
      <DependenciesPanel
        key={selected.id}
        target={{ type: "step", id: selected.id }}
        disabled={road.archived}
      />
      <section>
        <h3>
          Work items <span className="count">{selectedItems.length}</span>
        </h3>
        {selectedItems.length ? (
          selectedItems.map((item) => renderWorkItem(item, true))
        ) : (
          <p className="muted">None on this step yet.</p>
        )}
        <StepWorkForms
          key={selected.id}
          roadmapId={id}
          stepId={selected.id}
          onStep={new Set(selectedItems.map((w) => w.id))}
          disabled={road.archived}
        />
      </section>
      <StepAgentChats
        roadmapId={id}
        step={selected}
        steps={active}
        chats={roadChats}
        disabled={road.archived}
      />
      <AgentRoster
        agents={stepRoster}
        total={stepRoster.length}
        loaded={!!roster}
        error={stepAgents.error}
        note={
          tree.has(selected.id)
            ? "From their work on this step and the steps under it."
            : "From their work on this step."
        }
        empty="No agent has worked on this step yet."
      />
      <StepNotes
        roadmapId={id}
        stepId={selected.id}
        notes={selectedNotes}
        disabled={road.archived || Boolean(selected.retired)}
      />
      <Files
        ownerType="step"
        ownerId={selected.id}
        files={selectedAttachments}
      />
      <RecoverRecords
        groups={[
          { label: "Notes", path: "notes", records: selectedNotes },
          {
            label: "Files",
            path: "attachments",
            records: selectedAttachments,
          },
        ]}
      />
      <ChangeHistory id={selected.id} />
    </>
  );
  const statusView = (
    <>
      {/* Status opens on what is blocked, what waits on the person and what is moving; the
          reference sections and the forms come after. */}
      <ErrorMessage error={blockerQuery.error} />
      <RoadmapOpenBlockers items={blockerRead?.items ?? []} />
      <StatusBoard
        id={id}
        road={road}
        tree={tree}
        ordered={ordered}
        workers={workers}
        stepTitle={stepTitle}
        openByStep={openByStep}
        blockerSummary={blockerSummary}
      />
      <section>
        <h3>Overview</h3>
        {road.overview ? (
          <Markdown text={road.overview} />
        ) : (
          <p className="muted">No overview yet. Add one with Edit structure.</p>
        )}
      </section>
      <RoadmapPinnedNotes roadmapId={id} />
      <RoadmapDeliverablesSummary roadmapId={id} />
      <DiagramLinks target={diagramTarget} />
      <RecordReminders
        targetType="roadmap"
        targetId={id}
        archived={!!road.archived}
      />
      <PeopleLinks
        targetType="roadmap"
        targetId={id}
        people={road.people}
        disabled={road.archived}
      />
      <AgentRoster
        agents={roster?.items ?? []}
        total={roster?.total ?? 0}
        loaded={!!roster}
        error={stepAgents.error}
        note="From their work here: reported work, status updates, responsibilities, discussions and tracked chats."
        empty="No agent has worked on this roadmap yet."
      />
    </>
  );
  const questionsView = (
    <>
      <QuestionsSection
        roadmapId={id}
        questions={road.questions}
        disabled={road.archived}
      />
      <DecisionsSection
        roadmapId={id}
        decisions={road.decisions}
        disabled={road.archived}
      />
      <RecoverRecords
        groups={[
          {
            label: "Questions",
            path: "questions",
            records: road.questions ?? [],
          },
          {
            label: "Decisions",
            path: "decisions",
            records: road.decisions ?? [],
          },
        ]}
      />
    </>
  );
  const risksView = (
    <>
      <RisksSection
        roadmapId={id}
        risks={road.risks}
        steps={road.steps}
        disabled={road.archived}
      />
      <RecoverRecords
        groups={[{ label: "Risks", path: "risks", records: road.risks ?? [] }]}
      />
    </>
  );
  const materialView = (
    <>
      <section>
        <h3>
          Work items <span className="count">{roadWorkItems.length}</span>
        </h3>
        {roadWorkItems.length ? (
          roadWorkItems.map((item) => renderWorkItem(item))
        ) : (
          <p className="muted">
            None yet. Add or attach work on a step's page.
          </p>
        )}
      </section>
      <LinksSection
        ownerType="roadmap"
        ownerId={id}
        links={road.links}
        disabled={road.archived}
      />
      <GithubRefsSection
        ownerType="roadmap"
        ownerId={id}
        github={road.github}
        chats={road.chats}
        disabled={road.archived}
      />
      <RoadmapFiles road={road} />
      <RecoverRecords
        groups={[
          { label: "Files", path: "attachments", records: road.attachments },
          { label: "Links", path: "links", records: road.links ?? [] },
          {
            label: "GitHub",
            path: "github",
            records: road.github ?? [],
          },
        ]}
      />
    </>
  );
  const historyView = (
    <>
      <section>
        <h3>Immutable versions</h3>
        {road.versions.map((v) => (
          <div className="line" key={v.number}>
            <strong>Version {v.number}</strong>
            <span>{v.note || "Structure saved"}</span>
            <small>{new Date(v.createdAt).toLocaleString()}</small>
            <button
              onClick={() =>
                action.mutate(() =>
                  commands.restoreRoadmap(id, {
                    revision: road.revision,
                    number: v.number,
                  }),
                )
              }
            >
              Restore as new version
            </button>
          </div>
        ))}
      </section>
      <AppliedProposals path={"/roadmaps/" + id} noun="roadmap" />
      <ChangeHistory id={road.id} />
    </>
  );
  const shown = VIEWS.find((v) => v.id === view)!;
  // The structure editor takes the width of the page, so Live and step details wait for it.
  const showLive =
    !editor && (liveOpen || (view === "outline" && outlinePanelOpen));
  const liveMainMin = view === "outline" ? OUTLINE_MIN : LIVE_MAIN_MIN;
  const outlineDetailTab =
    view === "outline"
      ? {
          label: "Step details",
          render: () => (
            <div
              className="panel-body detail roadmap-live-detail-body"
              role="region"
              aria-label="Step details"
              ref={detailRef}
              key={selected?.id ?? "roadmap"}
            >
              {selected ? (
                stepDetail
              ) : (
                <>
                  {step && (
                    <p className="warning">
                      That step is not in the current plan. It may have been
                      retired.
                    </p>
                  )}
                  <p className="muted">
                    Choose a step to see its work, chats and notes.
                  </p>
                </>
              )}
            </div>
          ),
        }
      : undefined;
  const selectedStepChatCount = selected
    ? roadChats.filter(
        (c) => !c.archived && (c.stepIds ?? []).includes(selected.id),
      ).length
    : 0;
  const outlineSessionsTab =
    view === "outline" && selected && !editor
      ? {
          label: "Sessions",
          badge: selectedStepChatCount || undefined,
          render: () => (
            <StepSessions
              key={selected.id}
              stepId={selected.id}
              roadmapId={id}
              archived={road.archived}
              retired={Boolean(selected.retired)}
            />
          ),
        }
      : undefined;
  return (
    <div className="bounded-screen">
      <ErrorMessage error={dependencies.error} />
      <header className="roadmap-head">
        <div className="roadmap-eyebrow">
          <nav className="crumbs" aria-label="Roadmap location">
            <a className="back" href="#roadmaps">
              <Icon name="back" />
              All roadmaps
            </a>
            {road.ancestors?.map((a) => (
              <Fragment key={a.id}>
                <span aria-hidden="true">/</span>
                <a href={"#roadmaps/" + a.id}>
                  {a.title}
                  {a.archived && " (archived)"}
                </a>
              </Fragment>
            ))}
          </nav>
          <div className="roadmap-progress">
            <StatusBar steps={leaves.filter((s) => s.status !== "parked")} />
            <span>
              {leaves.filter((s) => s.status !== "parked").length} step
              {leaves.filter((s) => s.status !== "parked").length === 1
                ? ""
                : "s"}
            </span>
            <ul className="status-counts" aria-label="Steps by status">
              {COUNTED_STATUSES.map((status) => (
                <li key={status}>
                  <span className={"status-dot " + status} aria-hidden="true" />
                  {leaves.filter((s) => shownStatus(s) === status).length}{" "}
                  {status}
                </li>
              ))}
              {leaves.some((s) => s.status === "parked") && (
                <li key="parked">
                  <span className="status-dot parked" aria-hidden="true" />
                  {leaves.filter((s) => s.status === "parked").length} parked
                </li>
              )}
            </ul>
          </div>
        </div>
        <div className="roadmap-title title-row">
          <h1>{road.title}</h1>
          <div className="toolbar">
            <button
              className="primary"
              disabled={road.archived}
              onClick={() => {
                const next = !editing;
                if (next && addressed !== "outline")
                  location.hash = viewAddress(id, "outline");
                setEditing(next);
              }}
            >
              {editing ? "Close editor" : "Edit structure"}
            </button>
            {!step && !editor && createDiagramButton}
            {/* Live sits beside the view, the one place a roadmap shows it. */}
            <button
              aria-pressed={showLive}
              // The structure editor takes the page's width while it is open.
              disabled={editor}
              aria-controls={showLive ? livePanelId : undefined}
              onClick={() => {
                if (showLive) {
                  setLiveOpen(false);
                  setOutlinePanelOpen(false);
                } else {
                  setLiveOpen(true);
                  if (view === "outline") setLiveTab("live");
                }
              }}
            >
              Live panel
            </button>
            {/* Where the roadmap sits among the others, until a step opens into its own roadmap (2.1). */}
            <Popover
              label="Nesting"
              button="Nesting"
              className="roadmap-nesting"
              align="end"
            >
              {() => (
                <div className="roadmap-family">
                  <label>
                    Nested under
                    <select
                      aria-label="Nested under"
                      value={road.parentId ?? ""}
                      disabled={road.archived || action.isPending}
                      onChange={(e) =>
                        action.mutate(() =>
                          commands.moveRoadmap(id, {
                            revision: road.revision,
                            parentId: e.target.value || null,
                          }),
                        )
                      }
                    >
                      <option value="">Top level</option>
                      {unlistedParent && (
                        <option value={unlistedParent.id}>
                          {unlistedParent.title +
                            (unlistedParent.archived ? " (archived)" : "")}
                        </option>
                      )}
                      {parentOptions.map(({ r, depth }) => (
                        <option key={r.id} value={r.id}>
                          {"  ".repeat(depth) + (r.title || "Untitled")}
                        </option>
                      ))}
                    </select>
                  </label>
                  <form
                    className="roadmap-add-sub"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!subTitle.trim() || road.archived) return;
                      await action
                        .mutateAsync(() =>
                          commands.createRoadmap({
                            title: subTitle,
                            overview: "",
                            steps: [],
                            parentId: id,
                          }),
                        )
                        .then(() => setSubTitle(""))
                        .catch(() => undefined);
                    }}
                  >
                    <input
                      aria-label="New sub-roadmap title"
                      placeholder="Name a sub-roadmap…"
                      value={subTitle}
                      onChange={(e) => setSubTitle(e.target.value)}
                      maxLength={1000}
                      disabled={road.archived}
                    />
                    <button
                      type="submit"
                      disabled={
                        road.archived || action.isPending || !subTitle.trim()
                      }
                    >
                      Add sub-roadmap
                    </button>
                  </form>
                  {shownChildren.length > 1 && !road.archived && (
                    <div className="roadmap-children-order">
                      <span className="muted">Sub-roadmap order</span>
                      <ol>
                        {shownChildren.map((c, index) => (
                          <li key={c.id}>
                            <span
                              className="roadmap-order-title"
                              title={c.title}
                            >
                              {c.title}
                            </span>
                            <div className="reorder">
                              <button
                                type="button"
                                aria-label={"Move " + c.title + " up"}
                                disabled={index === 0 || action.isPending}
                                onClick={() => {
                                  const next = swapOrder(
                                    shownChildren.map((item) => item.id),
                                    index,
                                    -1,
                                  );
                                  if (next)
                                    action.mutate(() =>
                                      commands.reorderRoadmaps({
                                        parentId: id,
                                        roadmapIds: next,
                                      }),
                                    );
                                }}
                              >
                                <Icon name="up" />
                              </button>
                              <button
                                type="button"
                                aria-label={"Move " + c.title + " down"}
                                disabled={
                                  index === shownChildren.length - 1 ||
                                  action.isPending
                                }
                                onClick={() => {
                                  const next = swapOrder(
                                    shownChildren.map((item) => item.id),
                                    index,
                                    1,
                                  );
                                  if (next)
                                    action.mutate(() =>
                                      commands.reorderRoadmaps({
                                        parentId: id,
                                        roadmapIds: next,
                                      }),
                                    );
                                }}
                              >
                                <Icon name="down" />
                              </button>
                            </div>
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}
                  {archivedChildren.length > 0 && (
                    <div className="roadmap-archived-children">
                      <span className="muted">Archived sub-roadmaps</span>
                      <ul>
                        {archivedChildren.map((c) => (
                          <li key={c.id}>
                            <a href={"#roadmaps/" + c.id}>{c.title}</a>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </Popover>
            <button
              onClick={() =>
                action.mutate(() =>
                  commands.setRoadmapArchived(id, !road.archived, {
                    revision: road.revision,
                  }),
                )
              }
            >
              {road.archived ? "Recover" : "Archive"}
            </button>
          </div>
        </div>
        {shownChildren.length > 0 && (
          <div className="roadmap-children-row">
            <span className="muted">Sub-roadmaps:</span>
            <span className="roadmap-children" ref={childrenRow}>
              {shownChildren.map((c, n) => (
                <a
                  key={c.id}
                  href={"#roadmaps/" + c.id}
                  title={c.title}
                  data-fit=""
                  className={n < childrenFit ? undefined : "fit-hidden"}
                  aria-hidden={n < childrenFit ? undefined : true}
                  tabIndex={n < childrenFit ? undefined : -1}
                >
                  {c.title}
                </a>
              ))}
              {childrenFit < shownChildren.length && (
                <Popover
                  label="More sub-roadmaps"
                  button={"+" + (shownChildren.length - childrenFit)}
                  buttonLabel={`${shownChildren.length - childrenFit} more sub-roadmaps`}
                  buttonClassName="roadmap-children-more"
                  align="end"
                >
                  {() => (
                    <ul className="popover-links">
                      {shownChildren.slice(childrenFit).map((c) => (
                        <li key={c.id}>
                          <a href={"#roadmaps/" + c.id}>{c.title}</a>
                        </li>
                      ))}
                    </ul>
                  )}
                </Popover>
              )}
            </span>
          </div>
        )}
        <nav className="roadmap-views" aria-label="Roadmap views" ref={viewsRow}>
          {VIEW_GROUPS.map((g, n) => (
            <a
              key={g.id}
              href={viewAddress(id, g.views[0])}
              data-fit=""
              className={n < viewsFit ? undefined : "fit-hidden"}
              aria-hidden={n < viewsFit ? undefined : true}
              tabIndex={n < viewsFit ? undefined : -1}
              aria-current={
                g === currentGroup && n < viewsFit ? "page" : undefined
              }
              // A count would read as a number run into the name, so the name says it in words.
              aria-label={groupName(g)}
            >
              {g.label}
              {groupCount(g) > 0 && (
                <span className="count">{groupCount(g)}</span>
              )}
            </a>
          ))}
          {viewsFit < VIEW_GROUPS.length && (
            <Popover
              label="More views"
              button={hiddenCurrent ? `More · ${hiddenCurrent.label}` : "More"}
              buttonLabel={
                hiddenCurrent
                  ? `More views, ${groupName(hiddenCurrent) ?? hiddenCurrent.label} current`
                  : "More views"
              }
              className="roadmap-views-more"
              buttonClassName={hiddenCurrent ? "is-current" : undefined}
              align="end"
            >
              {(close) => (
                <ul className="popover-links">
                  {VIEW_GROUPS.slice(viewsFit).map((g) => (
                    <li key={g.id}>
                      <a
                        href={viewAddress(id, g.views[0])}
                        aria-current={g === currentGroup ? "page" : undefined}
                        aria-label={groupName(g)}
                        onClick={close}
                      >
                        {g.label}
                        {groupCount(g) > 0 && (
                          <span className="count">{groupCount(g)}</span>
                        )}
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </Popover>
          )}
        </nav>
        {/* The views a tab holds, when it holds more than one. The structure editor takes the page. */}
        {!editor && currentGroup.views.length > 1 && (
          <nav
            className="roadmap-subviews"
            aria-label={currentGroup.label + " views"}
          >
            {currentGroup.views.map(viewOf).map((v) => (
              <a
                key={v.id}
                href={viewAddress(id, v.id)}
                aria-current={v.id === view ? "page" : undefined}
                aria-label={viewName(v)}
              >
                {v.label}
                {viewCount(v) > 0 && (
                  <span className="count">{viewCount(v)}</span>
                )}
              </a>
            ))}
          </nav>
        )}
      </header>
      <ErrorMessage error={action.error} />
      <StaleProposals records={roadmapRecords} />
      <div className="roadmap-body">
        <div
          className={
            "roadmap-columns" +
            (showLive ? " has-live-panel" : "") +
            (view === "outline" ? " is-outline" : "")
          }
          ref={liveColumnsRef}
          style={
            showLive && liveWidth.width !== null
              ? ({ "--live-panel-width": liveWidth.width + "px" } as CSSProperties)
              : undefined
          }
        >
          <div className="roadmap-main">
            {editor ? (
              <div
                className="panel roadmap-outline-panel roadmap-structure-panel"
                role="region"
                aria-label="Structure editor"
              >
                <div className="panel-body">
                  {editorQuery.data ? (
                    <StructureEditor
                      key={editorQuery.data.revision}
                      roadmap={editorQuery.data}
                      onDone={() => setEditing(false)}
                    />
                  ) : (
                    <>
                      <ErrorMessage error={editorQuery.error} />
                      <p>Loading structure editor…</p>
                    </>
                  )}
                </div>
              </div>
            ) : view === "outline" ? (
              <div
                className="panel roadmap-outline-panel"
                role="region"
                aria-label="Plan outline"
              >
                <div className="panel-head">
                  <h2>Plan & progress</h2>
                  {(foldable.length > 0 || hasRetired) && (
                    <span className="toolbar">
                      {foldable.length > 0 && (
                        <>
                          <button
                            className="quiet"
                            disabled={
                              outlineSearchFiltered ||
                              visibleDoneParents.every((p) => collapsed.has(p))
                            }
                            onClick={() =>
                              setCollapsed(
                                new Set([...collapsed, ...visibleDoneParents]),
                              )
                            }
                          >
                            Collapse done
                          </button>
                          <button
                            className="quiet"
                            disabled={
                              outlineSearchFiltered ||
                              visibleFoldable.every((p) => collapsed.has(p))
                            }
                            onClick={() =>
                              setCollapsed(
                                new Set([...collapsed, ...visibleFoldable]),
                              )
                            }
                          >
                            Collapse all
                          </button>
                          <button
                            className="quiet"
                            disabled={
                              outlineSearchFiltered ||
                              !visibleFoldable.some((p) => collapsed.has(p))
                            }
                            onClick={() =>
                              setCollapsed(
                                new Set(
                                  [...collapsed].filter(
                                    (p) => !visibleFoldable.includes(p),
                                  ),
                                ),
                              )
                            }
                          >
                            Expand all
                          </button>
                        </>
                      )}
                      {hasRetired && (
                        <label className="retired-toggle">
                          <input
                            type="checkbox"
                            checked={showRetired}
                            onChange={(e) => setShowRetired(e.target.checked)}
                          />{" "}
                          Show retired steps
                        </label>
                      )}
                    </span>
                  )}
                </div>
                <div className="panel-body" ref={outlineRef}>
                  <ErrorMessage error={stepAgents.error} />
                  {(shownTree.size > 0 || workers.length > 0) && (
                    <div className="outline-bar">
                      {shownTree.size > 0 && (
                        <Popover
                          label="Filter outline"
                          button={
                            <>
                              Filters
                              {outlineFilterCount > 0 && (
                                <span className="count">{outlineFilterCount}</span>
                              )}
                            </>
                          }
                          buttonLabel={
                            outlineFilterCount > 0
                              ? `Filters, ${outlineFilterCount} on`
                              : "Filters"
                          }
                          buttonClassName="quiet outline-filters-trigger"
                        >
                          {() => (
                            <div className="outline-filters">
                              <label>
                                <span className="visually-hidden">Repository</span>
                                <select
                                  aria-label="Filter outline by repository"
                                  value={outlineRepoFilter}
                                  onChange={(e) => setOutlineRepoFilter(e.target.value)}
                                >
                                  <option value="">All repositories</option>
                                  {catalogRepos.map((repo) => (
                                    <option key={repo.id} value={repo.id}>
                                      {repo.name}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              <label>
                                <span className="visually-hidden">Work class</span>
                                <select
                                  aria-label="Filter outline by work class"
                                  value={outlineClassFilter}
                                  onChange={(e) => setOutlineClassFilter(e.target.value)}
                                >
                                  <option value="">All work classes</option>
                                  {WORK_CLASS_OPTIONS.filter((o) => o.value !== "").map(
                                    (opt) => (
                                      <option key={opt.value} value={opt.value}>
                                        {opt.label}
                                      </option>
                                    ),
                                  )}
                                </select>
                              </label>
                              <label>
                                <input
                                  type="checkbox"
                                  checked={outlineMultiRepoOnly}
                                  onChange={(e) => setOutlineMultiRepoOnly(e.target.checked)}
                                />{" "}
                                Multi-repo leaves only
                              </label>
                              <label>
                                <input
                                  type="checkbox"
                                  checked={hideDone}
                                  onChange={(e) => setHideDone(e.target.checked)}
                                />{" "}
                                Hide done steps
                              </label>
                              <label>
                                <input
                                  type="checkbox"
                                  checked={hideParked}
                                  onChange={(e) => setHideParked(e.target.checked)}
                                />{" "}
                                Hide parked steps
                              </label>
                              {outlineFiltered && (
                                <button
                                  type="button"
                                  className="quiet"
                                  onClick={() => {
                                    setOutlineRepoFilter("");
                                    setOutlineClassFilter("");
                                    setOutlineMultiRepoOnly(false);
                                    setHideDone(false);
                                    setHideParked(false);
                                  }}
                                >
                                  Clear filters
                                </button>
                              )}
                            </div>
                          )}
                        </Popover>
                      )}
                      {workers.length > 0 && (
                        <span className="agents-here">
                          <small className="muted">Agents working here</small>
                          <AgentChips
                            placed={workersOn(workers)}
                            stepTitle={stepTitle}
                            limit={8}
                          />
                        </span>
                      )}
                    </div>
                  )}
                  {!shownTree.size ? (
                    <Empty>Add the first step in the structure editor.</Empty>
                  ) : visibleRoots.length === 0 ? (
                    <Empty>
                      {(hideDone || hideParked) && !outlineSearchFiltered
                        ? hideDone && hideParked
                          ? "All steps are done or parked."
                          : hideDone
                            ? "All steps are done."
                            : "All steps are parked."
                        : "No steps match the current filters."}
                    </Empty>
                  ) : (
                    <ul className="outline">{render(null)}</ul>
                  )}
                </div>
              </div>
            ) : view === "notes" ? (
              <RoadmapNotes
                roadmapId={id}
                selectedId={chat}
                archivedRoadmap={road.archived}
              />
            ) : view === "todos" ? (
              <RoadmapTodos
                roadmapId={id}
                selectedId={chat}
                archivedRoadmap={road.archived}
              />
            ) : view === "deliverables" ? (
              <RoadmapDeliverables
                roadmapId={id}
                selectedId={chat}
                archivedRoadmap={road.archived}
              />
            ) : view === "execution" ? (
              <RoadmapExecution roadmapId={id} archived={road.archived} openByStep={openByStep} />
            ) : view === "chats" ? (
              <RoadmapChats road={road} chat={chat} />
            ) : view === "discussions" ? (
              <Discussions
                roadmap={{ id: road.id, title: road.title }}
                selected={chat}
              />
            ) : (
              <div
                className="pane roadmap-view"
                role="region"
                aria-labelledby={viewHeading}
              >
                <h2 className="visually-hidden" id={viewHeading}>
                  {shown.label}
                </h2>
                {view === "status"
                  ? statusView
                  : view === "questions"
                    ? questionsView
                    : view === "risks"
                      ? risksView
                    : view === "material"
                      ? materialView
                      : historyView}
              </div>
            )}
          </div>
          {showLive && (
            <>
              <ResizeHandle
                key={view === "outline" ? "live-outline" : "live-other"}
                label="Resize Live panel"
                panel={livePanelRef}
                side="right"
                min={LIVE_PANEL_MIN}
                max={() =>
                  (liveColumnsRef.current?.getBoundingClientRect().width ?? 0) -
                  HANDLE_WIDTH -
                  liveMainMin
                }
                onResize={liveWidth.resize}
                onReset={liveWidth.reset}
              />
              <RoadmapLivePanel
                id={livePanelId}
                roadmapId={id}
                stepId={view === "outline" ? selected?.id : undefined}
                stepTitle={view === "outline" ? selected?.title : undefined}
                panelRef={livePanelRef}
                onClose={() => {
                  setLiveOpen(false);
                  setOutlinePanelOpen(false);
                }}
                detailTab={outlineDetailTab}
                sessionsTab={outlineSessionsTab}
                activeTab={liveTab}
                onTabChange={setLiveTab}
              />
            </>
          )}
        </div>
      </div>
      {splittingStep && (
        <StepSplitDialog
          step={{
            id: splittingStep.id,
            title: splittingStep.title,
            revision: splittingStep.revision,
            workClass: splittingStep.workClass ?? "",
            repositoryIds: splittingStep.repositoryIds ?? [],
          }}
          repositories={catalogRepos}
          onClose={() => setSplittingStep(null)}
        />
      )}
    </div>
  );
}
/**
 * A roadmap's status board: where each phase stands, the steps in progress with their agents, the
 * open steps next in outline order, what waits on the person, and the steps lately done.
 */
function RoadmapFiles({ road }: { road: Roadmap }) {
  const query = useData<Answer<"/api/v1/roadmaps/{identity}/attachments">>(
    `/roadmaps/${encodeURIComponent(road.id)}/attachments`,
  );
  const ownerLabels = { roadmap: "Roadmap", step: "Step", item: "Work item" };
  const sources = new Map(
    query.data?.items.map((file) => {
      const roadmapRoute = `#roadmaps/${file.roadmapId}`;
      const sourceLinks = {
        roadmap: `${roadmapRoute}/material`,
        step: `${roadmapRoute}/${file.ownerId}`,
        item: `#work/${file.ownerId}`,
      };
      return [
        file.id,
        <small>
          <a href={sourceLinks[file.ownerType]}>
            {file.roadmapId !== road.id &&
              file.ownerType !== "roadmap" &&
              `${file.roadmapTitle} · `}
            {ownerLabels[file.ownerType]} · {file.ownerTitle}
          </a>
        </small>,
      ] as const;
    }),
  );
  return (
    <>
      <Files
        ownerType="roadmap"
        ownerId={road.id}
        files={query.data?.items ?? road.attachments}
        attachmentSources={sources}
      />
      {query.isPending && (
        <p role="status" className="muted">
          Loading roadmap attachments…
        </p>
      )}
      <ErrorMessage error={query.error} />
    </>
  );
}

function StatusBoard({
  id,
  road,
  tree,
  ordered,
  workers,
  stepTitle,
  openByStep,
  blockerSummary,
}: {
  id: string;
  road: Roadmap;
  // The plan's steps under their parents, and in outline order; retired ones aside.
  tree: Tree;
  ordered: Step[];
  workers: RoadmapWorker[];
  stepTitle: (id: string) => string;
  openByStep: Record<string, number>;
  blockerSummary: (step: Step) => Step["blockerSummary"] | undefined;
}) {
  // Agents propose as they work, so what waits on the person refreshes as their places do.
  const board = useData<Answer<"/api/v1/roadmaps/{identity}/board">>(
    `/roadmaps/${id}/board`,
    AGENTS_REFRESH,
  );
  const read = board.isPlaceholderData ? undefined : board.data;
  const phasesHeading = useId();
  const phases = tree.get(null) ?? [];
  // Each step's phase: the step at the top of the outline above it.
  const phaseOf = new Map<string, Step>();
  const place = (s: Step, phase: Step) => {
    phaseOf.set(s.id, phase);
    for (const kid of tree.get(s.id) ?? []) place(kid, phase);
  };
  for (const phase of phases) place(phase, phase);
  const leaves = ordered.filter((s) => !tree.has(s.id));
  // Now holds the steps in progress, Active ones (an agent at work) among them; Next the open
  // steps nobody is on. A step marked Doing that nothing has moved for a week is not in progress:
  // it waits on someone to say what became of it, the longest-stalled first.
  const stalled = leaves
    .filter((s) => s.stalledSince)
    .sort((a, b) => (a.stalledSince ?? "").localeCompare(b.stalledSince ?? ""));
  const doing = leaves.filter(
    (s) => !s.stalledSince && ["doing", "active"].includes(shownStatus(s)),
  );
  const next = leaves.filter(
    (s) => shownStatus(s) === "open" && applicableBlockers(blockerSummary(s)) === 0,
  );
  const blocked = leaves.filter((s) => s.status === "blocked");
  const questions = (road.questions ?? []).filter(
    (q) => q.status === "open" && !q.archived,
  );
  const waiting = read?.waiting ?? [];
  const byId = new Map(ordered.map((s) => [s.id, s]));
  const done = (read?.recentlyDone ?? []).flatMap((d) => {
    const s = byId.get(d.id);
    return s ? [{ step: s, at: d.doneAt }] : [];
  });
  const needs =
    questions.length + blocked.length + stalled.length + waiting.length;
  const dependencyBlocked = ordered.filter((s) => (openByStep[s.id] ?? 0) > 0);
  const dependencyCount = Object.values(openByStep).reduce((total, count) => total + count, 0);
  const outline = viewAddress(id, "outline");
  const stepRow = (s: Step, aside?: React.ReactNode) => {
    const phase = phaseOf.get(s.id);
    return (
      <li className="line board-step" key={s.id}>
        <span className={"status-dot " + shownStatus(s)} aria-hidden="true" />
        <span className="board-step-text">
          <a
            className="item-title"
            href={`#roadmaps/${id}/${s.id}`}
            title={s.title}
          >
            {s.title}
          </a>
          {phase && phase.id !== s.id && (
            <small className="muted" title={phase.title}>
              {phase.title}
            </small>
          )}
        </span>
        {aside}
      </li>
    );
  };
  const more = (rest: number, what: string, href: string) =>
    rest > 0 && (
      <p className="board-more">
        <a href={href}>
          {rest} more {what}
        </a>
      </p>
    );
  return (
    <div className="roadmap-board">
      <ErrorMessage error={board.error} />
      <section>
        {/* Counted once the proposals are read, so the count doesn't jump or come up short. */}
        <h3>Needs you {read && <span className="count">{needs}</span>}</h3>
        {!needs && read && <p className="muted">Nothing waits on you here.</p>}
        {questions.length > 0 && (
          <>
            <h4>Open questions</h4>
            <ul className="board-list">
              {questions.slice(0, BOARD_ROWS).map((q) => (
                <li className="line" key={q.id}>
                  <a
                    className="item-title"
                    href={viewAddress(id, "questions")}
                    title={q.title}
                  >
                    {q.title}
                  </a>
                </li>
              ))}
            </ul>
            {more(
              questions.length - BOARD_ROWS,
              "open questions",
              viewAddress(id, "questions"),
            )}
          </>
        )}
        {blocked.length > 0 && (
          <>
            <h4>Blocked steps</h4>
            <ul className="board-list">
              {blocked.slice(0, BOARD_ROWS).map((s) => stepRow(s))}
            </ul>
            {more(blocked.length - BOARD_ROWS, "blocked", outline)}
          </>
        )}
        {stalled.length > 0 && (
          <>
            <h4>Stalled steps</h4>
            <ul className="board-list">
              {stalled
                .slice(0, BOARD_ROWS)
                .map((s) =>
                  stepRow(s, <StalledBadge since={s.stalledSince} />),
                )}
            </ul>
            {more(stalled.length - BOARD_ROWS, "stalled", outline)}
          </>
        )}
        {waiting.length > 0 && (
          <>
            <h4>Proposals to review</h4>
            <ul className="board-list">
              {waiting.slice(0, BOARD_ROWS).map((p) => (
                <li className="line" key={p.id}>
                  <a
                    className="item-title"
                    href={"#review/" + p.id}
                    title={p.title}
                  >
                    {p.title}
                  </a>
                  <small className="muted">
                    {p.actorLabel} · {p.operationCount} change
                    {p.operationCount === 1 ? "" : "s"}
                  </small>
                </li>
              ))}
            </ul>
            {more(waiting.length - BOARD_ROWS, "to review", "#review")}
          </>
        )}
      </section>
      <section>
        <h3>
          Now <span className="count">{doing.length}</span>
        </h3>
        {doing.length ? (
          <ul className="board-list">
            {doing
              .slice(0, BOARD_ROWS)
              .map((s) =>
                stepRow(
                  s,
                  <AgentChips
                    placed={workersOn(workers, new Set([s.id]))}
                    stepTitle={stepTitle}
                    here={s.id}
                  />,
                ),
              )}
          </ul>
        ) : (
          <p className="muted">No step is in progress.</p>
        )}
        {more(doing.length - BOARD_ROWS, "in progress", outline)}
      </section>
      <section>
        <h3>
          Next <span className="count">{next.length}</span>
        </h3>
        {next.length ? (
          <ul className="board-list">
            {next.slice(0, BOARD_ROWS).map((s) => stepRow(s))}
          </ul>
        ) : (
          <p className="muted">No step is ready.</p>
        )}
        {more(next.length - BOARD_ROWS, "open", outline)}
      </section>
      {dependencyCount > 0 && (
        <section aria-label="Open dependency blockers">
          <h3>Open dependencies <span className="count">{dependencyCount}</span></h3>
          <ul className="board-list">
            {dependencyBlocked.slice(0, BOARD_ROWS).map((step) =>
              stepRow(step, <DependencyCount count={openByStep[step.id] ?? 0} />),
            )}
          </ul>
          {more(dependencyBlocked.length - BOARD_ROWS, "steps with open dependencies", outline)}
        </section>
      )}
      {/* A plan without phases has nothing here the progress bar above doesn't say. */}
      {phases.some((p) => tree.has(p.id)) && (
        <section className="board-phases">
          <h3 id={phasesHeading}>Phases</h3>
          <table className="phase-table" aria-labelledby={phasesHeading}>
            <thead>
              <tr>
                <th scope="col">
                  <span className="visually-hidden">Phase</span>
                </th>
                <th scope="col">
                  <span className="visually-hidden">Progress</span>
                </th>
                {COUNTED_STATUSES.map((status) => (
                  <th scope="col" key={status} title={statusLabel(status)}>
                    <span className={"status-dot " + status} aria-hidden="true" />
                    <span className="phase-label">{statusLabel(status)}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {phases.map((phase) => {
                // A phase counts its leaves; a parent's own status is derived from them.
                const under = leaves.filter((s) => phaseOf.get(s.id) === phase);
                const count = (status: ShownStatus<Status>) =>
                  under.filter((s) => shownStatus(s) === status).length;
                return (
                  <tr key={phase.id}>
                    <th scope="row">
                      <a
                        className="item-title"
                        href={`#roadmaps/${id}/${phase.id}`}
                        title={phase.title}
                      >
                        {phase.title}
                      </a>
                    </th>
                    <td>
                      <StatusBar
                        steps={under.filter((s) => s.status !== "parked")}
                      />
                    </td>
                    {COUNTED_STATUSES.map((status) => {
                      const n = count(status);
                      return (
                        <td key={status} className={n ? undefined : "none"}>
                          {n}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}
      <section>
        <h3>Recently done</h3>
        {done.length ? (
          <ul className="board-list">
            {done.map(({ step, at }) =>
              stepRow(
                step,
                <small className="muted">
                  <time dateTime={at}>{new Date(at).toLocaleDateString()}</time>
                </small>,
              ),
            )}
          </ul>
        ) : (
          read && <p className="muted">No step marked done yet.</p>
        )}
      </section>
    </div>
  );
}
/**
 * Adds a work item to a step, or attaches existing work to it, from the step's own page: no step to
 * find in a list. Attaching work that sits on another step moves it here.
 */
function StepWorkForms({
  roadmapId,
  stepId,
  onStep,
  disabled,
}: {
  roadmapId: string;
  stepId: string;
  // The work items already on this step, which attaching does not offer.
  onStep: Set<string>;
  disabled: boolean;
}) {
  const createItem = useCommand(commands.createItem);
  const attach = useWrites();
  const [title, setTitle] = useState("");
  const [query, setQuery] = useState("");
  const [pick, setPick] = useState("");
  const work = useData<Answer<"/api/v1/work-items">>(
    `/work-items?view=all&archived=false&limit=100&q=${encodeURIComponent(query)}`,
  );
  return (
    <>
      <form
        className="quick-add"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!title.trim() || disabled) return;
          await createItem
            .mutateAsync({
              title,
              description: "",
              roadmapId,
              stepId,
              worked: false,
            })
            .then(() => setTitle(""))
            .catch(() => undefined);
        }}
      >
        <input
          aria-label="New work item on this step"
          placeholder="Add a work item to this step…"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={500}
          disabled={disabled}
        />
        <button
          type="submit"
          className="primary"
          disabled={disabled || createItem.isPending || !title.trim()}
        >
          Add work item
        </button>
      </form>
      <form
        className="inline plan-picker"
        onSubmit={async (e) => {
          e.preventDefault();
          const chosen = work.data?.items.find((i) => i.id === pick);
          if (!chosen || disabled) return;
          await attach
            .mutateAsync(() =>
              commands.updateItem(chosen.id, {
                revision: chosen.revision,
                roadmapId,
                stepId,
              }),
            )
            .then(() => setPick(""))
            .catch(() => undefined);
        }}
      >
        <input
          aria-label="Find existing work"
          placeholder="Find existing work…"
          value={query}
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          disabled={disabled}
          onChange={(e) => {
            setQuery(e.target.value);
            setPick("");
          }}
        />
        <select
          aria-label="Choose existing work"
          value={pick}
          disabled={disabled}
          onChange={(e) => setPick(e.target.value)}
        >
          <option value="">Attach existing work to this step…</option>
          {work.data?.items
            .filter((i) => !onStep.has(i.id))
            .map((i) => (
              <option value={i.id} key={i.id}>
                {i.title}
              </option>
            ))}
        </select>
        <button type="submit" disabled={disabled || !pick || attach.isPending}>
          Attach work item
        </button>
      </form>
      <ErrorMessage error={createItem.error || attach.error || work.error} />
    </>
  );
}
/**
 * What a step's work produces, the goal it is done for: shown first on the step's page, and larger
 * than anything else under its title. A step without one says so just as prominently, and where it
 * can be edited, pressing that opens the step's editor on its Outcome.
 */
export function StepOutcome({
  outcome,
  onAdd,
}: {
  outcome: string;
  onAdd?: () => void;
}) {
  return (
    <section
      className={"step-outcome" + (outcome ? "" : " missing")}
      aria-labelledby="step-outcome-heading"
    >
      <h3 id="step-outcome-heading">Outcome</h3>
      {outcome ? (
        <p className="step-outcome-text">{outcome}</p>
      ) : onAdd ? (
        <button
          type="button"
          className="step-outcome-text step-outcome-add"
          onClick={onAdd}
        >
          No outcome yet. What does this step produce? Add an outcome.
        </button>
      ) : (
        <p className="step-outcome-text">No outcome yet.</p>
      )}
    </section>
  );
}
type StepEditDraft = {
  title: string;
  outcome: string;
  description: string;
  workClass: WorkClassValue;
  repositoryIds: string[];
  base: {
    title: string;
    outcome: string;
    description: string;
  };
};

function stepEditDraftKey(stepId: string) {
  return contextStorageKey("step-edit-draft", stepId);
}

function readStepEditDraft(key: string): StepEditDraft | null {
  const raw = localStore.read(key).value;
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StepEditDraft> | null;
    if (
      !parsed ||
      typeof parsed.title !== "string" ||
      typeof parsed.outcome !== "string" ||
      typeof parsed.description !== "string" ||
      typeof parsed.workClass !== "string" ||
      !Array.isArray(parsed.repositoryIds) ||
      !parsed.repositoryIds.every((id) => typeof id === "string") ||
      !parsed.base ||
      typeof parsed.base.title !== "string" ||
      typeof parsed.base.outcome !== "string" ||
      typeof parsed.base.description !== "string"
    ) {
      return null;
    }
    return {
      title: parsed.title,
      outcome: parsed.outcome,
      description: parsed.description,
      workClass: parsed.workClass as WorkClassValue,
      repositoryIds: parsed.repositoryIds,
      base: {
        title: parsed.base.title,
        outcome: parsed.base.outcome,
        description: parsed.base.description,
      },
    };
  } catch {
    return null;
  }
}

function hasStepEditDraft(stepId: string): boolean {
  return readStepEditDraft(stepEditDraftKey(stepId)) !== null;
}

/**
 * One step's title, outcome and description, saved alone with the step's own revision
 * (PATCH /steps/ID), so the rest of the plan, and other agents' changes to it, stay as they are.
 */
function StepTextForm({
  step,
  focus = "title",
  onDone,
}: {
  step: Step;
  focus?: "title" | "outcome";
  onDone: () => void;
}) {
  const action = useWrites();
  const client = useQueryClient();
  const draftKey = stepEditDraftKey(step.id);
  const initialDraft = useState(() => readStepEditDraft(draftKey))[0];
  const initialWorkClass = (step.workClass ?? "") as WorkClassValue;
  const initialRepos = step.repositoryIds ?? [];
  const [title, setTitle] = useState(initialDraft?.title ?? step.title);
  const [outcome, setOutcome] = useState(initialDraft?.outcome ?? step.outcome);
  const [description, setDescription] = useState(
    initialDraft?.description ?? step.description,
  );
  const [workClass, setWorkClass] = useState<WorkClassValue>(
    initialDraft?.workClass ?? initialWorkClass,
  );
  const [repositoryIds, setRepositoryIds] = useState<string[]>(
    initialDraft?.repositoryIds ?? initialRepos,
  );
  // The text this edit started from. Progress set meanwhile changes the step's revision but not
  // its text, so only new text elsewhere asks before it is replaced.
  const [opened] = useState(
    () =>
      initialDraft?.base ?? {
        title: step.title,
        outcome: step.outcome,
        description: step.description,
      },
  );
  const replaced =
    step.title !== opened.title ||
    step.outcome !== opened.outcome ||
    step.description !== opened.description;
  const reposChanged =
    repositoryIds.length !== initialRepos.length ||
    repositoryIds.some((rid, index) => rid !== initialRepos[index]);
  const changed =
    title.trim() !== step.title ||
    outcome !== step.outcome ||
    description !== step.description ||
    workClass !== initialWorkClass ||
    reposChanged;
  useEffect(() => {
    if (!changed) {
      localStore.remove(draftKey);
      return;
    }
    const payload: StepEditDraft = {
      title,
      outcome,
      description,
      workClass,
      repositoryIds,
      base: opened,
    };
    localStore.write(draftKey, JSON.stringify(payload));
  }, [changed, draftKey, title, outcome, description, workClass, repositoryIds, opened]);
  const clearAndClose = () => {
    localStore.remove(draftKey);
    onDone();
  };
  return (
    <form
      className="roadmap-record-form"
      aria-label={"Edit step " + step.title}
      onSubmit={async (e) => {
        e.preventDefault();
        if (!title.trim() || !changed) return;
        await action
          .mutateAsync(() =>
            commands.updateStep(step.id, {
              revision: step.revision,
              title: title.trim(),
              outcome,
              description,
              ...(workClass !== initialWorkClass ? { workClass } : {}),
              ...(reposChanged ? { repositoryIds } : {}),
            }),
          )
          .then(clearAndClose)
          .catch((error) => {
            // The step changed elsewhere first: load it, keeping what was typed here.
            if (error instanceof ApiError && error.status === 409)
              void refreshAfterWrite(client);
          });
      }}
    >
      <label>
        Step title
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={1000}
          required
          autoFocus={focus === "title"}
        />
      </label>
      <label className="step-outcome-field">
        Outcome: what this step produces
        <textarea
          value={outcome}
          onChange={(e) => setOutcome(e.target.value)}
          placeholder="The result that says this step is done"
          rows={2}
          autoFocus={focus === "outcome"}
        />
      </label>
      <label>
        Description (Markdown)
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </label>
      <label>
        Work class
        <select
          aria-label="Work class"
          value={workClass}
          onChange={(e) => setWorkClass(e.target.value as WorkClassValue)}
        >
          {WORK_CLASS_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </label>
      <RepositoryPicker
        label="Step repositories"
        value={repositoryIds}
        onChange={setRepositoryIds}
      />
      {replaced && (
        <div className="warning" role="alert">
          <p>
            This step's text changed since you opened it. Saving replaces it
            with yours. It now reads:
          </p>
          <strong>{step.title}</strong>
          {step.outcome && <p>Outcome: {step.outcome}</p>}
          {step.description && <Markdown text={step.description} />}
        </div>
      )}
      <p className="muted">
        Saves this step alone: the rest of the roadmap stays as it is.
      </p>
      {/* Held to the pane's lower edge, so a long description never hides Save. */}
      <div className="toolbar editor-actions step-edit-actions">
        <button
          type="submit"
          className="primary"
          disabled={action.isPending || !title.trim() || !changed}
        >
          Save step
        </button>
        <button type="button" onClick={clearAndClose}>
          Cancel
        </button>
        <ErrorMessage error={action.error} />
      </div>
    </form>
  );
}
function AddChildStepForm({
  roadmapId,
  roadmapRevision,
  parentId,
  onDone,
}: {
  roadmapId: string;
  roadmapRevision: number;
  parentId: string;
  onDone: () => void;
}) {
  const action = useWrites();
  const [title, setTitle] = useState("");
  const [outcome, setOutcome] = useState("");
  const [workClass, setWorkClass] = useState<WorkClassValue>("");
  const [repositoryIds, setRepositoryIds] = useState<string[]>([]);
  return (
    <form
      className="exec-card roadmap-record-form"
      aria-label="Add child step"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!title.trim() || action.isPending) return;
        await action
          .mutateAsync(() =>
            commands.createStep(roadmapId, {
              revision: roadmapRevision,
              parentId,
              title: title.trim(),
              outcome,
              description: "",
              workClass,
              repositoryIds,
            }),
          )
          .then(onDone)
          .catch(() => undefined);
      }}
    >
      <h4>New child step</h4>
      <label>
        Title
        <input
          required
          maxLength={1000}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          autoFocus
        />
      </label>
      <label>
        Outcome (optional)
        <input
          maxLength={2000}
          value={outcome}
          onChange={(e) => setOutcome(e.target.value)}
        />
      </label>
      <label>
        Work class
        <select
          value={workClass}
          onChange={(e) => setWorkClass(e.target.value as WorkClassValue)}
        >
          {WORK_CLASS_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </label>
      <RepositoryPicker
        label="Child step repositories"
        value={repositoryIds}
        onChange={setRepositoryIds}
      />
      <ErrorMessage error={action.error} />
      <div className="toolbar">
        <button
          type="submit"
          className="primary"
          disabled={!title.trim() || action.isPending}
        >
          Create child step
        </button>
        <button type="button" className="quiet" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}
// The roadmap's text as a structure draft found it, so a rebase can tell the person's edits from
// changes saved elsewhere since, such as an agent's step.update.
type DraftBase = {
  title: string;
  overview: string;
  steps: Record<
    string,
    Pick<PlanStep, "title" | "description" | "parentId"> & {
      // Missing on drafts saved before steps had outcomes.
      outcome?: string;
    }
  >;
};
function draftBase(roadmap: Roadmap): DraftBase {
  return {
    title: roadmap.title,
    overview: roadmap.overview,
    steps: Object.fromEntries(
      roadmap.steps
        .filter((s) => !s.retired)
        .map((s) => [
          s.id,
          {
            title: s.title,
            outcome: s.outcome,
            description: s.description,
            parentId: s.parentId,
          },
        ]),
    ),
  };
}
// A draft saved before steps had outcomes holds none for its steps or its base: none counts as empty.
const sameOutcome = (step: { outcome?: string }, was: { outcome?: string }) =>
  (step.outcome ?? "") === (was.outcome ?? "");
export function StructureEditor({
  roadmap,
  onDone,
}: {
  roadmap: Roadmap;
  onDone: () => void;
}) {
  const key = contextStorageKey("roadmap-structure", roadmap.id);
  const storedResult = localStore.read(key);
  const stored = storedResult.value;
  let draft: {
    title: string;
    overview: string;
    steps: PlanStep[];
    revision: number;
    // Active step ids when the draft started; missing on drafts saved before it was recorded.
    baseStepIds?: string[];
    // The text it started from; missing on drafts saved before it was recorded.
    base?: DraftBase;
    note?: string;
  } | null = null;
  try {
    draft = stored ? JSON.parse(stored) : null;
  } catch {
    /* Preserve corrupt draft; start from canonical. */
  }
  // Editor state never shares objects with the query cache.
  const active = () => roadmap.steps.filter((s) => !s.retired);
  const [title, setTitle] = useState(draft?.title ?? roadmap.title);
  const [overview, setOverview] = useState(draft?.overview ?? roadmap.overview);
  const [steps, setSteps] = useState<PlanStep[]>(
    () => draft?.steps ?? active().map((s) => ({ ...s })),
  );
  const [revision, setRevision] = useState(draft?.revision ?? roadmap.revision);
  const [baseStepIds, setBaseStepIds] = useState<string[] | null>(() =>
    draft ? (draft.baseStepIds ?? null) : active().map((s) => s.id),
  );
  const [base, setBase] = useState<DraftBase | null>(() =>
    draft ? (draft.base ?? null) : draftBase(roadmap),
  );
  const [recovered, setRecovered] = useState(draft !== null);
  const serverOnly = active().filter((s) => !steps.some((d) => d.id === s.id));
  const [keep, setKeep] = useState(() => new Set(serverOnly.map((s) => s.id)));
  const [note, setNote] = useState(draft?.note ?? "");
  const [storageWarning, setStorageWarning] = useState(!storedResult.ok);
  const action = useWrites();
  const client = useQueryClient();
  const stale = revision !== roadmap.revision;
  // Steps the roadmap has saved, retired ones too; any other step was added in this draft.
  const saved = new Set(roadmap.steps.map((s) => s.id));
  const textChanged = title !== roadmap.title || overview !== roadmap.overview;
  /** How deep a step sits under its parents, for its row's indent. */
  const depth = (step: PlanStep) => {
    let count = 0;
    const seen = new Set([step.id]);
    let parent = steps.find((p) => p.id === step.parentId);
    while (parent && !seen.has(parent.id)) {
      seen.add(parent.id);
      count += 1;
      parent = steps.find((p) => p.id === parent?.parentId);
    }
    return count;
  };
  function persist(
    nextTitle: string,
    nextOverview: string,
    nextSteps: PlanStep[],
    baseRevision = revision,
    baseIds = baseStepIds,
    nextNote = note,
    nextBase = base,
  ) {
    const persisted = localStore.write(
      key,
      JSON.stringify({
        title: nextTitle,
        overview: nextOverview,
        steps: nextSteps,
        revision: baseRevision,
        ...(baseIds ? { baseStepIds: baseIds } : {}),
        ...(nextBase ? { base: nextBase } : {}),
        ...(nextNote ? { note: nextNote } : {}),
      }),
    );
    if (!persisted) setStorageWarning(true);
  }
  function update(id: string, fields: Partial<PlanStep>) {
    const next = steps.map((s) => (s.id === id ? { ...s, ...fields } : s));
    setSteps(next);
    persist(title, overview, next);
  }
  const move = (i: number, delta: number) => {
    const next = steps.map((s) => ({ ...s }));
    [next[i], next[i + delta]] = [next[i + delta], next[i]];
    next.forEach((s, index) => (s.position = index));
    setSteps(next);
    persist(title, overview, next);
  };
  function discard() {
    localStore.remove(key);
    setTitle(roadmap.title);
    setOverview(roadmap.overview);
    setSteps(active().map((s) => ({ ...s })));
    setRevision(roadmap.revision);
    setBaseStepIds(active().map((s) => s.id));
    setBase(draftBase(roadmap));
    setNote("");
    setRecovered(false);
  }
  function rebase() {
    // Keep steps created elsewhere since the draft's base; steps the user removed stay retired.
    // Without a recorded base, the user chose which server-only steps to keep.
    const added = serverOnly
      .filter((s) =>
        baseStepIds ? !baseStepIds.includes(s.id) : keep.has(s.id),
      )
      .map((s) => ({ ...s }));
    // What the draft left as it found it takes its current value, so a change saved elsewhere
    // since, such as an agent's step.update, survives the save. The person's edits stay theirs.
    const current = new Map(active().map((s) => [s.id, s]));
    const untouched = (s: PlanStep) => {
      const was = base?.steps[s.id];
      return (
        !!was &&
        s.title === was.title &&
        sameOutcome(s, was) &&
        s.description === was.description &&
        s.parentId === was.parentId
      );
    };
    // A step retired elsewhere since stays retired, unless the draft changed it.
    const kept = steps.filter((s) => current.has(s.id) || !untouched(s));
    const merged = kept.map((s) => {
      const was = base?.steps[s.id];
      const now = current.get(s.id);
      if (!was || !now) return s;
      return {
        ...s,
        title: s.title === was.title ? now.title : s.title,
        outcome: sameOutcome(s, was) ? now.outcome : s.outcome,
        description:
          s.description === was.description ? now.description : s.description,
        parentId: s.parentId === was.parentId ? now.parentId : s.parentId,
      };
    });
    const nextTitle = base && title === base.title ? roadmap.title : title;
    const nextOverview =
      base && overview === base.overview ? roadmap.overview : overview;
    const ids = new Set([...merged, ...added].map((s) => s.id));
    const next = [...merged, ...added].map((s, index) => ({
      ...s,
      parentId: s.parentId && ids.has(s.parentId) ? s.parentId : null,
      position: index,
    }));
    const baseIds = active().map((s) => s.id);
    const nextBase = draftBase(roadmap);
    setTitle(nextTitle);
    setOverview(nextOverview);
    setSteps(next);
    setRevision(roadmap.revision);
    setBaseStepIds(baseIds);
    setBase(nextBase);
    setRecovered(false);
    persist(
      nextTitle,
      nextOverview,
      next,
      roadmap.revision,
      baseIds,
      note,
      nextBase,
    );
  }
  return (
    <form
      className="structure-editor"
      onSubmit={async (e) => {
        e.preventDefault();
        await action
          .mutateAsync(() =>
            commands.reviseRoadmap(roadmap.id, {
              revision,
              title,
              overview,
              steps: steps.map((s, index) => ({
                id: s.id,
                title: s.title,
                // Left out when a draft saved before steps had outcomes has none: the step keeps its own.
                outcome: s.outcome,
                description: s.description,
                parentId: s.parentId,
                position: index,
                workClass: (s.workClass ?? "") as WorkClassValue,
                repositoryIds: s.repositoryIds,
              })),
              note,
            }),
          )
          .then(() => {
            localStore.remove(key);
            onDone();
          })
          .catch((error) => {
            // The roadmap moved past this draft's base. Refetching it remounts the
            // editor from the stored draft, which then offers a rebase.
            if (error instanceof ApiError && error.status === 409)
              void refreshAfterWrite(client);
          });
      }}
    >
      <div className="structure-head">
        <h2>Edit roadmap structure</h2>
        <p className="muted">
          Saving creates an immutable version. Retired steps keep their history.
        </p>
      </div>
      {storageWarning && (
        <p className="warning">
          Browser draft storage unavailable; keep this tab open until saved.
        </p>
      )}
      {stale ? (
        <div className="warning" role="alert">
          <p>
            This draft is based on revision {revision}, but the roadmap is now
            at revision {roadmap.revision}, so saving it would be rejected.{" "}
            {base
              ? "Rebase moves your edits onto the current revision: a title, outcome, description or parent you didn't change takes its current one, and a step retired since stays retired unless you changed it. Discard drops your edits."
              : "Rebase keeps your draft's version of every step on the current revision; discard drops your edits."}
          </p>
          {!baseStepIds && serverOnly.length > 0 && (
            <fieldset>
              <legend>
                Steps saved elsewhere that this draft does not include
              </legend>
              {serverOnly.map((s) => (
                <label key={s.id}>
                  <input
                    type="checkbox"
                    checked={keep.has(s.id)}
                    onChange={(e) => {
                      const next = new Set(keep);
                      if (e.target.checked) next.add(s.id);
                      else next.delete(s.id);
                      setKeep(next);
                    }}
                  />
                  Keep “{s.title}”
                </label>
              ))}
            </fieldset>
          )}
          <div className="toolbar">
            <button type="button" onClick={rebase}>
              Rebase onto current
            </button>
            <button type="button" onClick={discard}>
              Discard draft
            </button>
          </div>
        </div>
      ) : (
        recovered && (
          <p className="warning">
            Recovered a local draft. Its base revision is {revision}.
          </p>
        )
      )}
      <details className="structure-text" open={textChanged || undefined}>
        <summary>Title and overview</summary>
        <label>
          Title
          <input
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              persist(e.target.value, overview, steps);
            }}
            required
          />
        </label>
        <label>
          Overview (Markdown)
          <textarea
            value={overview}
            onChange={(e) => {
              setOverview(e.target.value);
              persist(title, e.target.value, steps);
            }}
          />
        </label>
      </details>
      {/* One row a step: where it sits, its place in the order, and retiring it. A step's own text
          is changed with "Edit step" on its page; a step added here is named here. */}
      <ol className="structure-rows" aria-label="Steps">
        {steps.map((s, i) => {
          const n = i + 1;
          const added = !saved.has(s.id);
          return (
            <li
              key={s.id}
              className="structure-row"
              style={{ "--depth": depth(s) } as CSSProperties}
            >
              <span className="structure-number" aria-hidden="true">
                {n}
              </span>
              {added ? (
                <input
                  className="structure-title"
                  aria-label={"Step " + n + " title"}
                  value={s.title}
                  onChange={(e) => update(s.id, { title: e.target.value })}
                  required
                />
              ) : (
                <span className="structure-title" title={s.title}>
                  <span className="visually-hidden">Step {n}: </span>
                  {s.title}
                </span>
              )}
              <select
                aria-label={"Step " + n + " parent"}
                value={s.parentId ?? ""}
                onChange={(e) =>
                  update(s.id, { parentId: e.target.value || null })
                }
              >
                <option value="">Top level</option>
                {steps
                  .filter((p) => {
                    let ancestor: PlanStep | undefined = p;
                    const visited = new Set<string>();
                    while (ancestor && !visited.has(ancestor.id)) {
                      if (ancestor.id === s.id) return false;
                      visited.add(ancestor.id);
                      ancestor = steps.find((a) => a.id === ancestor?.parentId);
                    }
                    return true;
                  })
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
              </select>
              <span className="structure-actions">
                <button
                  type="button"
                  className="quiet"
                  aria-label={"Move step " + n + " up"}
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                >
                  <Icon name="up" />
                </button>
                <button
                  type="button"
                  className="quiet"
                  aria-label={"Move step " + n + " down"}
                  disabled={i === steps.length - 1}
                  onClick={() => move(i, 1)}
                >
                  <Icon name="down" />
                </button>
                <button
                  type="button"
                  className="quiet"
                  aria-label={"Retire step " + n}
                  onClick={() => {
                    const next = steps
                      .filter((p) => p.id !== s.id)
                      .map((p) =>
                        p.parentId === s.id
                          ? { ...p, parentId: s.parentId }
                          : p,
                      );
                    setSteps(next);
                    persist(title, overview, next);
                  }}
                >
                  Retire
                </button>
              </span>
            </li>
          );
        })}
      </ol>
      <button
        type="button"
        className="structure-add"
        onClick={(e) => {
          const next = [
            ...steps,
            {
              id: crypto.randomUUID(),
              title: "New step",
              outcome: "",
              description: "",
              parentId: null,
              position: steps.length,
              status: "open",
              revision: 0,
              retired: false,
              workClass: "",
              repositoryIds: [],
            },
          ];
          flushSync(() => setSteps(next));
          persist(title, overview, next);
          // The new step is named in its row, which opens ready to type over.
          const named =
            e.currentTarget.form?.querySelectorAll<HTMLInputElement>(
              "input.structure-title",
            );
          const field = named?.[named.length - 1];
          field?.focus();
          field?.select();
        }}
      >
        Add step
      </button>
      <div className="editor-actions">
        <label>
          Version note
          <input
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
              persist(
                title,
                overview,
                steps,
                revision,
                baseStepIds,
                e.target.value,
              );
            }}
          />
        </label>
        <ErrorMessage error={action.error} />
        <button className="primary" disabled={action.isPending || stale}>
          Save new version
        </button>
      </div>
    </form>
  );
}
