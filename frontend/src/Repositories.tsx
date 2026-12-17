import {
  DiagramLinks,
  countDiagramLinks,
  type Diagram,
} from "./Diagrams";
import { ReminderButton } from "./RecordReminders";
import { useEffect, useState } from "react";
import { contextStorageKey } from "./api";
import { useCollapsed, useData, useWrites } from "./hooks";
import { Fold } from "./ui/Fold";
import { commands } from "./commands";
import { Files } from "./sections/Files";
import { PeopleLinks } from "./sections/PeopleLinks";
import { RecoverRecords } from "./sections/RecoverRecords";
import { AddedLine, Empty, ErrorMessage } from "./ui/Messages";
import { Pager } from "./ui/Pager";
import { Coordination, OpenRuns } from "./Coordination";
import { RepositoryAgents } from "./RepositoryAgents";
import { RepositoryArticle } from "./RepositoryArticle";
import { RepositorySettings } from "./RepositorySettings";
import { RepositoryWork, linkedWorkPath } from "./RepositoryWork";
import { Tabs } from "./ui/Tabs";
import { RepositoryName } from "./RepositoryControls";
import { SlotSummaryPills } from "./RepositorySlots";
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
function RepositoryList() {
  const [archived, setArchived] = useState(false);
  const [offset, setOffset] = useState(0);
  const [q, setQ] = useState("");
  const [showRuns, setShowRuns] = useState(false);
  const [showActivity, setShowActivity] = useState(false);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [existing, setExisting] = useState<Repository | null>(null);
  const [added, setAdded] = useState<{ title: string; href: string } | null>(
    null,
  );
  const action = useWrites();
  const list = useData<Answer<"/api/v1/repositories">>(
    `/repositories?archived=${archived}&limit=200&offset=${offset}&q=${encodeURIComponent(q)}`,
  );
  return (
    <>
      <header>
        <h1>Repositories</h1>
      </header>
      <form
        className="quick-add"
        onSubmit={(e) => {
          e.preventDefault();
          setExisting(null);
          action.mutate(
            () =>
              commands.registerRepository({
                name: name.trim(),
                url: url.trim(),
                description: "",
              }),
            {
              onSuccess: (result) => {
                const registration = result as RepositoryRegistration;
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
                setName("");
                setUrl("");
              },
            },
          );
        }}
      >
        <input
          aria-label="Repository name"
          placeholder="Repository name…"
          required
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
        <AddedLine added={added} />
      </form>
      {existing && (
        <p className="warning" role="status">
          That remote is already registered as{" "}
          <a href={"#repositories/" + existing.id}>{existing.name}</a>.
        </p>
      )}
      <ErrorMessage error={action.error || list.error} />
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
      ) : !list.error && !list.data?.items.length ? (
        <Empty>
          {q.trim()
            ? `No ${archived ? "archived " : ""}repositories match “${q.trim()}”. Find looks in names, addresses, descriptions and articles.`
            : archived
              ? "No archived repositories."
              : "No repositories registered. Add one to connect work and reported activity."}
        </Empty>
      ) : null}
      {/* An index: repositories under where their remote lives, foundations first. Each row says
          what the repository is; running it is on its own page. */}
      {repositoryGroups(list.data?.items ?? []).map((group) => (
        <section
          className="repository-group"
          key={group.key}
          aria-labelledby={"repository-group-" + group.key}
        >
          <h2 id={"repository-group-" + group.key}>
            {group.label}{" "}
            <span className="count">{group.repositories.length}</span>
          </h2>
          <div className="work-list">
            {group.repositories.map((repo) => (
              <article className="work-row repository-row" key={repo.id}>
                <div>
                  <a className="item-title" href={"#repositories/" + repo.id}>
                    {repo.name}
                  </a>
                  {!repo.mergedInto && (
                    <>
                      {repo.tier != null && (
                        <span className="exec-pills">
                          <span className="exec-pill">Tier {repo.tier}</span>
                        </span>
                      )}
                      <SlotSummaryPills summary={repo.slotSummary} />
                    </>
                  )}
                  {repo.mergedInto ? (
                    <MergedInto id={repo.mergedInto} />
                  ) : (
                    repo.duplicateOf && <SameRemote id={repo.duplicateOf} />
                  )}
                  {/* Who registered a reviewed record is on its page. */}
                  {!repo.reviewed && <Registrant repo={repo} edit />}
                  <p className={repo.description ? undefined : "muted"}>
                    {excerpt(repo.description, 220) || "No description yet."}
                  </p>
                </div>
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
      <details onToggle={(e) => setShowRuns(e.currentTarget.open)}>
        <summary>Open agent runs</summary>
        {showRuns && <OpenRuns />}
      </details>
      <details onToggle={(e) => setShowActivity(e.currentTarget.open)}>
        <summary>Reported activity across repositories</summary>
        {showActivity && <Coordination />}
      </details>
    </>
  );
}
// What an agent registered for itself waits for the person, who confirms it here or edits it.
function Registrant({ repo, edit }: { repo: Repository; edit?: boolean }) {
  const action = useWrites();
  const by = repo.registeredBy;
  if (by?.kind !== "agent") return null;
  const agent = by.agentId ? (
    <a href={"#agents/" + by.agentId}>{by.label}</a>
  ) : (
    by.label
  );
  if (repo.reviewed || repo.mergedInto)
    return <small>Registered by {agent}</small>;
  return (
    <div className="warning">
      Registered by {agent} · unreviewed{" "}
      <button
        disabled={action.isPending}
        onClick={() =>
          action.mutate(() =>
            commands.confirmRepository(repo.id, { revision: repo.revision }),
          )
        }
      >
        Confirm
      </button>
      {edit && (
        <a className="button" href={"#repositories/" + repo.id}>
          Edit
        </a>
      )}
      <ErrorMessage error={action.error} />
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
