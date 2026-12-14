import { ReminderButton } from "./RecordReminders";
import { Fragment, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { contextStorageKey, request, getDataContext } from "./api";
import { commands } from "./commands";
import { DependenciesPanel } from "./Dependencies";
import { useCollapsed, useCommand, useData, useWrites } from "./hooks";
import { Fold } from "./ui/Fold";
import { AgentChatsSection } from "./sections/AgentChats";
import { Files } from "./sections/Files";
import { GithubRefsSection } from "./sections/GithubRefs";
import { ChangeHistory } from "./sections/History";
import { LinksSection } from "./sections/Links";
import { Scratchpad } from "./sections/Notes";
import { PeopleLinks, PersonBadges } from "./sections/PeopleLinks";
import { RecoverRecords } from "./sections/RecoverRecords";
import { DraftField, hasUnsavedDraft } from "./ui/DraftField";
import { AddedLine, Empty, ErrorMessage } from "./ui/Messages";
import {
  ACTIVE_TITLE,
  ActiveBadge,
  ITEM_STATUSES,
  SHOWN_ITEM_STATUSES,
  type ShownStatus,
  statusLabel,
  StatusSelect,
} from "./ui/Status";
import { Pager } from "./ui/Pager";
import { Popover } from "./ui/Popover";
import type { Answer, Detail, ItemListed } from "./apiTypes";
import {
  RepositoryBadges,
  RepositoryPicker,
  RepositoryFilter,
} from "./RepositoryControls";
import { Coordination } from "./Coordination";
import { AppliedProposals } from "./ProposalHistory";
import { TicketsSection } from "./Tickets";
import { Icon } from "./icons";
import { RankButton, RankPicker, useRank } from "./StackRank";
import { StartSession } from "./StartSession";
import { ago } from "./Chats";
import { excerpt } from "./ui/excerpt";
/** The quick-add form; given a day, what it adds is planned or logged on that day. `onAdded` hears of
 * each item it adds. */
export function CreateItem({
  day,
  onAdded,
}: {
  day?: string;
  onAdded?: (item: { id: string }) => void;
}) {
  const [title, setTitle] = useState("");
  const [repositoryIds, setRepositoryIds] = useState<string[]>([]);
  const [mode, setMode] = useState("plan");
  const [added, setAdded] = useState<{ title: string; href: string } | null>(
    null,
  );
  const action = useCommand(commands.createItem);
  return (
    <form
      className="quick-add"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!title.trim()) return;
        await action
          .mutateAsync({
            title,
            description: "",
            day,
            worked: mode === "log",
            ...(repositoryIds.length ? { repositoryIds } : {}),
          })
          .then((item) => {
            setTitle("");
            setAdded({ title: item.title, href: "#work/" + item.id });
            onAdded?.(item);
          })
          .catch(() => undefined);
      }}
    >
      <input
        aria-label="New work item"
        placeholder={day ? "What matters today?" : "Capture a work item…"}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        maxLength={500}
      />
      {day && (
        <select
          aria-label="Capture mode"
          value={mode}
          onChange={(e) => setMode(e.target.value)}
        >
          <option value="plan">Plan work</option>
          <option value="log">Log work already performed</option>
        </select>
      )}
      <RepositoryPicker
        label="New work repositories"
        folded
        value={repositoryIds}
        onChange={setRepositoryIds}
        disabled={action.isPending}
      />
      <button className="primary" disabled={action.isPending || !title.trim()}>
        Add work
      </button>
      <ErrorMessage error={action.error} />
      <AddedLine added={added} />
    </form>
  );
}
export function Work({ selected }: { selected?: string }) {
  return selected ? <ItemDetail id={selected} /> : <WorkList />;
}
function WorkList() {
  const [archived, setArchived] = useState(false);
  // Any pressed state matches; none pressed shows every state. Active, the calculated status,
  // matches the work an agent is on, beside the status the person set.
  const [statuses, setStatuses] = useState<ShownStatus[]>([]);
  const [repositoryId, setRepositoryId] = useState("");
  const [personId, setPersonId] = useState("");
  const [view, setView] = useState("all");
  const [offset, setOffset] = useState(0);
  const [q, setQ] = useState("");
  const people = useData<Answer<"/api/v1/people">>("/people?archived=false");
  // In a fixed order, so the same states always make the same query.
  const statusQuery = SHOWN_ITEM_STATUSES.filter((s) => statuses.includes(s))
    .map((s) => "&status=" + s)
    .join("");
  const page = (from: number, limit: number) =>
    `/work-items?view=${view}&archived=${archived}&limit=${limit}&offset=${from}&q=${encodeURIComponent(q)}${statusQuery}${personId ? "&personId=" + encodeURIComponent(personId) : ""}${repositoryId ? "&repositoryId=" + encodeURIComponent(repositoryId) : ""}`;
  const list = useData<Answer<"/api/v1/work-items">>(page(offset, 100));
  const action = useWrites();
  const rank = useRank();
  // One row's rank picker is open at a time.
  const [ranking, setRanking] = useState<string | null>(null);
  // Reading the row beside one at a page's edge, before moving past it.
  const [seeking, setSeeking] = useState(false);
  const [seekError, setSeekError] = useState<unknown>(null);
  const items = list.data?.items ?? [];
  const total = list.data?.total ?? 0;
  const rankedCount = list.data?.rankedCount ?? 0;
  // People shows only when someone on this page is linked. Archive is on each item's own page; in
  // the archive, where nothing has a stack rank to move, Recover takes the Order column's place.
  const showPeople = items.some((item) => item.people.length > 0);
  const columns = showPeople ? 7 : 6;
  // Up and down move past the row shown beside this one, which a filter may leave a few ranks
  // away. At a page's edge that row is on the next or previous page, so it is read first; with
  // no row there at all, the item moves one rank.
  const move = async (index: number, delta: number) => {
    const item = items[index];
    if (!item.rank) return;
    setSeekError(null);
    let beside: ItemListed | undefined = items[index + delta];
    const at = offset + index + delta;
    if (!beside && at >= 0 && at < total) {
      setSeeking(true);
      try {
        beside = (await request<Answer<"/api/v1/work-items">>(page(at, 1)))
          .items[0];
      } catch (error) {
        setSeekError(error);
        return;
      } finally {
        setSeeking(false);
      }
    }
    const target = beside?.rank ?? item.rank + delta;
    if (target < 1 || target > rankedCount) return;
    rank.mutate({ id: item.id, rank: target, revision: item.revision });
  };
  const busy = action.isPending || rank.isPending || seeking || list.isFetching;
  const filterCount =
    Number(repositoryId !== "") +
    Number(personId !== "") +
    Number(view !== "all") +
    Number(archived);
  // A sheet: one row per item, one column per fact. From 900px wide it fills the window,
  // and its header row and its rank and title columns stay put while the rows scroll under them.
  return (
    <div className="bounded-screen work-screen">
      <header>
        <h1>Work</h1>
      </header>
      <CreateItem />
      <ErrorMessage
        error={list.error || action.error || rank.error || seekError}
      />
      <div className="work-grid">
        {/* The search and the states stay in view; where, who and which work are one menu away. */}
        <div className="toolbar work-filters">
          <div className="work-filters-find">
            <input
              aria-label="Filter work by text"
              placeholder="Find in work…"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setOffset(0);
              }}
            />
            <Popover
              label="Filter work"
              button={
                <>
                  Filters
                  {filterCount > 0 && (
                    <span className="count">{filterCount}</span>
                  )}
                </>
              }
              buttonLabel={
                filterCount > 0 ? `Filters, ${filterCount} on` : "Filters"
              }
              buttonClassName="quiet outline-filters-trigger"
            >
              {() => (
                <div className="outline-filters work-filters-menu">
                  <RepositoryFilter
                    value={repositoryId}
                    onChange={(id) => {
                      setRepositoryId(id);
                      setOffset(0);
                    }}
                  />
                  <select
                    aria-label="Filter by person"
                    value={personId}
                    onChange={(e) => {
                      setPersonId(e.target.value);
                      setOffset(0);
                    }}
                  >
                    <option value="">All people</option>
                    {people.data?.items?.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Work view"
                    value={view}
                    onChange={(e) => {
                      setView(e.target.value);
                      setOffset(0);
                    }}
                  >
                    <option value="all">All work</option>
                    <option value="backlog">Unscheduled backlog</option>
                  </select>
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
              )}
            </Popover>
            {filterCount > 0 && (
              <button
                type="button"
                className="quiet"
                onClick={() => {
                  setRepositoryId("");
                  setPersonId("");
                  setView("all");
                  setArchived(false);
                  setOffset(0);
                }}
              >
                Clear filters
              </button>
            )}
          </div>
          <div className="work-filters-state">
            <div
              className="status-toggles"
              role="group"
              aria-label="Filter status"
            >
              {SHOWN_ITEM_STATUSES.map((s) => (
                <button
                  key={s}
                  type="button"
                  title={s === "active" ? ACTIVE_TITLE : undefined}
                  aria-pressed={statuses.includes(s)}
                  onClick={() => {
                    setStatuses(
                      statuses.includes(s)
                        ? statuses.filter((other) => other !== s)
                        : [...statuses, s],
                    );
                    setOffset(0);
                  }}
                >
                  <span className={"status-dot " + s} aria-hidden="true" />
                  {statusLabel(s)}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="work-grid-body">
          <table aria-label="Work items">
            <colgroup>
              <col className="col-rank" />
              <col className="col-title" />
              <col className="col-status" />
              <col />
              {showPeople && <col className="col-people" />}
              <col className="col-repositories" />
              <col className={archived ? "col-archive" : "col-order"} />
            </colgroup>
            <thead>
              <tr>
                <th scope="col" className="cell-rank">
                  Rank
                </th>
                <th scope="col" className="cell-title">
                  Title
                </th>
                <th scope="col">Status</th>
                <th scope="col">Description</th>
                {showPeople && <th scope="col">People</th>}
                <th scope="col">Repositories</th>
                {/* The column of Recover buttons is named for screen readers; its buttons say it. */}
                {archived ? (
                  <th scope="col" aria-label="Recover" />
                ) : (
                  <th scope="col">Order</th>
                )}
              </tr>
            </thead>
            <tbody>
              {list.isPending ? (
                <tr>
                  <td colSpan={columns}>Loading work…</td>
                </tr>
              ) : !items.length ? (
                <tr>
                  <td colSpan={columns}>
                    <Empty>No work items yet. Add your first one above.</Empty>
                  </td>
                </tr>
              ) : (
                items.map((item, index) => (
                  <Fragment key={item.id}>
                    <tr className="work-row">
                      <td className="cell-rank">
                        <RankButton
                          item={item}
                          open={ranking === item.id}
                          disabled={busy}
                          onToggle={() =>
                            setRanking(ranking === item.id ? null : item.id)
                          }
                        />
                      </td>
                      <th scope="row" className="cell-title">
                        <a
                          className="item-title"
                          href={"#work/" + item.id}
                          title={item.title}
                        >
                          {item.title}
                        </a>
                      </th>
                      <td>
                        <div className="status-stack">
                          <StatusSelect
                            value={item.status}
                            options={ITEM_STATUSES}
                            onChange={(status) =>
                              action.mutate(() =>
                                commands.updateItem(item.id, {
                                  revision: item.revision,
                                  status,
                                }),
                              )
                            }
                          />
                          <ActiveBadge active={item.agentActive} />
                        </div>
                      </td>
                      <td className="cell-description">
                        <span
                          className={item.description ? undefined : "muted"}
                        >
                          {excerpt(item.description, 200) ||
                            "Ready for a next step"}
                        </span>
                      </td>
                      {showPeople && (
                        <td>
                          <PersonBadges people={item.people} />
                        </td>
                      )}
                      <td className="cell-repositories">
                        <RepositoryBadges ids={item.repositoryIds} />
                      </td>
                      <td>
                        {archived ? (
                          <button
                            className="quiet"
                            onClick={() =>
                              action.mutate(() =>
                                commands.setItemArchived(item.id, false, {
                                  revision: item.revision,
                                }),
                              )
                            }
                          >
                            Recover
                          </button>
                        ) : (
                          <div className="reorder">
                            <button
                              aria-label={"Move " + item.title + " up"}
                              onClick={() => void move(index, -1)}
                              disabled={!item.rank || item.rank === 1 || busy}
                            >
                              <Icon name="up" />
                            </button>
                            <button
                              aria-label={"Move " + item.title + " down"}
                              onClick={() => void move(index, 1)}
                              disabled={
                                !item.rank || item.rank >= rankedCount || busy
                              }
                            >
                              <Icon name="down" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                    {/* An open rank picker gets a row of its own under its item, so no column narrows it. */}
                    {ranking === item.id && item.rank && (
                      <tr className="rank-row">
                        <td colSpan={columns}>
                          <RankPicker
                            item={item}
                            rankedCount={rankedCount}
                            onClose={() => setRanking(null)}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="work-grid-foot">
          {/* One page says how many items there are; more pages say which show. */}
          {list.data && total <= 100 && offset === 0 && (
            <span>{`${total} work ${total === 1 ? "item" : "items"}`}</span>
          )}
          <Pager
            offset={offset}
            total={total}
            limit={100}
            onChange={setOffset}
            label="work"
            className="work-pager"
          />
        </div>
      </div>
    </div>
  );
}
export function ItemDetail({ id }: { id: string }) {
  const query = useData<Detail>("/work-items/" + id);
  const roads = useData<Answer<"/api/v1/roadmaps">>("/roadmaps?archived=false");
  const [selectedRoad, setSelectedRoad] = useState<string | null>(null);
  const item = query.data;
  const activeRoadId =
    selectedRoad ?? item?.roadmapId ?? item?.linkedStep?.roadmapId ?? "";
  // The picker needs each step's title, not the whole roadmap: the outline leaves out the text and
  // the retired steps. A work item on a retired step still names it, from its own linkedStep.
  const outlinePath = "/roadmaps/" + activeRoadId + "/outline";
  const selectedRoadmap = useQuery({
    queryKey: [getDataContext(), outlinePath],
    queryFn: () =>
      request<Answer<"/api/v1/roadmaps/{identity}/outline">>(outlinePath),
    enabled: !!activeRoadId,
  });
  const action = useWrites();
  const [ranking, setRanking] = useState(false);
  // The heading shows the title; "Rename" opens its field.
  const [renaming, setRenaming] = useState(false);
  const folds = useCollapsed(contextStorageKey("record-open", "item"));
  const [date, setDate] = useState("");
  if (!item)
    return (
      <>
        <ErrorMessage error={query.error} />
        <p>Loading work item…</p>
      </>
    );
  const patch = (fields: Record<string, unknown>) =>
    action.mutate(() =>
      commands.updateItem(id, { revision: item.revision, ...fields }),
    );
  return (
    <>
      <a className="back" href="#work">
        <Icon name="back" />
        All work
      </a>
      <header className="title-row">
        <h1>{item.title}</h1>
        <div className="toolbar">
          <RankButton
            item={item}
            open={ranking}
            onToggle={() => setRanking(!ranking)}
            suffix={"of " + item.rankedCount}
          />
          <StatusSelect
            value={item.status}
            options={ITEM_STATUSES}
            onChange={(status) => patch({ status })}
          />
          <ActiveBadge active={item.agentActive} />
          <ReminderButton
            targetType="item"
            targetId={id}
            archived={!!item.archived}
          />
          <button aria-pressed={renaming} onClick={() => setRenaming(!renaming)}>
            Rename
          </button>
          <button
            onClick={() =>
              action.mutate(() =>
                commands.setItemArchived(id, !item.archived, {
                  revision: item.revision,
                }),
              )
            }
          >
            {item.archived ? "Recover" : "Archive"}
          </button>
        </div>
        {ranking && item.rank && (
          <RankPicker
            item={item}
            rankedCount={item.rankedCount}
            onClose={() => setRanking(false)}
          />
        )}
      </header>
      <ErrorMessage error={action.error} />
      {(renaming || hasUnsavedDraft("item-title-" + id)) && (
        <DraftField
          draftKey={"item-title-" + id}
          label="Title"
          initial={item.title}
          revision={item.revision}
          multiline={false}
          save={(title, revision) =>
            commands.updateItem(id, { revision, title })
          }
        />
      )}
      <DraftField
        draftKey={"item-description-" + id}
        label="Description (Markdown)"
        initial={item.description}
        revision={item.revision}
        readFirst
        save={(description, revision) =>
          commands.updateItem(id, { revision, description })
        }
      />
      <div className="two-column">
        <section>
          <h3>Context</h3>
          <DraftField
            draftKey={"item-ado-" + id}
            label="Azure DevOps link"
            initial={item.adoUrl ?? ""}
            revision={item.revision}
            multiline={false}
            placeholder="https://dev.azure.com/…"
            save={(link, revision) =>
              commands.updateItem(id, { revision, adoUrl: link.trim() || null })
            }
          />
          {item.adoUrl && /^https?:\/\//i.test(item.adoUrl) && (
            <a href={item.adoUrl} target="_blank" rel="noreferrer">
              Open work item ↗
            </a>
          )}
          {item.boards && (
            <p className="muted">
              Azure Boards: <strong>{item.boards.state}</strong>
              {item.boards.workItemType && " · " + item.boards.workItemType}
              {" · checked " + ago(item.boards.fetchedAt) + ". "}
              Done follows Azure Boards.
            </p>
          )}
          <RepositoryPicker
            value={item.repositoryIds ?? []}
            onChange={(repositoryIds) => patch({ repositoryIds })}
            disabled={!!item.archived || action.isPending}
          />
          <label>
            Roadmap
            <select
              value={activeRoadId}
              onChange={(e) => {
                const nextRoad = e.target.value;
                setSelectedRoad(nextRoad);
                patch({ roadmapId: nextRoad || null, stepId: null });
              }}
            >
              <option value="">No linked roadmap</option>
              {activeRoadId &&
                !roads.data?.items.some((r) => r.id === activeRoadId) && (
                  <option value={activeRoadId}>
                    {item.linkedRoadmap?.title ??
                      item.linkedStep?.roadmapTitle ??
                      "Current linked roadmap"}
                  </option>
                )}
              {roads.data?.items.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.title}
                </option>
              ))}
            </select>
          </label>
          {item.linkedStep ? (
            <p>
              <a href={"#roadmaps/" + item.linkedStep.roadmapId}>
                {item.linkedStep.roadmapTitle} / {item.linkedStep.title}
              </a>
            </p>
          ) : (
            item.linkedRoadmap && (
              <p>
                <a href={"#roadmaps/" + item.linkedRoadmap.id}>
                  {item.linkedRoadmap.title}
                </a>
              </p>
            )
          )}
          <label>
            Roadmap step
            <select
              value={item.stepId ?? ""}
              onChange={(e) =>
                patch({
                  ...(activeRoadId ? { roadmapId: activeRoadId } : {}),
                  stepId: e.target.value || null,
                })
              }
            >
              <option value="">No linked step</option>
              {item.stepId &&
                !selectedRoadmap.data?.steps.some(
                  (s) => s.id === item.stepId,
                ) && (
                  <option value={item.stepId}>
                    {item.linkedStep?.title ?? "Current linked step"}
                  </option>
                )}
              {selectedRoadmap.data?.steps.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}
                </option>
              ))}
            </select>
          </label>
          <form
            className="inline"
            onSubmit={(e) => {
              e.preventDefault();
              action.mutate(() =>
                commands.upsertEntry(date, id, { revision: 0, planned: true }),
              );
            }}
          >
            <input
              aria-label="Schedule date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              required
            />
            <button>Plan for day</button>
          </form>
        </section>
      </div>
      <DependenciesPanel target={{ type: "item", id }} disabled={item.archived} />
      {/* The page is keyed by its item where it is mounted, so these sections take no key of their
          own: two siblings sharing one left a stale copy of a section on the page. */}
      <Coordination itemId={id} />
      <Scratchpad itemId={id} notes={item.notes} />
      <StartSession
        itemId={id}
        title={item.title}
        description={item.description}
        archived={!!item.archived}
        repositoryIds={item.repositoryIds ?? []}
      />
      <Fold
        id="people"
        label="People"
        count={item.people?.length ?? 0}
        folds={folds}
      >
        <PeopleLinks
          targetType="item"
          targetId={id}
          people={item.people}
          heading={false}
        />
      </Fold>
      <Fold
        id="links"
        label="Links"
        count={(item.links ?? []).filter((l) => !l.archived).length}
        folds={folds}
      >
        <LinksSection
          ownerType="item"
          ownerId={id}
          links={item.links}
          heading={false}
        />
      </Fold>
      <Fold
        id="chats"
        label="Agent chats"
        count={(item.chats ?? []).filter((c) => !c.archived).length}
        folds={folds}
      >
        <AgentChatsSection
          ownerType="item"
          ownerId={id}
          chats={item.chats}
          heading={false}
        />
      </Fold>
      <Fold
        id="github"
        label="GitHub commits & PRs"
        count={(item.github ?? []).filter((g) => !g.archived).length}
        folds={folds}
      >
        <GithubRefsSection
          ownerType="item"
          ownerId={id}
          github={item.github}
          chats={item.chats}
          heading={false}
        />
      </Fold>
      <Fold id="tickets" label="Tickets" folds={folds}>
        <TicketsSection
          itemId={id}
          disabled={!!item.archived}
          heading={false}
        />
      </Fold>
      {!!item.dailyEntries?.length && (
        <Fold
          id="daily"
          label="Daily record"
          count={item.dailyEntries.length}
          folds={folds}
        >
          {item.dailyEntries.map((entry) => (
            <div className="line" key={entry.id}>
              <a className="line-date" href={"#today/" + entry.date}>
                {entry.date}
              </a>
              <small>
                {[entry.planned && "Planned", entry.worked && "Worked"]
                  .filter(Boolean)
                  .join(", ")}
              </small>
              <span>{entry.outcome || "No outcome recorded"}</span>
            </div>
          ))}
        </Fold>
      )}
      <Fold
        id="files"
        label="Files"
        count={(item.attachments ?? []).filter((f) => !f.archived).length}
        folds={folds}
      >
        <Files
          ownerType="item"
          ownerId={id}
          files={item.attachments}
          heading={false}
        />
      </Fold>
      <RecoverRecords
        groups={[
          // Archived notes are read under the scratchpad: beside it, one could only be refused.
          { label: "Files", path: "attachments", records: item.attachments },
          { label: "Links", path: "links", records: item.links ?? [] },
          {
            label: "Agent chats",
            path: "chats",
            records: item.chats ?? [],
          },
          {
            label: "GitHub",
            path: "github",
            records: item.github ?? [],
          },
        ]}
      />
      <AppliedProposals path={"/work-items/" + id} noun="work item" />
      <ChangeHistory id={item.id} />
    </>
  );
}
