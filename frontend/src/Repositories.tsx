import { DiagramLinks, countDiagramLinks, type Diagram } from "./Diagrams";
import { ReminderButton } from "./RecordReminders";
import { useEffect, useRef, useState } from "react";
import { contextStorageKey } from "./api";
import { useCollapsed, useData, useWrites } from "./hooks";
import { Fold } from "./ui/Fold";
import { commands } from "./commands";
import { Files } from "./sections/Files";
import { PeopleLinks } from "./sections/PeopleLinks";
import { RecoverRecords } from "./sections/RecoverRecords";
import { AddedLine, Empty, ErrorMessage } from "./ui/Messages";
import { Pager } from "./ui/Pager";
import { RepositoryAgents } from "./RepositoryAgents";
import { RepositoryArticle } from "./RepositoryArticle";
import { RepositorySettings } from "./RepositorySettings";
import { RepositoryWork, linkedWorkPath } from "./RepositoryWork";
import { Tabs } from "./ui/Tabs";
import { RepositoryName } from "./RepositoryControls";
import { repositoryGroups } from "./repositoryGroups";
import { excerpt } from "./ui/excerpt";
import type {
  Answer,
  Repository,
  RepositoryDetail,
  RepositoryQueue,
  RepositoryRegistration,
} from "./apiTypes";

export function Repositories({
  selected,
  view,
}: {
  selected?: string;
  /** The tab of a repository's page its address names: "work", "agents" or "settings". */
  view?: string;
}) {
  return selected ? (
    <RepositoryDetail key={selected} id={selected} view={view} />
  ) : (
    <RepositoryList />
  );
}
type ListedRepository = Answer<"/api/v1/repositories">["items"][number];
const plural = (n: number, one: string, many = one + "s") =>
  `${n} ${n === 1 ? one : many}`;
/** One an agent registered for itself, which waits for the person to confirm it. */
const awaitsConfirmation = (repo: Repository) =>
  !repo.reviewed && !repo.mergedInto && repo.registeredBy?.kind === "agent";
function RepositoryList() {
  const [archived, setArchived] = useState(false);
  const [offset, setOffset] = useState(0);
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  const [existing, setExisting] = useState<Repository | null>(null);
  const [added, setAdded] = useState<{ title: string; href: string } | null>(
    null,
  );
  const action = useWrites();
  const list = useData<Answer<"/api/v1/repositories">>(
    `/repositories?archived=${archived}&limit=200&offset=${offset}&q=${encodeURIComponent(q)}`,
  );
  const items = list.data?.items ?? [];
  // Closing the form puts the keyboard back on the button that opened it.
  const addButton = useRef<HTMLButtonElement>(null);
  const wasAdding = useRef(false);
  useEffect(() => {
    if (wasAdding.current && !adding) addButton.current?.focus();
    wasAdding.current = adding;
  }, [adding]);
  return (
    <>
      <header className="title-row">
        <h1>Repositories</h1>
        {!adding && (
          <button
            ref={addButton}
            className="primary"
            onClick={() => {
              setExisting(null);
              setAdded(null);
              setAdding(true);
            }}
          >
            Add repository
          </button>
        )}
      </header>
      {adding && (
        <AddRepository
          onCancel={() => setAdding(false)}
          onDone={(registration) => {
            const fresh = registration.created !== false;
            setExisting(fresh ? null : registration);
            // The list keeps its order, so the new row may be off screen: name it here.
            setAdded(
              fresh
                ? {
                    title: registration.name,
                    href: "#repositories/" + registration.id,
                  }
                : null,
            );
            setAdding(false);
          }}
        />
      )}
      <AddedLine added={added} />
      {existing && (
        <p className="warning" role="status">
          That remote is already registered as{" "}
          <a href={"#repositories/" + existing.id}>{existing.name}</a>.
        </p>
      )}
      <ErrorMessage error={action.error || list.error} />
      <ToConfirm repositories={items.filter(awaitsConfirmation)} />
      <div className="toolbar">
        <input
          aria-label="Find repositories"
          placeholder="Find repositories…"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOffset(0);
          }}
        />
        <label>
          <input
            type="checkbox"
            checked={archived}
            onChange={(e) => {
              setArchived(e.target.checked);
              setOffset(0);
            }}
          />{" "}
          Show archive
        </label>
      </div>
      {list.isPending ? (
        <p>Loading repositories…</p>
      ) : !list.error && !items.length ? (
        <Empty>
          {q.trim()
            ? `No ${archived ? "archived " : ""}repositories match “${q.trim()}”. Find looks in names, addresses, descriptions and articles.`
            : archived
              ? "No archived repositories."
              : "No repositories registered. Add one to connect work and reported activity."}
        </Empty>
      ) : null}
      {/* An index: repositories under where their remote lives, foundations first. A row is one
          line: the name, its tier, what is happening there now, and what it is. */}
      {repositoryGroups(items).map((group) => (
        <section
          className="repository-group"
          key={group.key}
          aria-labelledby={"repository-group-" + group.key}
        >
          <h2 id={"repository-group-" + group.key}>
            {group.label}{" "}
            <span className="count">{group.repositories.length}</span>
          </h2>
          <div className="repository-rows">
            {group.repositories.map((repo) => (
              <article className="repository-row" key={repo.id}>
                <span className="repository-row-name">
                  <a className="item-title" href={"#repositories/" + repo.id}>
                    {repo.name}
                  </a>
                  {awaitsConfirmation(repo) && (
                    <span className="badge">Unreviewed</span>
                  )}
                </span>
                <span className="repository-row-tier">
                  {!repo.mergedInto && repo.tier != null && (
                    <span className="exec-pill">Tier {repo.tier}</span>
                  )}
                </span>
                <span className="repository-row-now">
                  {!repo.mergedInto && !repo.archived && <Now repo={repo} />}
                </span>
                {repo.mergedInto ? (
                  <MergedInto id={repo.mergedInto} />
                ) : repo.duplicateOf ? (
                  <SameRemote id={repo.duplicateOf} />
                ) : (
                  <p
                    className={
                      "repository-row-about" +
                      (repo.description ? "" : " muted")
                    }
                  >
                    {excerpt(repo.description, 220) || "No description yet."}
                  </p>
                )}
                {/* Archive is on the repository's own page, as it is for work and roadmaps; the
                    archive keeps Recover on each row. */}
                {!repo.mergedInto && repo.archived && (
                  <button
                    disabled={action.isPending}
                    onClick={() =>
                      action.mutate(() =>
                        commands.setRepositoryArchived(repo.id, false, {
                          revision: repo.revision,
                        }),
                      )
                    }
                  >
                    Recover
                  </button>
                )}
              </article>
            ))}
          </div>
        </section>
      ))}
      <Pager
        offset={offset}
        total={list.data?.total ?? 0}
        limit={200}
        onChange={setOffset}
        label="repositories"
      />
    </>
  );
}
/** What is happening in a repository now, each count a link to the tab that lists it. A quiet
 *  repository says nothing: a column of "idle" would bury the rows that have something. */
function Now({ repo }: { repo: ListedRepository }) {
  const slots = repo.slotSummary;
  const page = "#repositories/" + repo.id;
  const parts = [
    repo.activeWriters > 0 && {
      text: plural(repo.activeWriters, "agent"),
      href: page + "/agents",
    },
    repo.doingCount > 0 && {
      text: `${repo.doingCount} doing`,
      href: page + "/work",
    },
    slots.queuedCount > 0 && {
      text: `${slots.queuedCount} waiting`,
      title: "Waiting for a checkout slot",
      href: page + "/agents",
    },
    slots.dirtyCount > 0 && {
      text: `${slots.dirtyCount} dirty`,
      title: plural(slots.dirtyCount, "slot") + " left with uncommitted work",
      href: page + "/agents",
      warning: true,
    },
    slots.configured &&
      slots.maxActiveLeases === 0 && {
        text: "frozen",
        title: "No checkout slots are allowed",
        href: page + "/settings",
        warning: true,
      },
  ].filter((part) => !!part);
  return (
    <>
      {parts.map((part, index) => (
        <span key={part.text}>
          {index > 0 && " · "}
          <a
            className={part.warning ? "is-warning" : undefined}
            href={part.href}
            title={part.title}
          >
            {part.text}
          </a>
        </span>
      ))}
    </>
  );
}
function AddRepository({
  onDone,
  onCancel,
}: {
  onDone: (registration: RepositoryRegistration) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const action = useWrites();
  return (
    <form
      className="quick-add"
      aria-label="Add a repository"
      onKeyDown={(e) => {
        if (e.key === "Escape") onCancel();
      }}
      onSubmit={(e) => {
        e.preventDefault();
        action.mutate(
          () =>
            commands.registerRepository({
              name: name.trim(),
              url: url.trim(),
              description: "",
            }),
          { onSuccess: (result) => onDone(result as RepositoryRegistration) },
        );
      }}
    >
      <input
        aria-label="Repository name"
        placeholder="Repository name…"
        required
        autoFocus
        maxLength={200}
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <input
        aria-label="Repository remote URL"
        placeholder="Remote URL (optional)…"
        maxLength={2000}
        value={url}
        onChange={(e) => setUrl(e.target.value)}
      />
      <button className="primary" disabled={!name.trim() || action.isPending}>
        Add repository
      </button>
      <button type="button" onClick={onCancel}>
        Cancel
      </button>
      <ErrorMessage error={action.error} />
    </form>
  );
}
/** What agents registered for themselves, at the top of the list until the person confirms each. */
function ToConfirm({ repositories }: { repositories: Repository[] }) {
  if (!repositories.length) return null;
  return (
    <section className="to-confirm" aria-label="Registrations to confirm">
      <strong>{plural(repositories.length, "registration")} to confirm</strong>
      <ul>
        {repositories.map((repo) => (
          <li key={repo.id}>
            <a href={"#repositories/" + repo.id}>{repo.name}</a>, registered by{" "}
            <RegisteredBy repo={repo} />{" "}
            <ConfirmRegistration repo={repo} named />
          </li>
        ))}
      </ul>
    </section>
  );
}
// What an agent registered for itself waits for the person, who confirms it or edits it.
function RegisteredBy({ repo }: { repo: Repository }) {
  const by = repo.registeredBy;
  if (!by) return null;
  return by.agentId ? (
    <a href={"#agents/" + by.agentId}>{by.label}</a>
  ) : (
    by.label
  );
}
function ConfirmRegistration({
  repo,
  named = false,
}: {
  repo: Repository;
  /** Among several registrations, the button says which one it confirms. */
  named?: boolean;
}) {
  const action = useWrites();
  return (
    <>
      <button
        disabled={action.isPending}
        aria-label={named ? "Confirm " + repo.name : undefined}
        onClick={() =>
          action.mutate(() =>
            commands.confirmRepository(repo.id, { revision: repo.revision }),
          )
        }
      >
        Confirm
      </button>
      <ErrorMessage error={action.error} />
    </>
  );
}
function Registrant({ repo }: { repo: Repository }) {
  if (repo.registeredBy?.kind !== "agent") return null;
  if (repo.reviewed || repo.mergedInto)
    return (
      <small>
        Registered by <RegisteredBy repo={repo} />
      </small>
    );
  return (
    <div className="warning">
      Registered by <RegisteredBy repo={repo} /> · unreviewed{" "}
      <ConfirmRegistration repo={repo} />
    </div>
  );
}
// Only an upgrade leaves two records on one remote.
function SameRemote({ id }: { id: string }) {
  return (
    <p className="warning">
      Same remote as{" "}
      <a href={"#repositories/" + id}>
        <RepositoryName id={id} />
      </a>
      : two records for one repository.
    </p>
  );
}
function MergedInto({ id }: { id: string }) {
  return (
    <p className="muted">
      Merged into{" "}
      <a href={"#repositories/" + id}>
        <RepositoryName id={id} />
      </a>
      , which now answers for its remote.
    </p>
  );
}
const repositoryFilesPath = (id: string) =>
  `/attachments?ownerType=repository&ownerId=${encodeURIComponent(id)}`;
// Documents kept with the repository, such as designs and runbooks. As with links, only an
// active record takes new ones; an archived record's files can still be archived and recovered.
function RepositoryFiles({
  repo,
  heading = true,
}: {
  repo: Repository;
  /** False inside a fold, which names the section. */
  heading?: boolean;
}) {
  const owner = repositoryFilesPath(repo.id);
  const active = useData<Answer<"/api/v1/attachments">>(owner);
  const archived = useData<Answer<"/api/v1/attachments">>(
    owner + "&archived=true",
  );
  return (
    <section>
      {heading && <h2>Files</h2>}
      <ErrorMessage error={active.error || archived.error} />
      {active.isPending ? (
        <p>Loading files…</p>
      ) : !active.error && !active.data?.items.length ? (
        <p className="muted">No files attached to this repository.</p>
      ) : null}
      <Files
        ownerType="repository"
        ownerId={repo.id}
        files={active.data?.items ?? []}
        attach={!repo.archived}
        heading={false}
      />
      <RecoverRecords
        groups={[
          {
            label: "Files",
            path: "attachments",
            records: archived.data?.items ?? [],
          },
        ]}
      />
    </section>
  );
}
/** The tabs of a repository's page, as its address names them; the article has no name there. */
const MOVED_TABS: Record<string, string> = {
  // Before the tabs were grouped by job, slots and reports were "operations" and "activity".
  operations: "agents",
  activity: "agents",
};
function RepositoryDetail({ id, view }: { id: string; view?: string }) {
  const query = useData<RepositoryDetail>("/repositories/" + id);
  const action = useWrites();
  const moved = view ? MOVED_TABS[view] : undefined;
  // An old address goes to the tab that holds its content now, and the address says so.
  useEffect(() => {
    if (moved) location.replace("#repositories/" + id + "/" + moved);
  }, [id, moved]);
  const named = moved ?? view;
  // The tab showing follows the address when it changes, and a press at once.
  const [tab, setTab] = useState(named);
  const [was, setWas] = useState(named);
  if (named !== was) {
    setWas(named);
    setTab(named);
  }
  const repo = query.data;
  const live = !!repo && !repo.mergedInto;
  // The strip under the title counts from these two, and the Work tab lists them.
  const queue = useData<RepositoryQueue>(`/repositories/${id}/queue`, 30_000, {
    enabled: live,
  });
  const work = useData<Answer<"/api/v1/work-items">>(
    linkedWorkPath(id, 0),
    undefined,
    {
      enabled: live,
    },
  );
  if (!repo)
    return (
      <>
        <ErrorMessage error={query.error} />
        {query.isPending && <p>Loading repository…</p>}
      </>
    );
  const address = "#repositories/" + id;
  return (
    <>
      <a className="back" href="#repositories">
        All repositories
      </a>
      <header className="title-row">
        <h1>{repo.name}</h1>
        {repo.discussionId && (
          <a className="button" href={"#discussions/" + repo.discussionId}>
            Discussion
          </a>
        )}
        {/* A merge moves its reminders to the record that answers for this one. */}
        {!repo.mergedInto && (
          <ReminderButton
            targetType="repository"
            targetId={repo.id}
            archived={repo.archived}
          />
        )}
      </header>
      {repo.mergedInto ? (
        <MergedInto id={repo.mergedInto} />
      ) : (
        <>
          {repo.archived && (
            <p>
              Archived repository. Existing links, files and reports remain
              visible.{" "}
              <button
                disabled={action.isPending}
                onClick={() =>
                  action.mutate(() =>
                    commands.setRepositoryArchived(id, false, {
                      revision: repo.revision,
                    }),
                  )
                }
              >
                Recover repository
              </button>
            </p>
          )}
          {repo.duplicateOf && <SameRemote id={repo.duplicateOf} />}
          {/* Who registered a reviewed record is among its facts. */}
          {!repo.reviewed && <Registrant repo={repo} />}
          <ErrorMessage error={action.error} />
          <StatusStrip
            repo={repo}
            queue={queue.data}
            workItems={work.data?.total}
            address={address}
          />
        </>
      )}
      {/* The article is what the page is for. The other tabs are grouped by what the person
          comes to do: see the work, see the agents, change a setting. Each reads its data only
          once opened, and the address names the tab, so a reload or a link lands on it. */}
      <Tabs
        label="Repository views"
        className="repository-tabs"
        selected={tab}
        onSelect={(next) => {
          setTab(next);
          location.hash =
            "repositories/" + id + (next === "article" ? "" : "/" + next);
        }}
        tabs={[
          {
            id: "article",
            label: "Article",
            panel: () => <RepositoryReference repo={repo} />,
          },
          {
            id: "work",
            label: "Work",
            panel: () => (
              <RepositoryWork
                repo={repo}
                queue={queue.data}
                queueError={queue.error}
              />
            ),
          },
          {
            id: "agents",
            label: "Agents",
            panel: () => <RepositoryAgents repo={repo} />,
          },
          // A merged record has nothing left to set: the record that answers for it has.
          ...(repo.mergedInto
            ? []
            : [
                {
                  id: "settings",
                  label: "Settings",
                  panel: () => (
                    <RepositorySettings
                      repo={repo}
                      queue={queue.data}
                      queueError={queue.error}
                    />
                  ),
                },
              ]),
        ]}
      />
    </>
  );
}

/**
 * What is happening in the repository, under its title on every tab: each count opens the tab
 * that lists what it counts.
 */
function StatusStrip({
  repo,
  queue,
  workItems,
  address,
}: {
  repo: RepositoryDetail;
  queue: RepositoryQueue | undefined;
  workItems: number | undefined;
  address: string;
}) {
  const slots = repo.slotSummary;
  // A repository with no slot policy has nothing to say about slots until one is held.
  const showSlots =
    !!slots &&
    (slots.configured || slots.activeCount > 0 || slots.queuedCount > 0);
  const counted = !!queue && Array.isArray(queue.doing);
  const plural = (n: number, one: string, many: string) =>
    `${n} ${n === 1 ? one : many}`;
  const zero = (n: number) => (n === 0 ? " is-zero" : "");
  return (
    <nav className="repository-status" aria-label="Repository status">
      {showSlots && (
        <a href={address + "/agents"}>
          {slots.maxActiveLeases === 0
            ? "Slots frozen"
            : `Slots ${slots.activeCount}/${slots.maxActiveLeases}`}
          {slots.queuedCount > 0 ? ` · ${slots.queuedCount} waiting` : ""}
          {slots.dirtyCount > 0 ? ` · ${slots.dirtyCount} dirty` : ""}
        </a>
      )}
      {counted && (
        <>
          <a
            className={
              (queue.overWipCap ? "is-warning" : "") + zero(queue.activeWriters)
            }
            href={address + "/agents"}
          >
            {plural(queue.activeWriters, "agent", "agents")} here
            {queue.effectiveWipCap !== null
              ? ` · cap ${queue.effectiveWipCap}`
              : ""}
          </a>
          <a className={zero(queue.doing.length)} href={address + "/work"}>
            {queue.doing.length} doing
          </a>
          <a className={zero(queue.queued.length)} href={address + "/work"}>
            {queue.queued.length} queued
          </a>
          <a
            className={
              (queue.blocked.length > 0 ? "is-warning" : "") +
              zero(queue.blocked.length)
            }
            href={address + "/work"}
          >
            {queue.blocked.length} blocked
          </a>
        </>
      )}
      {workItems !== undefined && (
        <a className={zero(workItems)} href={address + "/work"}>
          {plural(workItems, "work item", "work items")}
        </a>
      )}
    </nav>
  );
}

// The article, then what Worklog holds beside it: the people, files and diagrams tied to the
// repository. Its work is on the Work tab.
function RepositoryReference({ repo }: { repo: RepositoryDetail }) {
  const folds = useCollapsed(contextStorageKey("record-open", "repository"));
  const kept = !repo.mergedInto;
  // Each fold says how many it holds before it is opened. The files are the answer the fold
  // itself reads, so opening it asks nothing more.
  const files = useData<Answer<"/api/v1/attachments">>(
    repositoryFilesPath(repo.id),
    undefined,
    { enabled: kept },
  );
  const target = `repositories/${repo.id}`;
  const diagrams = useData<Diagram[]>(
    "/diagrams?target=" + encodeURIComponent(target),
    undefined,
    { enabled: kept },
  );
  return (
    <>
      <RepositoryArticle repo={repo} />
      {/* A merge moves every tie and file to the record that answers for this one. An archived
          record keeps its ties, and their roles, but takes no new one until it is recovered. */}
      {!repo.mergedInto && (
        <Fold
          id="people"
          label="People"
          count={(repo.people ?? []).length}
          folds={folds}
          level={2}
        >
          <PeopleLinks
            targetType="repository"
            targetId={repo.id}
            people={repo.people}
            canTie={!repo.archived}
            heading={false}
          />
        </Fold>
      )}
      {!repo.mergedInto && (
        <Fold
          id="files"
          label="Files"
          count={files.data?.items ? files.data.items.length : undefined}
          folds={folds}
          level={2}
        >
          <RepositoryFiles repo={repo} heading={false} />
        </Fold>
      )}
      {!repo.mergedInto && (
        <Fold
          id="diagrams"
          label="Diagrams"
          count={
            Array.isArray(diagrams.data)
              ? countDiagramLinks(diagrams.data, target)
              : undefined
          }
          folds={folds}
          level={2}
        >
          <DiagramLinks
            target={target}
            start={{ title: repo.name, locked: repo.archived }}
            heading={false}
            onChanged={() => void diagrams.refetch()}
          />
        </Fold>
      )}
    </>
  );
}
