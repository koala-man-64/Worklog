import { useEffect, useRef, useState } from "react";
import { contextStorageKey } from "../api";
import { useDraft } from "../hooks";
import { localStore } from "../storage";
import { Markdown } from "./Markdown";

/** This field holds a draft the server has not taken yet, so its editor must stay in reach. */
export const hasUnsavedDraft = (draftKey: string) =>
  localStore.read(contextStorageKey("draft", draftKey)).value !== null;

export function DraftField({
  draftKey,
  label,
  initial,
  revision,
  save,
  multiline = true,
  placeholder,
  maxLength,
  disabled = false,
  labelHidden = false,
  preview: previewable = multiline,
  readFirst = false,
}: {
  draftKey: string;
  label: string;
  initial: string;
  revision: number;
  save: (text: string, revision: number) => Promise<{ revision: number }>;
  multiline?: boolean;
  placeholder?: string;
  maxLength?: number;
  disabled?: boolean;
  /** For a field a tab already names: the label still names it for assistive technology. */
  labelHidden?: boolean;
  /** False for plain text that is never shown as Markdown, such as a person's description. */
  preview?: boolean;
  /**
   * For a record's main text: it opens rendered, to be read, and "Edit" opens its editor. A
   * field that is empty, holds an unsaved draft or is in conflict shows its editor at once.
   */
  readFirst?: boolean;
}) {
  const draft = useDraft(draftKey, initial, revision, save);
  const rendersFirst = readFirst && multiline && previewable;
  // Decided once, as the field opens: an empty field that is then typed into keeps its editor
  // through its saves.
  const [preview, setPreview] = useState(
    () => rendersFirst && draft.state === "Saved" && initial.trim() !== "",
  );
  // "Edit" puts the caret at the end of the editor it opens; the editor a page opens with takes
  // no focus.
  const opened = useRef(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!preview && opened.current) {
      opened.current = false;
      const field = editor.current;
      if (!field) return;
      field.focus();
      // At the end of the text, where writing goes on; a focused textarea starts at its top.
      field.setSelectionRange(field.value.length, field.value.length);
    }
  }, [preview]);
  // A conflict is settled in the editor.
  const rendered =
    preview && !(rendersFirst && draft.state.startsWith("Conflict"));
  const reading = rendersFirst && rendered;
  return (
    <section className={"draft" + (reading ? " is-reading" : "")}>
      {/* The label, the save state and the field's own buttons share one row above it. */}
      <div className="field-heading">
        {reading ? (
          <span className="field-name" id={draftKey + "-name"}>
            {label}
          </span>
        ) : (
          <label
            htmlFor={draftKey}
            className={labelHidden ? "visually-hidden" : undefined}
          >
            {label}
          </label>
        )}
        {/* Text being read says nothing about saving until there is something to say. */}
        {(!reading || draft.state !== "Saved") && (
          <span role="status">{draft.state}</span>
        )}
        {rendersFirst
          ? reading
            ? !disabled && (
                <button
                  className="quiet"
                  aria-label={"Edit " + label}
                  onClick={() => {
                    opened.current = true;
                    setPreview(false);
                  }}
                >
                  Edit
                </button>
              )
            : // Nothing to read in an empty field: its editor stays, with no "Done" to press.
              draft.value.trim() !== "" && (
                <button
                  className="quiet"
                  aria-label={"Done editing " + label}
                  onClick={() => {
                    draft.flush();
                    setPreview(true);
                  }}
                >
                  Done
                </button>
              )
          : multiline &&
            previewable && (
              <button className="quiet" onClick={() => setPreview(!preview)}>
                {preview ? "Edit" : "Preview"}
              </button>
            )}
        {!reading && (
          <button className="quiet" onClick={draft.flush} disabled={disabled}>
            Save now
          </button>
        )}
      </div>
      {reading ? (
        <div role="group" aria-labelledby={draftKey + "-name"}>
          <Markdown text={draft.value} />
        </div>
      ) : rendered ? (
        <Markdown text={draft.value} />
      ) : multiline ? (
        <textarea
          id={draftKey}
          ref={editor}
          maxLength={maxLength}
          disabled={disabled}
          value={draft.value}
          placeholder={placeholder}
          onChange={(e) => draft.set(e.target.value)}
          onBlur={draft.flush}
        />
      ) : (
        <input
          id={draftKey}
          maxLength={maxLength}
          disabled={disabled}
          value={draft.value}
          placeholder={placeholder}
          onChange={(e) => draft.set(e.target.value)}
          onBlur={draft.flush}
        />
      )}
      {draft.storageWarning && (
        <p className="warning">
          Browser draft storage unavailable; keep this tab open until saved.
        </p>
      )}
      {draft.state.startsWith("Conflict") && (
        <div className="warning">
          <strong>The current saved value is:</strong>
          <pre>{initial || "(empty)"}</pre>
          <p>
            Your draft is still in the editor above. Compare the values before
            choosing.
          </p>
          <div className="toolbar">
            <button onClick={draft.discard}>Use saved value</button>
            <button onClick={draft.rebase}>
              Replace saved value with my draft
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
