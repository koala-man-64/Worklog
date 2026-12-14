import { useEffect, useRef, useState } from "react";
import { sessionStore } from "./storage";
import { request, contextStorageKey } from "./api";
import type { components } from "./generatedApi";
import { mount, thumbnail } from "../diagram.js";
import source from "../diagram.js?raw";
import "./styles/diagrams.css";

type Diagram = components["schemas"]["Record"];
type Version = components["schemas"]["Version"];
type Receipt = components["schemas"]["Receipt"];

export async function createDiagram(
  document: Partial<Diagram["document"]> & { title: string },
) {
  const d = await request<Receipt>("/diagrams", "POST", { document });
  location.hash = "diagrams/" + d.id;
}

export function DiagramLinks({ target }: { target: string }) {
  const [links, setLinks] = useState<Diagram[]>([]);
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
  }, [target]);
  if (!links.length) return null;
  return (
    <div className="diagram-links">
      <strong>Diagrams</strong>
      {links.map((d) => (
        <span key={d.id}>
          {d.document.refs?.includes(target) && (
            <a href={"#diagrams/" + d.id}>{d.title}</a>
          )}
          {d.document.components
            ?.filter((c) => c.refs?.includes(target))
            .map((c) => (
              <a key={c.id} href={"#diagrams/" + d.id + "/" + c.id}>
                {d.title} · {c.title}
              </a>
            ))}
        </span>
      ))}
    </div>
  );
}
function Canvas({
  record,
  focus,
  onSaved,
}: {
  record: Diagram;
  focus?: string;
  onSaved: (r: number) => void;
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
      save: record.archived
        ? undefined
        : async (document: unknown) => {
            const saved = await request<Receipt>(
              "/diagrams/" + record.id,
              "PATCH",
              { document, revision: rev, summary: "Canvas edit" },
            );
            sessionStore.remove(draftKey);
            rev = saved.revision;
            onSaved(rev);
            return rev;
          },
    });
  }, [record, focus, onSaved]);
  return <div ref={el} className="diagram-canvas" />;
}
export function Diagrams({ id, focus }: { id?: string; focus?: string }) {
  const [rows, setRows] = useState<Diagram[]>([]);
  const [archive, setArchive] = useState(false);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [title, setTitle] = useState("");
  const [history, setHistory] = useState<Version[]>([]);
  const [revision, setRevision] = useState(0);
  const [reload, setReload] = useState(0);
  const [pending, setPending] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let current = true;
    const load = id
      ? request<Diagram>("/diagrams/" + id).then((row) => [row])
      : request<Diagram[]>("/diagrams?archived=" + archive);
    load
      .then((items) => {
        if (current) {
          setRows(items);
          setRevision(items[0]?.revision || 0);
        }
      })
      .catch((e) => {
        if (current) setError(e.message);
      });
    return () => {
      current = false;
    };
  }, [id, archive, reload]);
  async function run(fn: () => Promise<void>) {
    setPending(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(String(e));
    } finally {
      setPending(false);
    }
  }
  const row = rows[0];
  const errorBox = error && <p role="alert">{error}</p>;
  if (id)
    return (
      <section className="diagram-page">
        <div className="diagram-actions">
          <a href="#diagrams">← Diagrams</a>
          <strong>{row?.title}</strong>
          <span>v{revision}</span>
          <button
            disabled={pending}
            onClick={() =>
              run(async () =>
                setHistory(
                  history.length
                    ? []
                    : await request<Version[]>("/diagrams/" + id + "/history"),
                ),
              )
            }
          >
            History
          </button>
        </div>
        {errorBox}
        {history.length > 0 && (
          <div className="diagram-history">
            {history.map((v) => (
              <p key={v.revision}>
                v{v.revision} · {v.summary} · {v.author} ·{" "}
                {new Date(v.createdAt).toLocaleString()}{" "}
                {v.revision !== revision && !row?.archived && (
                  <button
                    disabled={pending}
                    onClick={() =>
                      run(async () => {
                        await request("/diagrams/" + id + "/restore", "POST", {
                          revision,
                          version: v.revision,
                        });
                        setHistory([]);
                        setReload((n) => n + 1);
                      })
                    }
                  >
                    Restore v{v.revision}
                  </button>
                )}
              </p>
            ))}
          </div>
        )}
        {row && <Canvas record={row} focus={focus} onSaved={setRevision} />}
      </section>
    );
  return (
    <section className="diagram-page">
      <h1>Diagrams</h1>
      <form
        className="diagram-actions"
        onSubmit={(e) => {
          e.preventDefault();
          if (title.trim())
            void run(() => createDiagram({ title: title.trim() }));
        }}
      >
        <input
          aria-label="Diagram name"
          placeholder="Name your diagram"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <button disabled={pending || !title.trim()}>New diagram</button>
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
        <input
          type="search"
          aria-label="Search diagrams"
          placeholder="Search diagrams"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <label>
          <input
            type="checkbox"
            checked={archive}
            onChange={(e) => setArchive(e.target.checked)}
          />{" "}
          Archived
        </label>
      </form>
      {errorBox}
      <div className="diagram-grid">
        {rows
          .filter((d) =>
            (d.title + " " + d.document.description)
              .toLowerCase()
              .includes(query.toLowerCase()),
          )
          .map((d) => (
            <article key={d.id}>
              <a href={"#diagrams/" + d.id}>
                <div
                  className="diagram-thumb"
                  ref={(el) => {
                    if (el) thumbnail(el, d.document);
                  }}
                />
                <h2>{d.title}</h2>
              </a>
              <p>{d.document.description}</p>
              {d.document.refs?.map((ref) => (
                <a key={ref} href={"#" + ref}>
                  {ref.split("/").length === 3 ? "Step" : "Roadmap"} ↗{" "}
                </a>
              ))}
              <p>
                {d.document.components?.length} components ·{" "}
                {new Date(d.updatedAt).toLocaleString()}
              </p>
              <div className="diagram-actions">
                <button
                  disabled={pending}
                  onClick={() =>
                    run(() =>
                      createDiagram({
                        ...d.document,
                        title: d.title + " copy",
                      }),
                    )
                  }
                >
                  Duplicate
                </button>
                <button
                  disabled={pending}
                  onClick={() =>
                    run(async () => {
                      await request(
                        "/diagrams/" +
                          d.id +
                          (d.archived ? "/recover" : "/archive"),
                        "POST",
                        { revision: d.revision },
                      );
                      setReload((n) => n + 1);
                    })
                  }
                >
                  {d.archived ? "Recover" : "Archive"}
                </button>
              </div>
            </article>
          ))}
      </div>
    </section>
  );
}
