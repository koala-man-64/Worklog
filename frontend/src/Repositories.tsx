import { DiagramLinks } from "./Diagrams";
import { ReminderButton } from "./RecordReminders";
import { useState } from "react";
import { contextStorageKey } from "./api";
import { useCollapsed, useData, useWrites } from "./hooks";
import { Fold } from "./ui/Fold";
import { DependenciesPanel } from "./Dependencies";
import { commands } from "./commands";
import { BlockerReasonLink } from "./StepBlockers";
import { Files } from "./sections/Files";
import { PeopleLinks } from "./sections/PeopleLinks";
import { RecoverRecords } from "./sections/RecoverRecords";
import { DraftField, hasUnsavedDraft } from "./ui/DraftField";
import { AddedLine, Empty, ErrorMessage } from "./ui/Messages";
import { statusLabel } from "./ui/Status";
import { Pager } from "./ui/Pager";
import { Coordination, OpenRuns } from "./Coordination";
import { RepositoryArticle } from "./RepositoryArticle";
import { Tabs } from "./ui/Tabs";
import { LinkPicker } from "./LinkPicker";
import { RepositoryName, RepositoryPicker } from "./RepositoryControls";
import { RepositorySlotsSection, SlotSummaryPills } from "./RepositorySlots";
import { repositoryGroups } from "./repositoryGroups";
import { excerpt } from "./ui/excerpt";
import { workClassLabel } from "./RoadmapExecution";
import { canMove, classRuns } from "./queueOrder";
import type {
  Answer,
  Item,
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
  /** The tab of a repository's page its address names: "operations" or "activity". */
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
// Folding one record into another is the person's call; it cannot be undone.
function MergeInto({ source }: { source: Repository }) {
  const [q, setQ] = useState("");
  const [target, setTarget] = useState(source.duplicateOf ?? "");
  const choices = useData<Answer<"/api/v1/repositories">>(
    `/repositories?limit=50&q=${encodeURIComponent(q)}`,
  );
  const options = (choices.data?.items ?? []).filter(
    (repo) => repo.id !== source.id,
  );
  return (
    <details open={!!source.duplicateOf}>
      <summary>Merge into another repository</summary>
      <p className="muted">
        Merging moves this repository’s work and chat links, people, tickets,
        files, reported activity and updates to the other record, archives this
        one as merged, and makes its remote answer with the other. It cannot be
        undone.
      </p>
      <input
        aria-label="Find a repository to merge into"
        placeholder="Find repositories…"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      <select
        aria-label="Merge into"
        value={target}
        onChange={(e) => setTarget(e.target.value)}
      >
        <option value="">Choose a repository</option>
        {target && !options.some((repo) => repo.id === target) && (
          <option value={target}>Selected repository</option>
        )}
        {options.map((repo) => (
          <option key={repo.id} value={repo.id}>
            {repo.name}
            {repo.url ? ` · ${repo.url}` : ""}
          </option>
        ))}
      </select>
      <ErrorMessage error={choices.error} />
      {target && (
        <MergeConfirm key={target} source={source} targetId={target} />
      )}
    </details>
  );
}
function MergeConfirm({
  source,
  targetId,
}: {
  source: Repository;
  targetId: string;
}) {
  const target = useData<RepositoryDetail>("/repositories/" + targetId);
  const action = useWrites();
  const [confirm, setConfirm] = useState(false);
  const into = target.data;
  if (!into) return <ErrorMessage error={target.error} />;
  return confirm ? (
    <div className="decision">
      <strong>
        Merge {source.name} into {into.name}?
      </strong>
      <div className="toolbar">
        <button
          className="danger"
          disabled={action.isPending}
          onClick={() =>
            // The refetch shows this record merged and unmounts this control before a
            // mutate-level onSuccess would run, so follow the settled promise instead.
            action
              .mutateAsync(() =>
                commands.mergeRepository(source.id, {
                  revision: source.revision,
                  intoId: into.id,
                  intoRevision: into.revision,
                }),
              )
              .then(() => {
                location.hash = "repositories/" + into.id;
              })
              .catch(() => undefined)
          }
        >
          Confirm merge
        </button>
        <button onClick={() => setConfirm(false)}>Cancel</button>
      </div>
      <ErrorMessage error={action.error} />
    </div>
  ) : (
    <button onClick={() => setConfirm(true)}>Merge into {into.name}…</button>
  );
}
// A link lives on the work item, so linking from here replaces the item's own set under
// the revision it was read at: a change made elsewhere meanwhile is refused, not lost.
const linkedWorkPath = (id: string, offset: number) =>
  `/work-items?repositoryId=${encodeURIComponent(id)}&limit=50&offset=${offset}`;
function LinkedWork({
  repo,
  heading = true,
}: {
  repo: Repository;
  /** False inside a fold, which names the section. */
  heading?: boolean;
}) {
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
    <section>
      {heading && <h2>Linked work</h2>}
      <ErrorMessage error={work.error || action.error} />
      {work.isPending ? (
        <p>Loading linked work…</p>
      ) : !work.error && !work.data?.items.length ? (
        <Empty>No work linked to this repository.</Empty>
      ) : null}
      {(work.data?.items ?? []).map((item) => (
        <p className="line" key={item.id}>
          <span>
            <a href={"#work/" + item.id}>{item.title}</a> · {item.status}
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
  const owner = `/attachments?ownerType=repository&ownerId=${encodeURIComponent(repo.id)}`;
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
        <Empty>No files attached to this repository.</Empty>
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
function RepositoryDetail({ id, view }: { id: string; view?: string }) {
  const query = useData<RepositoryDetail>("/repositories/" + id);
  const action = useWrites();
  // The heading shows the name and the facts beside the article the remote; "Edit details" opens
  // their fields.
  const [editing, setEditing] = useState(false);
  // The tab showing follows the address when it changes, and a press at once.
  const [tab, setTab] = useState(view);
  const [named, setNamed] = useState(view);
  if (view !== named) {
    setNamed(view);
    setTab(view);
  }
  const repo = query.data;
  if (!repo)
    return (
      <>
        <ErrorMessage error={query.error} />
        {query.isPending && <p>Loading repository…</p>}
      </>
    );
  return (
    <>
      <a className="back" href="#repositories">
        All repositories
      </a>
      <header className="title-row">
        <h1>{repo.name}</h1>
        {/* A merge moves its reminders to the record that answers for this one. */}
        {!repo.mergedInto && (
          <ReminderButton
            targetType="repository"
            targetId={repo.id}
            archived={repo.archived}
          />
        )}
        {!repo.mergedInto && !repo.archived && (
          <button aria-pressed={editing} onClick={() => setEditing(!editing)}>
            Edit details
          </button>
        )}
        {!repo.mergedInto && (
          <button
            disabled={action.isPending}
            onClick={() =>
              action.mutate(() =>
                commands.setRepositoryArchived(id, !repo.archived, {
                  revision: repo.revision,
                }),
              )
            }
          >
            {repo.archived ? "Recover repository" : "Archive repository"}
          </button>
        )}
      </header>
      {repo.mergedInto ? (
        <MergedInto id={repo.mergedInto} />
      ) : (
        <>
          {repo.archived && (
            <p>
              Archived repository. Existing links, files and reports remain
              visible.
            </p>
          )}
          {repo.duplicateOf && <SameRemote id={repo.duplicateOf} />}
          {/* Who registered a reviewed record is among its facts. */}
          {!repo.reviewed && <Registrant repo={repo} />}
          <ErrorMessage error={action.error} />
          {(
            [
              ["name", "Repository name"],
              ["url", "Remote URL"],
            ] as const
          )
            .filter(
              ([field]) =>
                editing || hasUnsavedDraft(`repository-${field}-${id}`),
            )
            .map(([field, label]) => (
              <DraftField
                key={field}
                draftKey={`repository-${field}-${id}`}
                label={label}
                initial={repo[field]}
                revision={repo.revision}
                multiline={false}
                maxLength={field === "name" ? 200 : 2000}
                save={(value, revision) =>
                  commands.updateRepository(id, { revision, [field]: value })
                }
              />
            ))}
        </>
      )}
      {/* The article is what the page is for; running the repository and what agents report in
          it are a tab away, and read their data only once opened. The address names the tab, so
          a reload or a link lands on it. */}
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
            id: "operations",
            label: "Operations",
            panel: () => <RepositoryOperations repo={repo} />,
          },
          {
            id: "activity",
            label: "Activity",
            panel: () => <Coordination repositoryId={id} />,
          },
        ]}
      />
    </>
  );
}

// The article, then what Worklog holds beside it: the work, people, files and diagrams tied to
// the repository.
function RepositoryReference({ repo }: { repo: RepositoryDetail }) {
  const folds = useCollapsed(contextStorageKey("record-open", "repository"));
  // The first page of linked work, which the fold's own list reads too: its total is the count.
  const work = useData<Answer<"/api/v1/work-items">>(linkedWorkPath(repo.id, 0));
  return (
    <>
      <RepositoryArticle repo={repo} />
      <Fold
        id="work"
        label="Linked work"
        count={work.data?.total}
        folds={folds}
        level={2}
      >
        <LinkedWork repo={repo} heading={false} />
      </Fold>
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
        <Fold id="files" label="Files" folds={folds} level={2}>
          <RepositoryFiles repo={repo} heading={false} />
        </Fold>
      )}
      {!repo.mergedInto && (
        <Fold id="diagrams" label="Diagrams" folds={folds} level={2}>
          <DiagramLinks
            target={`repositories/${repo.id}`}
            start={{ title: repo.name, locked: repo.archived }}
            heading={false}
          />
        </Fold>
      )}
    </>
  );
}

// Running the repository: its checkout slots and policy, what it depends on, and its queue,
// which is the long part and so comes last.
function RepositoryOperations({ repo }: { repo: RepositoryDetail }) {
  const { data: queue, error } = useData<RepositoryQueue>(
    `/repositories/${repo.id}/queue`,
    30_000,
    { enabled: !repo.mergedInto },
  );
  const dependencies = (
    <DependenciesPanel
      target={{ type: "repository", id: repo.id }}
      disabled={repo.archived || !!repo.mergedInto}
    />
  );
  if (repo.mergedInto) return dependencies;
  return (
    <>
      <RepositorySlotsSection
        repo={repo}
        effectiveWipCap={
          queue?.wipCap === repo.wipCap ? queue?.effectiveWipCap : undefined
        }
        wipError={error}
      />
      <RepositoryExecutionPolicy repo={repo} />
      {dependencies}
      <MergeInto source={repo} />
      <RepositoryQueueSection repo={repo} queue={queue} />
    </>
  );
}

function RepositoryExecutionPolicy({ repo }: { repo: RepositoryDetail }) {
  const action = useWrites();
  const [tier, setTier] = useState(repo.tier != null ? String(repo.tier) : "");
  const initialUpstreams = repo.upstreamIds ?? [];
  const [upstreamIds, setUpstreamIds] = useState<string[]>(initialUpstreams);
  const downstreams = repo.downstreamIds ?? [];
  const parsedTier = tier === "" ? null : Number.parseInt(tier, 10);
  const upstreamsChanged =
    upstreamIds.length !== initialUpstreams.length ||
    upstreamIds.some((uid, idx) => uid !== initialUpstreams[idx]);
  const changed = parsedTier !== (repo.tier ?? null) || upstreamsChanged;

  return (
    <section aria-label="Execution policy">
      <h2>Execution policy</h2>
      <form
        className="roadmap-record-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!changed || action.isPending || repo.archived) return;
          action.mutate(() =>
            commands.updateRepository(repo.id, {
              revision: repo.revision,
              tier: parsedTier,
              upstreamIds: upstreamIds.filter((uid) => uid !== repo.id),
            }),
          );
        }}
      >
        <div className="exec-inline-fields">
          <label>
            Dependency tier
            <select
              aria-label="Dependency tier"
              disabled={repo.archived || action.isPending}
              value={tier}
              onChange={(e) => setTier(e.target.value)}
            >
              <option value="">Unset</option>
              <option value="1">Tier 1 (Foundation / Contracts)</option>
              <option value="2">Tier 2 (Services)</option>
              <option value="3">Tier 3 (Edge / UI)</option>
              <option value="4">Tier 4</option>
              <option value="5">Tier 5</option>
              <option value="6">Tier 6</option>
              <option value="7">Tier 7</option>
              <option value="8">Tier 8</option>
              <option value="9">Tier 9</option>
            </select>
          </label>
        </div>
        <RepositoryPicker
          label="Upstream repositories"
          value={upstreamIds}
          onChange={(ids) => setUpstreamIds(ids.filter((uid) => uid !== repo.id))}
          disabled={repo.archived || action.isPending}
        />
        {downstreams.length > 0 && (
          <p className="muted">
            Downstream consumers:{" "}
            {downstreams.map((cid, idx) => (
              <span key={cid}>
                {idx > 0 && ", "}
                <a href={"#repositories/" + cid}>
                  <RepositoryName id={cid} />
                </a>
              </span>
            ))}
          </p>
        )}
        <ErrorMessage error={action.error} />
        {!repo.archived && (
          <div className="toolbar">
            <button
              type="submit"
              className="primary"
              disabled={!changed || action.isPending}
            >
              Save execution policy
            </button>
          </div>
        )}
      </form>
    </section>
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
  if (!queue || !Array.isArray(queue.doing)) return null;

  const reorder = (index: number, delta: -1 | 1) => {
    if (!canMove(queue.queued, index, delta)) return;
    const ids = queue.queued.map((s) => s.id);
    const swap = index + delta;
    [ids[index], ids[swap]] = [ids[swap], ids[index]];
    action.mutate(() =>
      commands.reorderRepositoryQueue(repo.id, { stepIds: ids }),
    );
  };
  const runs = classRuns(queue.queued);

  return (
    <section aria-label="Execution queue">
      <h2>Execution queue</h2>
      <div className="exec-pills">
        <span className={"exec-pill" + (queue.overWipCap ? " is-warning" : "")}>
          {queue.effectiveWipCap !== null
            ? `WIP ${queue.activeWriters}/${queue.effectiveWipCap} writers · ${queue.doingCount} doing`
            : `${queue.activeWriters} writers · ${queue.doingCount} doing`}
        </span>
        {queue.parkedCount > 0 && (
          <span className="exec-pill">{queue.parkedCount} parked</span>
        )}
      </div>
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
                    <div className="exec-step-main">
                      <span className="status-dot doing" aria-hidden="true" />
                      <div className="exec-step-text">
                        <a href={`#roadmaps/${s.roadmapId}/${s.id}`}>
                          {s.title}
                        </a>
                        <BlockerReasonLink
                          summary={s.blockerSummary}
                          roadmapId={s.roadmapId}
                          stepId={s.id}
                        />
                        <small className="muted">
                          {s.roadmapTitle}
                          {s.workClass ? ` · ${workClassLabel(s.workClass)}` : ""}
                        </small>
                      </div>
                    </div>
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
              {runs.map((run) => (
                <div className="exec-queue-class" key={run.steps[0].step.id}>
                  {runs.length > 1 && (
                    <h4>
                      {workClassLabel(run.workClass)}{" "}
                      <span className="count">{run.steps.length}</span>
                    </h4>
                  )}
                  <ul className="exec-step-list">
                    {run.steps.map(({ step: s, index: idx }) => (
                      <li className="exec-step-item" key={s.id}>
                        <div className="exec-step-main">
                          <span
                            className="status-dot open"
                            aria-hidden="true"
                          />
                          <div className="exec-step-text">
                            <a href={`#roadmaps/${s.roadmapId}/${s.id}`}>
                              {s.title}
                            </a>
                            <small className="muted">
                              {s.roadmapTitle}
                              {runs.length === 1 && s.workClass
                                ? ` · ${workClassLabel(s.workClass)}`
                                : ""}
                            </small>
                          </div>
                        </div>
                        {!repo.archived && (
                          <div className="toolbar">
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
                </div>
              ))}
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
                    <div className="exec-step-main">
                      <span className="status-dot blocked" aria-hidden="true" />
                      <div className="exec-step-text">
                        <a href={`#roadmaps/${s.roadmapId}/${s.id}`}>
                          {s.title}
                        </a>
                        <BlockerReasonLink
                          summary={s.blockerSummary}
                          roadmapId={s.roadmapId}
                          stepId={s.id}
                        />
                        <small className="muted">{s.roadmapTitle}</small>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  );
}
