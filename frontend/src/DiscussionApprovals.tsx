import { useState } from "react";
import type { Schema } from "./apiTypes";
import { ApiError } from "./api";
import { commands } from "./commands";
import { formatDiscussionDate } from "./discussionFormatting";
import { useData, useWrites } from "./hooks";
import { Markdown } from "./ui/Markdown";
import { ErrorMessage } from "./ui/Messages";
import { Pager } from "./ui/Pager";

type Approval = Schema["DiscussionApproval"];
const APPROVAL_PAGE = 20;
const REFRESH_MS = 30_000;

function ApprovalCard({
  approval,
  reload,
  standalone = false,
}: {
  approval: Approval;
  reload: () => void;
  standalone?: boolean;
}) {
  const action = useWrites();
  const directLink = `#approvals/${approval.id}`;
  const titleId = `approval-title-${approval.id}`;
  function decide(outcome: Schema["ApprovalDecision"]["outcome"]) {
    action.mutate(
      () =>
        commands.decideApproval(approval.id, {
          revision: approval.revision,
          outcome,
        }),
      {
        onError: (error) => {
          if (error instanceof ApiError && error.status === 409) reload();
        },
      },
    );
  }
  return (
    <article className="approval-card" aria-labelledby={titleId}>
      {standalone ? (
        <h1 id={titleId}>{approval.title}</h1>
      ) : (
        <h3 id={titleId}>
          <a href={directLink}>{approval.title}</a>
        </h3>
      )}
      <p className="muted">
        Requested by {approval.requestedBy.label} ·{" "}
        {formatDiscussionDate(approval.requestedAt)}
      </p>
      <p role="status">
        {approval.status === "pending" ? (
          <strong>Pending approval</strong>
        ) : (
          <>
            <strong>
              {approval.status === "approved" ? "Approved" : "Rejected"}
            </strong>
            {approval.decidedAt && (
              <> · {formatDiscussionDate(approval.decidedAt)}</>
            )}
          </>
        )}
      </p>
      {approval.status === "pending" && (
        <div className="toolbar">
          <button
            className="primary"
            type="button"
            disabled={action.isPending}
            onClick={() => decide("approved")}
          >
            Approve
          </button>
          <button
            type="button"
            disabled={action.isPending}
            onClick={() => decide("rejected")}
          >
            Reject
          </button>
        </div>
      )}
      <ErrorMessage error={action.error} />
      <Markdown text={approval.scope} />
      {standalone && (
        <a href={`#discussions/${approval.discussionId}`}>View discussion</a>
      )}
    </article>
  );
}

export function ApprovalPage({ id }: { id: string }) {
  const query = useData<Approval>(`/approvals/${id}`, REFRESH_MS);
  if (query.isPending) return <p>Loading approval request…</p>;
  return (
    <section className="approval-page" aria-label="Approval request">
      <ErrorMessage error={query.error} />
      {query.data && (
        <ApprovalCard
          approval={query.data}
          reload={() => void query.refetch()}
          standalone
        />
      )}
    </section>
  );
}

export function DiscussionApprovals({ id }: { id: string }) {
  const [offset, setOffset] = useState(0);
  const [composing, setComposing] = useState(false);
  const [title, setTitle] = useState("");
  const [scope, setScope] = useState("");
  const query = useData<Schema["DiscussionApprovals"]>(
    `/discussions/${id}/approvals?offset=${offset}`,
    REFRESH_MS,
    { keepPrevious: false },
  );
  const action = useWrites();

  function closeRequest() {
    setComposing(false);
    setTitle("");
    setScope("");
    action.reset();
  }

  return (
    <section className="discussion-approvals" aria-label="Approval requests">
      {composing ? (
        <form
          className="approval-card approval-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (!title.trim() || !scope.trim() || action.isPending) return;
            action.mutate(
              () => commands.requestApproval(id, { title, scope }),
              {
                onSuccess: () => {
                  setOffset(0);
                  closeRequest();
                },
              },
            );
          }}
        >
          <label>
            Approval title
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              maxLength={1000}
              autoFocus
              required
            />
          </label>
          <label>
            Scope (Markdown)
            <textarea
              value={scope}
              onChange={(event) => setScope(event.target.value)}
              rows={4}
              maxLength={100000}
              required
            />
          </label>
          <ErrorMessage error={action.error} />
          <div className="toolbar">
            <button
              className="primary"
              disabled={!title.trim() || !scope.trim() || action.isPending}
            >
              Request approval
            </button>
            <button
              type="button"
              className="quiet"
              disabled={action.isPending}
              onClick={closeRequest}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <div className="toolbar">
          <button type="button" onClick={() => setComposing(true)}>
            Request approval
          </button>
        </div>
      )}
      <ErrorMessage error={query.error} />
      {query.data?.items.map((approval) => (
        <ApprovalCard
          key={approval.id}
          approval={approval}
          reload={() => void query.refetch()}
        />
      ))}
      <Pager
        offset={offset}
        total={query.data?.total ?? 0}
        limit={APPROVAL_PAGE}
        onChange={setOffset}
        label="approval requests"
      />
    </section>
  );
}
