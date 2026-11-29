import { useState, type FormEvent } from "react";
import { ApiError } from "./api";
import type { Answer, Schema } from "./apiTypes";
import { commands } from "./commands";
import { useData, useWrites } from "./hooks";
import { LinkPicker } from "./LinkPicker";
import { Markdown } from "./ui/Markdown";
import { ErrorMessage } from "./ui/Messages";

type Blocker = Schema["StepBlocker"];
type Summary = Schema["BlockerSummary"];
export type RoadmapBlockers = Answer<"/api/v1/roadmaps/{identity}/blockers">;
type Owner = NonNullable<Blocker["owner"]>;
type Person = Answer<"/api/v1/people">["items"][number];
type Agent = Answer<"/api/v1/agents">["items"][number];
const blockerAddress = (roadmapId: string, stepId: string) =>
  `#roadmaps/${encodeURIComponent(roadmapId)}/${encodeURIComponent(stepId)}`;

export function applicableBlockers(summary?: Summary) {
  return (summary?.directOpen ?? 0) + (summary?.inheritedOpen ?? 0);
}

export function BlockerBadge({ summary }: { summary?: Summary }) {
  const direct = summary?.directOpen ?? 0;
  const inherited = summary?.inheritedOpen ?? 0;
  const below = summary?.descendantOpen ?? 0;
  return (
    <>
      {direct > 0 && (
        <span className="exec-pill is-warning">
          {direct} open blocker{direct === 1 ? "" : "s"}
        </span>
      )}
      {inherited > 0 && (
        <span className="exec-pill is-warning">
          {inherited} inherited blocker{inherited === 1 ? "" : "s"}
        </span>
      )}
      {below > 0 && <small>{below} open below</small>}
    </>
  );
}

export function BlockerReasonLink({
  summary,
  roadmapId,
  stepId,
}: {
  summary?: Summary;
  roadmapId: string;
  stepId: string;
}) {
  const count = applicableBlockers(summary);
  return count ? (
    <a
      className="exec-pill is-warning"
      href={blockerAddress(roadmapId, stepId)}
    >
      {count} open blocker{count === 1 ? "" : "s"}
    </a>
  ) : null;
}

export function RoadmapOpenBlockers({ items }: { items: Blocker[] }) {
  if (!items.length) return null;
  return (
    <section aria-label="Open blockers">
      <h3>
        Open blockers <span className="count">{items.length}</span>
      </h3>
      <ul className="board-list">
        {items.map((blocker) => (
          <li key={blocker.id} className="line board-step">
            <span className="status-dot blocked" aria-hidden="true" />
            <span className="board-step-text">
              <a
                className="item-title"
                href={blockerAddress(blocker.roadmapId, blocker.stepId)}
              >
                {blocker.title}
              </a>
              <small className="muted">
                {blocker.stepTitle}
                {blocker.owner && ` · ${blocker.owner.label}`}
              </small>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

const isConflict = (error: unknown) =>
  error instanceof ApiError &&
  error.status === 409 &&
  error.code === "conflict";

const sameOwner = (a: Owner | null, b: Owner | null) =>
  a?.kind === b?.kind && a?.id === b?.id;

function BlockerConflict({
  blockerId,
  state,
  onReview,
}: {
  blockerId: string;
  state: Blocker["state"];
  onReview: (latest: Blocker) => void;
}) {
  const query = useData<Blocker>(`/blockers/${encodeURIComponent(blockerId)}`);
  const latest = query.isFetching || query.error ? undefined : query.data;
  return (
    <div className="blocker-record">
      <ErrorMessage error={query.error} />
      {latest && (
        <>
          <strong>Current blocker</strong>
          <span>
            {latest.title} · {latest.state}
          </span>
          {latest.owner && <span>Owner: {latest.owner.label}</span>}
          {latest.details && <Markdown text={latest.details} />}
          {latest.resolutionNote && <p>{latest.resolutionNote}</p>}
          {latest.state === state && (
            <div className="blocker-actions">
              <button type="button" onClick={() => onReview(latest)}>
                Use latest revision
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function BlockerForm({
  stepId,
  blocker,
  onDone,
}: {
  stepId: string;
  blocker?: Blocker;
  onDone: () => void;
}) {
  const action = useWrites();
  const [base, setBase] = useState(blocker);
  const [title, setTitle] = useState(blocker?.title ?? "");
  const [details, setDetails] = useState(blocker?.details ?? "");
  const [owner, setOwner] = useState<Owner | null>(blocker?.owner ?? null);
  const conflict = isConflict(action.error);
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = { title: title.trim(), details };
    const ownerRef = owner ? { kind: owner.kind, id: owner.id } : null;
    action.mutate(
      () =>
        base
          ? commands.updateBlocker(base.id, {
              revision: base.revision,
              ...(fields.title !== base.title ? { title: fields.title } : {}),
              ...(details !== base.details ? { details } : {}),
              ...(!sameOwner(owner, base.owner) ? { owner: ownerRef } : {}),
            })
          : commands.reportBlocker(stepId, { ...fields, owner: ownerRef }),
      { onSuccess: onDone },
    );
  };
  return (
    <form className="blocker-form" onSubmit={save}>
      <label>
        Blocker title
        <input
          required
          maxLength={200}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <label>
        Blocker details
        <textarea
          maxLength={8000}
          value={details}
          onChange={(e) => setDetails(e.target.value)}
        />
      </label>
      <div className="blocker-actions">
        <span>{owner ? `Owner: ${owner.label}` : "Unassigned"}</span>
        <LinkPicker<Person>
          action="Choose person"
          label="Blocker owner"
          placeholder="Search people"
          path={() => "/people?archived=false"}
          filter={(person, q) =>
            person.name.toLowerCase().includes(q.toLowerCase())
          }
          linked={(person) =>
            owner?.kind === "person" && owner.id === person.id
          }
          option={(person) => person.name}
          none="No matching people."
          onPick={(person) =>
            setOwner({ kind: "person", id: person.id, label: person.name })
          }
          disabled={action.isPending}
        />
        <LinkPicker<Agent>
          action="Choose agent"
          label="Blocker agent"
          placeholder="Search agents"
          path={(q) => `/agents?limit=50&q=${encodeURIComponent(q)}`}
          linked={(agent) =>
            !agent.active || (owner?.kind === "agent" && owner.id === agent.id)
          }
          option={(agent) => agent.label}
          none="No matching active agents."
          onPick={(agent) =>
            setOwner({ kind: "agent", id: agent.id, label: agent.label })
          }
          disabled={action.isPending}
        />
        {owner && (
          <button type="button" onClick={() => setOwner(null)}>
            Clear owner
          </button>
        )}
      </div>
      <ErrorMessage error={action.error} />
      {conflict && base && (
        <BlockerConflict
          blockerId={base.id}
          state="open"
          onReview={(latest) => {
            if (title.trim() === base.title) setTitle(latest.title);
            if (details === base.details) setDetails(latest.details);
            if (sameOwner(owner, base.owner)) setOwner(latest.owner);
            setBase(latest);
            action.reset();
          }}
        />
      )}
      <div className="blocker-actions">
        <button
          className="primary"
          disabled={action.isPending || conflict || !title.trim()}
        >
          {blocker ? "Save blocker" : "Report blocker"}
        </button>
        <button type="button" onClick={onDone} disabled={action.isPending}>
          Cancel
        </button>
      </div>
    </form>
  );
}

const HISTORY_PAGE = 50;

function BlockerHistory({ blockerId }: { blockerId: string }) {
  const [offset, setOffset] = useState(0);
  const history = useData<Answer<"/api/v1/blockers/{identity}/history">>(
    `/blockers/${encodeURIComponent(blockerId)}/history?limit=${HISTORY_PAGE}&offset=${offset}`,
  );
  const hasOlder = (history.data?.total ?? 0) > offset + HISTORY_PAGE;
  return (
    <>
      <ErrorMessage error={history.error} />
      <ul>
        {history.data?.items.map((entry) => {
          const title =
            entry.kind === "blocker.create"
              ? "Reported"
              : entry.kind === "blocker.resolve"
                ? "Resolved"
                : entry.kind === "blocker.reopen"
                  ? "Reopened"
                  : "Edited";
          const after = entry.after as Record<string, unknown> | null;
          const note =
            entry.kind === "blocker.resolve"
              ? after?.resolutionNote
              : entry.kind === "blocker.reopen"
                ? after?.reopenNote
                : undefined;
          return (
            <li key={entry.id}>
              {title} by {entry.actorLabel} ·{" "}
              {new Date(entry.createdAt).toLocaleString()}
              {typeof note === "string" && <p>{note}</p>}
            </li>
          );
        })}
      </ul>
      {(offset > 0 || hasOlder) && (
        <nav className="blocker-actions" aria-label="Blocker history pages">
          <button
            type="button"
            disabled={offset === 0}
            onClick={() => setOffset(offset - HISTORY_PAGE)}
          >
            Newer events
          </button>
          <button
            type="button"
            disabled={!hasOlder}
            onClick={() => setOffset(offset + HISTORY_PAGE)}
          >
            Older events
          </button>
        </nav>
      )}
    </>
  );
}

function BlockerRow({
  blocker,
  disabled,
  inherited = false,
}: {
  blocker: Blocker;
  disabled: boolean;
  inherited?: boolean;
}) {
  const action = useWrites();
  const [mode, setMode] = useState<"edit" | "resolve" | "reopen" | null>(null);
  const [note, setNote] = useState("");
  const [expectedRevision, setExpectedRevision] = useState(blocker.revision);
  const [showHistory, setShowHistory] = useState(false);
  const conflict = isConflict(action.error);
  const resolved = blocker.state === "resolved";
  const changeState = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (mode !== "resolve" && mode !== "reopen") return;
    action.mutate(
      () =>
        commands.transitionBlocker(blocker.id, mode, {
          revision: expectedRevision,
          note: note.trim(),
        }),
      {
        onSuccess: () => {
          setMode(null);
          setNote("");
        },
      },
    );
  };
  return (
    <li className="blocker-record">
      <div>
        <strong>{blocker.title}</strong>
        {inherited && (
          <small className="muted">
            {" · From "}
            <a href={blockerAddress(blocker.roadmapId, blocker.stepId)}>
              {blocker.stepTitle}
            </a>
          </small>
        )}
      </div>
      <small className="muted">
        Reported by {blocker.reportedBy.label}
        {blocker.owner && ` · Owner: ${blocker.owner.label}`}
      </small>
      {blocker.details && <Markdown text={blocker.details} />}
      {resolved && <p>{blocker.resolutionNote}</p>}
      <div className="blocker-actions">
        {!disabled && !mode && (
          <>
            {!resolved && (
              <button type="button" onClick={() => setMode("edit")}>
                Edit blocker
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setExpectedRevision(blocker.revision);
                setMode(resolved ? "reopen" : "resolve");
              }}
            >
              {resolved ? "Reopen blocker" : "Resolve blocker"}
            </button>
          </>
        )}
        {!inherited && (
          <button
            type="button"
            aria-expanded={showHistory}
            onClick={() => setShowHistory(!showHistory)}
          >
            {showHistory ? "Hide history" : "Blocker history"}
          </button>
        )}
      </div>
      {!disabled && mode === "edit" && (
        <BlockerForm
          blocker={blocker}
          stepId={blocker.stepId}
          onDone={() => setMode(null)}
        />
      )}
      {!disabled && (mode === "resolve" || mode === "reopen") && (
        <form className="blocker-form" onSubmit={changeState}>
          <label>
            {mode === "resolve" ? "Resolution note" : "Reopening reason"}
            <textarea
              required
              maxLength={2000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <ErrorMessage error={action.error} />
          {conflict && (
            <BlockerConflict
              blockerId={blocker.id}
              state={mode === "resolve" ? "open" : "resolved"}
              onReview={(latest) => {
                setExpectedRevision(latest.revision);
                action.reset();
              }}
            />
          )}
          <div className="blocker-actions">
            <button
              className="primary"
              disabled={action.isPending || conflict || !note.trim()}
            >
              {mode === "resolve" ? "Confirm resolution" : "Confirm reopening"}
            </button>
            <button
              type="button"
              disabled={action.isPending}
              onClick={() => {
                setMode(null);
                setNote("");
                action.reset();
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      {showHistory && <BlockerHistory blockerId={blocker.id} />}
    </li>
  );
}

export function StepBlockersPanel({
  stepId,
  disabled,
}: {
  stepId: string;
  disabled: boolean;
}) {
  const query = useData<Answer<"/api/v1/steps/{identity}/blockers">>(
    `/steps/${encodeURIComponent(stepId)}/blockers`,
    30_000,
  );
  const [adding, setAdding] = useState(false);
  const direct = query.data?.items ?? [];
  const inherited = query.data?.inherited ?? [];
  const open = direct.filter((item) => item.state === "open");
  const resolved = direct.filter((item) => item.state === "resolved");
  return (
    <section className="step-blockers" aria-label="Blockers">
      <h3>Blockers</h3>
      <ErrorMessage error={query.error} />
      {!disabled && !adding && (
        <button type="button" onClick={() => setAdding(true)}>
          Add blocker
        </button>
      )}
      {!disabled && adding && (
        <BlockerForm stepId={stepId} onDone={() => setAdding(false)} />
      )}
      {query.data && !open.length && !inherited.length && (
        <p className="muted">No open blockers.</p>
      )}
      {(open.length > 0 || inherited.length > 0) && (
        <ul className="blocker-list">
          {open.map((blocker) => (
            <BlockerRow
              key={blocker.id}
              blocker={blocker}
              disabled={disabled}
            />
          ))}
          {inherited.map((blocker) => (
            <BlockerRow key={blocker.id} blocker={blocker} disabled inherited />
          ))}
        </ul>
      )}
      {resolved.length > 0 && (
        <details>
          <summary>Resolved blockers ({resolved.length})</summary>
          <ul className="blocker-list">
            {resolved.map((blocker) => (
              <BlockerRow
                key={blocker.id}
                blocker={blocker}
                disabled={disabled}
              />
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
