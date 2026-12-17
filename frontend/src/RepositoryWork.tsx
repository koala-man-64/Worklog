import { useState } from "react";
import { commands } from "./commands";
import { DependenciesPanel } from "./Dependencies";
import { useData, useWrites } from "./hooks";
import { LinkPicker } from "./LinkPicker";
import { canMove, classRuns } from "./queueOrder";
import { workClassLabel } from "./RoadmapExecution";
import { BlockerReasonLink } from "./StepBlockers";
import { Empty, ErrorMessage } from "./ui/Messages";
import { Pager } from "./ui/Pager";
import { statusLabel } from "./ui/Status";
import type {
  Answer,
  Item,
  Repository,
  RepositoryDetail,
  RepositoryQueue,
} from "./apiTypes";

type QueueStep = RepositoryQueue["queued"][number];

/** How many queued steps of one work class show before "Show all". */
const CLASS_PREVIEW = 10;

// A link lives on the work item, so linking from here replaces the item's own set under
// the revision it was read at: a change made elsewhere meanwhile is refused, not lost.
export const linkedWorkPath = (id: string, offset: number) =>
  `/work-items?repositoryId=${encodeURIComponent(id)}&limit=50&offset=${offset}`;

/**
 * The work in a repository: the roadmaps with open steps in it, its queue, what it waits on, and
 * the work items linked to it. A merged record keeps only what it depended on: the record that
 * answers for it took the rest.
 */
export function RepositoryWork({
  repo,
  queue,
  queueError,
}: {
  repo: RepositoryDetail;
  queue: RepositoryQueue | undefined;
  queueError: unknown;
}) {
  return (
    <>
      {!repo.mergedInto && (
        <>
          <ErrorMessage error={queueError} />
          <RoadmapsHere repo={repo} queue={queue} />
          <RepositoryQueueSection repo={repo} queue={queue} />
        </>
      )}
      <DependenciesPanel
        target={{ type: "repository", id: repo.id }}
        disabled={repo.archived || !!repo.mergedInto}
      />
      {/* A merge moved its links to the record that answers for it. */}
      {!repo.mergedInto && <LinkedWork repo={repo} />}
    </>
  );
}

/** The roadmaps with open steps in this repository, most steps first. */
function RoadmapsHere({
  repo,
  queue,
}: {
  repo: RepositoryDetail;
  queue: RepositoryQueue | undefined;
}) {
  const roadmaps = new Map<string, { title: string; steps: number }>();
  for (const step of [
    ...(queue?.doing ?? []),
    ...(queue?.queued ?? []),
    ...(queue?.blocked ?? []),
  ]) {
    const seen = roadmaps.get(step.roadmapId);
    if (seen) seen.steps += 1;
    else roadmaps.set(step.roadmapId, { title: step.roadmapTitle, steps: 1 });
  }
  if (!roadmaps.size) return null;
  return (
    <section aria-labelledby={`repository-roadmaps-${repo.id}`}>
      <h2 id={`repository-roadmaps-${repo.id}`}>
        Roadmaps <span className="count">{roadmaps.size}</span>
      </h2>
      <ul className="repository-roadmaps">
        {[...roadmaps]
          .sort(([, a], [, b]) => b.steps - a.steps)
          .map(([id, roadmap]) => (
            <li key={id}>
              <a href={"#roadmaps/" + id}>{roadmap.title}</a>{" "}
              <span className="muted">
                {roadmap.steps} open {roadmap.steps === 1 ? "step" : "steps"}
              </span>
            </li>
          ))}
      </ul>
    </section>
  );
}

function StepLine({
  step,
  dot,
  note,
  blocker,
}: {
  step: QueueStep;
  dot: "doing" | "open" | "blocked";
  /** What follows the roadmap's title: the step's work class, where no heading says it. */
  note?: string;
  blocker?: boolean;
}) {
  return (
    <div className="exec-step-main">
      <span className={"status-dot " + dot} aria-hidden="true" />
      <div className="exec-step-text">
        <a href={`#roadmaps/${step.roadmapId}/${step.id}`}>{step.title}</a>
        {blocker && (
          <BlockerReasonLink
            summary={step.blockerSummary}
            roadmapId={step.roadmapId}
            stepId={step.id}
          />
        )}
        <small className="muted">
          {step.roadmapTitle}
          {note ? ` · ${note}` : ""}
        </small>
      </div>
    </div>
  );
}

function RepositoryQueueSection({
  repo,
  queue,
}: {
  repo: RepositoryDetail;
  queue: RepositoryQueue | undefined;
}) {
  const action = useWrites();
  // The work classes whose whole list is showing.
  const [shown, setShown] = useState<Set<string>>(new Set());
  if (!queue || !Array.isArray(queue.doing)) return null;

  const send = (ids: string[]) =>
    action.mutate(() =>
      commands.reorderRepositoryQueue(repo.id, { stepIds: ids }),
    );
  const reorder = (index: number, delta: -1 | 1) => {
    if (!canMove(queue.queued, index, delta)) return;
    const ids = queue.queued.map((s) => s.id);
    const swap = index + delta;
    [ids[index], ids[swap]] = [ids[swap], ids[index]];
    send(ids);
  };
  // To the head of its own work class, in one write: the server runs classes in a fixed order.
  const toTop = (index: number, first: number) => {
    const ids = queue.queued.map((s) => s.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(first, 0, moved);
    send(ids);
  };
  const runs = classRuns(queue.queued);

  return (
    <section aria-label="Queue">
      <h2>Queue</h2>
      {queue.parkedCount > 0 && (
        <p className="muted">
          {queue.parkedCount} parked{" "}
          {queue.parkedCount === 1 ? "step" : "steps"} not listed.
        </p>
      )}
      <ErrorMessage error={action.error} />
      {queue.doing.length === 0 &&
      queue.queued.length === 0 &&
      queue.blocked.length === 0 ? (
        <Empty>No active roadmap steps are linked to this repository.</Empty>
      ) : (
        <>
          {queue.doing.length > 0 && (
            <>
              <h3>
                Doing <span className="count">{queue.doing.length}</span>
              </h3>
              <ul className="exec-step-list">
                {queue.doing.map((s) => (
                  <li className="exec-step-item" key={s.id}>
                    <StepLine
                      step={s}
                      dot="doing"
                      blocker
                      note={s.workClass ? workClassLabel(s.workClass) : ""}
                    />
                  </li>
                ))}
              </ul>
            </>
          )}
          {queue.blocked.length > 0 && (
            <>
              <h3>
                Blocked <span className="count">{queue.blocked.length}</span>
              </h3>
              <ul className="exec-step-list">
                {queue.blocked.map((s) => (
                  <li className="exec-step-item" key={s.id}>
                    <StepLine step={s} dot="blocked" blocker />
                  </li>
                ))}
              </ul>
            </>
          )}
          {queue.queued.length > 0 && (
            <>
              <h3>
                Queued <span className="count">{queue.queued.length}</span>
              </h3>
              {/* The queue runs by work class, then by the order set here: each class is its
                  own list, and a step moves only within it. */}
              {runs.length > 1 && (
                <p className="muted exec-queue-note">
                  Steps run by work class first. The arrows order the steps
                  within a class.
                </p>
              )}
              {runs.map((run) => {
                const key = run.workClass ?? "";
                const all = shown.has(key) || run.steps.length <= CLASS_PREVIEW;
                const first = run.steps[0].index;
                return (
                  <div className="exec-queue-class" key={run.steps[0].step.id}>
                    {runs.length > 1 && (
                      <h4>
                        {workClassLabel(run.workClass)}{" "}
                        <span className="count">{run.steps.length}</span>
                      </h4>
                    )}
                    <ul className="exec-step-list">
                      {(all
                        ? run.steps
                        : run.steps.slice(0, CLASS_PREVIEW)
                      ).map(({ step: s, index: idx }) => (
                        <li className="exec-step-item" key={s.id}>
                          <StepLine
                            step={s}
                            dot="open"
                            note={
                              runs.length === 1 && s.workClass
                                ? workClassLabel(s.workClass)
                                : ""
                            }
                          />
                          {!repo.archived && (
                            <div className="toolbar">
                              <button
                                type="button"
                                className="quiet"
                                aria-label={`Move ${s.title} to the top`}
                                title="Move to the top of its class"
                                disabled={idx === first || action.isPending}
                                onClick={() => toTop(idx, first)}
                              >
                                Top
                              </button>
                              <button
                                type="button"
                                className="quiet"
                                aria-label={`Move ${s.title} up`}
                                disabled={
                                  !canMove(queue.queued, idx, -1) ||
                                  action.isPending
                                }
                                onClick={() => reorder(idx, -1)}
                              >
                                ↑
                              </button>
                              <button
                                type="button"
                                className="quiet"
                                aria-label={`Move ${s.title} down`}
                                disabled={
                                  !canMove(queue.queued, idx, 1) ||
                                  action.isPending
                                }
                                onClick={() => reorder(idx, 1)}
                              >
                                ↓
                              </button>
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                    {!all && (
                      <button
                        type="button"
                        className="quiet"
                        onClick={() => setShown(new Set(shown).add(key))}
                      >
                        Show all {run.steps.length}
                        {runs.length > 1
                          ? ` ${workClassLabel(run.workClass)} steps`
                          : " queued steps"}
                      </button>
                    )}
                  </div>
                );
              })}
            </>
          )}
        </>
      )}
    </section>
  );
}

function LinkedWork({ repo }: { repo: Repository }) {
  const [offset, setOffset] = useState(0);
  const work = useData<Answer<"/api/v1/work-items">>(
    linkedWorkPath(repo.id, offset),
  );
  const action = useWrites();
  const relink = (item: Item, repositoryIds: string[]) =>
    action.mutate(() =>
      commands.updateItem(item.id, { revision: item.revision, repositoryIds }),
    );
  return (
    <section className="linked-work" aria-label="Linked work">
      <h2>
        Linked work{" "}
        {work.data && <span className="count">{work.data.total}</span>}
      </h2>
      <ErrorMessage error={work.error || action.error} />
      {work.isPending ? (
        <p>Loading linked work…</p>
      ) : !work.error && !work.data?.items.length ? (
        <p className="muted">No work linked to this repository.</p>
      ) : null}
      {(work.data?.items ?? []).map((item) => (
        <p className="line" key={item.id}>
          <span>
            <a href={"#work/" + item.id}>{item.title}</a>{" "}
            <small className="muted">{statusLabel(item.status)}</small>
          </span>
          <button
            className="quiet"
            aria-label={"Unlink " + item.title}
            disabled={action.isPending}
            onClick={() =>
              relink(
                item,
                (item.repositoryIds ?? []).filter((other) => other !== repo.id),
              )
            }
          >
            Unlink
          </button>
        </p>
      ))}
      <Pager
        offset={offset}
        total={work.data?.total ?? 0}
        onChange={setOffset}
        label="linked work"
      />
      {/* Only an active record takes new links; what it already has can still be unlinked. */}
      {!repo.archived && (
        <LinkPicker<Item>
          action="Link work item"
          label="Work to link"
          placeholder="Find work…"
          path={(q) =>
            `/work-items?view=all&archived=false&limit=20&q=${encodeURIComponent(q)}`
          }
          linked={(item) => !!item.repositoryIds?.includes(repo.id)}
          option={(item) => (
            <>
              <span>{item.title}</span>
              <small>{statusLabel(item.status)}</small>
            </>
          )}
          none="No work to link yet."
          onPick={(item) =>
            relink(item, [...(item.repositoryIds ?? []), repo.id])
          }
          disabled={action.isPending}
        />
      )}
    </section>
  );
}
