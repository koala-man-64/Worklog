import { useId, useState, type FormEvent } from "react";
import { commands } from "./commands";
import { useData, useWrites } from "./hooks";
import { CopyButton } from "./ui/CopyButton";
import { ErrorMessage } from "./ui/Messages";
import type {
  DispatchItem,
  DispatchQueue,
  Lease,
  Repository,
  RepositorySlot,
  RepositorySlotSummary,
  RepositorySlots,
  SlotPolicy,
} from "./apiTypes";

// The server's bounds for a slot policy (SlotPolicyUpdate).
const MAX_SLOTS = 32;
const MIN_TTL_SECONDS = 300;
const MAX_TTL_SECONDS = 14_400;
const MAX_WIP_CAP = 100;

const PROVIDER_LABELS: Record<string, string> = {
  claude: "Claude",
  codex: "Codex",
  antigravity: "Antigravity",
};

function providerLabel(provider: string) {
  const key = provider.trim().toLowerCase();
  return PROVIDER_LABELS[key] ?? (provider || "Agent");
}

function slotStateLabel(state: RepositorySlot["state"]) {
  switch (state) {
    case "free":
      return "Free";
    case "offered":
      return "Offered";
    case "active":
      return "Active";
    case "expired_dirty":
      return "Expired (dirty)";
  }
}

function ttlRemaining(expiresAt: string | null) {
  if (!expiresAt) return null;
  const ms = new Date(expiresAt).getTime() - Date.now();
  if (!Number.isFinite(ms)) return null;
  if (ms <= 0) return "Expired";
  const mins = Math.ceil(ms / 60_000);
  if (mins < 60) return `${mins}m left`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hrs}h ${rem}m left` : `${hrs}h left`;
}

export function SlotSummaryPills({
  summary,
}: {
  summary?: RepositorySlotSummary | null;
}) {
  if (!summary) return null;
  const frozen = summary.maxActiveLeases === 0;
  const full = !frozen && summary.activeCount >= summary.maxActiveLeases;
  return (
    <span className="slot-pills" aria-label="Checkout slot status">
      <span
        className={`badge slot-pill${frozen ? " slot-frozen" : full ? " slot-full" : ""}`}
      >
        {frozen
          ? "Frozen (0/0)"
          : `Slots ${summary.activeCount}/${summary.maxActiveLeases}`}
      </span>
      {summary.queuedCount > 0 && (
        <span className="badge slot-pill slot-queued">
          +{summary.queuedCount} queued
        </span>
      )}
      {summary.dirtyCount > 0 && (
        <span className="badge slot-pill slot-dirty">
          {summary.dirtyCount} dirty
        </span>
      )}
      {summary.rescuedCount > 0 && (
        <span className="badge slot-pill">
          {summary.rescuedCount} rescued
        </span>
      )}
      {summary.baseReadonly && (
        <span className="badge slot-pill slot-locked">Base locked</span>
      )}
    </span>
  );
}

function SlotPolicyForm({
  repo,
  policy,
  action,
}: {
  repo: Repository;
  policy: SlotPolicy;
  action: ReturnType<typeof useWrites>;
}) {
  const [maxActive, setMaxActive] = useState(String(policy.maxActiveLeases));
  const [ttlSeconds, setTtlSeconds] = useState(
    String(policy.defaultTtlSeconds),
  );
  const [baseCheckoutPath, setBaseCheckoutPath] = useState(
    policy.baseCheckoutPath,
  );
  const [slotRootPath, setSlotRootPath] = useState(policy.slotRootPath);
  const slotRootHelpId = useId();
  const [defaultBranch, setDefaultBranch] = useState(policy.defaultBranch);
  const [autoRescueDirty, setAutoRescueDirty] = useState(
    policy.autoRescueDirty,
  );

  function savePolicy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsedMax = Number.parseInt(maxActive, 10);
    const parsedTtl = Number.parseInt(ttlSeconds, 10);
    action.mutate(() =>
      commands.updateSlotPolicy(repo.id, {
        revision: policy.revision,
        maxActiveLeases: Number.isFinite(parsedMax)
          ? parsedMax
          : policy.maxActiveLeases,
        defaultTtlSeconds: Number.isFinite(parsedTtl)
          ? parsedTtl
          : policy.defaultTtlSeconds,
        baseCheckoutPath: baseCheckoutPath.trim(),
        slotRootPath: slotRootPath.trim(),
        defaultBranch: defaultBranch.trim() || "main",
        autoRescueDirty,
      }),
    );
  }

  return (
    <form className="slot-policy-form" onSubmit={savePolicy}>
      <label>
        Max active slots
        <input
          aria-label="Max active slots"
          type="number"
          min={0}
          max={MAX_SLOTS}
          required
          value={maxActive}
          disabled={repo.archived || action.isPending}
          onChange={(e) => setMaxActive(e.target.value)}
        />
      </label>
      <label>
        Default TTL (seconds)
        <input
          aria-label="Default TTL (seconds)"
          type="number"
          min={MIN_TTL_SECONDS}
          max={MAX_TTL_SECONDS}
          required
          value={ttlSeconds}
          disabled={repo.archived || action.isPending}
          onChange={(e) => setTtlSeconds(e.target.value)}
        />
      </label>
      <label>
        Default branch
        <input
          aria-label="Default branch"
          value={defaultBranch}
          maxLength={200}
          disabled={repo.archived || action.isPending}
          onChange={(e) => setDefaultBranch(e.target.value)}
        />
      </label>
      <label>
        Base checkout path
        <input
          aria-label="Base checkout path"
          placeholder={"C:\\Projects\\my-repo"}
          value={baseCheckoutPath}
          maxLength={2000}
          disabled={repo.archived || action.isPending}
          onChange={(e) => setBaseCheckoutPath(e.target.value)}
        />
      </label>
      <label>
        Slot root path (optional)
        <input
          aria-label="Slot root path"
          aria-describedby={slotRootHelpId}
          value={slotRootPath}
          maxLength={2000}
          disabled={repo.archived || action.isPending}
          onChange={(e) => setSlotRootPath(e.target.value)}
        />
        {/* Said under the field, where it wraps: as a placeholder it was cut off. */}
        <small id={slotRootHelpId} className="muted">
          Left empty, slots go in <code>.worklog-slots</code> beside the base
          checkout.
        </small>
      </label>
      <div className="slot-policy-actions">
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={autoRescueDirty}
            disabled={repo.archived || action.isPending}
            onChange={(e) => setAutoRescueDirty(e.target.checked)}
          />
          Auto-rescue dirty expired slots to refs/worklog-rescue
        </label>
        <button
          type="submit"
          className="primary"
          disabled={repo.archived || action.isPending}
        >
          Save slot policy
        </button>
      </div>
    </form>
  );
}

function SlotCard({
  slot,
  repo,
  action,
}: {
  slot: RepositorySlot;
  repo: Repository;
  action: ReturnType<typeof useWrites>;
}) {
  const pathId = useId();
  const lease: Lease | null = slot.lease;
  const path = lease?.worktreePath || slot.expectedWorktreePath;
  const ttl = lease ? ttlRemaining(lease.expiresAt) : null;

  return (
    <article className={`slot-card state-${slot.state}`}>
      <div className="slot-card-head">
        <strong>Slot {slot.slotIndex}</strong>
        <span
          className={`badge slot-pill${
            slot.state === "free"
              ? " slot-free"
              : slot.state === "expired_dirty"
                ? " slot-dirty"
                : slot.state === "offered"
                  ? " slot-queued"
                  : ""
          }`}
        >
          {slotStateLabel(slot.state)}
        </span>
      </div>
      {path && (
        <div className="slot-card-path">
          <code id={pathId}>{path}</code>
          <CopyButton
            targetId={pathId}
            label={`Copy slot ${slot.slotIndex} path`}
          />
        </div>
      )}
      {lease ? (
        <>
          <div>
            <strong>{lease.holderLabel || "Active holder"}</strong>{" "}
            <span className="badge slot-pill">
              {providerLabel(lease.provider)}
            </span>
            {lease.mode === "exclusive" && (
              <>
                {" "}
                <span className="badge slot-pill slot-full">Exclusive</span>
              </>
            )}
          </div>
          {lease.branch && (
            <small>
              Branch: <code>{lease.branch}</code>
            </small>
          )}
          {ttl && <small>TTL: {ttl}</small>}
          {lease.rescueRef && (
            <small>
              Rescue ref: <code>{lease.rescueRef}</code>
            </small>
          )}
          {lease.reason && <small>{lease.reason}</small>}
          {!repo.archived && (
            <div className="toolbar">
              {lease.state === "expired_dirty" ? (
                <button
                  type="button"
                  className="primary"
                  disabled={action.isPending}
                  onClick={() =>
                    action.mutate(() =>
                      commands.rescueLease(lease.id, {
                        revision: lease.revision,
                        reason: "Rescued from Worklog UI",
                      }),
                    )
                  }
                >
                  Rescue &amp; release
                </button>
              ) : (
                <AskFirst
                  label="Force release"
                  className="danger"
                  question={`Take slot ${slot.slotIndex} from ${lease.holderLabel || "its holder"}? Its lease ends now.`}
                  confirmLabel="Confirm force release"
                  keepLabel="Keep lease"
                  disabled={action.isPending}
                  onConfirm={() =>
                    action.mutate(() =>
                      commands.releaseLease(lease.id, {
                        revision: lease.revision,
                        force: true,
                        reason: "Force-released from Worklog UI",
                      }),
                    )
                  }
                />
              )}
            </div>
          )}
        </>
      ) : (
        <p className="muted">Available for the next agent or dispatch.</p>
      )}
    </article>
  );
}

/** An action that takes a slot or a place in the queue from an agent, which nothing here gives
 * back: the button asks first, and the answer that keeps things as they are has the focus. */
function AskFirst({
  label,
  className,
  question,
  confirmLabel,
  keepLabel,
  disabled,
  onConfirm,
}: {
  label: string;
  className: string;
  question: string;
  confirmLabel: string;
  keepLabel: string;
  disabled: boolean;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  return asking ? (
    <span className="ask-first" role="group" aria-label={label}>
      {question}{" "}
      <button
        type="button"
        className="danger"
        disabled={disabled}
        onClick={() => {
          setAsking(false);
          onConfirm();
        }}
      >
        {confirmLabel}
      </button>{" "}
      <button type="button" autoFocus onClick={() => setAsking(false)}>
        {keepLabel}
      </button>
    </span>
  ) : (
    <button
      type="button"
      className={className}
      disabled={disabled}
      onClick={() => setAsking(true)}
    >
      {label}
    </button>
  );
}

function WipCapForm({
  repo,
  effectiveWipCap,
  readError,
}: {
  repo: Repository;
  effectiveWipCap: number | null | undefined;
  readError: unknown;
}) {
  const action = useWrites();
  const helpId = useId();
  const [draft, setDraft] = useState(
    repo.wipCap === null ? "" : String(repo.wipCap),
  );
  const cap = draft === "" ? null : Number(draft);
  const canSave =
    !repo.archived &&
    !action.isPending &&
    cap !== repo.wipCap &&
    (cap === null || (Number.isInteger(cap) && cap >= 1 && cap <= MAX_WIP_CAP));

  return (
    <>
      <h3>WIP cap</h3>
      <p aria-live="polite">
        Configured WIP cap <strong>{repo.wipCap ?? "Inherits default"}</strong>
        {" · "}Effective WIP cap{" "}
        <strong>
          {effectiveWipCap === undefined
            ? readError
              ? "Unavailable"
              : "Loading…"
            : (effectiveWipCap ?? "No cap")}
        </strong>
      </p>
      <p id={helpId} className="muted">
        The WIP cap applies to Doing steps and active writers. A blank cap
        inherits the configured checkout-slot limit, or no cap if there is no
        slot policy.
      </p>
      <form
        className="toolbar"
        onSubmit={(event) => {
          event.preventDefault();
          if (canSave) {
            action.mutate(() =>
              commands.updateRepository(repo.id, {
                revision: repo.revision,
                wipCap: cap,
              }),
            );
          }
        }}
      >
        <label>
          WIP cap{" "}
          <input
            aria-describedby={helpId}
            type="number"
            min={1}
            max={MAX_WIP_CAP}
            placeholder="Default"
            disabled={repo.archived || action.isPending}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
        </label>
        {!repo.archived && (
          <>
            <button
              type="button"
              disabled={draft === "" || action.isPending}
              onClick={() => setDraft("")}
            >
              Use default
            </button>
            <button type="submit" className="primary" disabled={!canSave}>
              Save WIP cap
            </button>
          </>
        )}
      </form>
      <ErrorMessage error={action.error || readError} />
    </>
  );
}

export function RepositorySlotsSection({
  repo,
  effectiveWipCap,
  wipError,
}: {
  repo: Repository;
  effectiveWipCap: number | null | undefined;
  wipError: unknown;
}) {
  const slotsQuery = useData<RepositorySlots>(
    `/repositories/${repo.id}/slots`,
    5_000,
  );
  const dispatchQuery = useData<DispatchQueue>(
    `/dispatch-queue?repositoryId=${encodeURIComponent(repo.id)}&limit=50`,
    5_000,
  );
  const action = useWrites();

  // Guard against legacy test mocks that return `{ items: [], total: 0 }` for unknown GET paths.
  const data = slotsQuery.data?.policy ? slotsQuery.data : null;
  if (!data) {
    return slotsQuery.error ? <ErrorMessage error={slotsQuery.error} /> : null;
  }

  const { policy } = data;
  const dispatches = Array.isArray(dispatchQuery.data?.items)
    ? dispatchQuery.data.items
    : [];
  const dispatchByLease = new Map<string, DispatchItem>(
    dispatches.map((item) => [item.leaseId, item]),
  );
  const readyDispatches = dispatches.filter(
    (item) =>
      item.status === "provisioning" ||
      item.status === "preparing" ||
      item.status === "running" ||
      item.status === "ready" ||
      item.status === "ready_manual" ||
      item.status === "stopped",
  );
  const summary: RepositorySlotSummary = {
    maxActiveLeases: policy.maxActiveLeases,
    activeCount: data.activeCount,
    queuedCount: data.queuedCount,
    dirtyCount: data.dirtyCount,
    rescuedCount: data.recentLeases.filter((l) => Boolean(l.rescueRef)).length,
    baseReadonly: policy.baseReadonly,
    configured: policy.configured,
    revision: policy.revision,
  };

  return (
    <section className="slots-section" aria-label="Checkout slots and queue">
      <div className="section-heading">
        <h2>
          Checkout slots &amp; queue <SlotSummaryPills summary={summary} />
        </h2>
      </div>
      <ErrorMessage error={action.error || slotsQuery.error} />
      <div className="slot-lock-bar">
        <div>
          <strong>Base checkout:</strong>{" "}
          {policy.baseCheckoutPath ? (
            <code>{policy.baseCheckoutPath}</code>
          ) : (
            <span className="muted">Not configured</span>
          )}{" "}
          <span
            className={`badge slot-pill${policy.baseReadonly ? " slot-locked" : ""}`}
          >
            {policy.baseReadonly ? "Read-only locked" : "Writable"}
          </span>
        </div>
        <button
          type="button"
          disabled={
            !policy.baseCheckoutPath || repo.archived || action.isPending
          }
          onClick={() =>
            action.mutate(() =>
              commands.setRepositoryBaseLock(repo.id, {
                locked: !policy.baseReadonly,
              }),
            )
          }
        >
          {policy.baseReadonly ? "Unlock base" : "Lock base read-only"}
        </button>
      </div>

      <SlotPolicyForm
        key={`${repo.id}:${policy.revision}`}
        repo={repo}
        policy={policy}
        action={action}
      />

      <WipCapForm
        key={repo.wipCap}
        repo={repo}
        effectiveWipCap={effectiveWipCap}
        readError={wipError}
      />

      <h3>Slots</h3>
      {data.slots.length === 0 ? (
        <p className="muted">
          Frozen (0 active slots). Increase max active slots above to allow
          checkouts.
        </p>
      ) : (
        <div className="slot-cards">
          {data.slots.map((slot) => (
            <SlotCard
              key={slot.slotIndex}
              slot={slot}
              repo={repo}
              action={action}
            />
          ))}
        </div>
      )}

      <h3>Wait queue</h3>
      {data.queuedLeases.length === 0 ? (
        <p className="muted">No agents or sessions waiting in queue.</p>
      ) : (
        <ol className="slot-queue-list">
          {data.queuedLeases.map((lease) => {
            const dispatch = dispatchByLease.get(lease.id);
            return (
              <li className="slot-queue-row" key={lease.id}>
                <div>
                  <strong>#{lease.queuePosition ?? "?"}</strong>{" "}
                  <span>{lease.holderLabel || "Queued waiter"}</span>{" "}
                  <span className="badge slot-pill">
                    {providerLabel(lease.provider)}
                  </span>
                  {lease.priority !== "normal" && (
                    <>
                      {" "}
                      <span className="badge slot-pill slot-queued">
                        {lease.priority}
                      </span>
                    </>
                  )}
                  {lease.branch && (
                    <>
                      {" "}
                      <code>{lease.branch}</code>
                    </>
                  )}
                  {dispatch && (
                    <>
                      {" "}
                      ·{" "}
                      <a
                        href={
                          dispatch.stepId && dispatch.roadmapId
                            ? `#roadmaps/${dispatch.roadmapId}/${dispatch.stepId}`
                            : `#work/${dispatch.itemId ?? ""}`
                        }
                      >
                        {dispatch.stepTitle ??
                          dispatch.itemTitle ??
                          dispatch.stepId ??
                          dispatch.itemId}
                      </a>
                    </>
                  )}
                </div>
                {!repo.archived && (
                  <AskFirst
                    label="Cancel"
                    className="quiet"
                    question={`Take ${lease.holderLabel || "this waiter"} out of the wait queue?`}
                    confirmLabel="Confirm cancel"
                    keepLabel="Keep waiting"
                    disabled={action.isPending}
                    onConfirm={() =>
                      action.mutate(() =>
                        dispatch
                          ? commands.cancelDispatch(dispatch.id, {
                              reason: "Cancelled from Worklog UI",
                            })
                          : commands.releaseLease(lease.id, {
                              revision: lease.revision,
                              force: true,
                              reason: "Cancelled from Worklog UI",
                            }),
                      )
                    }
                  />
                )}
              </li>
            );
          })}
        </ol>
      )}

      {readyDispatches.length > 0 && (
        <>
          <h3>Promoted &amp; ready dispatches</h3>
          <ul className="slot-queue-list">
            {readyDispatches.map((dq) => {
              const targetHref =
                dq.stepId && dq.roadmapId
                  ? `#roadmaps/${dq.roadmapId}/${dq.stepId}`
                  : `#work/${dq.itemId ?? ""}`;
              const targetLabel =
                dq.stepTitle ?? dq.itemTitle ?? dq.stepId ?? dq.itemId ?? dq.id;
              return (
              <li className="slot-queue-row" key={dq.id}>
                <div>
                  <a href={targetHref}>{targetLabel}</a>{" "}
                  <span className="badge slot-pill">
                    {providerLabel(dq.provider)}
                  </span>{" "}
                  <span className="badge slot-pill">{dq.status}</span>
                  {dq.slotIndex !== null && (
                    <>
                      {" "}
                      <small>Slot {dq.slotIndex}</small>
                    </>
                  )}
                  {dq.branch && (
                    <>
                      {" "}
                      <code>{dq.branch}</code>
                    </>
                  )}
                </div>
                <div className="toolbar">
                  {dq.status === "running" && (
                    <button
                      type="button"
                      className="quiet"
                      disabled={action.isPending}
                      onClick={() =>
                        action.mutate(() => commands.stopSessionLaunch(dq.id))
                      }
                    >
                      Stop
                    </button>
                  )}
                  {(dq.status === "ready" || dq.status === "stopped") && (
                    <button
                      type="button"
                      disabled={action.isPending}
                      onClick={() =>
                        action.mutate(() => commands.openDispatch(dq.id))
                      }
                    >
                      Open in app
                    </button>
                  )}
                  {dq.status === "ready_manual" && (
                    <a className="button" href={targetHref}>
                      View slot brief
                    </a>
                  )}
                </div>
              </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
