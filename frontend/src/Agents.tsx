import { Fragment, useEffect, useId, useState, type ReactNode } from "react";
import { getDataContext } from "./api";
import { DependenciesPanel } from "./Dependencies";
import { Avatar } from "./Avatar";
import { useData } from "./hooks";
import { Empty, ErrorMessage } from "./ui/Messages";
import { Pager } from "./ui/Pager";
import { Coordination, EndRun, OpenRuns } from "./Coordination";
import { AgentProposals } from "./ProposalHistory";
import {
  exactDiscussionDate,
  formatDiscussionDate,
} from "./discussionFormatting";
import { REASONS as reasons } from "./tieReasons";
import type {
  AgentDetail,
  AgentSummary,
  Answer,
  RegistryRole,
  RegistryWork,
  TieReason,
} from "./apiTypes";

const PAGE = 50;
// The current agents come in one read; there are seldom more than a handful.
const CARDS = 200;
// A card names this many repositories and roadmaps; the agent's page lists them all.
const SHOWN = 8;
const REFRESH = 30_000;
function timestamp(value: string) {
  return <time dateTime={value}>{new Date(value).toLocaleString()}</time>;
}
const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
// Reports are provenance: a fresh one says the agent spoke lately, not that it is running.
const STATES = {
  reporting: "Reporting work",
  stale: "Stale reports",
  quiet: "No current reports",
  revoked: "Credential revoked",
} as const;
function tone(agent: AgentSummary): keyof typeof STATES {
  if (!agent.active) return "revoked";
  if (agent.working.some((work) => !work.stale)) return "reporting";
  return agent.working.length ? "stale" : "quiet";
}
const state = (agent: AgentSummary) => STATES[tone(agent)];
export function Agents({ selected }: { selected?: string }) {
  return selected ? <AgentView key={selected} id={selected} /> : <AgentList />;
}

// How the list was last left: its search, idle list, page and open row. Coming back, as from an
// agent's page, finds it as it was, with that agent's card open.
type ListView = {
  words: string;
  idleShown: boolean;
  offset: number;
  open: string | null;
};
let lastView: { context: string; view: ListView } | null = null;
function remembered(): ListView {
  return lastView?.context === getDataContext()
    ? lastView.view
    : { words: "", idleShown: false, offset: 0, open: null };
}
function remember(change: Partial<ListView>) {
  lastView = {
    context: getDataContext(),
    view: { ...remembered(), ...change },
  };
}
/**
 * Every agent in a table, most recently active first. It opens on the current ones: active in the
 * last two hours, holding a lease or waiting on a review. The rest, idle and revoked identities
 * among them, fold behind "Show idle (N)". A row opens the agent's card beneath it.
 */
function AgentList() {
  const [start] = useState(remembered);
  const [words, setWords] = useState(start.words);
  const [idleShown, setIdleShown] = useState(start.idleShown);
  const [offset, setOffset] = useState(start.offset);
  const [open, setOpen] = useState(start.open);
  const [runsShown, setRunsShown] = useState(false);
  const [activityShown, setActivityShown] = useState(false);
  useEffect(
    () => remember({ words, idleShown, offset, open }),
    [words, idleShown, offset, open],
  );
  const q = encodeURIComponent(words.trim());
  const current = useData<Answer<"/api/v1/agents">>(
    `/agents?current=true&limit=${CARDS}&q=${q}`,
    REFRESH,
  );
  const idle = useData<Answer<"/api/v1/agents">>(
    `/agents?current=false&limit=${PAGE}&offset=${offset}&q=${q}`,
    REFRESH,
    { enabled: idleShown },
  );
  const inactive = useData<Answer<"/api/v1/credentials/inactive">>(
    "/credentials/inactive",
    REFRESH,
  );
  const idleTotal = current.data?.idleTotal ?? 0;
  const nothingYet =
    !words.trim() && current.data?.currentTotal === 0 && idleTotal === 0;
  function toggle(id: string) {
    setOpen(open === id ? null : id);
  }
  return (
    <div className="bounded-screen">
      <header>
        <h1>Agents</h1>
      </header>
      <ErrorMessage error={current.error} />
      <ErrorMessage error={idle.error} />
      <ErrorMessage error={inactive.error} />
      {inactive.data && inactive.data.items.length > 0 && (
        <p>
          {count(inactive.data.items.length, "inactive credential")} eligible for
          cleanup in <a href="#settings">Settings</a>.
        </p>
      )}
      {nothingYet ? (
        <Empty>
          No agents yet. Create an agent credential in Settings; each agent gets
          a row here with what it is working on.
        </Empty>
      ) : (
        <div className="split agents-split">
          <div className="panel" role="region" aria-label="Agents">
            <div className="panel-head">
              <h2>
                Active now{" "}
                <span className="count">{current.data?.total ?? 0}</span>
              </h2>
              <input
                type="search"
                className="agents-find"
                aria-label="Find agents"
                placeholder="Find agents by name…"
                value={words}
                onChange={(e) => {
                  setWords(e.target.value);
                  setOffset(0);
                }}
              />
            </div>
            <div className="panel-body">
              {current.isPending ? (
                <p>Loading agents…</p>
              ) : current.data?.items.length ? (
                <AgentTable
                  label="Active agents"
                  agents={current.data.items}
                  open={open}
                  onToggle={toggle}
                />
              ) : (
                <p className="muted agents-none">
                  {words.trim()
                    ? "No active agent matches that name."
                    : "No agent is active now: none reported in the last two hours, holds a lease or waits on a review."}
                </p>
              )}
              {idleTotal > 0 && (
                <button
                  type="button"
                  className="agents-idle-toggle"
                  aria-expanded={idleShown}
                  onClick={() => setIdleShown(!idleShown)}
                >
                  {idleShown ? "Hide idle" : "Show idle"} ({idleTotal})
                </button>
              )}
              {idleShown && idleTotal > 0 && (
                <section aria-label="Idle agents">
                  {idle.isPending ? (
                    <p>Loading idle agents…</p>
                  ) : (
                    idle.data && (
                      <AgentTable
                        label="Idle agents"
                        agents={idle.data.items}
                        open={open}
                        onToggle={toggle}
                      />
                    )
                  )}
                  <Pager
                    offset={offset}
                    total={idle.data?.total ?? 0}
                    onChange={setOffset}
                    label="idle agents"
                    limit={PAGE}
                  />
                </section>
              )}
              {/* Across every agent: the runs still open, to end one left behind, and what they
                  report. Each is read when opened. */}
              <details
                className="agents-more"
                onToggle={(e) => setRunsShown(e.currentTarget.open)}
              >
                <summary>Open agent runs</summary>
                {runsShown && <OpenRuns />}
              </details>
              <details
                className="agents-more"
                onToggle={(e) => setActivityShown(e.currentTarget.open)}
              >
                <summary>Reported activity across repositories</summary>
                {activityShown && <Coordination />}
              </details>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
/** What an agent's row says it is working on: its reported work, else the leases it holds. */
function Doing({ agent }: { agent: AgentSummary }) {
  const work = agent.working.find((w) => !w.stale) ?? agent.working[0];
  if (work) {
    const more = agent.working.length - 1;
    const place = work.roadmap?.title ?? work.contexts[0]?.repositoryName;
    return (
      <>
        {work.item ? (
          <a href={"#work/" + work.item.id}>{work.item.title}</a>
        ) : (
          <span>Working{place ? " in " + place : ""}</span>
        )}
        {work.item && place && <small> · {place}</small>}
        {work.stale && <small> · stale report</small>}
        {more > 0 && <small> · {more} more</small>}
      </>
    );
  }
  if (agent.leases) {
    const held = agent.repositories.items.filter(
      (r) => r.current && r.via.includes("lease"),
    );
    return (
      <span>
        Holds {held.length ? held.map((r) => r.name).join(", ") : ""}
        {held.length ? "" : count(agent.leases, "lease")}
      </span>
    );
  }
  return <span className="muted">Nothing reported</span>;
}
/** A table of agents, one row each; a row's button opens its card in a row beneath it. */
function AgentTable({
  label,
  agents,
  open,
  onToggle,
}: {
  label: string;
  agents: AgentSummary[];
  open: string | null;
  onToggle: (id: string) => void;
}) {
  const id = useId();
  // A column of zeros says nothing: it shows once an agent in the table has a proposal waiting.
  const showWaiting = agents.some((agent) => agent.waitingProposals > 0);
  return (
    <table className="agents-table" aria-label={label}>
      <thead>
        <tr>
          <th scope="col">Agent</th>
          <th scope="col">Working on</th>
          <th scope="col">Last activity</th>
          {showWaiting && <th scope="col">Waiting proposals</th>}
        </tr>
      </thead>
      <tbody>
        {agents.map((agent) => {
          const opened = agent.id === open;
          const card = id + agent.id;
          return (
            <Fragment key={agent.id}>
              <tr className="agents-row" data-open={opened || undefined}>
                <th scope="row">
                  <button
                    type="button"
                    className="agents-row-toggle"
                    aria-expanded={opened}
                    aria-controls={opened ? card : undefined}
                    onClick={() => onToggle(agent.id)}
                  >
                    <Avatar name={agent.avatar} />
                    <span className="agents-row-name">
                      <span title={agent.label}>{agent.label}</span>
                      <small>
                        {agent.providers.join(", ") || "Provider unspecified"}
                      </small>
                    </span>
                    <span
                      className={"rolodex-dot " + tone(agent)}
                      title={state(agent)}
                    />
                    <span className="visually-hidden">{state(agent)}</span>
                  </button>
                </th>
                <td className="agents-doing">
                  <Doing agent={agent} />
                </td>
                <td className="agents-when">
                  {agent.lastActivityAt ? (
                    <time
                      dateTime={agent.lastActivityAt}
                      title={exactDiscussionDate(agent.lastActivityAt)}
                    >
                      {formatDiscussionDate(agent.lastActivityAt)}
                    </time>
                  ) : (
                    <span className="muted">No activity yet</span>
                  )}
                </td>
                {showWaiting && (
                  <td className="agents-waiting">
                    {agent.waitingProposals ? (
                      <a href="#review">{agent.waitingProposals}</a>
                    ) : (
                      <span className="muted">0</span>
                    )}
                  </td>
                )}
              </tr>
              {opened && (
                <tr className="agents-card-row">
                  <td colSpan={showWaiting ? 4 : 3} id={card}>
                    <AgentCard agent={agent} />
                  </td>
                </tr>
              )}
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}
/** The open card: who the agent is and what state it is in, then where its work took it. */
function AgentCard({ agent }: { agent: AgentSummary }) {
  const title = useId();
  const page = "#agents/" + agent.id;
  return (
    <article className="rolodex-card" aria-labelledby={title}>
      <header className="rolodex-card-head">
        <Avatar name={agent.avatar} size={56} />
        <div>
          <h2 id={title}>
            <a href={page}>{agent.label}</a>
          </h2>
          <AgentFacts agent={agent} />
          <p className="rolodex-card-state">
            <span className={"rolodex-dot " + tone(agent)} /> {state(agent)}
          </p>
        </div>
      </header>
      <div className="rolodex-card-ties">
        <CardTies
          title="Repositories"
          ties={agent.repositories}
          name={(repository) => repository.name}
          href={(repository) => "#repositories/" + repository.id}
          empty="No repositories yet."
          page={page}
        />
        <CardTies
          title="Roadmaps"
          ties={agent.roadmaps}
          name={(roadmap) => roadmap.title}
          href={(roadmap) => "#roadmaps/" + roadmap.id}
          empty="No roadmaps yet."
          page={page}
        />
      </div>
      {agent.working.length > 0 && (
        <div className="rolodex-card-section">
          <h3>Working now</h3>
          <WorkingOn work={agent.working} />
        </div>
      )}
      {agent.roles.length > 0 && (
        <div className="rolodex-card-section">
          <h3>Responsibilities</h3>
          <Roles roles={agent.roles} />
        </div>
      )}
      <footer className="rolodex-card-foot">
        <a href={page}>Open full record</a>
      </footer>
    </article>
  );
}
/** The repositories or roadmaps on a card: current ties first, each with when and why it is tied. */
function CardTies<T extends Tied>({
  title,
  ties,
  name,
  href,
  empty,
  page,
}: {
  title: string;
  ties: { items: T[]; total: number };
  name: (tie: T) => string;
  href: (tie: T) => string;
  empty: string;
  page: string;
}) {
  const shown = ties.items.slice(0, SHOWN);
  const rest = ties.total - shown.length;
  return (
    <section className="rolodex-ties" aria-label={title}>
      <h3>
        {title} <span className="count">{ties.total}</span>
      </h3>
      {shown.length ? (
        <ul>
          {shown.map((tie) => (
            <li key={tie.id}>
              <span className="rolodex-tie-name">
                <a href={href(tie)}>{name(tie)}</a>
                {tie.archived && <small> (archived)</small>}
              </span>
              {tie.current ? (
                <span className="rolodex-current">Current</span>
              ) : (
                tie.lastAt && (
                  <time
                    dateTime={tie.lastAt}
                    title={exactDiscussionDate(tie.lastAt)}
                  >
                    {formatDiscussionDate(tie.lastAt)}
                  </time>
                )
              )}
              <small className="rolodex-why">
                {tie.via.map((via) => reasons[via]).join(" · ")}
              </small>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">{empty}</p>
      )}
      {rest > 0 && (
        <a className="rolodex-more" href={page}>
          {rest} more on its page
        </a>
      )}
    </section>
  );
}
function AgentFacts({ agent }: { agent: AgentSummary }) {
  return (
    <p className="muted">
      {agent.providers.join(", ") || "Provider unspecified"} · {agent.openRuns}{" "}
      open of {count(agent.runCount, "run")} ·{" "}
      {count(agent.messageCount, "message")} ·{" "}
      {agent.lastActivityAt ? (
        <>Last active {timestamp(agent.lastActivityAt)}</>
      ) : (
        "No activity yet"
      )}
    </p>
  );
}
function WorkingOn({ work }: { work: RegistryWork[] }) {
  return work.length ? (
    <ul className="agent-work" aria-label="Reported work">
      {work.map((w) => (
        <li key={w.participationId}>
          {w.item ? (
            <>
              <span className="muted">Working on</span>
              <a href={"#work/" + w.item.id}>{w.item.title}</a>
            </>
          ) : (
            <span className="muted">Working in</span>
          )}
          {w.roadmap && (
            <a className="person-badge" href={"#roadmaps/" + w.roadmap.id}>
              {w.roadmap.title}
            </a>
          )}
          {w.contexts.map((context, i) => (
            <a
              className="person-badge"
              key={i}
              href={"#repositories/" + context.repositoryId}
            >
              {context.repositoryName || context.repositoryId}
              {context.branch ? " · " + context.branch : ""}
            </a>
          ))}
          <small>
            {w.runName} run · {w.stale ? "Stale report · " : ""}Last reported{" "}
            {timestamp(w.lastSeenAt)}
          </small>
          {w.description && <p className="preserve-lines">{w.description}</p>}
        </li>
      ))}
    </ul>
  ) : null;
}
function roleHref(role: RegistryRole) {
  if (role.contextType === "item") return "#work/" + role.contextId;
  if (role.contextType === "roadmap") return "#roadmaps/" + role.contextId;
  return role.roadmap
    ? `#roadmaps/${role.roadmap.id}/${role.contextId}`
    : "#roadmaps";
}
function Roles({ roles }: { roles: RegistryRole[] }) {
  return roles.length ? (
    <ul className="agent-work" aria-label="Responsibilities">
      {roles.map((role) => (
        <li key={role.id}>
          <span className="muted">{role.label} for</span>
          <a href={roleHref(role)}>{role.contextTitle}</a>
          {role.roadmap && role.contextType !== "roadmap" && (
            <a className="person-badge" href={"#roadmaps/" + role.roadmap.id}>
              {role.roadmap.title}
            </a>
          )}
        </li>
      ))}
    </ul>
  ) : null;
}
/** What every list of an agent's ties holds: the record, and why and when it is tied. */
type Tied = {
  id: string;
  archived: boolean;
  via: TieReason[];
  current: boolean;
  lastAt: string | null;
};
function TieList<T extends Tied>({
  title,
  ties,
  empty,
  children,
}: {
  title: string;
  ties: { items: T[]; total: number };
  empty: string;
  children: (tie: T) => ReactNode;
}) {
  return (
    <section className="agent-ties" aria-label={title}>
      <h3>{title}</h3>
      {!ties.items.length && <p className="muted">{empty}</p>}
      {ties.items.map((tie) => (
        <div className="line" key={tie.id}>
          <span className="agent-tie">
            {children(tie)}
            {tie.archived && <small> (archived)</small>}
          </span>
          <span className="person-badges">
            {tie.current && <span className="badge">Current</span>}
            {tie.via.map((via) => (
              <span className="badge" key={via}>
                {reasons[via]}
              </span>
            ))}
          </span>
          {tie.lastAt && <small>{timestamp(tie.lastAt)}</small>}
        </div>
      ))}
      {ties.total > ties.items.length && (
        <p className="muted">
          Showing {ties.items.length} of {ties.total}.
        </p>
      )}
    </section>
  );
}
function AgentView({ id }: { id: string }) {
  const query = useData<AgentDetail>(
    "/agents/" + encodeURIComponent(id),
    REFRESH,
  );
  // Back on the rolodex, this agent's card is the one open.
  useEffect(() => remember({ open: id }), [id]);
  const agent = query.data;
  if (!agent)
    return (
      <>
        <ErrorMessage error={query.error} />
        {query.isPending && <p>Loading agent…</p>}
      </>
    );
  return (
    <>
      <a className="back" href="#agents">
        All agents
      </a>
      <header className="title-row">
        <h1 className="agent-title">
          <Avatar name={agent.avatar} size={40} /> {agent.label}
        </h1>
        <span className="badge">{state(agent)}</span>
      </header>
      <AgentFacts agent={agent} />
      <p className="muted">
        Everything here comes from what this agent reported. Reports are not
        proof that a process is alive and become stale after two hours.
      </p>
      <section>
        <h2>Working now</h2>
        {agent.working.length ? (
          <WorkingOn work={agent.working} />
        ) : (
          <Empty>No current participation reported.</Empty>
        )}
      </section>
      <section>
        <h2>Responsibilities</h2>
        {agent.roles.length ? (
          <Roles roles={agent.roles} />
        ) : (
          <p className="muted">No responsibility roles owned.</p>
        )}
      </section>
      <DependenciesPanel target={{ type: "agent", id }} />
      <section>
        <h2>From its work</h2>
        <p className="muted">
          What its runs, participation, messages and roles tie it to.
        </p>
        <TieList
          title="Work items"
          ties={agent.workItems}
          empty="No work items."
        >
          {(item) => (
            <>
              <a href={"#work/" + item.id}>{item.title}</a>{" "}
              <small>{item.status}</small>
              {item.roadmap && (
                <a
                  className="person-badge"
                  href={"#roadmaps/" + item.roadmap.id}
                >
                  {item.roadmap.title}
                </a>
              )}
            </>
          )}
        </TieList>
        <TieList title="Roadmaps" ties={agent.roadmaps} empty="No roadmaps.">
          {(roadmap) => <a href={"#roadmaps/" + roadmap.id}>{roadmap.title}</a>}
        </TieList>
        <TieList
          title="Repositories"
          ties={agent.repositories}
          empty="No repositories."
        >
          {(repository) => (
            <a href={"#repositories/" + repository.id}>{repository.name}</a>
          )}
        </TieList>
        <TieList
          title="Tracked chats"
          ties={agent.chats}
          empty="No tracked chat carries a chat ID this agent reported."
        >
          {(chat) => (
            <>
              <a href={"#chats/" + chat.id}>{chat.title}</a>{" "}
              <small>
                {[chat.provider, chat.model].filter(Boolean).join(" · ") ||
                  "Provider unspecified"}{" "}
                · {chat.ownerTitle}
              </small>
            </>
          )}
        </TieList>
      </section>
      <section>
        <h2>Runs</h2>
        {!agent.runs.items.length && <p className="muted">No runs started.</p>}
        {agent.runs.items.map((run) => (
          <article className="line" key={run.id}>
            <strong>{run.displayName}</strong>
            <small>
              {run.provider || "Provider unspecified"}
              {run.createdAt && <> · Started {timestamp(run.createdAt)}</>}
              {run.endReason && <> · {run.endReason.replaceAll("_", " ")}</>}
            </small>
            {run.chats.map((chat) => (
              <a
                className="person-badge"
                key={chat.id}
                href={"#chats/" + chat.id}
              >
                {chat.title}
              </a>
            ))}
            {run.externalChatId && !run.chats.length && (
              <code>{run.externalChatId}</code>
            )}
            <EndRun run={run} />
          </article>
        ))}
        {agent.runs.total > agent.runs.items.length && (
          <p className="muted">
            Showing the latest {agent.runs.items.length} of {agent.runs.total}{" "}
            runs.
          </p>
        )}
      </section>
      <Activity id={id} />
      <AgentProposals id={id} />
      <section>
        <h2>Credentials</h2>
        {agent.credentials.map((credential) => (
          <div className="line" key={credential.id}>
            <strong>{credential.label}</strong>
            <small>
              {credential.registeredBy ? (
                <>
                  Registered by{" "}
                  <a href={"#agents/" + credential.registeredBy.id}>
                    {credential.registeredBy.label}
                  </a>
                </>
              ) : (
                "Issued"
              )}{" "}
              {credential.chatId && (
                <>
                  for chat <code>{credential.chatId}</code>{" "}
                </>
              )}
              {timestamp(credential.createdAt)} ·{" "}
              {credential.revoked ? "Revoked" : "Active"}
            </small>
          </div>
        ))}
        <p className="muted">
          Issue, rotate and revoke credentials in{" "}
          <a href="#settings">Settings</a>.
        </p>
      </section>
    </>
  );
}
function Activity({ id }: { id: string }) {
  const [offset, setOffset] = useState(0);
  const query = useData<Answer<"/api/v1/agents/{identity}/activity">>(
    `/agents/${encodeURIComponent(id)}/activity?limit=${PAGE}&offset=${offset}`,
    REFRESH,
  );
  return (
    <section aria-label="Messages and updates">
      <h2>Messages and updates</h2>
      <ErrorMessage error={query.error} />
      {query.isPending ? (
        <p>Loading activity…</p>
      ) : !query.error && !query.data?.items.length ? (
        <p className="muted">No messages or status updates yet.</p>
      ) : null}
      {(query.data?.items ?? []).map((activity) => (
        <article
          className="line agent-activity"
          key={activity.kind + activity.id}
        >
          {activity.kind === "message" ? (
            <p>
              <strong>Message</strong> in{" "}
              <a href={"#discussions/" + activity.discussionId}>
                {activity.discussionTitle}
              </a>{" "}
              · {timestamp(activity.createdAt)}
              {activity.chats.map((chat) => (
                <a
                  className="person-badge"
                  key={chat.id}
                  href={"#chats/" + chat.id}
                >
                  {chat.title}
                </a>
              ))}
            </p>
          ) : (
            <p>
              <strong>
                {activity.updateKind === "blocker"
                  ? "Blocker"
                  : activity.updateKind === "handoff"
                    ? "Handoff"
                    : "Update"}
              </strong>{" "}
              · {activity.runName} · {timestamp(activity.createdAt)}
              {activity.item && (
                <>
                  {" "}
                  ·{" "}
                  <a href={"#work/" + activity.item.id}>
                    {activity.item.title ?? "Work item"}
                  </a>
                </>
              )}
              {activity.contexts.map((context, i) => (
                <a
                  className="person-badge"
                  key={i}
                  href={"#repositories/" + context.repositoryId}
                >
                  {context.repositoryName || context.repositoryId}
                </a>
              ))}
            </p>
          )}
          <p className="preserve-lines">
            {activity.text}
            {activity.truncated ? "…" : ""}
          </p>
        </article>
      ))}
      <Pager
        offset={offset}
        total={query.data?.total ?? 0}
        onChange={setOffset}
        label="activity"
      />
    </section>
  );
}
