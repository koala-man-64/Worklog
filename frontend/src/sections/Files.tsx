import { useState, type ChangeEvent, type ReactNode } from "react";
import { download } from "../api";
import { commands } from "../commands";
import { useWrites } from "../hooks";
import type { Attachment } from "../apiTypes";
import { ErrorMessage } from "../ui/Messages";
import { formatBytes } from "../ui/format";
/**
 * Attached file copies stored in Worklog, listed oldest first.
 */
export function Files({
  ownerType,
  ownerId,
  files,
  attachmentSources,
  readOnly = false,
  heading = true,
  attach = true,
}: {
  ownerType: string;
  ownerId: string;
  files: Attachment[];
  attachmentSources?: ReadonlyMap<string, ReactNode>;
  readOnly?: boolean;
  /** False where a tab already names the section. */
  heading?: boolean;
  /** False where the owner takes no new files but can still archive its own. */
  attach?: boolean;
}) {
  const action = useWrites();
  const [error, setError] = useState("");
  async function upload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 25000000) {
      setError("Files must be 25 MB or smaller.");
      return;
    }
    try {
      await action.mutateAsync(() =>
        commands.uploadAttachment(ownerType, ownerId, file),
      );
      setError("");
    } catch (err) {
      setError(String(err));
    }
    e.target.value = "";
  }
  const entries = (files ?? [])
    .filter((record) => !record.archived)
    .sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? ""));
  return (
    <section className="files">
      {heading && <h3>Files</h3>}
      {!readOnly && attach && (
        <label className="file-upload">
          Attach a file
          <input type="file" onChange={upload} />
        </label>
      )}
      <ErrorMessage error={error} />
      {entries.map((record) => (
        <div className="line" key={"copy-" + record.id}>
          {record.removed ? (
            <span>{record.name}</span>
          ) : (
            <a href={download(`/attachments/${record.id}?download=1`)}>
              {record.name}
            </a>
          )}
          <small>
            {formatBytes(record.size)}
            {record.removed && " · removed"}
          </small>
          <small>
            Uploaded{" "}
            <time dateTime={record.createdAt}>
              {new Date(record.createdAt).toLocaleString()}
            </time>
          </small>
          {attachmentSources?.get(record.id)}
          {!readOnly &&
            record.ownerType === ownerType &&
            record.ownerId === ownerId && (
              <button
                className="quiet"
                onClick={() =>
                  action.mutate(() =>
                    commands.setArchived("attachments", record.id, true, {
                      revision: record.revision,
                    }),
                  )
                }
              >
                Archive
              </button>
            )}
        </div>
      ))}
      <ErrorMessage error={action.error} />
    </section>
  );
}
