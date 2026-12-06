import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getDataContext } from "./api";
import { Avatar } from "./Avatar";
import { Markdown } from "./ui/Markdown";
import { Empty, ErrorMessage } from "./ui/Messages";
import { Pager } from "./ui/Pager";
import { ContextReference } from "./discussionContexts";
import { Composer } from "./DiscussionComposer";
import { DiscussionApprovals } from "./DiscussionApprovals";
import { useData, useWrites } from "./hooks";
import { revealId, useReveal } from "./reveal";
import { commands } from "./commands";
import {
  exactDiscussionDate,
  formatDiscussionDate,
} from "./discussionFormatting";
import type {
  ChatOverview,
  DiscussionDetail,
  DiscussionMessage,
  DiscussionParticipants,
  DiscussionRole,
  DiscussionSummary,
  Schema,
} from "./apiTypes";

const PAGE = 50;
const REFRESH_MS = 30_000;

export function DiscussionThread({
  id,
  summary,
  participants,
  roles,
  chats,
  message,
}: {
  id: string;
  summary?: DiscussionSummary;
  participants?: DiscussionParticipants;
  roles: DiscussionRole[];
  chats: ChatOverview[];
  /** A message to bring into view, as a search result names it. */
  message?: string;
}) {
  const [offset, setOffset] = useState<number | null>(null);
  const queryOffset = offset ?? 0;
  const detail = useData<DiscussionDetail>(
    `/discussions/${id}?limit=${PAGE}&offset=${queryOffset}`,
    REFRESH_MS,
  );
  // The first read is at offset 0 only to learn `total`; the thread then opens on its newest page.
  const revealed = useReveal(
    message,
    offset !== null && detail.isSuccess && !detail.isPlaceholderData,
    (detail.data?.messages ?? []).map((m) => m.id),
    queryOffset > 0 ? () => setOffset(Math.max(0, queryOffset - PAGE)) : null,
  );
  const action = useWrites();
  const queryClient = useQueryClient();
  const discussion = detail.data?.discussion ?? summary;
  const messages = detail.data?.messages ?? [];
  const total = detail.data?.total ?? 0;
  const [replyingTo, setReplyingTo] = useState<DiscussionMessage | null>(null);
  const replyPanel = useRef<HTMLDivElement>(null);

  // Open a multi-page thread on its newest messages once the initial read reports `total`.
  useEffect(() => {
    if (offset !== null || detail.data === undefined) return;
    const lastOffset =
      detail.data.total > 0
        ? Math.floor((detail.data.total - 1) / PAGE) * PAGE
        : 0;
    setOffset(lastOffset);
  }, [detail.data, offset]);

  async function archive(archived: boolean) {
    if (!discussion) return;
    await action
      .mutateAsync(() =>
        commands.setDiscussionArchived(id, {
          revision: discussion.revision,
          archived,
        }),
      )
      .catch(() => undefined);
  }

  async function reply(body: Schema["MessageCreate"]) {
    await action.mutateAsync(() =>
      commands.postMessage(id, { ...body, replyToMessageId: replyingTo?.id }),
    );
    setReplyingTo((current) => (current === replyingTo ? null : current));
    const nextTotal = total + 1;
    setOffset(Math.floor((nextTotal - 1) / PAGE) * PAGE);
  }

  function refreshDetail() {
    void queryClient.invalidateQueries({
      queryKey: [
        getDataContext(),
        `/discussions/${id}?limit=${PAGE}&offset=${queryOffset}`,
      ],
    });
  }

  if (detail.isPending) return <p>Loading discussion…</p>;
  if (detail.error && !detail.data)
    return (
      <>
        <ErrorMessage error={detail.error} />
        <p>This discussion could not be loaded.</p>
      </>
    );
  if (!discussion) return <Empty>This discussion is not available.</Empty>;

  return (
    <>
      <div className="discussion-detail-head">
        <div>
          <h2>{discussion.title || "Untitled discussion"}</h2>
          <small className="muted">
            Started {when(discussion.createdAt)} · updated{" "}
            {when(discussion.updatedAt)}
          </small>
          <div className="discussion-contexts" aria-label="Discussion context">
            {discussion.archived && (
              <span className="discussion-archived-label">
                Archived · replies are open
              </span>
            )}
            {discussion.contexts.map((context) => (
              <ContextReference
                key={context.type + context.id}
                context={context}
              />
            ))}
            {discussion.repos.map((repo) => (
              <span className="repo-tag" key={repo}>
                {repo}
              </span>
            ))}
          </div>
        </div>
        <div className="toolbar compact">
          <button type="button" onClick={refreshDetail}>
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void archive(!discussion.archived)}
            disabled={action.isPending}
          >
            {discussion.archived ? "Restore to All" : "Archive"}
          </button>
        </div>
      </div>
      <ErrorMessage error={detail.error || action.error} />
      <DiscussionApprovals id={id} />
      <div className="discussion-message-page">
        <Pager
          offset={queryOffset}
          total={total}
          limit={PAGE}
          onChange={setOffset}
          label="messages"
          className="discussion-pagination"
        />
        {!messages.length ? (
          <Empty>No messages in this thread yet.</Empty>
        ) : (
          <ol className="discussion-messages" aria-label="Discussion messages">
            {messages.map((message) => (
              <DiscussionMessageView
                key={message.id}
                message={message}
                revealed={message.id === revealed}
                participants={participants}
                roles={roles}
                chat={chats.find(
                  (candidate) => candidate.chatId === message.chatId,
                )}
                parentLabel={messages.find(
                  (candidate) => candidate.id === message.replyToMessageId,
                )?.authorLabel}
                onReply={() => {
                  setReplyingTo(message);
                  replyPanel.current?.querySelector("textarea")?.focus();
                }}
              />
            ))}
          </ol>
        )}
      </div>
      <div className="discussion-reply" ref={replyPanel}>
        <h3>Reply</h3>
        {replyingTo && (
          <div className="toolbar compact">
            <span>Replying to {replyingTo.authorLabel}</span>
            <button type="button" className="quiet" onClick={() => setReplyingTo(null)}>
              Reply to thread instead
            </button>
          </div>
        )}
        <Composer
          key={`reply-${id}`}
          scope={`reply-${id}`}
          mode="reply"
          participants={participants}
          roles={roles}
          chats={chats}
          onSubmit={reply}
        />
      </div>
    </>
  );
}

function DiscussionMessageView({
  message,
  revealed,
  participants,
  roles,
  chat,
  parentLabel,
  onReply,
}: {
  message: DiscussionMessage;
  revealed: boolean;
  participants?: DiscussionParticipants;
  roles: DiscussionRole[];
  chat?: ChatOverview;
  parentLabel?: string;
  onReply: () => void;
}) {
  const author = participants?.items.find((participant) => participant.id === message.authorId);
  const messageRole = roles.find((role) => role.id === message.onBehalfOfRoleId);
  return (
    <li
      className={"discussion-message" + (revealed ? " is-revealed" : "")}
      id={revealId(message.id)}
      tabIndex={-1}
    >
      <div className="discussion-message-head">
        {message.automatic ? (
          // Worklog wrote it, inside the person's write that it reports.
          <>
            <span className="brand-mark worklog-avatar" aria-hidden="true">
              w.
            </span>
            <strong>Worklog</strong>
            <span className="person-badge">automatic</span>
          </>
        ) : (
          <>
            <Avatar name={author?.avatar} kind={message.authorKind} />
            <strong>{message.authorLabel}</strong>
            <span className="person-badge">{message.authorKind}</span>
          </>
        )}
        {messageRole && (
          <span className="muted">on behalf of {messageRole.label}</span>
        )}
        <time
          dateTime={message.createdAt}
          title={exactDiscussionDate(message.createdAt)}
        >
          {when(message.createdAt)}
        </time>
      </div>
      {message.replyToMessageId && (
        <small className="muted">
          {parentLabel ? "Reply to " + parentLabel : "Reply to an earlier message"}
        </small>
      )}
      {/* Worklog's own text links to pages of Worklog; what it quotes is escaped. */}
      <Markdown text={message.text} untrusted routes={message.automatic} />
      {message.chatId && (
        <p className="discussion-chat-reference">
          Agent chat:{" "}
          {chat ? (
            <a href={`#chats/${chat.id}`}>{chat.title}</a>
          ) : (
            <code>{message.chatId}</code>
          )}
        </p>
      )}
      <div>
        <button type="button" className="quiet" aria-label={"Reply to " + message.authorLabel} onClick={onReply}>
          Reply
        </button>
      </div>
    </li>
  );
}

function when(iso: string | null | undefined) {
  return formatDiscussionDate(iso);
}
