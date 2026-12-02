import { useId, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError } from "./api";
import { commands } from "./commands";
import { refreshAfterWrite, useData, useWrites } from "./hooks";
import { Empty, ErrorMessage } from "./ui/Messages";
import { Pager } from "./ui/Pager";
import type { Answer } from "./apiTypes";

const PAGE = 50;

type TodoListPage = Answer<"/api/v1/roadmaps/{identity}/todo-lists">;
type TodoListDetail = Answer<"/api/v1/todo-lists/{identity}">;
type TodoListSummary = TodoListPage["items"][number];
type TodoItem = TodoListDetail["items"][number];

type TodoDraft = { text: string; revision: number };

export const roadmapTodosPath = (roadmapId: string, listId?: string) =>
  `#roadmaps/${encodeURIComponent(roadmapId)}/todos${listId ? `/${encodeURIComponent(listId)}` : ""}`;

/** Lists owned by the current roadmap, in creation order. */
export function RoadmapTodos({
  roadmapId,
  selectedId,
  archivedRoadmap,
}: {
  roadmapId: string;
  selectedId?: string;
  archivedRoadmap: boolean;
}) {
  const [offset, setOffset] = useState(0);
  const [showArchived, setShowArchived] = useState(false);
  const path = `/roadmaps/${encodeURIComponent(roadmapId)}/todo-lists?archived=false&limit=${PAGE}&offset=${offset}`;
  const lists = useData<TodoListPage>(path);
  const { writes, run } = useTodoWrites();
  const [newTitle, setNewTitle] = useState("");
  const titleId = useId();

  async function createList(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = newTitle.trim();
    if (!title || archivedRoadmap) return;
    const submittedFrom = location.hash;
    const created = await run(() => commands.createTodoList(roadmapId, { title }));
    if (created) {
      setNewTitle("");
      // A slow refresh must not pull someone back after they have navigated elsewhere.
      if (location.hash === submittedFrom)
        location.hash = roadmapTodosPath(roadmapId, created.id);
    }
  }

  return (
    <div className="roadmap-todos-split">
      <section
        className="panel roadmap-todos-list-panel"
        role="region"
        aria-label="To-do lists"
      >
        <div className="panel-head roadmap-todos-list-head">
          <h2>To-do lists</h2>
          <label className="roadmap-todos-archive-toggle">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(event) => setShowArchived(event.currentTarget.checked)}
              aria-label="Show archived lists"
            />
            Show archive
          </label>
        </div>
        <div className="panel-body roadmap-todos-list-body">
          <ErrorMessage error={lists.error || writes.error} />
          {archivedRoadmap && (
            <p className="muted" role="status">
              This roadmap is archived. To-do lists are read-only.
            </p>
          )}
          <form
            className="roadmap-todo-create"
            aria-label="Create to-do list"
            onSubmit={createList}
          >
            <label htmlFor={titleId}>New to-do list title</label>
            <div className="roadmap-todo-create-row">
              <input
                id={titleId}
                value={newTitle}
                onChange={(event) => setNewTitle(event.currentTarget.value)}
                maxLength={1000}
                disabled={archivedRoadmap || writes.isPending}
              />
              <button
                type="submit"
                disabled={
                  archivedRoadmap || writes.isPending || !newTitle.trim()
                }
              >
                Add list
              </button>
            </div>
          </form>
          {lists.isPending ? (
            <p role="status">Loading to-do lists…</p>
          ) : lists.data?.items.length ? (
            <ul className="roadmap-todo-lists" aria-label="Active to-do lists">
              {lists.data.items.map((list) => (
                <TodoListLink
                  key={list.id}
                  list={list}
                  roadmapId={roadmapId}
                  selected={selectedId === list.id}
                />
              ))}
            </ul>
          ) : (
            <Empty>
              {lists.error
                ? "To-do lists could not be loaded."
                : "Create the first to-do list for this roadmap."}
            </Empty>
          )}
          {lists.data && (
            <Pager
              offset={lists.data.offset}
              total={lists.data.total}
              onChange={setOffset}
              label="to-do lists"
              limit={PAGE}
              className="toolbar roadmap-todos-pager"
            />
          )}
          {showArchived && (
            <ArchivedTodoLists
              key={roadmapId}
              roadmapId={roadmapId}
              selectedId={selectedId}
              archivedRoadmap={archivedRoadmap}
            />
          )}
        </div>
      </section>
      {selectedId ? (
        <TodoListDetailView
          key={`${roadmapId}:${selectedId}`}
          roadmapId={roadmapId}
          listId={selectedId}
          archivedRoadmap={archivedRoadmap}
        />
      ) : (
        <section
          className="panel roadmap-todos-detail-panel"
          role="region"
          aria-label="To-do list"
        >
          <div className="panel-body">
            <Empty>Select a to-do list, or create one for this roadmap.</Empty>
          </div>
        </section>
      )}
    </div>
  );
}

function TodoListLink({
  list,
  roadmapId,
  selected,
}: {
  list: TodoListSummary;
  roadmapId: string;
  selected: boolean;
}) {
  return (
    <li>
      <a
        href={roadmapTodosPath(roadmapId, list.id)}
        aria-current={selected ? "page" : undefined}
        aria-label={`${list.title}, ${list.completedCount} of ${list.itemCount} completed`}
      >
        <span className="roadmap-todo-list-title">{list.title}</span>
        <small>
          {list.completedCount} of {list.itemCount} completed
        </small>
      </a>
    </li>
  );
}

function ArchivedTodoLists({
  roadmapId,
  selectedId,
  archivedRoadmap,
}: {
  roadmapId: string;
  selectedId?: string;
  archivedRoadmap: boolean;
}) {
  const [offset, setOffset] = useState(0);
  const path = `/roadmaps/${encodeURIComponent(roadmapId)}/todo-lists?archived=true&limit=${PAGE}&offset=${offset}`;
  const lists = useData<TodoListPage>(path);
  const { writes, run } = useTodoWrites();

  return (
    <section
      className="roadmap-todos-archive"
      aria-label="Archived to-do lists"
    >
      <h3>Archived lists</h3>
      <ErrorMessage error={lists.error || writes.error} />
      {lists.isPending ? (
        <p role="status">Loading archived lists…</p>
      ) : lists.data?.items.length ? (
        <ul className="roadmap-todo-lists archived" aria-label="Archived to-do lists">
          {lists.data.items.map((list) => (
            <li key={list.id}>
              <a
                href={roadmapTodosPath(roadmapId, list.id)}
                aria-current={selectedId === list.id ? "page" : undefined}
                aria-label={`${list.title}, archived`}
              >
                <span className="roadmap-todo-list-title">{list.title}</span>
                <small>
                  {list.completedCount} of {list.itemCount} completed
                </small>
              </a>
              <button
                type="button"
                className="quiet"
                disabled={archivedRoadmap || writes.isPending}
                onClick={() =>
                  void run(() =>
                    commands.setTodoListArchived(list.id, false, {
                      revision: list.revision,
                    }),
                  )
                }
              >
                Recover list
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <Empty>No archived lists.</Empty>
      )}
      {lists.data && (
        <Pager
          offset={lists.data.offset}
          total={lists.data.total}
          onChange={setOffset}
          label="archived lists"
          limit={PAGE}
          className="toolbar roadmap-todos-pager"
        />
      )}
    </section>
  );
}

function TodoListDetailView({
  roadmapId,
  listId,
  archivedRoadmap,
}: {
  roadmapId: string;
  listId: string;
  archivedRoadmap: boolean;
}) {
  const path = `/todo-lists/${encodeURIComponent(listId)}`;
  const query = useData<TodoListDetail>(path, undefined, { keepPrevious: false });
  const { writes, run } = useTodoWrites();
  const [titleDraft, setTitleDraft] = useState<TodoDraft | null>(null);
  const [itemDrafts, setItemDrafts] = useState<Record<string, TodoDraft | null>>({});
  const [newItemText, setNewItemText] = useState("");
  const [showArchivedItems, setShowArchivedItems] = useState(false);
  const titleId = useId();
  const newItemId = useId();
  const archiveToggleId = useId();

  if (query.isPending)
    return (
      <section
        className="panel roadmap-todos-detail-panel"
        role="region"
        aria-label="To-do list"
      >
        <div className="panel-body">
          <p role="status">Loading to-do list…</p>
        </div>
      </section>
    );
  if (query.error && !query.data)
    return (
      <section
        className="panel roadmap-todos-detail-panel"
        role="region"
        aria-label="To-do list"
      >
        <div className="panel-body">
          <ErrorMessage error={query.error} />
        </div>
      </section>
    );
  const list = query.data;
  if (!list || list.roadmapId !== roadmapId)
    return (
      <section
        className="panel roadmap-todos-detail-panel"
        role="region"
        aria-label="To-do list"
      >
        <div className="panel-body">
          <p className="error" role="alert">
            This to-do list is not part of this roadmap.
          </p>
        </div>
      </section>
    );

  const readOnly = archivedRoadmap || list.archived;
  const titleChanged = titleDraft !== null && titleDraft.revision !== list.revision;
  const items = list.items.filter(
    (item) => item.todoListId === list.id && item.roadmapId === roadmapId,
  );
  const activeItems = items.filter((item) => !item.archived);
  const visibleItems = showArchivedItems
    ? items
    : activeItems;
  const completedCount = activeItems.filter((item) => item.completed).length;

  async function renameList(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!titleDraft || readOnly || titleChanged) return;
    const title = titleDraft.text.trim();
    if (!title) return;
    const result = await run(() =>
      commands.updateTodoList(list.id, { title, revision: titleDraft.revision }),
    );
    if (result) setTitleDraft(null);
  }

  async function addItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = newItemText.trim();
    if (!text || readOnly) return;
    const result = await run(() => commands.createTodoItem(list.id, { text }));
    if (result) setNewItemText("");
  }

  const updateItem = (
    item: TodoItem,
    changes: { text?: string; completed?: boolean },
    revision = item.revision,
  ) => run(() => commands.updateTodoItem(item.id, { ...changes, revision }));

  return (
    <section
      className="panel roadmap-todos-detail-panel"
      role="region"
      aria-label="To-do list"
    >
      <div className="panel-head roadmap-todos-detail-head">
        <div>
          <h2>{list.title}</h2>
          <p className="muted roadmap-todo-progress">
            {completedCount} of {activeItems.length} completed
          </p>
        </div>
        <div className="toolbar roadmap-todo-list-actions">
          {!list.archived && !titleDraft && (
            <button
              type="button"
              className="quiet"
              disabled={archivedRoadmap || writes.isPending}
              onClick={() => setTitleDraft({ text: list.title, revision: list.revision })}
            >
              Edit list
            </button>
          )}
          {list.archived ? (
            <button
              type="button"
              className="quiet"
              disabled={archivedRoadmap || writes.isPending}
              onClick={() =>
                void run(() =>
                  commands.setTodoListArchived(list.id, false, {
                    revision: list.revision,
                  }),
                )
              }
            >
              Recover list
            </button>
          ) : (
            <button
              type="button"
              className="quiet"
              disabled={archivedRoadmap || writes.isPending}
              onClick={() =>
                void run(() =>
                  commands.setTodoListArchived(list.id, true, {
                    revision: list.revision,
                  }),
                )
              }
            >
              Archive list
            </button>
          )}
        </div>
      </div>
      <div className="panel-body roadmap-todos-detail-body">
        <ErrorMessage error={query.error || writes.error} />
        {archivedRoadmap && (
          <p className="muted" role="status">
            This roadmap is archived. To-do lists and items are read-only.
          </p>
        )}
        {list.archived && !archivedRoadmap && (
          <p className="muted" role="status">
            Recover this list before changing its items.
          </p>
        )}
        {titleDraft && !readOnly && (
          <form
            className="roadmap-todo-edit-title"
            aria-label="Rename to-do list"
            onSubmit={renameList}
          >
            <label htmlFor={titleId}>List title</label>
            <input
              id={titleId}
              value={titleDraft.text}
              onChange={(event) => setTitleDraft({ ...titleDraft, text: event.currentTarget.value })}
              maxLength={1000}
              required
              disabled={writes.isPending}
            />
            {titleChanged && (
              <TodoDraftChanged
                savedText={list.title}
                busy={writes.isPending}
                keepDraft={() => setTitleDraft({ ...titleDraft, revision: list.revision })}
              />
            )}
            <div className="toolbar">
              <button
                type="submit"
                disabled={writes.isPending || !titleDraft.text.trim() || titleChanged}
              >
                Save list
              </button>
              <button
                type="button"
                className="quiet"
                disabled={writes.isPending}
                onClick={() => setTitleDraft(null)}
              >
                Cancel
              </button>
            </div>
          </form>
        )}
        <form
          className="roadmap-todo-add-item"
          aria-label="Add to-do item"
          onSubmit={addItem}
        >
          <label htmlFor={newItemId}>New to-do item</label>
          <div className="roadmap-todo-create-row">
            <textarea
              id={newItemId}
              rows={1}
              value={newItemText}
              onChange={(event) => setNewItemText(event.currentTarget.value)}
              maxLength={100_000}
              disabled={readOnly || writes.isPending}
            />
            <button
              type="submit"
              disabled={readOnly || writes.isPending || !newItemText.trim()}
            >
              Add item
            </button>
          </div>
        </form>
        <label className="roadmap-todos-archive-toggle" htmlFor={archiveToggleId}>
          <input
            id={archiveToggleId}
            type="checkbox"
            checked={showArchivedItems}
            onChange={(event) =>
              setShowArchivedItems(event.currentTarget.checked)
            }
          />
          Show archived items
        </label>
        {visibleItems.length ? (
          <ul className="roadmap-todo-items" aria-label="To-do items">
            {visibleItems.map((item) => (
              <TodoItemRow
                key={item.id}
                item={item}
                readOnly={readOnly}
                busy={writes.isPending}
                draft={itemDrafts[item.id] ?? null}
                setDraft={(draft) => setItemDrafts((drafts) => ({ ...drafts, [item.id]: draft }))}
                update={updateItem}
                archive={() =>
                  run(() =>
                    commands.setTodoItemArchived(item.id, true, {
                      revision: item.revision,
                    }),
                  )
                }
                recover={() =>
                  run(() =>
                    commands.setTodoItemArchived(item.id, false, {
                      revision: item.revision,
                    }),
                  )
                }
              />
            ))}
          </ul>
        ) : (
          <Empty>
            {showArchivedItems
              ? "This list has no items."
              : "No items yet. Add the first item above."}
          </Empty>
        )}
      </div>
    </section>
  );
}

function TodoItemRow({
  item,
  readOnly,
  busy,
  draft,
  setDraft,
  update,
  archive,
  recover,
}: {
  item: TodoItem;
  readOnly: boolean;
  busy: boolean;
  draft: TodoDraft | null;
  setDraft: (draft: TodoDraft | null) => void;
  update: (
    item: TodoItem,
    changes: { text?: string; completed?: boolean },
    revision?: number,
  ) => Promise<unknown> | undefined;
  archive: () => Promise<unknown> | undefined;
  recover: () => Promise<unknown> | undefined;
}) {
  const itemChanged = draft !== null && draft.revision !== item.revision;
  const textId = useId();

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || readOnly || itemChanged) return;
    const text = draft.text.trim();
    if (!text) return;
    const result = await update(item, { text }, draft.revision);
    if (result) setDraft(null);
  }

  return (
    <li className={item.archived ? "is-archived" : undefined}>
      {draft && !readOnly && !item.archived ? (
        <form
          className="roadmap-todo-item-edit"
          aria-label={`Edit item ${item.text}`}
          onSubmit={save}
        >
          <label htmlFor={textId}>Item text</label>
          <textarea
            id={textId}
            rows={2}
            value={draft.text}
            onChange={(event) => setDraft({ ...draft, text: event.currentTarget.value })}
            maxLength={100_000}
            required
            disabled={busy}
          />
          {itemChanged && (
            <TodoDraftChanged
              savedText={item.text}
              busy={busy}
              keepDraft={() => setDraft({ ...draft, revision: item.revision })}
            />
          )}
          <div className="toolbar">
            <button type="submit" disabled={busy || !draft.text.trim() || itemChanged}>
              Save item
            </button>
            <button
              type="button"
              className="quiet"
              disabled={busy}
              onClick={() => setDraft(null)}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <div className="roadmap-todo-item-row">
          <label className="roadmap-todo-item-check">
            <input
              type="checkbox"
              checked={item.completed}
              disabled={readOnly || item.archived || busy}
              aria-label={`Complete ${item.text}`}
              onChange={(event) =>
                void update(item, { completed: event.currentTarget.checked })
              }
            />
            <span>{item.text}</span>
          </label>
          <div className="toolbar roadmap-todo-item-actions">
            {item.archived ? (
              <button
                type="button"
                className="quiet"
                disabled={readOnly || busy}
                aria-label={`Recover item ${item.text}`}
                onClick={() => void recover()}
              >
                Recover
              </button>
            ) : !readOnly ? (
              <>
                <button
                  type="button"
                  className="quiet"
                  disabled={busy}
                  aria-label={`Edit item ${item.text}`}
                  onClick={() => setDraft({ text: item.text, revision: item.revision })}
                >
                  Edit
                </button>
                <button
                  type="button"
                  className="quiet"
                  disabled={busy}
                  aria-label={`Archive item ${item.text}`}
                  onClick={() => void archive()}
                >
                  Archive
                </button>
              </>
            ) : null}
          </div>
        </div>
      )}
    </li>
  );
}

function TodoDraftChanged({
  savedText,
  busy,
  keepDraft,
}: {
  savedText: string;
  busy: boolean;
  keepDraft: () => void;
}) {
  return (
    <div>
      <p className="muted" role="status">
        The saved record changed. Its text is <strong>{savedText}</strong>.
      </p>
      <button type="button" className="quiet" disabled={busy} onClick={keepDraft}>
        Keep draft
      </button>
    </div>
  );
}

function useTodoWrites() {
  const client = useQueryClient();
  const writes = useWrites();
  async function run<T>(write: () => Promise<T>): Promise<T | undefined> {
    try {
      return await writes.mutateAsync(write);
    } catch (error) {
      if (error instanceof ApiError && error.status === 409)
        void refreshAfterWrite(client);
      return undefined;
    }
  }
  return { writes, run };
}
