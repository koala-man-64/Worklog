import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { sessionStore } from "./storage";
import { request, contextStorageKey } from "./api";
import type { components } from "./generatedApi";
import { mount, thumbnail } from "../diagram.js";
import source from "../diagram.js?raw";
import {
  exactDiscussionDate,
  formatDiscussionDate,
} from "./discussionFormatting";
import { DiagramLinkDialog, type LinkChoice } from "./DiagramLinkDialog";
import { Icon } from "./icons";
import { LinkPicker } from "./LinkPicker";
import { Empty, ErrorMessage } from "./ui/Messages";
import "./styles/diagrams.css";

export type Diagram = components["schemas"]["Record"];

/** How many links a record's page lists under "Diagrams": each diagram and each card naming it. */
export function countDiagramLinks(diagrams: Diagram[], target: string) {
  return diagrams.reduce(
    (count, d) =>
      count +
      (d.document.refs?.includes(target) ? 1 : 0) +
      (d.document.components ?? []).filter((c) => c.refs?.includes(target))
        .length,
    0,
  );
}
type Version = components["schemas"]["Version"];
type Receipt = components["schemas"]["Receipt"];

export async function createDiagram(
  document: Partial<Diagram["document"]> & { title: string },
) {
  const d = await request<Receipt>("/diagrams", "POST", { document });
  location.hash = "diagrams/" + d.id;
}

/** A copy's title, kept inside the 250 characters a diagram's title may have. */
const copyTitle = (title: string) =>
  Array.from(title).slice(0, 245).join("") + " copy";

const KINDS: Record<string, string> = {
  roadmaps: "Roadmap",
  repositories: "Repository",
  tickets: "Ticket",
};
/** How a link to a Worklog record reads: its kind, then its title. */
function refLabel(ref: string, titles: Diagram["refTitles"] | undefined) {
  const parts = ref.split("/");
  const kind = parts.length === 3 ? "Step" : (KINDS[parts[0]] ?? "Record");
  const title = titles?.[ref];
  return title ? kind + " · " + title : kind;
}

/** The records a whole diagram is linked to, each by name. */
function LinkedRecords({
  refs,
  titles,
}: {
  refs: string[] | undefined;
  titles: Diagram["refTitles"] | undefined;
}) {
  if (!refs?.length) return null;
  return (
    <p className="diagram-refs muted">
      Linked to{" "}
      {refs.map((ref, i) => (
        <span key={ref}>
          {i > 0 && ", "}
          <a href={"#" + ref}>{refLabel(ref, titles)}</a>
        </span>
      ))}
    </p>
  );
}

function Updated({ at }: { at: string }) {
  return (
    <time dateTime={at} title={exactDiscussionDate(at)}>
      {formatDiscussionDate(at)}
    </time>
  );
}

/**
 * A record's page lists the diagrams linked to it, or to one of their cards. Given the record's
 * name, it also starts a diagram linked to the record and links one that exists already.
 */
export function DiagramLinks({
  target,
  start,
  heading = true,
  onChanged,
}: {
  target: string;
  /** Called after a link is made here, for a page that counts them. */
  onChanged?: () => void;
  /** False inside a section that carries the heading itself. */
  heading?: boolean;
  /** The record's name, for a page that links diagrams itself; `locked` while it takes no new link. */
  start?: { title: string; locked?: boolean };
}) {
  const [links, setLinks] = useState<Diagram[]>([]);
  const [reload, setReload] = useState(0);
  const { error, pending, run } = useRun();
  useEffect(() => {
    let current = true;
    request<Diagram[]>("/diagrams?target=" + encodeURIComponent(target))
      .then((items) => {
        if (current) setLinks(items);
      })
      .catch(() => setLinks([]));
    return () => {
      current = false;
    };
  }, [target, reload]);
  if (!links.length && !start) return null;
  return (
    <section className="diagram-links" aria-label="Diagrams">
      {heading && <h3>Diagrams</h3>}
      <ErrorMessage error={error} />
      {links.length ? (
        <ul>
          {links.flatMap((d) => [
            ...(d.document.refs?.includes(target)
              ? [
                  <li key={d.id}>
                    <a href={"#diagrams/" + d.id}>{d.title}</a>
                  </li>,
                ]
              : []),
            ...(d.document.components ?? [])
              .filter((c) => c.refs?.includes(target))
              .map((c) => (
                <li key={d.id + c.id}>
                  <a href={"#diagrams/" + d.id + "/" + c.id}>
                    {d.title} · {c.title}
                  </a>
                </li>
              )),
          ])}
        </ul>
      ) : (
        <p className="muted">No diagram is linked yet.</p>
      )}
      {start && (
        <div className="diagram-link-actions">
          <button
            type="button"
            disabled={start.locked || pending}
            onClick={() =>
              void run(() =>
                createDiagram({
                  title: Array.from(start.title).slice(0, 250).join(""),
                  refs: [target],
                }),
              )
            }
          >
            Create diagram
          </button>
          <LinkPicker<Diagram>
            action="Link a diagram"
            label="Diagram"
            placeholder="Find a diagram…"
            path={(q) => "/diagrams?q=" + encodeURIComponent(q)}
            linked={(d) => !!d.document.refs?.includes(target)}
            option={(d) => d.title}
            none="No diagrams yet."
            disabled={start.locked || pending}
            onPick={(d) =>
              void run(async () => {
                await request<Receipt>("/diagrams/" + d.id, "PATCH", {
                  changes: { refs: [...(d.document.refs ?? []), target] },
                  revision: d.revision,
                  summary: "Linked to " + start.title.slice(0, 250),
                });
                setReload((n) => n + 1);
                onChanged?.();
              })
            }
          />
        </div>
      )}
    </section>
  );
}

// The canvas reads the theme as it draws; a list of previews draws again when the system's changes.
const dark = () => window.matchMedia("(prefers-color-scheme: dark)");
function useSystemScheme() {
  return useSyncExternalStore(
    (changed) => {
      dark().addEventListener("change", changed);
      return () => dark().removeEventListener("change", changed);
    },
    () => dark().matches,
  );
}

function Canvas({
  record,
  focus,
  onSaved,
  pickRef,
  titles,
}: {
  record: Diagram;
  focus?: string;
  onSaved: () => void;
  pickRef: (linked: string[]) => Promise<string | null>;
  /** The latest names of the linked records, read whenever the canvas lists a link. */
  titles: { current: Diagram["refTitles"] };
}) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!el.current) return;
    let rev = record.revision;
    const draftKey = contextStorageKey("diagram-draft", record.id);
    const stored = sessionStore.read(draftKey).value;
    let draft;
    if (stored && !record.archived) {
      try {
        draft = JSON.parse(stored);
      } catch {
        sessionStore.remove(draftKey);
      }
    }
    if (draft?.document) rev = draft.revision;
    return mount(el.current, draft?.document ?? record.document, {
      draft: !!draft?.document,
      discard: () => {
        sessionStore.remove(draftKey);
        window.location.reload();
      },
      stash: (document) =>
        sessionStore.write(
          draftKey,
          JSON.stringify({ document, revision: rev }),
        ),
      source,
      focus,
      refLabel: (ref) => refLabel(ref, titles.current),
      pickRef,
      refresh:
        record.archived || !record.refreshAvailable
          ? undefined
          : (document: unknown) =>
              request("/diagrams/" + record.id + "/evidence/preview", "POST", {
                document,
                revision: rev,
              }),
      save: record.archived
        ? undefined
        : async (document: unknown, summary = "Canvas edit") => {
            const saved = await request<Receipt>(
              "/diagrams/" + record.id,
              "PATCH",
              { document, revision: rev, summary },
            );
            sessionStore.remove(draftKey);
            rev = saved.revision;
            onSaved();
            return rev;
          },
    });
  }, [record, focus, onSaved, pickRef, titles]);
  return <div ref={el} className="diagram-canvas" />;
}

export function Diagrams({ id, focus }: { id?: string; focus?: string }) {
  return id ? <DiagramPage id={id} focus={focus} /> : <DiagramLibrary />;
}

/** One pending state and error for a page's writes. */
function useRun() {
  const [error, setError] = useState<unknown>(null);
  const [pending, setPending] = useState(false);
  async function run(fn: () => Promise<void>) {
    setPending(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e);
    } finally {
      setPending(false);
    }
  }
  return { error, setError, pending, run };
}

/**
 * One diagram: headed and acted on as any Worklog record, with the canvas filling the rest of the
 * window. The canvas keeps its own copy while it is edited, so the record it was opened with
 * changes only when a restore, an archive or a recover asks for it again; a save updates what
 * the heading shows without redrawing the canvas.
 */
function DiagramPage({ id, focus }: { id: string; focus?: string }) {
  const [opened, setOpened] = useState<Diagram>();
  const [shown, setShown] = useState<Diagram>();
  const [history, setHistory] = useState<Version[] | null>(null);
  const [reload, setReload] = useState(0);
  const { error, setError, pending, run } = useRun();
  const titles = useRef<Diagram["refTitles"]>({});
  useEffect(() => {
    let current = true;
    request<Diagram>("/diagrams/" + id)
      .then((row) => {
        if (!current) return;
        titles.current = row.refTitles;
        setOpened(row);
        setShown(row);
      })
      .catch((e) => {
        if (current) setError(e);
      });
    return () => {
      current = false;
    };
  }, [id, reload, setError]);
  const onSaved = useCallback(() => {
    request<Diagram>("/diagrams/" + id)
      .then((row) => {
        titles.current = row.refTitles;
        setShown(row);
        setHistory(null);
      })
      .catch(setError);
  }, [id, setError]);
  // The editor asks for a record to link; the search that answers it is Worklog's own.
  const [picking, setPicking] = useState<string[] | null>(null);
  const answer = useRef<((ref: string | null) => void) | null>(null);
  const pickRef = useCallback(
    (linked: string[]) =>
      new Promise<string | null>((resolve) => {
        answer.current = resolve;
        setPicking(linked);
      }),
    [],
  );
  const picked = useCallback((choice: LinkChoice | null) => {
    // The editor shows the new link by name before the save that records it.
    if (choice)
      titles.current = { ...titles.current, [choice.ref]: choice.title };
    answer.current?.(choice?.ref ?? null);
    answer.current = null;
    setPicking(null);
  }, []);
  const closePicker = useCallback(() => picked(null), [picked]);
  const again = () => {
    setHistory(null);
    setReload((n) => n + 1);
  };
  return (
    <div className="bounded-screen diagram-page">
      <a className="back" href="#diagrams">
        <Icon name="back" />
        All diagrams
      </a>
      <header className="title-row">
        <h1>{shown?.title ?? "Diagram"}</h1>
        {shown && (
          <div className="toolbar">
            <span className="muted diagram-saved">
              Revision {shown.revision} · saved <Updated at={shown.updatedAt} />
            </span>
            <button
              type="button"
              aria-expanded={history !== null}
              disabled={pending}
              onClick={() =>
                run(async () =>
                  setHistory(
                    history
                      ? null
                      : await request<Version[]>(
                          "/diagrams/" + id + "/history",
                        ),
                  ),
                )
              }
            >
              History
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() =>
                run(() =>
                  createDiagram({
                    ...shown.document,
                    title: copyTitle(shown.title),
                  }),
                )
              }
            >
              Duplicate
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() =>
                run(async () => {
                  await request(
                    `/diagrams/${id}/${shown.archived ? "recover" : "archive"}`,
                    "POST",
                    { revision: shown.revision },
                  );
                  again();
                })
              }
            >
              {shown.archived ? "Recover" : "Archive"}
            </button>
          </div>
        )}
      </header>
      <ErrorMessage error={error} />
      {shown?.archived && (
        <p className="warning">
          Archived: this diagram is out of the list. Recover it to change it.
        </p>
      )}
      <LinkedRecords refs={shown?.document.refs} titles={shown?.refTitles} />
      {history && shown && (
        <ol className="diagram-history" aria-label="Revisions">
          {history.map((v) => (
            <li key={v.revision}>
              <span>
                <strong>Revision {v.revision}</strong> · {v.summary} ·{" "}
                {v.author} · <Updated at={v.createdAt} />
              </span>
              {v.revision === shown.revision ? (
                <span className="muted">Current</span>
              ) : (
                !shown.archived && (
                  <button
                    type="button"
                    disabled={pending}
                    aria-label={"Restore revision " + v.revision}
                    onClick={() =>
                      run(async () => {
                        await request("/diagrams/" + id + "/restore", "POST", {
                          revision: shown.revision,
                          version: v.revision,
                        });
                        again();
                      })
                    }
                  >
                    Restore
                  </button>
                )
              )}
            </li>
          ))}
        </ol>
      )}
      {picking && (
        <DiagramLinkDialog
          linked={picking}
          onPick={picked}
          onClose={closePicker}
        />
      )}
      {opened ? (
        <Canvas
          record={opened}
          focus={focus}
          onSaved={onSaved}
          pickRef={pickRef}
          titles={titles}
        />
      ) : (
        !error && <p>Loading diagram…</p>
      )}
    </div>
  );
}

/** Every diagram, as cards with a preview: name one to start it, or import a diagram file. */
function DiagramLibrary() {
  const [rows, setRows] = useState<Diagram[]>();
  const [archive, setArchive] = useState(false);
  const [query, setQuery] = useState("");
  const [title, setTitle] = useState("");
  const [reload, setReload] = useState(0);
  const { error, setError, pending, run } = useRun();
  const file = useRef<HTMLInputElement>(null);
  useSystemScheme();
  useEffect(() => {
    let current = true;
    request<Diagram[]>("/diagrams?archived=" + archive)
      .then((items) => {
        if (current) setRows(items);
      })
      .catch((e) => {
        if (current) setError(e);
      });
    return () => {
      current = false;
    };
  }, [archive, reload, setError]);
  const found = (rows ?? []).filter((d) =>
    (d.title + " " + d.document.description)
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  return (
    <>
      <header>
        <h1>Diagrams</h1>
        <p className="lede">
          Maps of your systems: what each part does and what it depends on.
        </p>
      </header>
      <form
        className="quick-add"
        onSubmit={(e) => {
          e.preventDefault();
          if (title.trim())
            void run(() => createDiagram({ title: title.trim() }));
        }}
      >
        <input
          aria-label="Diagram name"
          placeholder="Name a new diagram…"
          maxLength={250}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <button className="primary" disabled={pending || !title.trim()}>
          New diagram
        </button>
        <input
          type="file"
          ref={file}
          hidden
          accept=".json"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f)
              void run(async () => createDiagram(JSON.parse(await f.text())));
            e.target.value = "";
          }}
        />
        <button
          type="button"
          disabled={pending}
          onClick={() => file.current?.click()}
        >
          Import JSON
        </button>
      </form>
      <ErrorMessage error={error} />
      <div className="toolbar">
        <input
          type="search"
          aria-label="Find diagrams"
          placeholder="Find diagrams…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <label>
          <input
            type="checkbox"
            checked={archive}
            onChange={(e) => setArchive(e.target.checked)}
          />{" "}
          Show archive
        </label>
      </div>
      {!rows ? (
        !error && <p>Loading diagrams…</p>
      ) : !found.length ? (
        <Empty>
          {query.trim()
            ? "No diagram matches those words."
            : archive
              ? "No archived diagrams."
              : "No diagrams yet. Name one above, or choose Create diagram on a roadmap or step."}
        </Empty>
      ) : null}
      <div className="diagram-grid">
        {found.map((d) => (
          <article className="diagram-card" key={d.id}>
            {/* The title below is the link a keyboard and a screen reader use. */}
            <a
              className="diagram-thumb"
              href={"#diagrams/" + d.id}
              tabIndex={-1}
              aria-hidden="true"
            >
              {d.document.components?.length ? (
                <span
                  ref={(el) => {
                    if (el) thumbnail(el, d.document);
                  }}
                />
              ) : (
                <span className="muted">No cards yet</span>
              )}
            </a>
            <a className="item-title" href={"#diagrams/" + d.id}>
              {d.title}
            </a>
            {d.document.description && (
              <p className="diagram-about">{d.document.description}</p>
            )}
            <LinkedRecords refs={d.document.refs} titles={d.refTitles} />
            <div className="diagram-card-foot">
              <small>
                {d.document.components?.length ?? 0}{" "}
                {d.document.components?.length === 1
                  ? "component"
                  : "components"}{" "}
                · <Updated at={d.updatedAt} />
              </small>
              <span>
                <button
                  type="button"
                  className="quiet"
                  disabled={pending}
                  onClick={() =>
                    run(() =>
                      createDiagram({
                        ...d.document,
                        title: copyTitle(d.title),
                      }),
                    )
                  }
                >
                  Duplicate
                </button>
                <button
                  type="button"
                  className="quiet"
                  disabled={pending}
                  onClick={() =>
                    run(async () => {
                      await request(
                        `/diagrams/${d.id}/${d.archived ? "recover" : "archive"}`,
                        "POST",
                        { revision: d.revision },
                      );
                      setReload((n) => n + 1);
                    })
                  }
                >
                  {d.archived ? "Recover" : "Archive"}
                </button>
              </span>
            </div>
          </article>
        ))}
      </div>
    </>
  );
}
