import { useEffect, useId, useRef, useState } from "react";
import { commands } from "./commands";
import { DependencyCount } from "./Dependencies";
import { applicableBlockers, BlockerReasonLink } from "./StepBlockers";
import { useData, useWrites } from "./hooks";
import { RepositoryPicker } from "./RepositoryControls";
import { canMove } from "./queueOrder";
import { Empty, ErrorMessage } from "./ui/Messages";
import { STEP_STATUSES, StatusSelect } from "./ui/Status";
import type {
  Answer,
  DispatchRepoLane,
  DispatchStepCard,
  DispatchUnassignedStepCard,
  Repository,
  RoadmapDispatch,
  StepStatus,
} from "./apiTypes";

const DISPATCH_REFRESH = 30_000;

export const WORK_CLASS_OPTIONS = [
  { value: "", label: "Unclassified" },
  { value: "stabilization", label: "Stabilization" },
  { value: "critical_path", label: "Critical path" },
  { value: "standard", label: "Standard" },
  { value: "refactor", label: "Refactor" },
  { value: "gate", label: "Readiness gate" },
] as const;

export type WorkClassValue = (typeof WORK_CLASS_OPTIONS)[number]["value"];

export function workClassLabel(value: string): string {
  return (
    WORK_CLASS_OPTIONS.find((opt) => opt.value === value)?.label ??
    (value || "Unclassified")
  );
}

type SplitChildDraft = {
  key: string;
  title: string;
  outcome: string;
  repositoryId: string;
  workClass: WorkClassValue;
};

/**
 * Native modal `<dialog>` for splitting a multi-repo leaf step into single-repo child steps
 * while keeping the parent's phase/milestone position.
 */
export function StepSplitDialog({
  step,
  repositories,
  onClose,
}: {
  step: {
    id: string;
    title: string;
    revision: number;
    workClass: string;
    repositoryIds: string[];
  };
  repositories: Repository[];
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const action = useWrites();
  const repoNames = new Map(repositories.map((r) => [r.id, r.name]));
  const initialWorkClass = (
    WORK_CLASS_OPTIONS.some((o) => o.value === step.workClass)
      ? step.workClass
      : ""
  ) as WorkClassValue;
  const [children, setChildren] = useState<SplitChildDraft[]>(() => {
    const seedRepos =
      step.repositoryIds.length >= 2
        ? step.repositoryIds
        : [step.repositoryIds[0] ?? "", ""];
    return seedRepos.map((rid, idx) => {
      const rname = rid ? repoNames.get(rid) : undefined;
      return {
        key: `child-${idx}`,
        title: rname ? `${step.title} (${rname})` : `${step.title} — Part ${idx + 1}`,
        outcome: "",
        repositoryId: rid,
        workClass: initialWorkClass,
      };
    });
  });
  const [clearParentRepos, setClearParentRepos] = useState(true);
  const [rehomeIndex, setRehomeIndex] = useState<string>("");

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (typeof el.showModal === "function") {
      if (!el.open) el.showModal();
    } else {
      el.setAttribute("open", "");
    }
    const handleClose = () => {
      el.returnValue = "";
      onClose();
    };
    el.addEventListener("close", handleClose);
    return () => {
      el.removeEventListener("close", handleClose);
      if (el.open && typeof el.close === "function") el.close();
    };
  }, [onClose]);

  const valid =
    children.length >= 2 && children.every((child) => child.title.trim() !== "");

  return (
    <dialog
      ref={dialogRef}
      className="exec-dialog"
      aria-labelledby={titleId}
    >
      <div className="exec-dialog-head">
        <h1 id={titleId}>Split step by repository</h1>
        <button
          type="button"
          className="quiet"
          aria-label="Close split dialog"
          onClick={() => {
            if (dialogRef.current?.open && typeof dialogRef.current.close === "function") {
              dialogRef.current.close();
            } else {
              onClose();
            }
          }}
        >
          Close
        </button>
      </div>
      <p className="muted">
        Parent step: <strong>{step.title}</strong>. Child steps stay under this
        parent in the Phase Outline and appear in their repository lanes.
      </p>
      <form
        className="roadmap-record-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!valid || action.isPending) return;
          const rehome =
            rehomeIndex === "" ? null : Number.parseInt(rehomeIndex, 10);
          await action
            .mutateAsync(() =>
              commands.splitStep(step.id, {
                revision: step.revision,
                clearParentRepositories: clearParentRepos,
                rehomeToChildIndex: Number.isNaN(rehome as number)
                  ? null
                  : rehome,
                children: children.map((child) => ({
                  title: child.title.trim(),
                  outcome: child.outcome,
                  description: "",
                  workClass: child.workClass,
                  repositoryIds: child.repositoryId ? [child.repositoryId] : [],
                  status: "open",
                })),
              }),
            )
            .then(() => {
              if (dialogRef.current?.open && typeof dialogRef.current.close === "function") {
                dialogRef.current.close("saved");
              } else {
                onClose();
              }
            })
            .catch(() => undefined);
        }}
      >
        {children.map((child, idx) => (
          <fieldset className="exec-split-child" key={child.key}>
            <legend>Child step {idx + 1}</legend>
            <label>
              Title
              <input
                autoFocus={idx === 0}
                required
                maxLength={1000}
                value={child.title}
                onChange={(e) =>
                  setChildren((prev) =>
                    prev.map((c, i) =>
                      i === idx ? { ...c, title: e.target.value } : c,
                    ),
                  )
                }
              />
            </label>
            <div className="exec-inline-fields">
              <label>
                Repository
                <select
                  aria-label={`Child ${idx + 1} repository`}
                  value={child.repositoryId}
                  onChange={(e) =>
                    setChildren((prev) =>
                      prev.map((c, i) =>
                        i === idx ? { ...c, repositoryId: e.target.value } : c,
                      ),
                    )
                  }
                >
                  <option value="">No repository</option>
                  {repositories.map((repo) => (
                    <option key={repo.id} value={repo.id}>
                      {repo.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Work class
                <select
                  aria-label={`Child ${idx + 1} work class`}
                  value={child.workClass}
                  onChange={(e) =>
                    setChildren((prev) =>
                      prev.map((c, i) =>
                        i === idx
                          ? { ...c, workClass: e.target.value as WorkClassValue }
                          : c,
                      ),
                    )
                  }
                >
                  {WORK_CLASS_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label>
              Outcome (optional)
              <input
                value={child.outcome}
                maxLength={2000}
                placeholder="What this repo-scoped child produces"
                onChange={(e) =>
                  setChildren((prev) =>
                    prev.map((c, i) =>
                      i === idx ? { ...c, outcome: e.target.value } : c,
                    ),
                  )
                }
              />
            </label>
            {children.length > 2 && (
              <button
                type="button"
                className="quiet"
                onClick={() =>
                  setChildren((prev) => prev.filter((_, i) => i !== idx))
                }
              >
                Remove child
              </button>
            )}
          </fieldset>
        ))}
        <div className="toolbar">
          <button
            type="button"
            onClick={() =>
              setChildren((prev) => [
                ...prev,
                {
                  key: `child-${Date.now()}-${prev.length}`,
                  title: `${step.title} — Part ${prev.length + 1}`,
                  outcome: "",
                  repositoryId: "",
                  workClass: initialWorkClass,
                },
              ])
            }
          >
            Add child step
          </button>
        </div>
        <div className="exec-split-options">
          <label>
            <input
              type="checkbox"
              checked={clearParentRepos}
              onChange={(e) => setClearParentRepos(e.target.checked)}
            />{" "}
            Clear parent step repository links
          </label>
          <label>
            Move linked work items &amp; active participations to
            <select
              value={rehomeIndex}
              onChange={(e) => setRehomeIndex(e.target.value)}
            >
              <option value="">Keep on parent step</option>
              {children.map((child, idx) => (
                <option key={child.key} value={String(idx)}>
                  Child {idx + 1}: {child.title || "Untitled"}
                </option>
              ))}
            </select>
          </label>
        </div>
        <ErrorMessage error={action.error} />
        <div className="toolbar">
          <button
            type="submit"
            className="primary"
            disabled={!valid || action.isPending}
          >
            Create {children.length} child steps
          </button>
          <button
            type="button"
            className="quiet"
            onClick={() => {
              if (dialogRef.current?.open && typeof dialogRef.current.close === "function") {
                dialogRef.current.close();
              } else {
                onClose();
              }
            }}
          >
            Cancel
          </button>
        </div>
      </form>
    </dialog>
  );
}

/**
 * Repository Execution / Dispatch view inside a roadmap (`#roadmaps/{id}/execution`).
 * Keeps phases as the planning hierarchy while organizing daily execution by repository lane,
 * live WIP cap, and work-class sequencing.
 */
export function RoadmapExecution({
  roadmapId,
  archived,
  openByStep = {},
}: {
  roadmapId: string;
  archived: boolean;
  openByStep?: Record<string, number>;
}) {
  const [repoFilter, setRepoFilter] = useState("");
  const [includeDone, setIncludeDone] = useState(false);
  const [includeParked, setIncludeParked] = useState(false);
  const [splittingStep, setSplittingStep] = useState<DispatchStepCard | null>(
    null,
  );

  const params = new URLSearchParams();
  if (repoFilter) params.set("repositoryId", repoFilter);
  if (includeDone) params.set("includeDone", "true");
  if (includeParked) params.set("includeParked", "true");
  const queryStr = params.toString();

  const dispatchQuery = useData<RoadmapDispatch>(
    `/roadmaps/${roadmapId}/dispatch${queryStr ? "?" + queryStr : ""}`,
    DISPATCH_REFRESH,
  );
  const reposQuery = useData<Answer<"/api/v1/repositories">>(
    "/repositories?archived=false&limit=200",
  );
  const action = useWrites();

  const data = dispatchQuery.data;
  const repositories = reposQuery.data?.items ?? [];
  const repoMap = new Map(repositories.map((r) => [r.id, r]));

  if (!data) {
    return (
      <div className="pane roadmap-view">
        <ErrorMessage error={dispatchQuery.error || reposQuery.error} />
        {dispatchQuery.isPending && <p>Loading execution dispatch…</p>}
      </div>
    );
  }

  const { summary, repoLanes, multiRepoLeaves, unassignedLeaves, gates } = data;
  const openDependencyCount = Object.values(openByStep).reduce((total, count) => total + count, 0);

  return (
    <div className="pane roadmap-view exec-view">
      <ErrorMessage error={dispatchQuery.error || action.error} />

      <dl className="exec-summary" aria-label="Execution summary">
        <div>
          <dt>Leaves</dt>
          <dd>
            {summary.doneLeaves}/{summary.totalLeaves}
          </dd>
        </div>
        <div>
          <dt>Doing</dt>
          <dd>{summary.doingLeaves}</dd>
        </div>
        <div className={openDependencyCount > 0 ? "is-warning" : undefined}>
          <dt>Open dependencies</dt>
          <dd>{openDependencyCount}</dd>
        </div>
        <div>
          <dt>Blocked</dt>
          <dd>{summary.blockedLeaves}</dd>
        </div>
        {summary.parkedLeaves > 0 && (
          <div>
            <dt>Parked</dt>
            <dd>{summary.parkedLeaves}</dd>
          </div>
        )}
        <div className={summary.overCapRepos > 0 ? "is-warning" : undefined}>
          <dt>Over-cap repos</dt>
          <dd>{summary.overCapRepos}</dd>
        </div>
        <div
          className={summary.multiRepoLeafCount > 0 ? "is-warning" : undefined}
        >
          <dt>Multi-repo leaves</dt>
          <dd>{summary.multiRepoLeafCount}</dd>
        </div>
        <div>
          <dt>Unassigned</dt>
          <dd>{summary.unassignedLeafCount}</dd>
        </div>
      </dl>

      <div className="toolbar exec-toolbar">
        <label>
          Repository
          <select
            aria-label="Filter execution by repository"
            value={repoFilter}
            onChange={(e) => setRepoFilter(e.target.value)}
          >
            <option value="">All repositories</option>
            {repositories.map((repo) => (
              <option key={repo.id} value={repo.id}>
                {repo.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <input
            type="checkbox"
            checked={includeDone}
            onChange={(e) => setIncludeDone(e.target.checked)}
          />{" "}
          Show done steps
        </label>
        <label>
          <input
            type="checkbox"
            checked={includeParked}
            onChange={(e) => setIncludeParked(e.target.checked)}
          />{" "}
          Show parked steps
        </label>
      </div>

      <section aria-label="Repository execution lanes">
        <div className="section-heading">
          <h3>
            Repository lanes <span className="count">{repoLanes.length}</span>
          </h3>
        </div>
        {repoLanes.length === 0 ? (
          <Empty>
            No leaf steps are linked to repositories yet. Assign repositories
            under Unassigned leaves below or on any step in the Outline.
          </Empty>
        ) : (
          <div className="exec-lanes">
            {repoLanes.map((lane) => (
              <RepoLaneCard
                key={lane.repositoryId}
                roadmapId={roadmapId}
                lane={lane}
                archived={archived}
                includeDone={includeDone}
                includeParked={includeParked}
                openByStep={openByStep}
                onSplit={setSplittingStep}
              />
            ))}
          </div>
        )}
      </section>

      {multiRepoLeaves.length > 0 && (
        <section className="exec-card" aria-label="Multi-repo leaves">
          <h3>
            Multi-repo leaves to split{" "}
            <span className="count">{multiRepoLeaves.length}</span>
          </h3>
          <p className="muted">
            Implementation leaves linked to multiple repositories cause
            cross-repo contention. Split them into single-repo child steps, or
            mark cross-repo verification milestones as Readiness gates.
          </p>
          <ul className="exec-step-list">
            {multiRepoLeaves.map((st) => (
              <li className="exec-step-item" key={st.id}>
                <div className="exec-step-main">
                  <span className={"status-dot " + st.status} aria-hidden="true" />
                  <div className="exec-step-text">
                    <a
                      className="item-title"
                      href={`#roadmaps/${roadmapId}/${st.id}`}
                    >
                      {st.title}
                    </a>
                    <DependencyCount count={openByStep[st.id] ?? 0} />
                    {st.phasePath.length > 0 && (
                      <small className="muted">
                        {st.phasePath.map((p) => p.title).join(" › ")}
                      </small>
                    )}
                    <div className="exec-pills">
                      {st.repositoryIds.map((rid) => (
                        <a
                          key={rid}
                          className="exec-pill"
                          href={"#repositories/" + rid}
                        >
                          {repoMap.get(rid)?.name ?? rid}
                        </a>
                      ))}
                    </div>
                  </div>
                </div>
                {!archived && (
                  <div className="toolbar">
                    <button
                      type="button"
                      className="primary"
                      onClick={() => setSplittingStep(st)}
                    >
                      Split by repo
                    </button>
                    <button
                      type="button"
                      className="quiet"
                      disabled={action.isPending}
                      onClick={() =>
                        action.mutate(() =>
                          commands.updateStep(st.id, {
                            revision: st.revision,
                            workClass: "gate",
                          }),
                        )
                      }
                    >
                      Mark as gate
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {unassignedLeaves.length > 0 && (
        <section className="exec-card" aria-label="Unassigned leaves">
          <h3>
            Unassigned leaves{" "}
            <span className="count">{unassignedLeaves.length}</span>
          </h3>
          <p className="muted">
            Link each leaf step to its repository so it enters a repository lane
            and respects WIP caps.
          </p>
          <ul className="exec-step-list">
            {unassignedLeaves.map((st) => (
              <UnassignedLeafRow
                key={st.id}
                roadmapId={roadmapId}
                step={st}
                repoMap={repoMap}
                archived={archived}
                openDependencies={openByStep[st.id] ?? 0}
              />
            ))}
          </ul>
        </section>
      )}

      {(gates.gateSteps.length > 0 || gates.phases.length > 0) && (
        <section className="exec-card" aria-label="Readiness gates and phases">
          <h3>Readiness gates &amp; phase progress</h3>
          {gates.gateSteps.length > 0 && (
            <div className="exec-gates-list">
              <h4>Readiness gates</h4>
              <ul className="exec-step-list">
                {gates.gateSteps.map((g) => (
                  <li className="exec-step-item" key={g.id}>
                    <div className="exec-step-main">
                      <span
                        className={"status-dot " + g.status}
                        aria-hidden="true"
                      />
                      <div className="exec-step-text">
                        <a
                          className="item-title"
                          href={`#roadmaps/${roadmapId}/${g.id}`}
                        >
                          {g.title}
                        </a>
                        <DependencyCount count={openByStep[g.id] ?? 0} />
                        {g.phasePath.length > 0 && (
                          <small className="muted">
                            {g.phasePath.map((p) => p.title).join(" › ")}
                          </small>
                        )}
                      </div>
                    </div>
                    <span className="exec-pill">Gate · {g.status}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {gates.phases.length > 0 && (
            <div className="exec-phases-strip">
              {gates.phases.map((phase) => (
                <a
                  key={phase.id}
                  className="exec-phase-pill"
                  href={`#roadmaps/${roadmapId}/${phase.id}`}
                >
                  <span
                    className={"status-dot " + phase.status}
                    aria-hidden="true"
                  />
                  <strong>{phase.title}</strong>
                  <DependencyCount count={openByStep[phase.id] ?? 0} />
                  <small>
                    {phase.doneLeaves}/{phase.totalLeaves} done
                    {phase.doingLeaves > 0 ? ` · ${phase.doingLeaves} doing` : ""}
                    {phase.blockedLeaves > 0
                      ? ` · ${phase.blockedLeaves} blocked`
                      : ""}
                    {phase.parkedLeaves > 0
                      ? ` · ${phase.parkedLeaves} parked`
                      : ""}
                  </small>
                </a>
              ))}
            </div>
          )}
        </section>
      )}

      {splittingStep && (
        <StepSplitDialog
          step={splittingStep}
          repositories={repositories}
          onClose={() => setSplittingStep(null)}
        />
      )}
    </div>
  );
}

function RepoLaneCard({
  roadmapId,
  lane,
  archived,
  includeDone,
  includeParked,
  openByStep,
  onSplit,
}: {
  roadmapId: string;
  lane: DispatchRepoLane;
  archived: boolean;
  includeDone: boolean;
  includeParked: boolean;
  openByStep: Readonly<Record<string, number>>;
  onSplit: (step: DispatchStepCard) => void;
}) {
  const action = useWrites();
  const [confirmStartId, setConfirmStartId] = useState<string | null>(null);
  const atOrOverCap =
    lane.effectiveWipCap !== null &&
    lane.activeWriters >= lane.effectiveWipCap;

  // The lane runs by work class first, so a step moves only past one of its own class.
  const reorderQueue = (index: number, delta: -1 | 1) => {
    if (!canMove(lane.queued, index, delta)) return;
    const ids = lane.queued.map((s) => s.id);
    const swap = index + delta;
    [ids[index], ids[swap]] = [ids[swap], ids[index]];
    action.mutate(() =>
      commands.reorderRepositoryQueue(lane.repositoryId, { stepIds: ids }),
    );
  };

  const renderStepRow = (
    step: DispatchStepCard,
    options: {
      queueIndex?: number;
    } = {},
  ) => (
    <li className="exec-step-item" key={step.id}>
      <div className="exec-step-main">
        <span
          className={
            "status-dot " +
            (step.status === "open" && applicableBlockers(step.blockerSummary)
              ? "blocked"
              : step.status)
          }
          aria-hidden="true"
        />
        <div className="exec-step-text">
          <a
            className="item-title"
            href={`#roadmaps/${roadmapId}/${step.id}`}
            title={step.title}
          >
            {step.title}
          </a>
          <DependencyCount count={openByStep[step.id] ?? 0} />
          <BlockerReasonLink
            summary={step.blockerSummary}
            roadmapId={roadmapId}
            stepId={step.id}
          />
          {step.phasePath.length > 0 && (
            <small className="muted">
              {step.phasePath.map((p) => p.title).join(" › ")}
            </small>
          )}
          <div className="exec-pills">
            {step.workClass && (
              <span className={`exec-pill wc-${step.workClass}`}>
                {workClassLabel(step.workClass)}
              </span>
            )}
            {step.multiRepo && (
              <span className="exec-pill is-warning">
                Multi-repo ({step.repositoryIds.length})
              </span>
            )}
            {step.activeAgents.map((a) => (
              <span
                key={a.agentId}
                className={"exec-pill" + (a.stale ? " is-stale" : "")}
              >
                {a.label}
              </span>
            ))}
          </div>
        </div>
      </div>

      {!archived && (
        <div className="exec-step-actions">
          {options.queueIndex !== undefined ? (
            <>
              <button
                type="button"
                className="quiet"
                aria-label={`Move ${step.title} up in ${lane.repositoryName} queue`}
                disabled={
                  !canMove(lane.queued, options.queueIndex, -1) ||
                  action.isPending
                }
                onClick={() => reorderQueue(options.queueIndex!, -1)}
              >
                ↑
              </button>
              <button
                type="button"
                className="quiet"
                aria-label={`Move ${step.title} down in ${lane.repositoryName} queue`}
                disabled={
                  !canMove(lane.queued, options.queueIndex, 1) ||
                  action.isPending
                }
                onClick={() => reorderQueue(options.queueIndex!, 1)}
              >
                ↓
              </button>
              {confirmStartId === step.id ? (
                <div className="exec-start-confirm" role="alert">
                  <small>
                    {`${lane.repositoryName} is at or over its WIP cap (${lane.effectiveWipCap} live writers).`}{" "}
                    Start anyway?
                  </small>
                  <button
                    type="button"
                    className="primary"
                    disabled={action.isPending}
                    onClick={() =>
                      action.mutate(
                        () =>
                          commands.setStepProgress(step.id, {
                            revision: step.revision,
                            status: "doing",
                          }),
                        { onSuccess: () => setConfirmStartId(null) },
                      )
                    }
                  >
                    Confirm start
                  </button>
                  <button
                    type="button"
                    className="quiet"
                    onClick={() => setConfirmStartId(null)}
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={action.isPending}
                  onClick={() => {
                    if (atOrOverCap) {
                      setConfirmStartId(step.id);
                    } else {
                      action.mutate(() =>
                        commands.setStepProgress(step.id, {
                          revision: step.revision,
                          status: "doing",
                        }),
                      );
                    }
                  }}
                >
                  Start
                </button>
              )}
            </>
          ) : (
            <StatusSelect
              disabled={action.isPending}
              label={"Progress for " + step.title}
              value={step.status as StepStatus}
              options={STEP_STATUSES}
              onChange={(status) =>
                action.mutate(() =>
                  commands.setStepProgress(step.id, {
                    revision: step.revision,
                    status,
                  }),
                )
              }
            />
          )}
          {step.multiRepo && (
            <button
              type="button"
              className="quiet"
              onClick={() => onSplit(step)}
            >
              Split by repo
            </button>
          )}
        </div>
      )}
    </li>
  );

  return (
    <article
      className={"exec-lane" + (lane.overWipCap ? " is-over-cap" : "")}
      aria-label={`Repository lane ${lane.repositoryName}`}
    >
      <header className="exec-lane-head">
        <div>
          <h4>
            <a href={"#repositories/" + lane.repositoryId}>
              {lane.repositoryName}
            </a>
          </h4>
          <div className="exec-pills">
            {lane.tier !== null && (
              <span className="exec-pill">Tier {lane.tier}</span>
            )}
            <span
              className={"exec-pill" + (lane.overWipCap ? " is-warning" : "")}
            >
              {lane.effectiveWipCap !== null
                ? `WIP ${lane.activeWriters}/${lane.effectiveWipCap} writers · ${lane.doingCount} doing`
                : `${lane.activeWriters} writers · ${lane.doingCount} doing`}
            </span>
            {lane.parkedCount > 0 && (
              <span className="exec-pill">{lane.parkedCount} parked</span>
            )}
          </div>
        </div>
        {lane.discussionId && (
          <a
            className="quiet exec-thread-link"
            href={`#discussions/${lane.discussionId}`}
          >
            Repository thread
          </a>
        )}
      </header>

      {lane.participations.length > 0 && (
        <div className="exec-lane-agents">
          <small className="muted">Active agents:</small>
          {lane.participations.map((p) => (
            <a
              key={p.participationId}
              className={"exec-pill" + (p.stale ? " is-stale" : "")}
              href={"#agents/" + p.agentId}
              title={p.description || p.branch}
            >
              {p.agentLabel}
              {p.branch ? ` (${p.branch})` : ""}
            </a>
          ))}
        </div>
      )}

      <ErrorMessage error={action.error} />

      <div className="exec-lane-section">
        <h5>
          Doing <span className="count">{lane.doing.length}</span>
        </h5>
        {lane.doing.length > 0 ? (
          <ul className="exec-step-list">
            {lane.doing.map((step) => renderStepRow(step))}
          </ul>
        ) : (
          <p className="muted exec-empty">No steps currently doing.</p>
        )}
      </div>

      <div className="exec-lane-section">
        <h5>
          Queued <span className="count">{lane.queued.length}</span>
        </h5>
        {lane.queued.length > 0 ? (
          <ul className="exec-step-list">
            {lane.queued.map((step, idx) =>
              renderStepRow(step, { queueIndex: idx }),
            )}
          </ul>
        ) : (
          <p className="muted exec-empty">Queue is clear.</p>
        )}
      </div>

      {lane.blocked.length > 0 && (
        <div className="exec-lane-section">
          <h5>
            Blocked <span className="count">{lane.blocked.length}</span>
          </h5>
          <ul className="exec-step-list">
            {lane.blocked.map((step) => renderStepRow(step))}
          </ul>
        </div>
      )}

      {includeParked && lane.parked.length > 0 && (
        <div className="exec-lane-section">
          <h5>
            Parked <span className="count">{lane.parked.length}</span>
          </h5>
          <ul className="exec-step-list">
            {lane.parked.map((step) => renderStepRow(step))}
          </ul>
        </div>
      )}

      {includeDone && lane.done.length > 0 && (
        <div className="exec-lane-section">
          <h5>
            Done <span className="count">{lane.done.length}</span>
          </h5>
          <ul className="exec-step-list">
            {lane.done.map((step) => renderStepRow(step))}
          </ul>
        </div>
      )}
    </article>
  );
}

function UnassignedLeafRow({
  roadmapId,
  step,
  repoMap,
  archived,
  openDependencies,
}: {
  roadmapId: string;
  step: DispatchUnassignedStepCard;
  repoMap: Map<string, Repository>;
  archived: boolean;
  openDependencies: number;
}) {
  const action = useWrites();
  const [selectedRepos, setSelectedRepos] = useState<string[]>([]);

  return (
    <li className="exec-step-item">
      <div className="exec-step-main">
        <span className={"status-dot " + step.status} aria-hidden="true" />
        <div className="exec-step-text">
          <a className="item-title" href={`#roadmaps/${roadmapId}/${step.id}`}>
            {step.title}
          </a>
          <DependencyCount count={openDependencies} />
          {step.phasePath.length > 0 && (
            <small className="muted">
              {step.phasePath.map((p) => p.title).join(" › ")}
            </small>
          )}
          {step.suggestedRepoIds.length > 0 && (
            <small className="muted">
              Suggested:{" "}
              {step.suggestedRepoIds
                .map((rid) => repoMap.get(rid)?.name ?? rid)
                .join(", ")}
            </small>
          )}
        </div>
      </div>
      {!archived && (
        <div className="exec-unassigned-controls">
          {step.suggestedRepoIds.length > 0 && (
            <button
              type="button"
              className="primary"
              disabled={action.isPending}
              onClick={() =>
                action.mutate(() =>
                  commands.updateStep(step.id, {
                    revision: step.revision,
                    repositoryIds: step.suggestedRepoIds,
                  }),
                )
              }
            >
              Apply suggestion
            </button>
          )}
          <RepositoryPicker
            label={`Assign repositories to ${step.title}`}
            value={selectedRepos}
            onChange={setSelectedRepos}
            folded
          />
          <button
            type="button"
            disabled={selectedRepos.length === 0 || action.isPending}
            onClick={() =>
              action.mutate(
                () =>
                  commands.updateStep(step.id, {
                    revision: step.revision,
                    repositoryIds: selectedRepos,
                  }),
                { onSuccess: () => setSelectedRepos([]) },
              )
            }
          >
            Assign
          </button>
          <ErrorMessage error={action.error} />
        </div>
      )}
    </li>
  );
}
