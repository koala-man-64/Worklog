import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ApiError, download, request, getDataContext } from "./api";
import { dataQuery, useData, useWrites } from "./hooks";
import { commands } from "./commands";
import { Files } from "./sections/Files";
import { Markdown } from "./ui/Markdown";
import { Empty, ErrorMessage } from "./ui/Messages";
import { formatBytes } from "./ui/format";
import { Pager } from "./ui/Pager";
import type {
  Answer,
  Attachment,
  DispatchAdvisories,
  Operation,
  Proposal,
  ProposalSummary,
  Repository,
  Settings,
} from "./apiTypes";
import { Icon } from "./icons";
import { ContextReference, type ContextRef } from "./discussionContexts";
import { proposalScope } from "./proposalScope";
import { changeVerb, fieldLabel, namedReferences } from "./changeWords";
import { statusLabel } from "./ProposalHistory";
import { ago } from "./Chats";
import type {
  DeliverableDetail,
} from "./deliverableTypes";
import {
  NAME,
  analyzeProposal,
  diffWords,
  displayValue,
  namesIn,
  type AnalyzedOperation,
  type CurrentOperation,
  type FieldChange,
  type OperationGroup,
  type ProposalCurrent,
  type ProposalDiffSummary,
  type RoadmapReviseDiff,
  type StepReviseChange,
} from "./reviewDiff";
// The list is paged 50 at a time, as Pages moves.
const PAGE = 50;
// Proposals above this size open grouped and collapsed so large structural
// reviews stay fast and compact until expanded on demand.
const LARGE_PROPOSAL_THRESHOLD = 10;
// The most field changes a proposal may hold and still be approved by one click (roadmap 1.3).
const ONE_CLICK_FIELDS = 3;
// A list's address: #review is the waiting list, #review/approved/50 the approved list's second
// page. Statuses are words and a proposal's ID a UUID, so neither is read as the other.
const LISTS = new Set(["submitted", "draft", "approved", "rejected", "withdrawn", "all"]);
function listHash(status: string, offset: number) {
  const name = status || "all";
  return name === "submitted" && offset === 0 ? "review" : `review/${name}${offset ? `/${offset}` : ""}`;
}
// The list a proposal was opened from, so "Proposal list" goes back to it where it was.
const lastList = { status: "submitted", offset: 0, scroll: 0 };

export function Review({ selectedId, page }: { selectedId?: string; page?: string }) {
  const listed = selectedId !== undefined && LISTS.has(selectedId);
  const selected = listed ? "" : (selectedId ?? "");
  const [status, setStatus] = useState(() =>
    listed ? (selectedId === "all" ? "" : selectedId) : selected ? lastList.status : "submitted",
  );
  const [offset, setOffset] = useState(() =>
    listed ? Math.max(0, Math.floor(Number(page) || 0)) : selected ? lastList.offset : 0,
  );
  // The address follows the list in place, so Back and "Proposal list" return to it.
  const showList = (nextStatus: string, nextOffset: number) => {
    setStatus(nextStatus);
    setOffset(nextOffset);
    history.replaceState(history.state, "", "#" + listHash(nextStatus, nextOffset));
  };
  const params = new URLSearchParams({
    ...(status ? { status } : {}),
    limit: String(PAGE),
    offset: String(offset),
  });
  const proposals = useQuery({
    ...dataQuery<Answer<"/api/v1/proposals">>("/proposals?" + params.toString()),
    enabled: !selected,
  });
  const total = proposals.data?.total ?? 0;
  const empty = proposals.isSuccess && proposals.data.items.length === 0;
  const emptied = !selected && empty && offset > 0;
  useEffect(() => {
    // Reviewing the last proposals of a later page leaves it empty: show the last page there is.
    if (emptied) showList(status, Math.max(0, Math.floor((total - 1) / PAGE) * PAGE));
  }, [emptied, total]);
  // Back on the list a proposal was opened from, it opens where it was left.
  const restored = useRef(false);
  const listReady = !selected && proposals.isSuccess;
  useEffect(() => {
    if (!listReady || restored.current) return;
    restored.current = true;
    if (lastList.scroll && lastList.status === status && lastList.offset === offset)
      window.scrollTo(0, lastList.scroll);
    lastList.scroll = 0;
  }, [listReady, status, offset]);
  const open = () => {
    Object.assign(lastList, { status, offset, scroll: window.scrollY });
  };
  const settings = useData<Settings>("/settings");
  return (
    <>
      <header>
        <h1>Review</h1>
      </header>
      {settings.data?.requireProposalApproval === false && (
        <p className="warning">
          Approval is off: a proposal is applied as soon as its agent submits
          it. Turn approval back on in <a href="#settings">Settings</a>.
        </p>
      )}
      {/* The filter is the list's: beside an open proposal it would read as that proposal's
          status, and "Proposal list" already goes back to the list. */}
      {!selected && (
        <div className="toolbar">
          <label>
            Proposal status
            <select
              value={status}
              onChange={(e) => showList(e.target.value, 0)}
            >
              {[
                "submitted",
                "draft",
                "approved",
                "rejected",
                "withdrawn",
                "",
              ].map((s) => (
                <option value={s} key={s}>
                  {s || "All proposals"}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {!selected && <ErrorMessage error={proposals.error} />}
      {selected ? (
        <ProposalDetail
          key={selected}
          id={selected}
          onBack={() => {
            location.hash = listHash(lastList.status, lastList.offset);
          }}
        />
      ) : proposals.isPending || emptied ? (
        <p role="status">Loading proposals…</p>
      ) : empty ? (
        <Empty>
          No {status ? status + " " : ""}proposals. Your canonical work stays
          under your control.
        </Empty>
      ) : (
        proposals.data?.items.map((p) => (
          <article className="roadmap-row" key={p.id}>
            <div>
              <a className="text-button item-title" href={"#review/" + p.id} onClick={open}>
                {p.title}
              </a>
              {p.status === "submitted" ? (
                // A waiting row says what it changes and how long it has waited; its status is the list's.
                <p>
                  {p.actorLabel}, {p.operationCount}{" "}
                  {p.operationCount === 1 ? "change" : "changes"}
                  {p.scope && (
                    <>
                      {" "}to{" "}
                      <StaleTarget
                        target={{ ...p.scope.record, roadmapId: p.scope.record.roadmapId ?? undefined }}
                      />
                      {p.scope.others > 0 &&
                        ` and ${p.scope.others} other ${p.scope.others === 1 ? "record" : "records"}`}
                    </>
                  )}
                  {p.submittedAt && (
                    <>
                      {" · "}
                      <time dateTime={p.submittedAt} title={new Date(p.submittedAt).toLocaleString()}>
                        submitted {ago(p.submittedAt)}
                      </time>
                    </>
                  )}
                </p>
              ) : (
                <p>
                  {p.actorLabel}, {p.operationCount} proposed{" "}
                  {p.operationCount === 1 ? "change" : "changes"}
                </p>
              )}
              <Directory proposal={p} />
              {p.status !== "submitted" && <Dates proposal={p} />}
            </div>
            {p.status !== "submitted" && <span className="badge">{statusLabel(p)}</span>}
          </article>
        ))
      )}
      {!selected && !emptied && (
        <Pager
          offset={offset}
          total={total}
          onChange={(next) => showList(status, next)}
          label="proposals"
        />
      )}
    </>
  );
}
function ProposalDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const query = useData<Proposal>("/proposals/" + id);
  const action = useWrites();
  const [decision, setDecision] = useState<
    "approve" | "reopen" | "reject" | null
  >(null);
  const [groupOpenOverrides, setGroupOpenOverrides] = useState<
    Record<string, boolean>
  >({});
  const p = query.data;
  const revision = p?.revision;
  // Only a waiting proposal is compared with the records it would change. Once decided, the
  // current record holds what an approval applied (or later edits), so a comparison reads as stale;
  // the current values then only name the records.
  const waiting = p?.status === "submitted";
  // The decision made on this page, which names the result and takes focus once the page shows it.
  const [decidedHere, setDecidedHere] = useState<
    "approve" | "reopen" | "reject" | null
  >(null);
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const result = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (decidedHere && p && p.status !== "submitted") result.current?.focus();
  }, [decidedHere, p]);
  // A confirm takes focus as it opens, since the button that opened it is now off: approving
  // focuses its question, returning or rejecting the reason it may give. Kept reviewing, focus goes
  // back to that button.
  const confirmQuestion = useRef<HTMLElement>(null);
  const reasonBox = useRef<HTMLTextAreaElement>(null);
  const [reason, setReason] = useState("");
  const barActions = useRef<HTMLDivElement>(null);
  const keptReviewing = useRef<string | null>(null);
  useEffect(() => {
    setReason("");
    if (decision === "approve") confirmQuestion.current?.focus();
    else if (decision) reasonBox.current?.focus();
    else if (keptReviewing.current) {
      barActions.current
        ?.querySelector<HTMLButtonElement>(`[data-decision="${keptReviewing.current}"]`)
        ?.focus();
      keptReviewing.current = null;
    }
  }, [decision]);
  // One decision at a time: a second click before the first answers is not a second request.
  const deciding = useRef(false);
  const guardrails = useQuery({
    queryKey: [getDataContext(), "proposal-guardrails", id, revision],
    enabled: p?.status === "submitted",
    queryFn: async () => {
      try {
        return await request<DispatchAdvisories>(`/proposals/${id}/guardrails`);
      } catch {
        return null;
      }
    },
  });
  const { data: snapshot, error: previewError, isFetching: previewFetching, refetch: reloadPreview } =
    useQuery({
      queryKey: [getDataContext(), "proposal-current", id, revision],
      enabled: revision !== undefined,
      queryFn: () => request<ProposalCurrent>(`/proposals/${id}/current`),
    });
  const mismatch =
    waiting && snapshot !== undefined && snapshot.revision !== revision;
  const previewBusy = waiting && (mismatch || previewFetching);
  const previews = useMemo(
    () =>
      !waiting
        ? snapshot?.operations?.map(
            ({ number, target }): CurrentOperation => ({ number, target, state: "ready", conflict: false }),
          )
        : previewBusy || previewError
          ? undefined
          : snapshot?.operations,
    [waiting, snapshot, previewBusy, previewError],
  );
  const { refetch: reloadDetail } = query;
  const attemptedRefresh = useRef("");
  useEffect(() => {
    if (!mismatch) {
      attemptedRefresh.current = "";
      return;
    }
    const key = `${id}:${revision}:${snapshot.revision}`;
    if (attemptedRefresh.current === key) return;
    attemptedRefresh.current = key;
    // A different detail revision gets its own snapshot query. If the detail is
    // still at the same revision, re-read the snapshot instead.
    void reloadDetail().then((result) => {
      if (result.data?.revision === revision) void reloadPreview();
    });
  }, [id, mismatch, reloadDetail, reloadPreview, revision, snapshot]);

  const analyzed = useMemo(
    () =>
      p
        ? analyzeProposal(p.operations, previews, {
            previewPending: previewBusy,
            previewError: waiting ? previewError : undefined,
            files: p.attachments ?? [],
            decided: p.status !== "submitted",
          })
        : null,
    [p, previews, previewBusy, previewError, waiting],
  );

  // Once decided, the bar leads to the next proposal still waiting, so review carries on from here.
  const nextWaiting = useData<Answer<"/api/v1/proposals">>(
    "/proposals?status=submitted&limit=2",
    undefined,
    { enabled: p !== undefined && !waiting },
  );
  const next = nextWaiting.data?.items.find((proposal) => proposal.id !== id);
  const scope = useMemo(() => proposalScope(snapshot?.operations), [snapshot]);
  if (!p || !analyzed)
    return (
      <>
        <ErrorMessage error={query.error} />
        <p>Loading proposal…</p>
      </>
    );
  const declared = analyzed.declared;
  const { summary, groups } = analyzed;
  const defaultExpanded = p.operations.length <= LARGE_PROPOSAL_THRESHOLD;
  const isGroupExpanded = (groupKey: string) =>
    groupOpenOverrides[groupKey] ?? defaultExpanded;
  const toggleGroup = (groupKey: string) =>
    setGroupOpenOverrides((prev) => ({
      ...prev,
      [groupKey]: !(prev[groupKey] ?? defaultExpanded),
    }));
  const expandAllGroups = () =>
    setGroupOpenOverrides(
      Object.fromEntries(groups.map((group) => [group.key, true])),
    );
  const collapseAllGroups = () =>
    setGroupOpenOverrides(
      Object.fromEntries(groups.map((group) => [group.key, false])),
    );
  // In a small proposal a record's one change needs no group to fold it into: its heading already
  // names the record, so it stands alone and the page fits more changes on a screen.
  const foldable = (group: (typeof groups)[number]) =>
    !defaultExpanded || group.items.length > 1;
  const foldableCount = groups.filter(foldable).length;
  const expandedCount = groups.filter(
    (group) => foldable(group) && isGroupExpanded(group.key),
  ).length;
  // The records that changed after the proposal was written, each named once: the record whose
  // revision the change checks (a step's roadmap, for a structural change), else its own target.
  const staleTargets = [
    ...new Map(
      (previews ?? [])
        .filter((preview) => preview.conflict)
        .map((preview) => preview.approvalTarget ?? preview.target)
        .filter((target): target is NonNullable<typeof target> => Boolean(target))
        .map((target) => [`${target.type}:${target.id}`, target] as const),
    ).values(),
  ];
  const stale = waiting && (previews ?? []).some((preview) => preview.conflict);
  // Approval is one click when the whole proposal is at most three field changes on records that
  // exist, with nothing structural; anything larger asks first (decided 2026-12-05, roadmap 1.3).
  // A status set without cascade changes one field of one step, so it counts as a field change.
  const oneClick =
    !stale &&
    !summary.incomplete &&
    summary.distinctFieldChanges <= ONE_CLICK_FIELDS &&
    analyzed.operations.every(
      (item) =>
        !item.isNewRecord &&
        !item.isStagedRecord &&
        (item.structuralChangeCount === 0 ||
          (item.operation.action === "progress.set" && item.operation.payload?.cascade !== true)),
    );
  const changeCount = `${p.operations.length} ${p.operations.length === 1 ? "change" : "changes"}`;
  const decide = async (verb: "approve" | "reopen" | "reject") => {
    if (deciding.current) return;
    deciding.current = true;
    setDecisionError(null);
    await action
      .mutateAsync(() =>
        commands.transitionProposal(id, verb, {
          revision: p.revision,
          reason: verb === "approve" ? "" : reason.trim(),
        }),
      )
      .then(() => {
        setDecision(null);
        setDecidedHere(verb);
      })
      .catch((error: unknown) => {
        // The server's revision check speaks to whoever wrote the record; say what it means here.
        if (error instanceof ApiError && error.code === "conflict") {
          setDecision(null);
          setDecisionError(
            "Nothing was applied: this proposal, or a record it changes, was edited after this page loaded. The page now shows what changed.",
          );
          void reloadDetail().then(() => reloadPreview());
        }
      })
      .finally(() => {
        deciding.current = false;
      });
  };
  return (
    <section>
      <button className="quiet back" onClick={onBack}>
        <Icon name="back" />
        {/* Its own element, so the icon is not the button's only child and stays inline. */}
        <span>Proposal list</span>
      </button>
      {/* Pinned above the changes: what the proposal is, what it changes, and the decision, so
          the actions stay in reach at every scroll position. */}
      <div className="decision-bar" role="region" aria-label="Decision">
        <div className="decision-bar-head">
          <h2 title={p.title}>{p.title}</h2>
          <p className="decision-scope">
            {p.operations.length} {p.operations.length === 1 ? "change" : "changes"}
            {scope && (
              <>
                {" "}to <StaleTarget target={scope.record} />
                {scope.others > 0 &&
                  ` and ${scope.others} other ${scope.others === 1 ? "record" : "records"}`}
              </>
            )}
          </p>
          {!waiting && (
            <p
              className={`proposal-result is-${p.status}`}
              role="status"
              tabIndex={-1}
              ref={result}
            >
              {resultText(p, decidedHere)}
            </p>
          )}
        </div>
        <div className="decision-bar-actions" ref={barActions}>
          {waiting ? (
            <>
              <div className="toolbar">
                {stale && (
                  <button
                    className="primary"
                    data-decision="reopen"
                    disabled={decision !== null}
                    aria-pressed={decision === "reopen"}
                    onClick={() => setDecision("reopen")}
                  >
                    Return to draft
                  </button>
                )}
                {/* While a confirm is open this stays where it was, but off, so a second click of
                    a double-click lands on nothing. */}
                <button
                  className={stale ? "" : "primary"}
                  data-decision="approve"
                  disabled={previewBusy || stale || decision !== null || action.isPending}
                  aria-pressed={decision === "approve"}
                  aria-describedby={stale ? `approve-off-${id}` : undefined}
                  onClick={() =>
                    oneClick ? void decide("approve") : setDecision("approve")
                  }
                >
                  Approve proposal
                </button>
                {!stale && (
                  <button
                    data-decision="reopen"
                    disabled={decision !== null}
                    aria-pressed={decision === "reopen"}
                    onClick={() => setDecision("reopen")}
                  >
                    Return to draft
                  </button>
                )}
                <button
                  data-decision="reject"
                  disabled={decision !== null}
                  aria-pressed={decision === "reject"}
                  onClick={() => setDecision("reject")}
                >
                  Reject proposal
                </button>
              </div>
              {stale && (
                <p className="muted" id={`approve-off-${id}`}>
                  Approve is off until the proposal matches the current records.
                </p>
              )}
            </>
          ) : next ? (
            <a className="button primary" href={"#review/" + next.id}>
              Next waiting proposal
            </a>
          ) : (
            nextWaiting.isSuccess && (
              <p className="muted">Nothing else is waiting.</p>
            )
          )}
        </div>
        {waiting && decision && (
          <div className="decision-confirm">
            <strong tabIndex={-1} ref={confirmQuestion}>
              {decision === "approve" ? (
                <>
                  Apply {changeCount}
                  {scope && (
                    <>
                      {" "}to <StaleTarget target={scope.record} />
                      {scope.others > 0 &&
                        ` and ${scope.others} other ${scope.others === 1 ? "record" : "records"}`}
                    </>
                  )}
                  ?
                </>
              ) : decision === "reopen" ? (
                `Return this proposal to draft and tell ${p.actorLabel}?`
              ) : (
                "Reject this proposal? Nothing in it is applied."
              )}
            </strong>
            {decision !== "approve" && (
              <label className="decision-reason-field">
                <span>
                  Reason <span className="muted">(optional; {p.actorLabel} reads it)</span>
                </span>
                <textarea
                  ref={reasonBox}
                  rows={2}
                  maxLength={4000}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              </label>
            )}
            <div className="toolbar">
              <button
                className={decision === "reject" ? "danger" : "primary"}
                disabled={
                  action.isPending ||
                  (decision === "approve" && (previewBusy || stale))
                }
                onClick={() => void decide(decision)}
              >
                {decision === "approve"
                  ? `Apply ${changeCount}`
                  : decision === "reopen"
                    ? "Confirm return to draft"
                    : "Confirm reject"}
              </button>
              <button
                onClick={() => {
                  keptReviewing.current = decision;
                  setDecision(null);
                }}
              >
                Keep reviewing
              </button>
            </div>
          </div>
        )}
        {decisionError ? (
          <p className="error decision-bar-error" role="alert">
            {decisionError}
          </p>
        ) : (
          action.error && (
            <div className="decision-bar-error">
              <ErrorMessage error={action.error} />
            </div>
          )
        )}
      </div>
      {waiting && guardrails.data && <ProposalGuardrails data={guardrails.data} />}
      {stale && (
        <p className="warning" role="status">
          Since this proposal was written,{" "}
          {staleTargets.length === 0 && "a record it changes"}
          {staleTargets.map((target, index) => (
            <Fragment key={`${target.type}:${target.id}`}>
              {index > 0 && (index === staleTargets.length - 1 ? " and " : ", ")}
              <StaleTarget target={target} />
            </Fragment>
          ))}{" "}
          {staleTargets.length > 1 ? "have" : "has"} changed, so approving
          would act on an out-of-date copy. Return it to draft:{" "}
          {p.actorLabel} is told to update it and submit it again. Or reject
          it.
        </p>
      )}
      <p className="muted">
        Proposed by {p.actorLabel}, {statusLabel(p)}, revision {p.revision}
      </p>
      <Directory proposal={p} />
      <Dates proposal={p} className="muted" />
      <Markdown text={p.rationale} />
      <h3>
        {p.status === "approved" ? "Applied changes" : "Proposed changes"}
      </h3>
      {waiting && <ErrorMessage error={previewError} />}
      {mismatch && (
        <p className="warning" role="status">
          The proposal changed while its current values were loading.
          <button onClick={() => void reloadDetail().then(() => reloadPreview())}>
            Refresh current values
          </button>
        </p>
      )}
      {p.operations.length > 0 && (
        <ProposalSummaryBar
          summary={summary}
          groupCount={foldableCount}
          expandedCount={expandedCount}
          onExpandAll={expandAllGroups}
          onCollapseAll={collapseAllGroups}
        />
      )}
      {groups.map((group) => {
        const alone = !foldable(group);
        const expanded = alone || isGroupExpanded(group.key);
        const warningText = collapsedGroupWarning(group);
        return (
          <div
            className={
              alone ? "review-group alone" : expanded ? "review-group expanded" : "review-group"
            }
            key={group.key}
          >
            {!alone && (
              <button
                type="button"
                className="review-group-toggle"
                aria-expanded={expanded}
                onClick={() => toggleGroup(group.key)}
              >
                <span className="review-group-title">
                  {expanded ? "▾" : "▸"} {group.title}
                </span>
                <span className="review-group-meta">
                  {groupSummaryText(group)}
                </span>
              </button>
            )}
            {!expanded && warningText && (
              <p className="warning review-group-warning">{warningText}</p>
            )}
            {expanded && (
              <div className="review-group-body">
                {group.items.map((item) => (
                  <OperationDiff
                    key={item.index}
                    number={item.number}
                    action={item.operation.action}
                    payload={item.operation.payload}
                    files={p.attachments ?? []}
                    preview={item.preview}
                    previewPending={previewBusy}
                    analyzed={item}
                    valueLabel={p.status === "approved" ? "Set to" : "Proposed"}
                    priorDeliverable={(target) =>
                      priorDeliverableState(p.operations, item.index, target)
                    }
                    createdBy={(name) => {
                      const at = declared.get(name);
                      return at !== undefined && at < item.index
                        ? at + 1
                        : undefined;
                    }}
                  />
                ))}
              </div>
            )}
          </div>
        );
      })}
      {(p.attachments?.length ?? 0) > 0 && (
        <Files
          ownerType="proposal"
          ownerId={id}
          files={p.attachments ?? []}
          readOnly
        />
      )}
    </section>
  );
}
function groupSummaryText(group: OperationGroup): string {
  const nums = group.items.map((item) => item.number);
  const changeLabel =
    nums.length === 1 ? `Change ${nums[0]}` : `Changes ${nums.join(", ")}`;
  const actions = Array.from(
    new Set(group.items.map((item) => changeVerb(item.operation.action))),
  ).join(", ");
  const fields =
    group.changedFields.length > 0
      ? group.changedFields.slice(0, 4).map(fieldLabel).join(", ") +
        (group.changedFields.length > 4
          ? ` (+${group.changedFields.length - 4} more)`
          : "")
      : "no field changes";
  return `${changeLabel} · ${actions} · ${fields}`;
}

function collapsedGroupWarning(group: OperationGroup): string | null {
  const parts: string[] = [];
  for (const item of group.items) {
    if (item.isStale) {
      parts.push(
        `Change ${item.number}: changed after this proposal was written (revision ${String(item.operation.payload.revision)} then, ${String(item.preview?.currentRevision)} now)`,
      );
    } else if (item.isUnavailable) {
      parts.push(
        `Change ${item.number}: ${item.preview?.issue ?? "Target record not found"}`,
      );
    } else if (item.isInvalid) {
      parts.push(
        `Change ${item.number}: ${item.preview?.issue ?? "Malformed target"}`,
      );
    }
  }
  return parts.length > 0 ? parts.join("; ") : null;
}

function ProposalSummaryBar({
  summary,
  groupCount,
  expandedCount,
  onExpandAll,
  onCollapseAll,
}: {
  summary: ProposalDiffSummary;
  groupCount: number;
  expandedCount: number;
  onExpandAll: () => void;
  onCollapseAll: () => void;
}) {
  const allExpanded = groupCount > 0 && expandedCount === groupCount;
  const allCollapsed = expandedCount === 0;
  return (
    <section
      className="proposal-summary"
      aria-label="Proposal summary"
    >
      <div className="proposal-summary-stats">
        <span>
          <strong>{summary.totalOperations}</strong>{" "}
          {summary.totalOperations === 1 ? "operation" : "operations"}
        </span>
        <span>
          <strong>{summary.distinctRecords}</strong>{" "}
          {summary.distinctRecords === 1 ? "record" : "records"}
        </span>
        <span>
          <strong>{summary.distinctFieldChanges}</strong> changed{" "}
          {summary.distinctFieldChanges === 1 ? "field" : "fields"}
        </span>
        <span>
          <strong>{summary.structuralChanges}</strong> structural/lifecycle
        </span>
        {summary.staleTargets > 0 && (
          <span className="summary-flag warning-flag">
            <strong>{summary.staleTargets}</strong> stale
          </span>
        )}
        {summary.unavailableTargets > 0 && (
          <span className="summary-flag warning-flag">
            <strong>{summary.unavailableTargets}</strong> unavailable
          </span>
        )}
      </div>
      <div className="proposal-summary-actions">
        {summary.actionCounts.map(({ action, count }) => (
          <span className="badge" key={action}>
            {changeVerb(action)} × {count}
          </span>
        ))}
      </div>
      {summary.incomplete && summary.incompleteReason && (
        <p className="warning proposal-summary-incomplete">
          {summary.incompleteReason}
        </p>
      )}
      {groupCount > 0 && (
        <div className="toolbar proposal-summary-controls">
          <button
            type="button"
            className="quiet"
            disabled={allExpanded}
            onClick={onExpandAll}
          >
            Expand all
          </button>
          <button
            type="button"
            className="quiet"
            disabled={allCollapsed}
            onClick={onCollapseAll}
          >
            Collapse all
          </button>
          <span className="muted">
            {expandedCount} of {groupCount}{" "}
            {groupCount === 1 ? "group" : "groups"} expanded
          </span>
        </div>
      )}
    </section>
  );
}

function timestamp(value: string) {
  return <time dateTime={value}>{new Date(value).toLocaleString()}</time>;
}
// The directory the proposal's agent registered from, which says where it
// works; nothing when it named none.
function Directory({
  proposal: p,
}: {
  proposal: Pick<ProposalSummary, "actorDirectory">;
}) {
  if (!p.actorDirectory) return null;
  return (
    <p className="muted proposal-directory">
      Registered from <code>{p.actorDirectory}</code>
    </p>
  );
}
// Dated by its submission, or by its start until it is submitted; "updated"
// shows only for a change after that: an edit, a withdrawal or a decision.
/** What became of a decided proposal, said first so nobody reads its changes as still waiting. */
// The reason the person gave for a return or a rejection, in their own words.
function DecisionReason({ text }: { text: string }) {
  return text ? <span className="decision-reason">Reason: {text}</span> : null;
}

function resultText(
  p: Pick<
    Proposal,
    "status" | "autoApproved" | "updatedAt" | "operations" | "actorLabel" | "decisionReason"
  >,
  decidedHere: "approve" | "reopen" | "reject" | null,
) {
  const at = timestamp(p.updatedAt);
  const changes = `${p.operations.length} ${p.operations.length === 1 ? "change" : "changes"}`;
  switch (p.status) {
    case "approved":
      return (
        <>
          {p.autoApproved ? "Approved automatically" : "Approved"} {at}; {changes} applied.
        </>
      );
    case "rejected":
      return (
        <>
          Rejected {at}; nothing was applied.
          <DecisionReason text={p.decisionReason} />
        </>
      );
    case "withdrawn":
      return <>Withdrawn by {p.actorLabel} {at}; nothing was applied.</>;
    case "draft":
      return decidedHere === "reopen" ? (
        <>
          Returned to draft {at}; {p.actorLabel} was told to update it and submit it again.
          <DecisionReason text={p.decisionReason} />
        </>
      ) : p.decisionReason ? (
        <>
          Returned to draft {at}; {p.actorLabel} has not submitted it again.
          <DecisionReason text={p.decisionReason} />
        </>
      ) : (
        <>A draft: {p.actorLabel} has not submitted it for review.</>
      );
    default:
      return <>{p.status}</>;
  }
}
// The kinds a record link can open; any other changed record is named without a link.
const LINKED_TYPES = new Set<string>([
  "item", "roadmap", "step", "repository", "ticket", "person", "resource", "question", "decision",
]);
function StaleTarget({
  target,
}: {
  target: { type: string; id: string; title: string | null; roadmapId?: string };
}) {
  const title = target.title ?? undefined;
  return LINKED_TYPES.has(target.type) ? (
    <ContextReference
      context={{ type: target.type as ContextRef["type"], id: target.id, title, roadmapId: target.roadmapId }}
    />
  ) : (
    <span title={target.id}>{title ?? `${target.type} ${target.id.slice(0, 8)}`}</span>
  );
}
function Dates({
  proposal: p,
  className,
}: {
  proposal: Pick<ProposalSummary, "submittedAt" | "createdAt" | "updatedAt">;
  className?: string;
}) {
  const since = p.submittedAt ?? p.createdAt;
  if (!since) return null;
  return (
    <p className={className}>
      {p.submittedAt ? "Submitted " : "Drafted "}
      {timestamp(since)}
      {p.updatedAt && Date.parse(p.updatedAt) > Date.parse(since) && (
        <> · updated {timestamp(p.updatedAt)}</>
      )}
    </p>
  );
}
function priorDeliverableState(
  operations: Operation[],
  beforeIndex: number,
  target: string,
) {
  let state: Record<string, unknown> | undefined;
  for (const operation of operations.slice(0, beforeIndex)) {
    if (
      operation.action === "deliverable.create" &&
      operation.payload.id === target
    ) {
      state = { ...operation.payload };
    } else if (
      operation.action === "deliverable.update" &&
      operation.payload.id === target &&
      state
    ) {
      state = { ...state, ...operation.payload };
    }
  }
  return state;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function OperationDiff({
  number,
  action,
  payload,
  files,
  priorDeliverable,
  createdBy,
  preview,
  previewPending,
  analyzed,
  valueLabel = "Proposed",
}: {
  number?: number;
  action: string;
  payload: Record<string, unknown>;
  files?: Attachment[];
  priorDeliverable?: (target: string) => Record<string, unknown> | undefined;
  createdBy?: (name: string) => number | undefined;
  preview?: CurrentOperation;
  previewPending?: boolean;
  analyzed?: AnalyzedOperation;
  /** The heading over each field's new value: "Proposed" while waiting, "Set to" once applied. */
  valueLabel?: string;
}) {
  const computed = useMemo(
    () =>
      analyzed ??
      analyzeProposal(
        [{ action, payload }],
        preview ? [preview] : undefined,
        { previewPending, files },
      ).operations[0],
    [analyzed, action, payload, preview, previewPending, files],
  );
  const target = typeof payload.id === "string" ? payload.id : "";
  const creating = action.endsWith(".create");
  const before = preview?.current;
  const holder = preview?.registeredRepository;
  const created = preview?.state === "staged";
  const isNew = preview?.state === "new" || created;
  const comparableRevision = preview?.currentRevision;
  const stagedRevision = comparableRevision != null && comparableRevision !== before?.revision
    ? comparableRevision
    : undefined;
  const blocker = action.startsWith("blocker.");
  const resource =
    action === "attachment.create"
      ? preview?.related?.find((record) => record.type === "resource")
      : undefined;
  const { hiddenFieldCount, hiddenNames, reviseDiff } = computed;
  // Reference ids read as the records they name, and a new roadmap's steps as a list; both
  // leave the field rows, and the raw values stay in the change's details.
  const named = namedReferences(payload, preview?.related);
  const detailKeys = named.detailKeys;
  const references = named.references.filter(
    ({ record }) => !(action === "attachment.create" && record.type === "resource"),
  );
  const newSteps =
    action === "roadmap.create" && Array.isArray(payload.steps) ? payload.steps : undefined;
  const reorderedRoadmaps =
    action === "roadmap.reorder" && Array.isArray(payload.roadmapIds)
      ? payload.roadmapIds.filter((value): value is string => typeof value === "string")
      : undefined;
  const visibleFields = computed.visibleFields.filter(
    (field) =>
      !detailKeys.has(field.key) &&
      !(newSteps && field.key === "steps") &&
      !(reorderedRoadmaps && field.key === "roadmapIds"),
  );
  const showNoFieldChanges =
    visibleFields.length === 0 &&
    references.length === 0 &&
    hiddenFieldCount > 0 &&
    !reviseDiff &&
    !reorderedRoadmaps;
  // The record's own name heads the change, unless all there is to show is an id.
  const recordTitle =
    computed.recordTitle !== action && !UUID.test(computed.recordTitle)
      ? computed.recordTitle
      : undefined;
  return (
    <article className="operation">
      <h4>
        {number ? `Change ${number}: ` : ""}
        {changeVerb(action)}
        {recordTitle && <span className="operation-record"> · {recordTitle}</span>}
      </h4>
      {isNew && !created && <p className="muted">New record</p>}
      {references.map(({ key, label, record }) => (
        <p className="diff-line" key={`ref-${key}`}>
          <strong>{label}</strong> <StaleTarget target={record} />
        </p>
      ))}
      {holder && (
        <Registered holder={holder} name={namesIn("id", payload.id)[0] ?? ""} />
      )}
      {preview?.scratchpadExists != null && (
        <p className="muted">
          {preview.scratchpadExists
            ? "This work item has a scratchpad: approval adds this note to its end."
            : "Approval starts this work item's scratchpad with this note."}
        </p>
      )}
      {action === "attachment.create" && files && (
        <EvidenceFile
          file={files.find((file) => file.id === payload.attachmentId)}
        />
      )}
      {resource && (
        <p className="muted">
          Resource{" "}
          {NAME.test(resource.id) ? (
            resource.title ?? resource.id
          ) : (
            <a href={`#resources/${encodeURIComponent(resource.id)}`}>
              {resource.title ?? resource.id}
            </a>
          )}
        </p>
      )}
      {created && (
        <p className="muted">
          An earlier change in this proposal creates this target, so it has no
          current value until approval.
        </p>
      )}
      {preview?.state === "invalid" && (
        <p className="warning">
          {preview.issue ?? "Malformed target: its current value was not loaded."}
        </p>
      )}
      {preview?.state === "unavailable" && (
        <ErrorMessage error={preview.issue ?? "Target record not found"} />
      )}
      {preview?.conflict && (
        <p className="warning">
          {action.startsWith("step.") && preview.approvalTarget?.type === "roadmap"
            ? "Its roadmap"
            : "This record"}{" "}
          changed after this proposal was written (revision{" "}
          {String(payload.revision)} then, {String(comparableRevision)} now).
        </p>
      )}
      {blocker && (
        <p>
          {action === "blocker.resolve" ? "Resolves a roadmap blocker" :
            action === "blocker.reopen" ? "Reopens a roadmap blocker" : "Edits a roadmap blocker"}
          {typeof before?.title === "string" && `: ${before.title}`}
        </p>
      )}
      {preview && (action.startsWith("todo_list.") || action.startsWith("todo_item.")) && (
        <TodoOperationContext preview={preview} />
      )}
      {action.startsWith("deliverable.") && (
        <DeliverableOperationSummary
          action={action}
          payload={payload}
          current={before}
          staged={priorDeliverable?.(target)}
          stagedRevision={stagedRevision}
          files={files ?? []}
        />
      )}
      {hiddenNames.map(({ key, names, declares }) => (
        <NameNotes
          key={`hidden-${key}`}
          names={names}
          declares={declares}
          createdBy={createdBy}
        />
      ))}
      {reviseDiff && <RoadmapReviseStepsDiff diff={reviseDiff} />}
      {visibleFields.map((field) => (
        <FieldDiffRow
          key={field.key}
          field={field}
          creating={creating}
          previewPending={previewPending}
          createdBy={createdBy}
          valueLabel={valueLabel}
        />
      ))}
      {newSteps && <NewRoadmapSteps steps={newSteps} />}
      {reorderedRoadmaps && (
        <RoadmapReorderList
          ids={reorderedRoadmaps}
          beforeIds={
            Array.isArray(before?.roadmapIds)
              ? before.roadmapIds.filter((value): value is string => typeof value === "string")
              : undefined
          }
          related={preview?.related}
        />
      )}
      {showNoFieldChanges && (
        <p className="muted">
          No field changes ({hiddenFieldCount} unchanged{" "}
          {hiddenFieldCount === 1 ? "field" : "fields"} hidden).
        </p>
      )}
      <details className="operation-details">
        <summary>Details</summary>
        <dl>
          <dt>Action</dt>
          <dd>
            <code>{action}</code>
          </dd>
          {target && (
            <>
              <dt>Record id</dt>
              <dd>
                <code>{target}</code>
              </dd>
            </>
          )}
          {[...detailKeys].map((key) => (
            <Fragment key={key}>
              <dt>{key}</dt>
              <dd>
                <code>{displayValue(payload[key])}</code>
              </dd>
            </Fragment>
          ))}
        </dl>
      </details>
    </article>
  );
}

/** A new roadmap's steps by title, each under its parent, in place of the raw step list. */
function NewRoadmapSteps({ steps }: { steps: unknown[] }) {
  const entries = steps.filter(
    (step): step is Record<string, unknown> => typeof step === "object" && step !== null,
  );
  const children = (parent: unknown) =>
    entries.filter((step) => (step.parentId ?? null) === parent);
  const known = new Set(entries.map((step) => step.id));
  // A step whose parent is not in the list (or names none) starts a branch at the top.
  const roots = entries.filter(
    (step) => step.parentId == null || !known.has(step.parentId),
  );
  const branch = (list: Record<string, unknown>[], depth: number): ReactNode =>
    list.length > 0 && depth < 20 ? (
      <ol>
        {list.map((step, index) => (
          <li key={typeof step.id === "string" ? step.id : index}>
            {typeof step.title === "string" && step.title ? step.title : "Untitled step"}
            {step.id !== undefined && branch(children(step.id), depth + 1)}
          </li>
        ))}
      </ol>
    ) : null;
  return (
    <div className="new-roadmap-steps">
      <strong>
        {entries.length} {entries.length === 1 ? "step" : "steps"}
      </strong>
      {branch(roots, 0)}
    </div>
  );
}

/** A roadmap.reorder operation's proposed order by title, with each moved item's prior rank. */
function RoadmapReorderList({
  ids,
  beforeIds,
  related,
}: {
  ids: string[];
  beforeIds?: string[];
  related?: CurrentOperation["related"];
}) {
  const titles = new Map(
    (related ?? [])
      .filter((record) => record.type === "roadmap")
      .map((record) => [record.id, record.title || record.id]),
  );
  const beforeRank = new Map((beforeIds ?? []).map((id, index) => [id, index + 1]));
  return (
    <div className="new-roadmap-steps">
      <strong>
        Proposed order ({ids.length} {ids.length === 1 ? "roadmap" : "roadmaps"})
      </strong>
      <ol>
        {ids.map((roadmapId, index) => {
          const prev = beforeRank.get(roadmapId);
          const label = titles.get(roadmapId) ?? roadmapId;
          return (
            <li key={roadmapId}>
              {NAME.test(roadmapId) ? (
                label
              ) : (
                <a href={`#roadmaps/${encodeURIComponent(roadmapId)}`}>{label}</a>
              )}
              {prev !== undefined && prev !== index + 1 && (
                <small className="muted"> (was #{prev})</small>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function FieldDiffRow({
  field,
  creating,
  previewPending,
  createdBy,
  valueLabel = "Proposed",
}: {
  field: FieldChange;
  creating: boolean;
  previewPending?: boolean;
  createdBy?: (name: string) => number | undefined;
  valueLabel?: string;
}) {
  const { key, beforeValue, afterValue, beforeMissing, isNewField } = field;
  const afterText = displayValue(afterValue);
  const parts =
    !isNewField && !beforeMissing
      ? diffWords(displayValue(beforeValue), afterText)
      : null;
  const hasRemoved = parts?.some((part) => part.kind === "removed") ?? false;
  const hasAdded = parts?.some((part) => part.kind === "added") ?? false;
  const beforeText = parts ? displayValue(beforeValue) : "";
  const label = fieldLabel(key);
  const names = namesIn(key, afterValue);
  const fits = (text: string) => text.length <= LONG_VALUE && !text.includes("\n");
  // A short value reads on one line: "Status: open → doing", or just the value when it is new.
  if (fits(afterText) && (isNewField || (parts && fits(beforeText)))) {
    return (
      <div className="diff-line">
        <strong>{label}</strong>{" "}
        {parts ? (
          <>
            <span className="visually-hidden">changes from </span>
            <span className="diff-old">
              {beforeText
                ? parts.map((part, idx) =>
                    part.kind === "added" ? null : part.kind === "removed" ? (
                      <del className="diff-del" key={idx}>{part.text}</del>
                    ) : (
                      <span key={idx}>{part.text}</span>
                    ),
                  )
                : "nothing"}
            </span>
            <span aria-hidden="true"> → </span>
            <span className="visually-hidden"> to </span>
            <span className="diff-new">
              {afterText
                ? parts.map((part, idx) =>
                    part.kind === "removed" ? null : part.kind === "added" ? (
                      <ins className="diff-ins" key={idx}>{part.text}</ins>
                    ) : (
                      <span key={idx}>{part.text}</span>
                    ),
                  )
                : "nothing"}
            </span>
          </>
        ) : (
          <span>{afterText}</span>
        )}
        <NameNotes names={names} declares={creating && key === "id"} createdBy={createdBy} />
      </div>
    );
  }
  const long = afterText.length > LONG_VALUE || afterText.includes("\n") || beforeText.length > LONG_VALUE;

  return (
    <div className={["diff-row", isNewField && "new", long && "long"].filter(Boolean).join(" ")}>
      <strong>{label}</strong>
      {/* A new record or unset staged field has nothing to compare with, so its values take the row. */}
      {!isNewField && (
        <div className="diff-before">
          <div className="diff-head">
            <small>Current</small>
            {hasRemoved && (
              <span
                className="diff-marker removed"
                title="Removed text"
                aria-label="Removed"
              >
                −
              </span>
            )}
          </div>
          <pre>
            {parts
              ? parts.map((part, idx) =>
                  part.kind === "added" ? null : part.kind === "removed" ? (
                    <del className="diff-del" key={idx}>
                      {part.text}
                    </del>
                  ) : (
                    <span key={idx}>{part.text}</span>
                  ),
                )
              : previewPending
                ? "Loading…"
                : "No current value"}
          </pre>
        </div>
      )}
      <div className="diff-after">
        <div className="diff-head">
          <small>{valueLabel}</small>
          {hasAdded && (
            <span
              className="diff-marker added"
              title="Added text"
              aria-label="Added"
            >
              +
            </span>
          )}
        </div>
        <pre>
          {parts
            ? parts.map((part, idx) =>
                part.kind === "removed" ? null : part.kind === "added" ? (
                  <ins className="diff-ins" key={idx}>
                    {part.text}
                  </ins>
                ) : (
                  <span key={idx}>{part.text}</span>
                ),
              )
            : afterText}
        </pre>
        <NameNotes
          names={names}
          declares={creating && key === "id"}
          createdBy={createdBy}
        />
      </div>
    </div>
  );
}
// A value up to this long, without a line break, reads inline; a longer one takes the full width.
const LONG_VALUE = 160;

const STEP_BADGE_LABELS: Record<StepReviseChange["kind"], string> = {
  added: "+ Added",
  changed: "~ Changed",
  moved: "↕ Moved",
  changed_and_moved: "~↕ Changed & moved",
  retired: "− Retired",
  restored: "↺ Restored",
};

function RoadmapReviseStepsDiff({ diff }: { diff: RoadmapReviseDiff }) {
  if (diff.currentStepsUnavailable) {
    return (
      <p className="muted">
        Current roadmap steps were unavailable for step-by-step comparison.
      </p>
    );
  }
  const summaryParts: string[] = [];
  if (diff.addedCount > 0) summaryParts.push(`${diff.addedCount} added`);
  if (diff.changedCount > 0) summaryParts.push(`${diff.changedCount} changed`);
  if (diff.movedCount > 0) summaryParts.push(`${diff.movedCount} moved`);
  if (diff.retiredCount > 0) summaryParts.push(`${diff.retiredCount} retired`);
  if (diff.restoredCount > 0) summaryParts.push(`${diff.restoredCount} restored`);
  const summaryLine =
    summaryParts.length > 0
      ? `Steps: ${summaryParts.join(" · ")}${diff.unchangedCount > 0 ? ` (${diff.unchangedCount} unchanged hidden)` : ""}`
      : `Steps: no step changes (${diff.unchangedCount} unchanged hidden)`;

  return (
    <section className="revise-steps" aria-label="Roadmap step changes">
      <p className="muted revise-steps-summary">{summaryLine}</p>
      {diff.changes.length > 0 && (
        <ul className="revise-step-list">
          {diff.changes.map((change) => (
            <li
              key={change.key}
              className={`revise-step revise-step-${change.kind}`}
            >
              <div className="revise-step-head">
                <span className={`revise-step-badge ${change.kind}`}>
                  {STEP_BADGE_LABELS[change.kind]}
                </span>
                {change.kind === "retired" ? (
                  <del className="diff-del">{change.title}</del>
                ) : change.kind === "added" ? (
                  <ins className="diff-ins">{change.title}</ins>
                ) : (
                  <strong>{change.title}</strong>
                )}
              </div>
              {change.parentChanged && (
                <p className="muted revise-step-move">
                  Moved from <strong>{change.parentBeforeLabel}</strong> to{" "}
                  <strong>{change.parentAfterLabel}</strong>
                </p>
              )}
              {!change.parentChanged && change.reordered && (
                <p className="muted revise-step-move">
                  Reordered under <strong>{change.parentAfterLabel}</strong>
                </p>
              )}
              {change.kind === "retired" && change.parentBeforeLabel && (
                <p className="muted revise-step-move">
                  Was under <strong>{change.parentBeforeLabel}</strong>
                </p>
              )}
              {change.kind === "added" && change.addedFields && (
                <div className="revise-step-fields">
                  {change.parentAfterLabel && (
                    <p className="muted revise-step-move">
                      Under <strong>{change.parentAfterLabel}</strong>
                    </p>
                  )}
                  {(["outcome", "description", "workClass", "repositoryIds"] as const).map(
                    (key) => {
                      const val = change.addedFields?.[key];
                      if (
                        val === undefined ||
                        val === null ||
                        val === "" ||
                        (Array.isArray(val) && val.length === 0)
                      ) {
                        return null;
                      }
                      return (
                        <FieldDiffRow
                          key={key}
                          field={{
                            key,
                            beforeValue: undefined,
                            afterValue: val,
                            hasBefore: false,
                            beforeMissing: false,
                            isNewField: true,
                          }}
                          creating={false}
                        />
                      );
                    },
                  )}
                </div>
              )}
              {change.fields.length > 0 && (
                <div className="revise-step-fields">
                  {change.fields.map((fieldDiff) => (
                    <FieldDiffRow
                      key={fieldDiff.key}
                      field={{
                        key: fieldDiff.key,
                        beforeValue: fieldDiff.beforeValue,
                        afterValue: fieldDiff.afterValue,
                        hasBefore: true,
                        beforeMissing: false,
                        isNewField: false,
                      }}
                      creating={false}
                    />
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function TodoOperationContext({ preview }: { preview: CurrentOperation }) {
  const roadmap = preview.related?.find((record) => record.type === "roadmap");
  const list = preview.target?.type === "todo_list"
    ? preview.target
    : preview.related?.find((record) => record.type === "todo_list");
  if (!roadmap) return null;

  const itemTitle = preview.target?.type === "todo_item" ? preview.target.title : null;
  const roadmapHref = `#roadmaps/${encodeURIComponent(roadmap.id)}/todos`;
  const roadmapTitle = roadmap.title || roadmap.id;
  const listTitle = list?.title || list?.id;
  const listHref = list && ![roadmap.id, list.id].some((id) => NAME.test(id))
    ? `${roadmapHref}/${encodeURIComponent(list.id)}`
    : null;
  return (
    <p className="muted">
      {itemTitle && <span>Item {itemTitle} &middot; </span>}
      {list && (
        <>List {listHref ? <a href={listHref}>{listTitle}</a> : listTitle} &middot; </>
      )}
      Roadmap {NAME.test(roadmap.id) ? roadmapTitle : <a href={roadmapHref}>{roadmapTitle}</a>}
    </p>
  );
}

function DeliverableOperationSummary({
  action,
  payload,
  current,
  staged,
  stagedRevision,
  files,
}: {
  action: string;
  payload: Record<string, unknown>;
  current?: Record<string, unknown> | null;
  staged?: Record<string, unknown>;
  stagedRevision?: number | null;
  files: Attachment[];
}) {
  const live = current as Partial<DeliverableDetail> | null | undefined;
  const data = { ...(live ?? {}), ...(staged ?? {}), ...payload } as Record<
    string,
    unknown
  >;
  const target = String(payload.id ?? "");
  const roadmapId = String(data.roadmapId ?? "");
  const expected =
    typeof payload.revision === "number" ? payload.revision : undefined;
  const currentRevision = live?.revision;
  const comparableRevision =
    typeof stagedRevision === "number" ? stagedRevision : currentRevision;
  const revisionMismatch =
    stagedRevision === null ||
    (expected !== undefined &&
      comparableRevision !== undefined &&
      expected !== comparableRevision);
  const title = typeof data.title === "string" ? data.title : "this deliverable";
  const requirements = objectRows(data.requirements);
  const inputs = objectRows(data.inputs);
  const outputs = objectRows(data.outputs);
  const actionText: Record<string, string> = {
    "deliverable.create": "Creates a deliverable",
    "deliverable.update": "Updates a deliverable",
    "deliverable.submit": "Submits a deliverable for review",
    "deliverable.accept": "Accepts a deliverable",
    "deliverable.reopen": "Reopens a deliverable",
  };
  const kind = (reference: Record<string, unknown>) =>
    typeof reference.kind === "string" ? reference.kind : "reference";
  const referenceText = (reference: Record<string, unknown>) =>
    safeText(reference.label) || safeText(reference.url) || safeText(reference.id) || "Reference";
  const renderReference = (reference: Record<string, unknown>, index: number) => {
    const refKind = kind(reference);
    const label = referenceText(reference);
    if (refKind === "proposal_attachment") {
      const id = typeof reference.id === "string" && UUID.test(reference.id) ? reference.id : "";
      const file = id ? files.find((candidate) => candidate.id === id) : undefined;
      return <li key={`proof-${id || index}`}>{file ? <EvidenceFile file={file} /> : label}</li>;
    }
    const id = typeof reference.id === "string" ? reference.id : "";
    const url = typeof reference.url === "string" ? reference.url : "";
    const safeId = UUID.test(id) ? id : "";
    const availability = safeText(reference.availability);
    const href = availability === "unavailable" ? "" :
      refKind === "url" && reviewSafeUrl(url)
        ? url
        : refKind === "resource" && safeId
          ? `#resources/${encodeURIComponent(safeId)}`
          : refKind === "repository" && safeId
            ? `#repositories/${encodeURIComponent(safeId)}`
            : refKind === "attachment" && safeId
              ? download(`/attachments/${encodeURIComponent(safeId)}?download=1`)
              : "";
    return (
      <li key={`${refKind}:${id || url || index}`}>
        {href ? <a href={href}>{label}</a> : label} <small>{refKind}</small>
        {availability === "changed" && <small> Changed since linked</small>}
        {availability === "unavailable" && <small> Unavailable</small>}
        {Number.isInteger(reference.sourceRevision) && (
          <small> Source revision {String(reference.sourceRevision)}</small>
        )}
        {safeText(reference.sha256) && <small> SHA-256 {safeText(reference.sha256)}</small>}
      </li>
    );
  };
  const isNamed = namesIn("id", target).length > 0;
  const detailHref =
    !isNamed && UUID.test(target) && UUID.test(roadmapId)
      ? `#roadmaps/${encodeURIComponent(roadmapId)}/deliverables/${encodeURIComponent(target)}`
      : "";

  return (
    <section className="deliverable-proposal-summary">
      <p>
        <strong>{actionText[action] ?? action}</strong>
        {title !== "this deliverable" && <> · {title}</>}
      </p>
      {detailHref && <p><a href={detailHref}>Open deliverable</a></p>}
      {expected !== undefined && (
        <p className={revisionMismatch ? "warning" : "muted"}>
          Expected revision {expected}
          {currentRevision !== undefined && ` · current revision ${currentRevision}`}
          {stagedRevision !== undefined && stagedRevision !== null &&
            ` · after earlier proposal changes, revision ${stagedRevision}`}
          {stagedRevision === null && " · an earlier proposal change has an inconsistent revision"}
        </p>
      )}
      {typeof payload.reason === "string" && payload.reason && (
        <p>Reopen reason: {payload.reason}</p>
      )}
      {typeof payload.note === "string" && payload.note && (
        <p>Acceptance note: {payload.note}</p>
      )}
      {requirements.length > 0 && (
        <div>
          <strong>Checklist ({requirements.filter((item) => item.checked).length}/{requirements.length})</strong>
          <ul>
            {requirements.map((requirement, index) => (
              <li key={safeText(requirement.id) || `requirement-${index}`}>
                {requirement.checked === true ? "✓" : "○"} {safeText(requirement.text) || "Untitled requirement"}
                {safeText(requirement.verificationNote) && ` — ${safeText(requirement.verificationNote)}`}
                {objectRows(requirement.evidence).length > 0 && (
                  <ul>{objectRows(requirement.evidence).map((reference, refIndex) =>
                    renderReference(reference, refIndex),
                  )}</ul>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {(inputs.length > 0 || outputs.length > 0) && (
        <div className="deliverable-proposal-references">
          {inputs.length > 0 && <div><strong>Inputs</strong><ul>{inputs.map((reference, index) => renderReference(reference, index))}</ul></div>}
          {outputs.length > 0 && <div><strong>Outputs</strong><ul>{outputs.map((reference, index) => renderReference(reference, index))}</ul></div>}
        </div>
      )}
      {Array.isArray(data.stepIds) && data.stepIds.length > 0 && (
        <p>{data.stepIds.length} linked delivery step{data.stepIds.length === 1 ? "" : "s"}</p>
      )}
    </section>
  );
}

function objectRows(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter(
        (item): item is Record<string, unknown> =>
          item !== null && typeof item === "object" && !Array.isArray(item),
      )
    : [];
}

function safeText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function reviewSafeUrl(value: string) {
  try {
    const url = new URL(value);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

// A name stands for a record the same proposal creates, so say which change
// creates it, or, on the create itself, what the name is for.
function NameNotes({
  names,
  declares,
  createdBy,
}: {
  names: string[];
  declares: boolean;
  createdBy?: (name: string) => number | undefined;
}) {
  if (declares)
    return names.map((name) => (
      <p className="muted" key={name}>
        {name} names this new record for later changes in this proposal.
      </p>
    ));
  if (!createdBy) return null;
  return names.map((name) => {
    const by = createdBy(name);
    return by ? (
      <p className="muted" key={name}>
        {name}: created by change {by}
      </p>
    ) : (
      <p className="warning" key={name}>
        {name}: no earlier change in this proposal creates it, so approval
        fails.
      </p>
    );
  });
}
// The file a change attaches is a copy of one of the proposal's own files, so name it.
function EvidenceFile({ file }: { file?: Attachment }) {
  if (!file)
    return (
      <p className="warning">
        No file with this ID was uploaded to this proposal, so approval fails.
      </p>
    );
  const link = (
    <a href={download(`/attachments/${file.id}?download=1`)}>{file.name}</a>
  );
  if (file.removed)
    return (
      <p className="warning">
        {file.name} was removed: its proposal was closed long ago and its bytes
        were emptied.
      </p>
    );
  return file.archived ? (
    <p className="warning">
      {link} was archived from this proposal, so approval fails.
    </p>
  ) : (
    <p className="muted">
      Approval attaches a copy of {link} ({formatBytes(file.size)}), from this
      proposal’s files.
    </p>
  );
}
// Registering a remote that is already registered links to its record, so say
// which, and that a name the registration gives stands for that record.
function Registered({ holder, name }: { holder: Repository; name: string }) {
  const link = <a href={"#repositories/" + holder.id}>{holder.name}</a>;
  return holder.archived ? (
    <p className="warning">
      Registered as {link}, which is archived: recover it, or approval fails.
    </p>
  ) : (
    <p className="muted">
      Already registered as {link}: approval links to it and adds nothing
      {name && <>, so {name} stands for it in later changes</>}.
    </p>
  );
}
function ProposalGuardrails({ data }: { data: DispatchAdvisories }) {
  const flaggedRepos = (data.repositories ?? []).filter((r) => r.overWipCap);
  const multiRepo = data.multiRepoSteps ?? [];
  if (flaggedRepos.length === 0 && multiRepo.length === 0) {
    return null;
  }
  return (
    <aside
      className="warning exec-guardrails"
      role="region"
      aria-label="Execution guardrails"
    >
      <strong>Execution guardrails</strong>
      <ul>
        {flaggedRepos.map((repo) => (
          <li key={repo.repositoryId}>
            <a href={"#repositories/" + repo.repositoryId}>
              {repo.repositoryName}
            </a>
            :{" "}
            {repo.effectiveWipCap !== null
              ? `over WIP cap (${repo.activeWriters} writers, cap ${repo.effectiveWipCap}; ${repo.doingSteps} doing)`
              : `${repo.activeWriters} active writers`}
          </li>
        ))}
        {multiRepo.map((st) => (
          <li key={"multi-" + st.stepId}>
            <a href={`#roadmaps/${st.roadmapId}/${st.stepId}`}>
              {st.stepTitle}
            </a>{" "}
            touches {st.repositoryIds.length} repositories; consider splitting
            into single-repo child steps.
          </li>
        ))}
      </ul>
    </aside>
  );
}
