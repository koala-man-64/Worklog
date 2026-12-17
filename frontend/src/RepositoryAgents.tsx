import { useState } from "react";
import { ago } from "./Chats";
import { EndRun, ParticipationHistory } from "./Coordination";
import { useData } from "./hooks";
import { RepositoryBadges } from "./RepositoryControls";
import { RepositoryAgentSlots } from "./RepositorySlots";
import { ErrorMessage } from "./ui/Messages";
import { Pager } from "./ui/Pager";
import type { Answer, RepositoryDetail } from "./apiTypes";

const PAGE = 50;
const REFRESH = 30_000;

type Report = Answer<"/api/v1/participations">["items"][number];
type Update = Answer<"/api/v1/coordination-updates">["items"][number];

/** A moment as how long ago it was, with the full date and time on hover. */
function When({ at }: { at: string }) {
  return (
    <time dateTime={at} title={new Date(at).toLocaleString()}>
      {ago(at)}
    </time>
  );
}

/**
 * The agents in a repository, in one place: who holds its checkout slots and who waits for one,
 * what each agent reports doing here, and their latest updates. A merged record has no slots:
 * the record that answers for it took them.
 */
export function RepositoryAgents({ repo }: { repo: RepositoryDetail }) {
  return (
    <>
      {!repo.mergedInto && <RepositoryAgentSlots repo={repo} />}
      <Reports repositoryId={repo.id} />
      <Updates repositoryId={repo.id} />
    </>
  );
}

function Reports({ repositoryId }: { repositoryId: string }) {
  const [includeReleased, setIncludeReleased] = useState(false);
  const [offset, setOffset] = useState(0);
  const reports = useData<Answer<"/api/v1/participations">>(
    `/participations?repositoryId=${encodeURIComponent(repositoryId)}&includeReleased=${includeReleased}&limit=${PAGE}&offset=${offset}`,
    REFRESH,
  );
  return (
    <section aria-label="Agent reports">
      <div className="section-heading">
        <h2>
          Reports{" "}
          {reports.data && <span className="count">{reports.data.total}</span>}
        </h2>
        <label>
          <input
            type="checkbox"
            checked={includeReleased}
            onChange={(e) => {
              setIncludeReleased(e.target.checked);
              setOffset(0);
            }}
          />{" "}
          Show released reports
        </label>
      </div>
      <p className="muted">
        What agents say they are doing here. A report reserves nothing, and one
        with no word for two hours is marked stale.
      </p>
      <ErrorMessage error={reports.error} />
      {reports.isPending ? (
        <p>Loading reports…</p>
      ) : !reports.error && !reports.data?.items.length ? (
        <p className="muted">
          {includeReleased
            ? "No agent has reported working here."
            : "No agent reports working here now. Released reports may be available."}
        </p>
      ) : null}
      {(reports.data?.items ?? []).map((report) => (
        <ReportRow key={report.id} report={report} here={repositoryId} />
      ))}
      <Pager
        offset={offset}
        total={reports.data?.total ?? 0}
        onChange={setOffset}
        label="reports"
      />
    </section>
  );
}

/** One agent's report: a line of who and when, what it says it is doing and where, and its history on demand. */
function ReportRow({ report: p, here }: { report: Report; here: string }) {
  const mine = p.contexts.filter((c) => c.repositoryId === here);
  const elsewhere = p.contexts.filter((c) => c.repositoryId !== here);
  const branches = [...new Set(mine.map((c) => c.branch).filter(Boolean))];
  const state = p.releasedAt
    ? "Released"
    : p.stale
      ? "Stale report"
      : "Reported";
  return (
    <article
      className={
        "agent-report" +
        (p.releasedAt ? " is-released" : p.stale ? " is-stale" : "")
      }
    >
      <div className="agent-report-head">
        <strong>{p.run.displayName}</strong>
        <span className="badge">{state}</span>
        {branches.map((branch) => (
          <code key={branch}>{branch}</code>
        ))}
        <span className="muted">
          Last reported <When at={p.lastSeenAt} />
          {p.releasedAt && (
            <>
              {" "}
              · Released <When at={p.releasedAt} />
              {p.releaseReason ? ` (${p.releaseReason})` : ""}
            </>
          )}
        </span>
        {p.itemId && <a href={"#work/" + p.itemId}>Linked work item</a>}
        <span className="agent-report-end">
          <EndRun run={p.run} short />
        </span>
      </div>
      <p className="preserve-lines">
        {p.description || "No activity description reported."}
      </p>
      {mine.map((c, i) =>
        c.checkoutPath || c.worktreePath ? (
          <p key={i} className="muted agent-report-paths">
            {c.checkoutPath && (
              <span>
                Checkout <code>{c.checkoutPath}</code>
              </span>
            )}
            {c.worktreePath && (
              <span>
                Worktree <code>{c.worktreePath}</code>
              </span>
            )}
          </p>
        ) : null,
      )}
      {elsewhere.length > 0 && (
        <p className="muted">
          Also reported in{" "}
          <RepositoryBadges
            ids={elsewhere.flatMap((c) =>
              c.repositoryId ? [c.repositoryId] : [],
            )}
          />
        </p>
      )}
      <ParticipationHistory id={p.id} />
    </article>
  );
}

function Updates({ repositoryId }: { repositoryId: string }) {
  const [offset, setOffset] = useState(0);
  const feed = useData<Answer<"/api/v1/coordination-updates">>(
    `/coordination-updates?repositoryId=${encodeURIComponent(repositoryId)}&limit=${PAGE}&offset=${offset}`,
    REFRESH,
  );
  return (
    <section aria-label="Agent updates">
      <h2>
        Updates {feed.data && <span className="count">{feed.data.total}</span>}
      </h2>
      <ErrorMessage error={feed.error} />
      {feed.isPending ? (
        <p>Loading updates…</p>
      ) : !feed.error && !feed.data?.items.length ? (
        <p className="muted">No updates reported yet.</p>
      ) : null}
      {(feed.data?.items ?? []).map((update) => (
        <UpdateRow key={update.id} update={update} here={repositoryId} />
      ))}
      <Pager
        offset={offset}
        total={feed.data?.total ?? 0}
        onChange={setOffset}
        label="updates"
      />
    </section>
  );
}

/** One update: its kind, who posted it and when on a line, then what it says. A blocker stands out. */
function UpdateRow({ update, here }: { update: Update; here: string }) {
  const kind =
    update.kind === "blocker"
      ? "Blocker"
      : update.kind === "handoff"
        ? "Handoff"
        : "Update";
  const mine = update.contexts.filter((c) => c.repositoryId === here);
  const elsewhere = update.contexts.filter((c) => c.repositoryId !== here);
  const branches = [...new Set(mine.map((c) => c.branch).filter(Boolean))];
  return (
    <article
      className={
        "agent-report" + (update.kind === "blocker" ? " is-blocker" : "")
      }
    >
      <div className="agent-report-head">
        <strong>{kind}</strong>
        <span>{update.authorLabel}</span>
        {branches.map((branch) => (
          <code key={branch}>{branch}</code>
        ))}
        <span className="muted">
          <When at={update.createdAt} />
        </span>
        {update.itemId && <a href={"#work/" + update.itemId}>Work item</a>}
      </div>
      <p className="preserve-lines">{update.text}</p>
      {elsewhere.length > 0 && (
        <p className="muted">
          Also posted to{" "}
          <RepositoryBadges
            ids={elsewhere.flatMap((c) =>
              c.repositoryId ? [c.repositoryId] : [],
            )}
          />
        </p>
      )}
    </article>
  );
}
