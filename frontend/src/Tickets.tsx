import { DiagramLinks } from "./Diagrams";
import { ReminderButton } from "./RecordReminders";
import { useEffect, useState } from "react";
import { contextStorageKey } from "./api";
import { commands } from "./commands";
import { DependenciesPanel } from "./Dependencies";
import { useCommand, useData, useWrites } from "./hooks";
import { revealId, useReveal } from "./reveal";
import { localStore } from "./storage";
import { ChangeHistory } from "./sections/History";
import { DraftField, hasUnsavedDraft } from "./ui/DraftField";
import { Markdown } from "./ui/Markdown";
import { AddedLine, Empty, ErrorMessage } from "./ui/Messages";
import { STATUSES, StatusSelect } from "./ui/Status";
import { Pager } from "./ui/Pager";
import { Avatar } from "./Avatar";
import {
  RepositoryBadges,
  RepositoryFilter,
  RepositoryPicker,
} from "./RepositoryControls";
import { Icon } from "./icons";
import type {
  Answer,
  Author,
  DiscussionParticipants,
  Schema,
  Ticket,
  TicketDetail,
  TicketKind,
  TicketPriority,
} from "./apiTypes";

const KINDS: TicketKind[] = ["bug", "incident", "task"];
const PRIORITIES: TicketPriority[] = ["urgent", "high", "normal", "low"];
const VIEWS = {
  active: "Open, doing or blocked",
  open: "Open",
  doing: "Doing",
  blocked: "Blocked",
  done: "Done",
  all: "All states",
};
type View = keyof typeof VIEWS;
const PAGE = 50;
const COMMENTS_PAGE = 200;
/** How many of the latest comments a ticket opens with; the rest of the page is one press away. */
const RECENT_COMMENTS = 10;
const capital = (value: string) => value[0].toUpperCase() + value.slice(1);
const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
function timestamp(value: string) {
  return <time dateTime={value}>{new Date(value).toLocaleString()}</time>;
}

export function Tickets({
  selected,
  comment,
}: {
  selected?: string;
  /** A comment on the selected ticket to bring into view, as a search result names it. */
  comment?: string;
}) {
  return selected ? (
    <TicketView key={selected} id={selected} comment={comment} />
  ) : (
    <TicketList />
  );
}
function Who({ person }: { person: Author }) {
  return (
    <span className="ticket-person">
      <Avatar name={person.avatar} kind={person.kind} size={20} />
      {person.label}
    </span>
  );
}
function TicketBadges({ ticket }: { ticket: Ticket }) {
  return (
    <span className="ticket-badges">
      <span className={"badge ticket-kind " + ticket.kind}>
        {capital(ticket.kind)}
      </span>
      {ticket.priority !== "normal" && (
        <span className={"badge ticket-priority " + ticket.priority}>
          {capital(ticket.priority)}
        </span>
      )}
      {ticket.labels.map((label) => (
        <span className="badge" key={label}>
          {label}
        </span>
      ))}
    </span>
  );
}
function TicketRow({ ticket }: { ticket: Ticket }) {
  return (
    <article className="work-row ticket-row">
      <span className={"status-dot " + ticket.status} />
      <div>
        <a className="item-title" href={"#tickets/" + ticket.id}>
          <span className="ticket-key">{ticket.key}</span> {ticket.title}
        </a>
        <TicketBadges ticket={ticket} />
        <RepositoryBadges ids={ticket.repositoryIds} />
        <small>
          {capital(ticket.status)}
          {ticket.assignee ? " · " + ticket.assignee.label : ""} ·{" "}
          {count(ticket.commentCount, "comment")} · last activity{" "}
          {timestamp(ticket.lastActivityAt)}
        </small>
      </div>
    </article>
  );
}
/** Files a ticket from its title; the rest is written on the ticket itself. */
function NewTicket({
  itemId,
  disabled = false,
}: {
  itemId?: string;
  disabled?: boolean;
}) {
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<TicketKind>("bug");
  const [priority, setPriority] = useState<TicketPriority>("normal");
  const [added, setAdded] = useState<{ title: string; href: string } | null>(
    null,
  );
  const create = useCommand(commands.createTicket);
  return (
    <form
      className="quick-add"
      onSubmit={(e) => {
        e.preventDefault();
        if (!title.trim()) return;
        create.mutate(
          {
            title: title.trim(),
            description: "",
            kind,
            priority,
            status: "open",
            resolution: "",
            itemId: itemId ?? null,
          },
          {
            onSuccess: (ticket) => {
              setTitle("");
              setAdded({ title: ticket.title, href: "#tickets/" + ticket.id });
            },
          },
        );
      }}
    >
      <input
        aria-label="New ticket title"
        placeholder={
          itemId ? "File a ticket for this work…" : "What went wrong?…"
        }
        required
        maxLength={1000}
        disabled={disabled}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <select
        aria-label="New ticket kind"
        value={kind}
        disabled={disabled}
        onChange={(e) => setKind(e.target.value as TicketKind)}
      >
        {KINDS.map((k) => (
          <option key={k} value={k}>
            {capital(k)}
          </option>
        ))}
      </select>
      <select
        aria-label="New ticket priority"
        value={priority}
        disabled={disabled}
        onChange={(e) => setPriority(e.target.value as TicketPriority)}
      >
        {PRIORITIES.map((p) => (
          <option key={p} value={p}>
            {capital(p)}
          </option>
        ))}
      </select>
      <button
        className="primary"
        disabled={disabled || !title.trim() || create.isPending}
      >
        File ticket
      </button>
      <ErrorMessage error={create.error} />
      <AddedLine added={added} />
    </form>
  );
}
function TicketList() {
  const [q, setQ] = useState("");
  const [view, setView] = useState<View>("active");
  const [kind, setKind] = useState("");
  const [priority, setPriority] = useState("");
  const [label, setLabel] = useState("");
  const [repositoryId, setRepositoryId] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [sort, setSort] = useState("priority");
  const [archived, setArchived] = useState(false);
  const [offset, setOffset] = useState(0);
  const [more, setMore] = useState(false);
  const params = new URLSearchParams({
    status: view,
    sort,
    archived: String(archived),
    limit: String(PAGE),
    offset: String(offset),
  });
  const filters = {
    q,
    kind,
    priority,
    label: label.trim(),
    repositoryId,
    assigneeId,
  };
  for (const [key, value] of Object.entries(filters))
    if (value) params.set(key, value);
  const list = useData<Answer<"/api/v1/tickets">>(
    "/tickets?" + params.toString(),
  );
  const participants = useData<DiscussionParticipants>(
    "/discussions/participants",
  );
  // Any filter change starts again from the first page.
  const filter =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      set(value);
      setOffset(0);
    };
  const filtered = view !== "active" || Object.values(filters).some(Boolean);
  // The choices folded behind "Filters" that differ from their defaults, which the toggle counts.
  const folded = [
    kind,
    priority,
    label.trim(),
    assigneeId,
    sort !== "priority",
    archived,
    repositoryId,
  ].filter(Boolean).length;
  return (
    <>
      <header>
        <h1>Tickets</h1>
      </header>
      <NewTicket />
      <div className="toolbar ticket-filters">
        <input
          aria-label="Find tickets"
          placeholder="Find tickets…"
          value={q}
          onChange={(e) => filter(setQ)(e.target.value)}
        />
        <select
          aria-label="Filter tickets by status"
          value={view}
          onChange={(e) => filter(setView)(e.target.value as View)}
        >
          {Object.entries(VIEWS).map(([value, text]) => (
            <option key={value} value={value}>
              {text}
            </option>
          ))}
        </select>
        <button
          type="button"
          className={"ticket-more" + (folded ? " active" : "")}
          aria-expanded={more}
          aria-controls="ticket-more-filters"
          onClick={() => setMore(!more)}
        >
          Filters{folded ? ` (${folded})` : ""}
        </button>
      </div>
      {more && (
        <div
          className="toolbar ticket-filters ticket-more-filters"
          id="ticket-more-filters"
          role="group"
          aria-label="More ticket filters"
        >
          <select
            aria-label="Filter tickets by kind"
            value={kind}
            onChange={(e) => filter(setKind)(e.target.value)}
          >
            <option value="">All kinds</option>
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {capital(k)}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter tickets by priority"
            value={priority}
            onChange={(e) => filter(setPriority)(e.target.value)}
          >
            <option value="">Any priority</option>
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {capital(p)}
              </option>
            ))}
          </select>
          <input
            aria-label="Filter tickets by label"
            placeholder="Label…"
            value={label}
            onChange={(e) => filter(setLabel)(e.target.value)}
          />
          <select
            aria-label="Filter tickets by assignee"
            value={assigneeId}
            onChange={(e) => filter(setAssigneeId)(e.target.value)}
          >
            <option value="">Anyone</option>
            <option value="none">Unassigned</option>
            {(participants.data?.items ?? [])
              .filter((p) => p.active)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.kind === "human" ? "Assigned to you" : p.label}
                </option>
              ))}
          </select>
          <select
            aria-label="Sort tickets"
            value={sort}
            onChange={(e) => filter(setSort)(e.target.value)}
          >
            <option value="priority">Priority first</option>
            <option value="recent">Recent activity first</option>
          </select>
          <RepositoryFilter
            value={repositoryId}
            onChange={filter(setRepositoryId)}
            label="Filter tickets by repository"
          />
          <label>
            <input
              type="checkbox"
              checked={archived}
              onChange={(e) => filter(setArchived)(e.target.checked)}
            />{" "}
            Show archive
          </label>
        </div>
      )}
      <ErrorMessage error={list.error} />
      {list.isPending ? (
        <p>Loading tickets…</p>
      ) : !list.error && !list.data?.items.length ? (
        <Empty>
          {archived
            ? "No archived tickets match."
            : filtered
              ? "No tickets match these filters."
              : "No open tickets. File one above when something goes wrong."}
        </Empty>
      ) : null}
      <div className="work-list">
        {(list.data?.items ?? []).map((ticket) => (
          <TicketRow key={ticket.id} ticket={ticket} />
        ))}
      </div>
      <Pager
        offset={offset}
        total={list.data?.total ?? 0}
        onChange={setOffset}
        label="tickets"
      />
    </>
  );
}
function TicketView({ id, comment }: { id: string; comment?: string }) {
  const [commentsOffset, setCommentsOffset] = useState<number | null>(null);
  useEffect(() => {
    setCommentsOffset(null);
  }, [id]);
  const queryPath =
    commentsOffset === null
      ? "/tickets/" + id
      : `/tickets/${id}?comments=${COMMENTS_PAGE}&commentsOffset=${commentsOffset}`;
  const query = useData<TicketDetail>(queryPath, undefined, {
    keepPrevious: commentsOffset !== null,
  });
  const loaded = query.data?.comments;
  // The heading shows the title; "Rename" opens its field.
  const [renaming, setRenaming] = useState(false);
  // The resolution is asked for when the ticket is being closed, and shown once it has one.
  const [resolving, setResolving] = useState(false);
  useEffect(() => {
    if (resolving) document.getElementById("ticket-resolution-" + id)?.focus();
  }, [resolving, id]);
  // Where the page on screen starts, as Comments works it out.
  const firstShown = !loaded
    ? 0
    : commentsOffset === null
      ? Math.max(0, loaded.total - loaded.items.length)
      : commentsOffset;
  const revealed = useReveal(
    comment,
    query.isSuccess && !query.isPlaceholderData,
    (loaded?.items ?? []).map((c) => c.id),
    firstShown > 0
      ? () => setCommentsOffset(Math.max(0, firstShown - COMMENTS_PAGE))
      : null,
  );
  const participants = useData<DiscussionParticipants>(
    "/discussions/participants",
  );
  const action = useWrites();
  const ticket = query.data;
  if (!ticket)
    return (
      <>
        <ErrorMessage error={query.error} />
        {query.isPending && <p>Loading ticket…</p>}
      </>
    );
  const locked = ticket.archived || action.isPending;
  const patch = (fields: Omit<Schema["TicketUpdate"], "revision">) =>
    action.mutate(() =>
      commands.updateTicket(ticket.id, {
        revision: ticket.revision,
        ...fields,
      }),
    );
  // New assignments go to someone who can still act; a revoked assignee stays visible.
  const assignable = (participants.data?.items ?? []).filter(
    (p) => p.active || p.id === ticket.assigneeId,
  );
  return (
    <>
      <a className="back" href="#tickets">
        <Icon name="back" />
        All tickets
      </a>
      <header className="title-row">
        <h1>
          <span className="ticket-key">{ticket.key}</span> {ticket.title}
        </h1>
        <div className="toolbar">
          <StatusSelect
            value={ticket.status}
            options={STATUSES}
            disabled={locked}
            onChange={(status) => {
              // Done needs a resolution: its field opens to be written, and "Mark Done" closes.
              if (status === "done" && !ticket.resolution.trim())
                setResolving(true);
              else patch({ status });
            }}
          />
          <ReminderButton
            targetType="ticket"
            targetId={ticket.id}
            archived={ticket.archived}
          />
          {!ticket.archived && (
            <button
              aria-pressed={renaming}
              onClick={() => setRenaming(!renaming)}
            >
              Rename
            </button>
          )}
          <button
            disabled={action.isPending}
            onClick={() =>
              action.mutate(() =>
                commands.setTicketArchived(ticket.id, !ticket.archived, {
                  revision: ticket.revision,
                }),
              )
            }
          >
            {ticket.archived ? "Recover ticket" : "Archive ticket"}
          </button>
        </div>
      </header>
      {ticket.archived && (
        <p>Archived ticket. Recover it to change it or comment.</p>
      )}
      <p className="ticket-meta">
        Filed by <Who person={ticket.author} /> · {timestamp(ticket.createdAt)}
        {ticket.closedAt && <> · Done {timestamp(ticket.closedAt)}</>}
      </p>
      <ErrorMessage error={action.error} />
      <div className="toolbar ticket-fields">
        <label>
          Kind
          <select
            aria-label="Kind"
            value={ticket.kind}
            disabled={locked}
            onChange={(e) => patch({ kind: e.target.value as TicketKind })}
          >
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {capital(k)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Priority
          <select
            aria-label="Priority"
            value={ticket.priority}
            disabled={locked}
            onChange={(e) =>
              patch({ priority: e.target.value as TicketPriority })
            }
          >
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {capital(p)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Assignee
          <select
            aria-label="Assignee"
            value={ticket.assigneeId ?? ""}
            disabled={locked}
            onChange={(e) => patch({ assigneeId: e.target.value || null })}
          >
            <option value="">Unassigned</option>
            {assignable.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
                {p.active ? "" : " (revoked)"}
              </option>
            ))}
            {ticket.assignee &&
              !assignable.some((p) => p.id === ticket.assigneeId) && (
                <option value={ticket.assignee.id}>
                  {ticket.assignee.label}
                </option>
              )}
          </select>
        </label>
      </div>
      {(
        [
          ["title", "Title", false, 1000, undefined],
          [
            "description",
            "Description",
            true,
            100000,
            "What happened, how to reproduce it, and what you expected",
          ],
          [
            "resolution",
            "Resolution (needed to mark Done)",
            true,
            100000,
            "What fixed it, or why it was closed",
          ],
        ] as const
      )
        .filter(([field]) =>
          field === "title"
            ? renaming || hasUnsavedDraft("ticket-title-" + ticket.id)
            : field !== "resolution" ||
              resolving ||
              ticket.status === "done" ||
              ticket.resolution.trim() !== "" ||
              hasUnsavedDraft("ticket-resolution-" + ticket.id),
        )
        .map(([field, label, multiline, maxLength, placeholder]) => (
        <DraftField
          key={field}
          readFirst={multiline}
          draftKey={`ticket-${field}-${ticket.id}`}
          label={label}
          initial={ticket[field]}
          revision={ticket.revision}
          multiline={multiline}
          maxLength={maxLength}
          placeholder={placeholder}
          disabled={ticket.archived}
          save={(value, revision) =>
            commands.updateTicket(ticket.id, { revision, [field]: value })
          }
        />
      ))}
      {resolving && ticket.status !== "done" && !ticket.archived && (
        <div className="toolbar ticket-resolve">
          <button
            className="primary"
            disabled={locked || !ticket.resolution.trim()}
            onClick={() => {
              setResolving(false);
              patch({ status: "done" });
            }}
          >
            Mark Done
          </button>
          <button className="quiet" onClick={() => setResolving(false)}>
            Not now
          </button>
          <span className="muted">
            Write what fixed it, or why it was closed. It saves as you type.
          </span>
        </div>
      )}
      <Labels
        labels={ticket.labels}
        disabled={locked}
        onChange={(labels) => patch({ labels })}
      />
      <RepositoryPicker
        heading="h2"
        value={ticket.repositoryIds}
        onChange={(repositoryIds) => patch({ repositoryIds })}
        disabled={locked}
      />
      <section>
        <h2>Work item</h2>
        {ticket.item ? (
          <p>
            <a href={"#work/" + ticket.item.id}>{ticket.item.title}</a> ·{" "}
            {ticket.item.status}
            {ticket.item.archived ? " · archived" : ""}{" "}
            <button
              className="quiet"
              disabled={locked}
              onClick={() => patch({ itemId: null })}
            >
              Unlink work item
            </button>
          </p>
        ) : (
          <WorkPicker
            disabled={locked}
            onPick={(itemId) => patch({ itemId })}
          />
        )}
      </section>
      <DependenciesPanel
        target={{ type: "ticket", id: ticket.id }}
        disabled={ticket.archived}
      />
      <Comments
        ticket={ticket}
        commentsOffset={commentsOffset}
        onCommentsOffset={setCommentsOffset}
        revealed={revealed}
      />
      <DiagramLinks target={`tickets/${ticket.id}`} />
      <ChangeHistory id={ticket.id} changes={ticket.history.length} />
    </>
  );
}
function Labels({
  labels,
  disabled,
  onChange,
}: {
  labels: string[];
  disabled: boolean;
  onChange: (labels: string[]) => void;
}) {
  const [value, setValue] = useState("");
  return (
    <section>
      <h2>Labels</h2>
      <p className="ticket-badges">
        {labels.map((label) => (
          <span className="badge" key={label}>
            {label}{" "}
            <button
              type="button"
              className="quiet"
              aria-label={"Remove label " + label}
              disabled={disabled}
              onClick={() => onChange(labels.filter((l) => l !== label))}
            >
              ×
            </button>
          </span>
        ))}
        {!labels.length && <small>No labels.</small>}
      </p>
      <form
        className="inline"
        onSubmit={(e) => {
          e.preventDefault();
          const label = value.trim().toLowerCase();
          if (label && !labels.includes(label)) onChange([...labels, label]);
          setValue("");
        }}
      >
        <input
          aria-label="New label"
          placeholder="Add a label, such as sqlite or ci…"
          maxLength={50}
          disabled={disabled}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <button disabled={disabled || !value.trim()}>Add label</button>
      </form>
    </section>
  );
}
function WorkPicker({
  disabled,
  onPick,
}: {
  disabled: boolean;
  onPick: (itemId: string) => void;
}) {
  const [q, setQ] = useState("");
  const [pick, setPick] = useState("");
  const work = useData<Answer<"/api/v1/work-items">>(
    `/work-items?view=all&archived=false&limit=100&q=${encodeURIComponent(q)}`,
  );
  return (
    <form
      className="inline"
      onSubmit={(e) => {
        e.preventDefault();
        if (pick) onPick(pick);
      }}
    >
      <input
        aria-label="Find existing work"
        placeholder="Find existing work…"
        disabled={disabled}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setPick("");
        }}
      />
      <select
        aria-label="Choose existing work"
        disabled={disabled}
        value={pick}
        onChange={(e) => setPick(e.target.value)}
      >
        <option value="">Link this ticket to work…</option>
        {(work.data?.items ?? []).map((i) => (
          <option key={i.id} value={i.id}>
            {i.title}
          </option>
        ))}
      </select>
      <button disabled={disabled || !pick}>Link work item</button>
      <ErrorMessage error={work.error} />
    </form>
  );
}
function Comments({
  ticket,
  commentsOffset,
  onCommentsOffset,
  revealed,
}: {
  ticket: TicketDetail;
  commentsOffset: number | null;
  onCommentsOffset: (offset: number | null) => void;
  /** The comment a search result opened, to mark. */
  revealed?: string;
}) {
  const draftKey = contextStorageKey("ticket-comment-draft", ticket.id);
  const [text, setText] = useState(() => localStore.read(draftKey).value ?? "");
  const [storageWarning, setStorageWarning] = useState(
    () => !localStore.read(draftKey).ok,
  );
  useEffect(() => {
    const stored = localStore.read(draftKey);
    setText(stored.value ?? "");
    setStorageWarning(!stored.ok);
  }, [draftKey]);
  const post = useCommand((body: { text: string }) =>
    commands.commentOnTicket(ticket.id, body),
  );
  const { items, total } = ticket.comments;
  const field = "ticket-comment-" + ticket.id;
  const start =
    commentsOffset === null ? Math.max(0, total - items.length) : commentsOffset;
  const end = start + items.length;
  const paged = total > items.length || commentsOffset !== null;
  // The latest comments and the box to add one stay near the top of a long thread; the earlier
  // ones of this page open on request, or by themselves for the comment a search result opened.
  const [earlierShown, setEarlierShown] = useState(false);
  const held =
    commentsOffset !== null || earlierShown
      ? 0
      : Math.max(0, items.length - RECENT_COMMENTS);
  const hidden =
    revealed && items.slice(0, held).some((c) => c.id === revealed) ? 0 : held;
  function updateText(next: string) {
    setText(next);
    if (next) {
      setStorageWarning(!localStore.write(draftKey, next));
    } else {
      localStore.remove(draftKey);
      setStorageWarning(false);
    }
  }
  return (
    <section className="ticket-comments">
      <h2>Comments ({total})</h2>
      {paged && (
        <div className="toolbar compact">
          <p className="muted">
            {commentsOffset === null
              ? `Showing the latest ${items.length} of ${total}.`
              : items.length
                ? `Showing comments ${start + 1}–${end} of ${total}.`
                : `Showing 0 of ${total}.`}
          </p>
          {start > 0 && (
            <button
              type="button"
              className="quiet"
              onClick={() => onCommentsOffset(Math.max(0, start - COMMENTS_PAGE))}
            >
              Earlier comments
            </button>
          )}
          {commentsOffset !== null && end < total && (
            <button
              type="button"
              className="quiet"
              onClick={() =>
                onCommentsOffset(end + COMMENTS_PAGE >= total ? null : end)
              }
            >
              Later comments
            </button>
          )}
          {commentsOffset !== null && (
            <button
              type="button"
              className="quiet"
              onClick={() => onCommentsOffset(null)}
            >
              Latest comments
            </button>
          )}
        </div>
      )}
      {!total && <p className="muted">No comments yet.</p>}
      {hidden > 0 && (
        <button
          type="button"
          className="quiet ticket-comments-earlier"
          onClick={() => setEarlierShown(true)}
        >
          Show {hidden} earlier {hidden === 1 ? "comment" : "comments"}
        </button>
      )}
      {items.slice(hidden).map((comment) => (
        <article
          className={
            "ticket-comment" + (comment.id === revealed ? " is-revealed" : "")
          }
          key={comment.id}
          id={revealId(comment.id)}
          tabIndex={-1}
        >
          <p className="ticket-comment-head">
            <Who person={comment.author} /> · {timestamp(comment.createdAt)}
          </p>
          <Markdown text={comment.text} untrusted />
        </article>
      ))}
      {!ticket.archived && (
        <form
          className="ticket-comment-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim())
              post.mutate(
                { text: text.trim() },
                {
                  onSuccess: () => {
                    localStore.remove(draftKey);
                    setText("");
                    setStorageWarning(false);
                    onCommentsOffset(null);
                  },
                },
              );
          }}
        >
          <label htmlFor={field}>Add a comment</label>
          <textarea
            id={field}
            maxLength={100000}
            placeholder="What you tried, found or changed. Comments can't be edited."
            value={text}
            onChange={(e) => updateText(e.target.value)}
          />
          {storageWarning && (
            <p className="warning">
              Browser draft storage unavailable; keep this tab open until posted.
            </p>
          )}
          <button className="primary" disabled={!text.trim() || post.isPending}>
            Add comment
          </button>
          <ErrorMessage error={post.error} />
        </form>
      )}
    </section>
  );
}
/** A work item's tickets, newest activity first, with a way to file one for it. */
export function TicketsSection({
  itemId,
  disabled = false,
  heading = true,
}: {
  itemId: string;
  disabled?: boolean;
  /** False inside a fold, which names the section. */
  heading?: boolean;
}) {
  const [offset, setOffset] = useState(0);
  const list = useData<Answer<"/api/v1/tickets">>(
    `/tickets?itemId=${encodeURIComponent(itemId)}&status=all&sort=recent&limit=${PAGE}&offset=${offset}`,
  );
  return (
    <section className="ticket-section">
      {heading && <h3>Tickets</h3>}
      <NewTicket itemId={itemId} disabled={disabled} />
      <ErrorMessage error={list.error} />
      {list.isPending ? (
        <p>Loading tickets…</p>
      ) : !list.error && !list.data?.items.length ? (
        <p className="muted">No tickets for this work item.</p>
      ) : null}
      <div className="work-list">
        {(list.data?.items ?? []).map((ticket) => (
          <TicketRow key={ticket.id} ticket={ticket} />
        ))}
      </div>
      <Pager
        offset={offset}
        total={list.data?.total ?? 0}
        onChange={setOffset}
        label="tickets"
      />
    </section>
  );
}
