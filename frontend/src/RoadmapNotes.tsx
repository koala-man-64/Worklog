import { useState, type FormEvent } from "react";
import { contextStorageKey } from "./api";
import { commands } from "./commands";
import {
  exactDiscussionDate,
  formatDiscussionDate,
} from "./discussionFormatting";
import { serializeRecordWrite, useCommand, useData, useWrites } from "./hooks";
import { ChangeHistory } from "./sections/History";
import { localStore } from "./storage";
import { DraftField } from "./ui/DraftField";
import { Markdown } from "./ui/Markdown";
import { Empty, ErrorMessage } from "./ui/Messages";
import { Pager } from "./ui/Pager";
import { Popover } from "./ui/Popover";
import { excerpt } from "./ui/excerpt";
import type {
  Note,
  NoteDetail,
  NoteKind,
  RoadmapNoteListed,
  RoadmapNotesAnswer,
} from "./apiTypes";

const PAGE = 50;
const MAX_TAGS = 20;
const NOTE_TAG_PATTERN = /^[a-z0-9][a-z0-9._-]{0,49}$/;

export const NOTE_KIND_OPTIONS: readonly { value: NoteKind; label: string }[] =
  [
    { value: "general", label: "General" },
    { value: "context", label: "Context" },
    { value: "meeting", label: "Meeting" },
    { value: "handoff", label: "Handoff" },
    { value: "risk", label: "Risk" },
    { value: "reference", label: "Reference" },
  ];

export function noteKindLabel(kind: NoteKind): string {
  return (
    NOTE_KIND_OPTIONS.find((option) => option.value === kind)?.label ?? kind
  );
}

export const roadmapNotesPath = (roadmapId: string, noteId?: string) =>
  `#roadmaps/${roadmapId}/notes${noteId ? `/${noteId}` : ""}`;

const titleDraftKey = (id: string) => `note-title-${id}`;
const bodyDraftKey = (id: string) => `note-${id}`;

/** A field of this note holds a draft the server has not taken yet. */
const unsaved = (id: string) =>
  localStore.read(contextStorageKey("draft", titleDraftKey(id))).value !==
    null ||
  localStore.read(contextStorageKey("draft", bodyDraftKey(id))).value !== null;

function noteSourceText(note: RoadmapNoteListed, currentRoadmapId: string) {
  if (note.ownerType === "step") {
    return note.roadmapId !== currentRoadmapId
      ? `${note.roadmapTitle} · Step · ${note.ownerTitle}`
      : `Step · ${note.ownerTitle}`;
  }
  if (note.roadmapId !== currentRoadmapId) {
    return `Roadmap · ${note.roadmapTitle}`;
  }
  return null;
}

/**
 * A roadmap's Notes view: split list and Markdown reader/editor (modeled on Resources),
 * rolling up active step and sub-roadmap notes alongside roadmap-owned notes.
 */
export function RoadmapNotes({
  roadmapId,
  selectedId,
  archivedRoadmap,
}: {
  roadmapId: string;
  selectedId?: string;
  archivedRoadmap: boolean;
}) {
  const [scope, setScope] = useState<"tree" | "own">("tree");
  const [ownerType, setOwnerType] = useState<"" | "roadmap" | "step">("");
  const [kind, setKind] = useState<"" | NoteKind>("");
  const [tag, setTag] = useState("");
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [archived, setArchived] = useState(false);
  const [q, setQ] = useState("");
  const [offset, setOffset] = useState(0);
  const [editing, setEditing] = useState<string | null>(null);

  const params = new URLSearchParams({
    scope,
    archived: String(archived),
    limit: String(PAGE),
    offset: String(offset),
  });
  if (ownerType) params.set("ownerType", ownerType);
  if (kind) params.set("kind", kind);
  if (tag) params.set("tag", tag);
  if (pinnedOnly) params.set("pinned", "true");
  if (q.trim()) params.set("q", q.trim());

  const list = useData<RoadmapNotesAnswer>(
    `/roadmaps/${encodeURIComponent(roadmapId)}/notes?${params.toString()}`,
  );
  const items = list.data?.items ?? [];
  const availableTags = list.data?.tags ?? [];
  const current = selectedId ?? items[0]?.id;
  // What the Filters menu holds that is on; the search box is in view and counts for itself.
  const filterCount =
    Number(scope === "own") +
    Number(ownerType !== "") +
    Number(kind !== "") +
    Number(tag !== "") +
    Number(pinnedOnly);
  const hasFilters = Boolean(
    q.trim() || ownerType || kind || tag || pinnedOnly || scope === "own",
  );
  const nothingYet = !archived && !hasFilters && list.data?.total === 0;

  return (
    <div className="split roadmap-notes-split">
      <div className="panel" role="region" aria-label="Notes">
        <div className="panel-head">
          <h2>
            Notes{" "}
            {list.data !== undefined && (
              <span className="count">{list.data.total}</span>
            )}
          </h2>
          <label className="muted">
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
        <div className="resource-tools roadmap-notes-tools">
          {!archived && !archivedRoadmap && (
            <NewRoadmapNote
              roadmapId={roadmapId}
              created={(id) => {
                setEditing(id);
                location.hash = roadmapNotesPath(roadmapId, id);
              }}
            />
          )}
          <input
            type="search"
            aria-label="Find notes"
            placeholder="Find notes…"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setOffset(0);
            }}
          />
          <div className="roadmap-notes-filters">
            <Popover
              label="Filter notes"
              button={
                <>
                  Filters
                  {filterCount > 0 && <span className="count">{filterCount}</span>}
                </>
              }
              buttonLabel={
                filterCount > 0 ? `Filters, ${filterCount} on` : "Filters"
              }
              buttonClassName="quiet outline-filters-trigger"
            >
              {() => (
                <div className="outline-filters">
                    <select
                      aria-label="Note scope"
                      value={scope}
                      onChange={(e) => {
                        const next = e.target.value as "tree" | "own";
                        setScope(next);
                        if (next === "own") setOwnerType("");
                        setOffset(0);
                      }}
                    >
                      <option value="tree">Roadmap tree</option>
                      <option value="own">This roadmap only</option>
                    </select>
                    {scope === "tree" && (
                      <select
                        aria-label="Filter by owner"
                        value={ownerType}
                        onChange={(e) => {
                          setOwnerType(e.target.value as "" | "roadmap" | "step");
                          setOffset(0);
                        }}
                      >
                        <option value="">All sources</option>
                        <option value="roadmap">Roadmap notes</option>
                        <option value="step">Step notes</option>
                      </select>
                    )}
                    <select
                      aria-label="Filter by category"
                      value={kind}
                      onChange={(e) => {
                        setKind(e.target.value as "" | NoteKind);
                        setOffset(0);
                      }}
                    >
                      <option value="">All categories</option>
                      {NOTE_KIND_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    {(availableTags.length > 0 || tag !== "") && (
                      <select
                        aria-label="Filter by tag"
                        value={tag}
                        onChange={(e) => {
                          setTag(e.target.value);
                          setOffset(0);
                        }}
                      >
                        <option value="">All tags</option>
                        {tag && !availableTags.includes(tag) && (
                          <option value={tag}>#{tag}</option>
                        )}
                        {availableTags.map((t) => (
                          <option key={t} value={t}>
                            #{t}
                          </option>
                        ))}
                      </select>
                    )}
                    <label className="roadmap-notes-pin-toggle">
                      <input
                        type="checkbox"
                        checked={pinnedOnly}
                        onChange={(e) => {
                          setPinnedOnly(e.target.checked);
                          setOffset(0);
                        }}
                      />{" "}
                      Pinned only
                    </label>
                </div>
              )}
            </Popover>
            {hasFilters && (
              <button
                type="button"
                className="quiet"
                onClick={() => {
                  setScope("tree");
                  setOwnerType("");
                  setKind("");
                  setTag("");
                  setPinnedOnly(false);
                  setQ("");
                  setOffset(0);
                }}
              >
                Clear filters
              </button>
            )}
          </div>
        </div>
        <div className="panel-body">
          <ErrorMessage error={list.error} />
          {list.isPending ? (
            <p>Loading notes…</p>
          ) : !items.length ? (
            <p className="muted resource-none">
              {archived
                ? "No archived notes."
                : hasFilters
                  ? "No notes match the current filters."
                  : "No notes yet."}
            </p>
          ) : (
            <ul className="resource-list roadmap-note-list">
              {items.map((n) => {
                const source = noteSourceText(n, roadmapId);
                return (
                  <li key={n.id}>
                    <a
                      href={roadmapNotesPath(roadmapId, n.id)}
                      aria-current={n.id === current ? "page" : undefined}
                    >
                      <span className="resource-name">
                        {n.title || "Untitled note"}
                      </span>
                      {(n.pinned || n.kind !== "general" || source) && (
                        <span className="roadmap-note-meta">
                          {n.pinned && (
                            <span className="note-pin-badge">Pinned</span>
                          )}
                          {n.kind !== "general" && (
                            <span className={`note-kind-pill kind-${n.kind}`}>
                              {noteKindLabel(n.kind)}
                            </span>
                          )}
                          {source && (
                            <span className="note-source-label">{source}</span>
                          )}
                        </span>
                      )}
                      {n.tags.length > 0 && (
                        <span className="note-tag-row">
                          {n.tags.map((t) => (
                            <span className="note-tag-chip" key={t}>
                              #{t}
                            </span>
                          ))}
                        </span>
                      )}
                      {n.excerpt.trim() && (
                        <small className="roadmap-note-excerpt">
                          {n.excerpt}
                          {n.truncated ? "…" : ""}
                        </small>
                      )}
                    </a>
                  </li>
                );
              })}
            </ul>
          )}
          <Pager
            offset={offset}
            total={list.data?.total ?? 0}
            onChange={setOffset}
            label="notes"
          />
        </div>
      </div>
      <div
        className="pane detail resource-pane roadmap-note-pane"
        role="region"
        aria-label="Note"
      >
        {current ? (
          <NoteDetailPane
            key={current}
            id={current}
            roadmapId={roadmapId}
            archivedRoadmap={archivedRoadmap}
            editing={editing === current}
            setEditing={(on) => setEditing(on ? current : null)}
            onSelectTag={(selectedTag) => {
              setTag(selectedTag);
              setOffset(0);
            }}
          />
        ) : nothingYet ? (
          <Empty>
            Keep context, meeting notes, handoffs, risks, and references with
            this roadmap. Name a note under Notes to start.
          </Empty>
        ) : null}
      </div>
    </div>
  );
}

/** Creates a roadmap-owned note by title and category, then opens it in Edit mode. */
function NewRoadmapNote({
  roadmapId,
  created,
}: {
  roadmapId: string;
  created: (id: string) => void;
}) {
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<NoteKind>("general");
  const create = useCommand(commands.createNote);
  return (
    <form
      className="resource-add roadmap-note-add"
      onSubmit={(e) => {
        e.preventDefault();
        if (!title.trim()) return;
        create.mutate(
          {
            ownerType: "roadmap",
            ownerId: roadmapId,
            title: title.trim(),
            text: "",
            kind,
          },
          {
            onSuccess: (note) => {
              setTitle("");
              setKind("general");
              created(note.id);
            },
          },
        );
      }}
    >
      <input
        aria-label="New note title"
        placeholder="New note title…"
        value={title}
        maxLength={2000}
        onChange={(e) => setTitle(e.target.value)}
      />
      <select
        aria-label="New note category"
        value={kind}
        onChange={(e) => setKind(e.target.value as NoteKind)}
      >
        {NOTE_KIND_OPTIONS.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
      <button className="primary" disabled={create.isPending || !title.trim()}>
        Add note
      </button>
      <ErrorMessage error={create.error} />
    </form>
  );
}

function NoteDetailPane({
  id,
  roadmapId,
  archivedRoadmap,
  editing,
  setEditing,
  onSelectTag,
}: {
  id: string;
  roadmapId: string;
  archivedRoadmap: boolean;
  editing: boolean;
  setEditing: (on: boolean) => void;
  onSelectTag: (tag: string) => void;
}) {
  const query = useData<NoteDetail>("/notes/" + encodeURIComponent(id));
  const action = useWrites();
  const note = query.data;
  if (!note) {
    return (
      <>
        <ErrorMessage error={query.error} />
        {!query.error && <p>Loading note…</p>}
      </>
    );
  }
  const readOnly = archivedRoadmap || note.ownerArchived || note.archived;
  const editor = !readOnly && (editing || unsaved(id));
  const canManage =
    !archivedRoadmap && !note.ownerArchived && note.ownerType !== "item";

  return (
    <article
      className="resource roadmap-note-detail"
      aria-labelledby={"note-heading-" + id}
    >
      <header className="title-row resource-head">
        <div>
          <h2 id={"note-heading-" + id}>{note.title || "Untitled note"}</h2>
          {note.ownerType === "step" && note.roadmapId && (
            <p className="muted roadmap-note-source">
              On step{" "}
              <a href={`#roadmaps/${note.roadmapId}/${note.ownerId}`}>
                {note.ownerTitle || "step"}
              </a>
              {note.roadmapId !== roadmapId && note.roadmapTitle && (
                <>
                  {" "}
                  · in{" "}
                  <a href={roadmapNotesPath(note.roadmapId, note.id)}>
                    {note.roadmapTitle}
                  </a>
                </>
              )}
            </p>
          )}
          {note.ownerType === "roadmap" &&
            note.roadmapId &&
            note.roadmapId !== roadmapId && (
              <p className="muted roadmap-note-source">
                On roadmap{" "}
                <a href={roadmapNotesPath(note.roadmapId, note.id)}>
                  {note.roadmapTitle || "roadmap"}
                </a>
              </p>
            )}
          {note.ownerType === "item" && (
            <p className="warning">
              This note belongs to work item{" "}
              <a href={"#work/" + note.ownerId}>
                {note.ownerTitle || note.ownerId}
              </a>
              .
            </p>
          )}
        </div>
        <div className="toolbar">
          {canManage && !note.archived && (
            <button
              type="button"
              disabled={action.isPending}
              onClick={() => {
                const nextPinned = !note.pinned;
                action.mutate(() =>
                  serializeRecordWrite("note-" + id, note.revision, (revision) =>
                    commands.updateNote(id, {
                      revision,
                      pinned: nextPinned,
                    }),
                  ),
                );
              }}
            >
              {note.pinned ? "Unpin" : "Pin"}
            </button>
          )}
          {canManage && !note.archived && (
            editor ? (
              <button
                type="button"
                className="primary"
                onClick={() => setEditing(false)}
              >
                Done
              </button>
            ) : (
              <button type="button" onClick={() => setEditing(true)}>
                Edit note
              </button>
            )
          )}
          {canManage && (
            <button
              type="button"
              disabled={action.isPending}
              onClick={() => {
                const nextArchived = !note.archived;
                action.mutate(() =>
                  serializeRecordWrite("note-" + id, note.revision, (revision) =>
                    commands.setArchived("notes", id, nextArchived, {
                      revision,
                    }),
                  ),
                );
              }}
            >
              {note.archived ? "Recover" : "Archive"}
            </button>
          )}
        </div>
      </header>
      <ErrorMessage error={action.error} />
      {note.archived && (
        <p className="warning">
          Archived: this note is out of the active list. Recover it to change
          it.
        </p>
      )}
      {note.ownerArchived && (
        <p className="warning">
          This note’s owner is archived or retired, so it is read-only.
        </p>
      )}
      {editor ? (
        <div className="resource-editor" onInput={() => setEditing(true)}>
          <DraftField
            draftKey={titleDraftKey(id)}
            label="Note title"
            initial={note.title}
            revision={note.revision}
            multiline={false}
            maxLength={2000}
            disabled={readOnly}
            save={(title, revision) =>
              commands.updateNote(id, { revision, title })
            }
          />
          <div className="roadmap-note-edit-meta">
            <label>
              Category
              <select
                aria-label="Category"
                value={note.kind}
                disabled={readOnly || action.isPending}
                onChange={(e) => {
                  const nextKind = e.target.value as NoteKind;
                  action.mutate(() =>
                    serializeRecordWrite(
                      "note-" + id,
                      note.revision,
                      (revision) =>
                        commands.updateNote(id, {
                          revision,
                          kind: nextKind,
                        }),
                    ),
                  );
                }}
              >
                {NOTE_KIND_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
            <NoteTagsEditor
              tags={note.tags}
              disabled={readOnly || action.isPending}
              onChange={(nextTags) =>
                action.mutate(() =>
                  serializeRecordWrite(
                    "note-" + id,
                    note.revision,
                    (revision) =>
                      commands.updateNote(id, {
                        revision,
                        tags: nextTags,
                      }),
                  ),
                )
              }
            />
          </div>
          <DraftField
            draftKey={bodyDraftKey(id)}
            label="Note (Markdown)"
            initial={note.text}
            revision={note.revision}
            disabled={readOnly}
            placeholder="Write the note: headings, lists, links and code blocks all work."
            save={(text, revision) =>
              commands.updateNote(id, { revision, text })
            }
          />
        </div>
      ) : (
        <>
          <div className="roadmap-note-meta roadmap-note-detail-meta">
            {note.pinned && <span className="note-pin-badge">Pinned</span>}
            <span className={`note-kind-pill kind-${note.kind}`}>
              {noteKindLabel(note.kind)}
            </span>
            {note.tags.map((t) => (
              <button
                type="button"
                key={t}
                className="note-tag-chip is-clickable"
                aria-label={"Filter by tag " + t}
                onClick={() => onSelectTag(t)}
              >
                #{t}
              </button>
            ))}
          </div>
          {note.text.trim() ? (
            <Markdown text={note.text} anchors={"notes/" + id} />
          ) : (
            <p className="muted">No text yet. Use Edit note to write.</p>
          )}
        </>
      )}
      <p className="muted resource-updated">
        Updated{" "}
        <time
          dateTime={note.updatedAt}
          title={exactDiscussionDate(note.updatedAt)}
        >
          {formatDiscussionDate(note.updatedAt)}
        </time>
      </p>
      <ChangeHistory id={id} />
    </article>
  );
}

function NoteTagsEditor({
  tags,
  disabled,
  onChange,
}: {
  tags: string[];
  disabled: boolean;
  onChange: (nextTags: string[]) => void;
}) {
  const [draft, setDraft] = useState("");
  const [hint, setHint] = useState<string | null>(null);

  function addTag(e: FormEvent) {
    e.preventDefault();
    const normalized = draft.trim().toLowerCase();
    if (!normalized) return;
    if (!NOTE_TAG_PATTERN.test(normalized)) {
      setHint(
        "Use up to 50 letters, digits, '.', '_' or '-', starting with a letter or digit.",
      );
      return;
    }
    if (tags.includes(normalized)) {
      setDraft("");
      setHint(null);
      return;
    }
    if (tags.length >= MAX_TAGS) {
      setHint(`Use at most ${MAX_TAGS} tags.`);
      return;
    }
    setDraft("");
    setHint(null);
    onChange([...tags, normalized].sort());
  }

  return (
    <div className="note-tag-editor">
      <span className="note-tag-editor-label">Tags</span>
      <div className="note-tag-row">
        {tags.map((t) => (
          <span className="note-tag-chip" key={t}>
            #{t}
            {!disabled && (
              <button
                type="button"
                className="note-tag-remove"
                aria-label={"Remove tag " + t}
                onClick={() => onChange(tags.filter((item) => item !== t))}
              >
                ×
              </button>
            )}
          </span>
        ))}
      </div>
      {!disabled && (
        <form className="inline note-tag-form" onSubmit={addTag}>
          <input
            aria-label="Add tag"
            placeholder="Add tag…"
            value={draft}
            maxLength={50}
            onChange={(e) => {
              setDraft(e.target.value);
              if (hint) setHint(null);
            }}
          />
          <button type="submit" disabled={!draft.trim()}>
            Add tag
          </button>
        </form>
      )}
      {hint && (
        <p className="warning" role="alert">
          {hint}
        </p>
      )}
    </div>
  );
}

/**
 * Surfaces pinned notes across the roadmap tree on the Status view.
 * Renders nothing when zero pinned notes exist.
 */
export function RoadmapPinnedNotes({ roadmapId }: { roadmapId: string }) {
  const query = useData<RoadmapNotesAnswer>(
    `/roadmaps/${encodeURIComponent(roadmapId)}/notes?pinned=true&limit=8`,
  );
  if (query.error) return <ErrorMessage error={query.error} />;
  const data = query.data;
  if (!data || !Array.isArray(data.items) || data.items.length === 0) {
    return null;
  }
  return (
    <section className="roadmap-pinned-notes" aria-label="Pinned notes">
      <div className="section-heading">
        <h3>
          Pinned notes <span className="count">{data.total}</span>
        </h3>
        <a className="quiet" href={roadmapNotesPath(roadmapId)}>
          View all notes
        </a>
      </div>
      <ul className="board-list">
        {data.items.map((n) => {
          const source = noteSourceText(n, roadmapId);
          return (
            <li className="pinned-note-row" key={n.id}>
              <div className="pinned-note-head">
                <a
                  className="item-title"
                  href={roadmapNotesPath(roadmapId, n.id)}
                  title={n.title || "Untitled note"}
                >
                  {n.title || "Untitled note"}
                </a>
                {n.kind !== "general" && (
                  <span className={`note-kind-pill kind-${n.kind}`}>
                    {noteKindLabel(n.kind)}
                  </span>
                )}
                {source && <small className="muted">{source}</small>}
                {n.tags.map((t) => (
                  <span className="note-tag-chip" key={t}>
                    #{t}
                  </span>
                ))}
              </div>
              {n.excerpt.trim() && (
                <p className="muted pinned-note-excerpt">
                  {n.excerpt}
                  {n.truncated ? "…" : ""}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * Step-level notes inside Outline step details: lists active notes pinned-first with direct links
 * to the Notes view and a compact quick-add form.
 */
export function StepNotes({
  roadmapId,
  stepId,
  notes,
  disabled = false,
}: {
  roadmapId: string;
  stepId: string;
  notes: Note[];
  disabled?: boolean;
}) {
  const action = useWrites();
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [kind, setKind] = useState<NoteKind>("general");
  const active = notes.filter((n) => !n.archived);
  // A step can carry dozens of long notes: each shows its title and a line of its text until it
  // is opened. A pinned note is one the person wants read, so it starts open.
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set());
  const isOpen = (n: Note) => toggled.has(n.id) !== Boolean(n.pinned);

  return (
    <section className="step-notes">
      <div className="section-heading">
        <h3>
          Notes <span className="count">{active.length}</span>
        </h3>
        <div className="toolbar">
          <a className="quiet" href={roadmapNotesPath(roadmapId)}>
            View all notes
          </a>
          {!disabled && (
            <button
              type="button"
              onClick={() => setAdding((open) => !open)}
            >
              {adding ? "Cancel" : "Add note"}
            </button>
          )}
        </div>
      </div>
      {adding && !disabled && (
        <form
          className="roadmap-record-form step-note-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!title.trim() && !text.trim()) return;
            await action
              .mutateAsync(() =>
                commands.createNote({
                  ownerType: "step",
                  ownerId: stepId,
                  title: title.trim(),
                  text,
                  kind,
                }),
              )
              .then(() => {
                setTitle("");
                setText("");
                setKind("general");
                setAdding(false);
              })
              .catch(() => undefined);
          }}
        >
          <input
            aria-label="New step note title"
            placeholder="Note title…"
            value={title}
            maxLength={2000}
            onChange={(e) => setTitle(e.target.value)}
            autoFocus
          />
          <select
            aria-label="New step note category"
            value={kind}
            onChange={(e) => setKind(e.target.value as NoteKind)}
          >
            {NOTE_KIND_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <textarea
            aria-label="New step note text"
            placeholder="Write the note in Markdown (optional)…"
            rows={3}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="toolbar">
            <button
              type="submit"
              className="primary"
              disabled={action.isPending || (!title.trim() && !text.trim())}
            >
              Save note
            </button>
            <button
              type="button"
              className="quiet"
              onClick={() => setAdding(false)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      {active.length === 0 && !adding ? (
        <p className="muted">No notes on this step yet.</p>
      ) : (
        active.map((n) => (
          <article className="roadmap-record step-note-card" key={n.id}>
            <div className="roadmap-record-head">
              <div className="step-note-heading">
                <a
                  className="item-title"
                  href={roadmapNotesPath(roadmapId, n.id)}
                >
                  {n.title || "Untitled note"}
                </a>
                {n.pinned && <span className="note-pin-badge">Pinned</span>}
                {n.kind !== "general" && (
                  <span className={`note-kind-pill kind-${n.kind}`}>
                    {noteKindLabel(n.kind)}
                  </span>
                )}
              </div>
              <div className="toolbar">
                {!disabled && (
                  <button
                    type="button"
                    className="quiet"
                    disabled={action.isPending}
                    onClick={() => {
                      const nextPinned = !n.pinned;
                      action.mutate(() =>
                        serializeRecordWrite("note-" + n.id, n.revision, (revision) =>
                          commands.updateNote(n.id, {
                            revision,
                            pinned: nextPinned,
                          }),
                        ),
                      );
                    }}
                  >
                    {n.pinned ? "Unpin" : "Pin"}
                  </button>
                )}
                {n.text.trim() && (
                  <button
                    type="button"
                    className="quiet"
                    aria-expanded={isOpen(n)}
                    aria-label={
                      (isOpen(n) ? "Hide " : "Show ") +
                      (n.title || "Untitled note")
                    }
                    onClick={() => {
                      const next = new Set(toggled);
                      if (!next.delete(n.id)) next.add(n.id);
                      setToggled(next);
                    }}
                  >
                    {isOpen(n) ? "Hide" : "Show"}
                  </button>
                )}
                <a className="quiet" href={roadmapNotesPath(roadmapId, n.id)}>
                  Open in Notes
                </a>
              </div>
            </div>
            {n.tags.length > 0 && (
              <div className="note-tag-row">
                {n.tags.map((t) => (
                  <span className="note-tag-chip" key={t}>
                    #{t}
                  </span>
                ))}
              </div>
            )}
            {n.text.trim() &&
              (isOpen(n) ? (
                <Markdown text={n.text} />
              ) : (
                <p className="muted step-note-excerpt">{excerpt(n.text, 160)}</p>
              ))}
          </article>
        ))
      )}
      <ErrorMessage error={action.error} />
    </section>
  );
}
