import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  keepPreviousData,
  QueryClient as TanStackQueryClient,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type { Query, QueryClient } from "@tanstack/react-query";
import { request, contextStorageKey, getDataContext, ApiError } from "./api";
import { localStore, readIdSet } from "./storage";
import { noteWrite } from "./staleProposals";
/**
 * The app's query client, with the defaults every read and write starts from. The server runs on
 * this machine, so a read never waits for the browser to report itself online, as writes don't
 * (`useCommand`).
 */
export function createQueryClient() {
  return new TanStackQueryClient({
    defaultOptions: {
      queries: { retry: 1, refetchOnWindowFocus: true, networkMode: "always" },
      mutations: { retry: false },
    },
  });
}

// The session is left alone: reading it again would start a new one.
const notSession = (q: Query) => q.queryKey[0] !== "session";
/**
 * Reads again every view a write may have changed. Invalidation restarts a fetch in flight only
 * for a query with data and an open view. Any other fetch runs on, and one that began before the
 * write committed would keep its answer from before the write. So those are cancelled first:
 * invalidation then reads every open view again, and a query no view shows goes back to idle and
 * reads when a view opens it. A fetch invalidation restarts is left to it, so an earlier write
 * still waits for the read that replaced its own.
 */
export async function refreshAfterWrite(client: QueryClient) {
  await client.cancelQueries({
    predicate: (q) =>
      notSession(q) && (q.state.data === undefined || !q.isActive()),
  });
  await client.invalidateQueries({ predicate: notSession });
}
/** The read `useData` makes of a path, for reading several at once with `useQueries`. */
export function dataQuery<T>(path: string, conditional = false) {
  return {
    queryKey: [getDataContext(), path],
    queryFn: () =>
      conditional
        ? request<T>(path, "GET", undefined, { conditional })
        : request<T>(path),
  };
}
/**
 * `refreshMs` keeps a view of something that changes elsewhere current while it is open.
 * `keepPrevious` keeps the last answer on screen while another path loads, as when a page asks
 * for another window of days; `isPlaceholderData` says when it is the old one. It defaults to on
 * with `refreshMs`; pass false when another path's answer must never stand in, as for another
 * record's page.
 */
function subscribeVisibility(callback: () => void) {
  if (typeof document === "undefined") return () => undefined;
  document.addEventListener("visibilitychange", callback);
  return () => document.removeEventListener("visibilitychange", callback);
}

function isDocumentVisible() {
  return typeof document === "undefined" || document.visibilityState !== "hidden";
}

function useDocumentVisible() {
  return useSyncExternalStore(subscribeVisibility, isDocumentVisible, () => true);
}

export function useData<T>(
  path: string,
  /** How often to read again, in ms; or, from the latest answer, how often until the next. */
  refreshMs?: number | ((data: T | undefined) => number),
  {
    keepPrevious,
    conditional = false,
    enabled = true,
  }: {
    keepPrevious?: boolean;
    /** Send the last answer's tag, and keep that answer when the server says it is unchanged. */
    conditional?: boolean;
    enabled?: boolean;
  } = {},
) {
  const visible = useDocumentVisible();
  return useQuery({
    ...dataQuery<T>(path, conditional),
    enabled,
    refetchIntervalInBackground: false,
    refetchInterval: !visible
      ? false
      : typeof refreshMs === "function"
        ? (query) => refreshMs(query.state.data as T | undefined)
        : refreshMs,
    placeholderData:
      (keepPrevious ?? Boolean(refreshMs)) ? keepPreviousData : undefined,
  });
}
/**
 * A typed command, from commands.ts, that reads again what it may have changed. The server runs
 * on this machine, so a write never waits for the browser to report itself online.
 */
export function useCommand<TBody, TResult>(
  command: (body: TBody) => Promise<TResult>,
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: command,
    networkMode: "always",
    onSuccess: (answer) => {
      // A plan edit says which waiting proposals it sent back (UI roadmap step 2.1).
      noteWrite(answer);
      return refreshAfterWrite(client);
    },
  });
}
/** Starts a write; one that throws before its request is under way fails as a refused one does. */
function start<T>(write: () => Promise<T>): Promise<T> {
  try {
    return write();
  } catch (failure) {
    return Promise.reject(failure);
  }
}
/**
 * One pending state and error for a page's several writes, each a typed command:
 * `writes.mutate(() => commands.updateTicket(id, body))`.
 *
 * The write starts inside `mutate`, while the event that asked for it is current. A mutation
 * calls its function a few microtasks later, by when React has put a controlled checkbox or
 * select back to its rendered value, so a write started there would send `e.target`'s old value.
 * The mutation then follows the started write: its pending state, its error, the refresh after.
 * `mutateAsync` gives the command's own answer.
 */
export function useWrites() {
  const writes = useCommand((started: Promise<unknown>) => started);
  return {
    ...writes,
    mutate: (
      write: () => Promise<unknown>,
      options?: Parameters<typeof writes.mutate>[1],
    ) => writes.mutate(start(write), options),
    mutateAsync: <T>(
      write: () => Promise<T>,
      options?: Parameters<typeof writes.mutateAsync>[1],
    ) => writes.mutateAsync(start(write), options) as Promise<T>,
  };
}
/**
 * Tree nodes the person collapsed, remembered in this browser. `reveal` opens
 * nodes for this view only, so a reload restores what the person chose.
 */
export function useCollapsed(key: string) {
  const [collapsed, setCollapsed] = useState(() => readIdSet(key));
  return {
    collapsed,
    toggle: (id: string) => {
      const next = new Set(collapsed);
      if (!next.delete(id)) next.add(id);
      setCollapsed(next);
      localStore.write(key, JSON.stringify([...next]));
    },
    reveal: (ids: string[]) =>
      setCollapsed(new Set([...collapsed].filter((c) => !ids.includes(c)))),
    /** Collapses or expands all of these nodes at once. */
    setClosed: (ids: string[], closed: boolean) => {
      const next = new Set(collapsed);
      for (const id of ids) {
        if (closed) next.add(id);
        else next.delete(id);
      }
      setCollapsed(next);
      localStore.write(key, JSON.stringify([...next]));
    },
  };
}
/** A panel width the person dragged to, remembered in this browser; null keeps the layout's own width. */
export function useStoredWidth(key: string, min: number, max: number) {
  const [width, setWidth] = useState(() => {
    const stored = Number(localStore.read(key).value);
    return stored >= min && stored <= max ? stored : null;
  });
  return {
    width,
    resize: (next: number, done: boolean) => {
      setWidth(next);
      if (done) localStore.write(key, String(next));
    },
    reset: () => {
      setWidth(null);
      localStore.remove(key);
    },
  };
}
// A per-record serialized queue keeps revisions ordered; drafts survive failures and reloads.
const queues = new Map<string, Promise<unknown>>();
// Advance a draft only through revisions this tab actually acknowledged from its
// own base. An unrelated newer field must never promote a recovered stale draft.
const transitions = new Map<string, Map<number, number>>();
/** The text a draft field keyed `key` holds that this browser hasn't saved yet, or null. A
 * field keeps its draft from the first change until a save of that text succeeds. */
export function unsavedDraft(key: string): string | null {
  return localStore.read(contextStorageKey("draft", key, getDataContext()))
    .value;
}
function acknowledgedRevision(recordKey: string, base: number) {
  const seen = new Set<number>();
  const chain = transitions.get(recordKey);
  while (chain?.has(base) && !seen.has(base)) {
    seen.add(base);
    base = chain.get(base)!;
  }
  return base;
}
/**
 * Serializes a non-draft write against a record on the same queue and acknowledged revision chain
 * that `useDraft` uses, so immediate edits to sibling fields (such as tags, category, pin, or
 * archive right after a draft save) wait for pending draft saves and carry the acknowledged
 * revision instead of racing the background query refresh.
 */
export function serializeRecordWrite<T extends { revision: number }>(
  recordId: string,
  baseRevision: number,
  write: (revision: number) => Promise<T>,
): Promise<T> {
  const dataId = getDataContext();
  const recordKey = contextStorageKey("record", recordId, dataId);
  const pending = (queues.get(recordKey) ?? Promise.resolve())
    .catch(() => undefined)
    .then(async () => {
      if (getDataContext() !== dataId) {
        throw new ApiError(
          409,
          "The data folder changed; reload before saving.",
          "data_context",
        );
      }
      const base = acknowledgedRevision(recordKey, baseRevision);
      const result = await write(base);
      const chain = transitions.get(recordKey) ?? new Map<number, number>();
      chain.set(base, result.revision);
      transitions.set(recordKey, chain);
      return result;
    });
  queues.set(recordKey, pending);
  return pending;
}
export function useDraft(
  key: string,
  initial: string,
  revision: number,
  save: (text: string, revision: number) => Promise<{ revision: number }>,
) {
  const client = useQueryClient();
  const contextRef = useRef(getDataContext());
  const dataId = contextRef.current;
  const recordKey = contextStorageKey(
    "record",
    key
      .replace(/^item-(title|description|ado)-/, "item-")
      .replace(
        /^person-(name|title|team|description|email|phone|chat|location|notes)-/,
        "person-",
      )
      .replace(/^repository-(name|url|description)-/, "repository-")
      .replace(/^ticket-(title|description|resolution)-/, "ticket-")
      .replace(/^resource-(title|summary|body)-/, "resource-")
      .replace(/^reminder-(title|notes)-/, "reminder-")
      .replace(/^note-title-/, "note-"),
    dataId,
  );
  const draftKey = contextStorageKey("draft", key, dataId);
  const baseKey = contextStorageKey("draft-base", key, dataId);
  const draftRead = localStore.read(draftKey);
  const baseRead = localStore.read(baseKey);
  const hasDraft = draftRead.value !== null;
  const storedBase = baseRead.value;
  const parsedBase =
    storedBase === null ? (hasDraft ? -1 : revision) : Number(storedBase);
  const base =
    Number.isSafeInteger(parsedBase) && parsedBase >= 0 ? parsedBase : -1;
  const [value, setValue] = useState(() => draftRead.value ?? initial);
  const [storageWarning, setStorageWarning] = useState(
    !draftRead.ok || !baseRead.ok,
  );
  const currentText = useRef(value);
  const [state, setState] = useState(
    !hasDraft
      ? "Saved"
      : base < 0
        ? "Conflict: draft base unavailable. Compare saved value."
        : "Unsaved draft",
  );
  const latest = useRef({ save, revision });
  latest.current.save = save;
  const dirty = useRef(hasDraft);
  const revisionRef = useRef(base);
  const enqueued = useRef<string | null>(null);
  useEffect(() => {
    if (!dirty.current) {
      revisionRef.current = revision;
      setValue(initial);
      currentText.current = initial;
    }
  }, [revision, initial]);
  const flush = () => {
    if (!dirty.current || enqueued.current === value) return;
    if (revisionRef.current < 0) {
      setState("Conflict: draft base unavailable. Compare saved value.");
      return;
    }
    const text = value;
    enqueued.current = text;
    setState("Saving…");
    const pending = (queues.get(recordKey) ?? Promise.resolve())
      .catch(() => undefined)
      .then(async () => {
        if (getDataContext() !== dataId)
          throw new ApiError(
            409,
            "The data folder changed; the original draft is retained.",
            "data_context",
          );
        const base = acknowledgedRevision(recordKey, revisionRef.current);
        const result = await latest.current.save(text, base);
        const chain = transitions.get(recordKey) ?? new Map<number, number>();
        chain.set(base, result.revision);
        transitions.set(recordKey, chain);
        return result;
      });
    queues.set(recordKey, pending);
    pending
      .then((result) => {
        revisionRef.current = result.revision;
        if (currentText.current === text) {
          localStore.remove(draftKey);
          localStore.remove(baseKey);
          dirty.current = false;
          setState("Saved");
          setStorageWarning(false);
        } else {
          if (!localStore.write(baseKey, String(result.revision)))
            setStorageWarning(true);
        }
        void refreshAfterWrite(client);
      })
      .catch((error) => {
        void refreshAfterWrite(client);
        setState(
          error.status === 409
            ? "Conflict: draft kept. Reload to compare."
            : error.status >= 400 && error.status < 500
              ? `Not saved: ${error.message} Draft kept.`
              : "Save failed: draft kept. Retry.",
        );
      })
      .finally(() => {
        enqueued.current = null;
      });
  };
  useEffect(() => {
    if (!dirty.current) return;
    const timer = setTimeout(flush, 800);
    return () => clearTimeout(timer);
  }, [value]);
  return {
    value,
    state,
    set: (text: string) => {
      setValue(text);
      currentText.current = text;
      if (
        !dirty.current &&
        !localStore.write(baseKey, String(revisionRef.current))
      )
        setStorageWarning(true);
      dirty.current = true;
      if (!localStore.write(draftKey, text)) setStorageWarning(true);
      setState("Unsaved draft");
    },
    flush,
    discard: () => {
      localStore.remove(draftKey);
      localStore.remove(baseKey);
      dirty.current = false;
      revisionRef.current = revision;
      setValue(initial);
      currentText.current = initial;
      setState("Saved");
      setStorageWarning(false);
    },
    rebase: () => {
      revisionRef.current = revision;
      if (!localStore.write(baseKey, String(revision))) setStorageWarning(true);
      flush();
    },
    storageWarning,
  };
}
