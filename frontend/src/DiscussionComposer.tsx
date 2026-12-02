import { useEffect, useRef, useState, type FormEvent } from "react";
import { contextStorageKey } from "./api";
import { ErrorMessage } from "./ui/Messages";
import {
  useContextSearch,
  ContextPicker,
  type ContextChoice,
} from "./discussionContexts";
import { localStore } from "./storage";
import type {
  ChatOverview,
  DiscussionParticipants,
  DiscussionRole,
  Schema,
} from "./apiTypes";

/** A notification recipient and their displayed name. */
type NotificationTarget = Schema["Target"] & { label?: string };

type Draft = {
  title: string;
  text: string;
  contexts: ContextChoice[];
  chatId: string;
  notifyTargets: NotificationTarget[];
};

const NO_CONTEXTS: ContextChoice[] = [];

const emptyDraft: Draft = {
  title: "",
  text: "",
  contexts: [],
  chatId: "",
  notifyTargets: [],
};

// A draft with nothing saved starts with the tags its place gives it, such as a roadmap's view.
function startingDraft(contexts: ContextChoice[]): Draft {
  return { ...emptyDraft, contexts };
}

function readDraft(key: string, contexts: ContextChoice[]) {
  const stored = localStore.read(key);
  if (!stored.value)
    return { value: startingDraft(contexts), warning: !stored.ok };
  try {
    const parsed = JSON.parse(stored.value) as Partial<Draft>;
    return {
      value: {
        title: typeof parsed.title === "string" ? parsed.title : "",
        text: typeof parsed.text === "string" ? parsed.text : "",
        contexts: Array.isArray(parsed.contexts) ? parsed.contexts : [],
        chatId: typeof parsed.chatId === "string" ? parsed.chatId : "",
        notifyTargets: Array.isArray(parsed.notifyTargets) ? parsed.notifyTargets : [],
      },
      warning: !stored.ok,
    };
  } catch {
    return { value: startingDraft(contexts), warning: !stored.ok };
  }
}

function useDiscussionDraft(scope: string, contexts: ContextChoice[]) {
  const key = contextStorageKey("discussion-draft", scope);
  const [draft, setDraft] = useState(() => readDraft(key, contexts).value);
  const [storageWarning, setStorageWarning] = useState(
    () => readDraft(key, contexts).warning,
  );
  const [dirty, setDirty] = useState(false);
  const version = useRef(0);

  useEffect(() => {
    if (!dirty) return;
    setStorageWarning(!localStore.write(key, JSON.stringify(draft)));
  }, [dirty, draft, key]);

  function update<K extends keyof Draft>(name: K, value: Draft[K]) {
    version.current += 1;
    setDraft((current) => ({ ...current, [name]: value }));
    setDirty(true);
  }

  function clear() {
    version.current += 1;
    localStore.remove(key);
    setDraft(startingDraft(contexts));
    setDirty(false);
    setStorageWarning(false);
  }

  return { draft, update, clear, storageWarning, version };
}

function titleFromText(text: string) {
  return text.split(/\r?\n/)[0].trim().slice(0, 120) || "Untitled discussion";
}

export function Composer({
  scope,
  initialContexts = NO_CONTEXTS,
  mode,
  participants,
  roles,
  chats,
  onSubmit,
}: {
  scope: string;
  // The tags a new draft starts with; one restored from storage keeps its own.
  initialContexts?: ContextChoice[];
  mode: "new" | "reply";
  participants?: DiscussionParticipants;
  roles: DiscussionRole[];
  chats: ChatOverview[];
  onSubmit: (body: Schema["DiscussionCreate"]) => Promise<unknown>;
}) {
  const { draft, update, clear, storageWarning, version } = useDiscussionDraft(
    scope,
    initialContexts,
  );
  const [error, setError] = useState<unknown>(null);
  const [isPending, setIsPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [contextQuery, setContextQuery] = useState("");
  const contextSearch = useContextSearch(contextQuery);
  const activeRecipients = (participants?.items ?? []).filter(
    (participant) =>
      participant.active && participant.id !== participants?.self.id,
  );
  const recipientRoles = roles.filter(
    (role) => role.ownerId && role.ownerId !== participants?.self.id,
  );

  function targetSelected(target: NotificationTarget) {
    return draft.notifyTargets.some(
      (entry) => entry.kind === target.kind && entry.id === target.id,
    );
  }

  function toggleRecipient(target: NotificationTarget) {
    update(
      "notifyTargets",
      targetSelected(target)
        ? draft.notifyTargets.filter(
            (entry) => entry.kind !== target.kind || entry.id !== target.id,
          )
        : [...draft.notifyTargets, target],
    );
  }

  function buildBody(): Schema["DiscussionCreate"] {
    const body: Schema["DiscussionCreate"] = {
      text: draft.text.trim(),
      chatId: draft.chatId || null,
    };
    if (draft.notifyTargets.length) {
      body.notify = draft.notifyTargets.map(({ kind, id }) => ({ kind, id }));
    }
    if (mode === "new") {
      body.title = draft.title.trim() || titleFromText(draft.text);
      // A new thread takes no free-text repository labels (schema v22): it is tagged instead.
      body.contexts = draft.contexts.map(({ type, id }) => ({ type, id }));
    }
    return body;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.text.trim()) return;
    setError(null);
    setNotice("");
    setIsPending(true);
    const submittedVersion = version.current;
    try {
      await onSubmit(buildBody());
      if (version.current === submittedVersion) clear();
      else
        setNotice(
          "Sent. Edits made while it was sending are still saved as a draft.",
        );
    } catch (failure) {
      setError(failure);
    } finally {
      setIsPending(false);
    }
  }

  const eligibleTargets = [
    ...activeRecipients.map((participant) => ({
      kind: participant.kind,
      id: participant.id,
      label: participant.label,
    })),
    ...recipientRoles.map((role) => ({
      kind: "role" as const,
      id: role.id,
      label: roleRecipientLabel(role, participants),
    })),
  ];
  const canSubmit = !!draft.text.trim() && !isPending;

  return (
    <form className="discussion-composer" onSubmit={submit}>
      {mode === "new" && (
        <label>
          Title (optional)
          <input
            value={draft.title}
            onChange={(event) => update("title", event.target.value)}
            placeholder="Defaults to the first line of the post"
            maxLength={500}
          />
        </label>
      )}
      <label>
        {mode === "new" ? "Post" : "Reply"}
        <textarea
          aria-label={mode === "new" ? "Post message" : "Reply message"}
          autoFocus={mode === "new"}
          value={draft.text}
          onChange={(event) => update("text", event.target.value)}
          placeholder={
            mode === "new"
              ? "Share information or ask a question…"
              : "Write a reply…"
          }
          required
        />
      </label>
      {mode === "new" && (
        <div className="discussion-composer-scope">
          <ContextPicker
            label="Link existing context (optional)"
            query={contextQuery}
            onQueryChange={setContextQuery}
            selected={draft.contexts}
            onAdd={(choice) => {
              update("contexts", [...draft.contexts, choice]);
              setContextQuery("");
            }}
            onRemove={(choice) =>
              update(
                "contexts",
                draft.contexts.filter(
                  (context) =>
                    context.type !== choice.type || context.id !== choice.id,
                ),
              )
            }
            results={contextSearch.data?.items ?? []}
            loading={contextSearch.isFetching}
          />
        </div>
      )}
      <label>
        Related agent chat (optional)
        <select
          value={draft.chatId}
          onChange={(event) => update("chatId", event.target.value)}
        >
          <option value="">No linked agent chat</option>
          {chats.map((chat) => (
            <option key={chat.id} value={chat.chatId}>
              {chat.title} · {chat.chatId}
            </option>
          ))}
        </select>
      </label>
      <details className="discussion-notifications">
        <summary>
          Notify participants
          {draft.notifyTargets.length > 0 && (
            <> · {draft.notifyTargets.map((target) => target.label ?? target.id).join(", ")}</>
          )}
        </summary>
        <fieldset className="discussion-notification-recipients">
          <legend className="sr-only">Recipients</legend>
          {eligibleTargets.length === 0 && (
            <p className="muted">No recipients available.</p>
          )}
          {eligibleTargets.map((target) => (
            <label className="checkbox-label" key={target.kind + ":" + target.id}>
              <input
                type="checkbox"
                checked={targetSelected(target)}
                onChange={() => toggleRecipient(target)}
              />
              {target.label}
            </label>
          ))}
        </fieldset>
      </details>
      {storageWarning && (
        <p className="warning" role="status">
          Browser storage is unavailable; this draft is kept only while this
          page stays open.
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      <ErrorMessage error={error} />
      <div className="toolbar">
        <button className="primary" disabled={!canSubmit}>
          {isPending
            ? "Sending…"
            : mode === "new"
              ? "Post discussion"
              : "Send reply"}
        </button>
      </div>
    </form>
  );
}

function roleRecipientLabel(
  role: DiscussionRole,
  participants?: DiscussionParticipants,
) {
  const owner = participants?.items.find(
    (participant) => participant.id === role.ownerId,
  );
  const contextTypeLabel =
    role.contextType === "item"
      ? "work item"
      : role.contextType === "roadmap"
        ? "roadmap"
        : "step";
  const context =
    role.contextTitle || `${contextTypeLabel} ${role.contextId.slice(0, 8)}`;
  const ownership = !role.ownerId
    ? "unassigned"
    : owner?.active
      ? `owned by ${owner.label}`
      : `owner ${role.ownerLabel ?? role.ownerId.slice(0, 8)} inactive`;
  return `${role.label} (${context}, ${ownership})`;
}
