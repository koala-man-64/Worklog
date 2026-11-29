import { useState } from "react";
import { localStore } from "./storage";
import { useQueryClient } from "@tanstack/react-query";
import { download, getDataContext } from "./api";
import { useCommand, useData, useWrites } from "./hooks";
import { commands } from "./commands";
import {
  AVATAR_COLORS,
  AVATAR_EYES,
  AVATAR_TOPS,
  Avatar,
  avatarName,
  avatarParts,
  type AvatarParts,
} from "./Avatar";
import { ErrorMessage } from "./ui/Messages";
import { formatBytes } from "./ui/format";
import type { Answer, AvatarCatalog, Settings as SettingsData } from "./apiTypes";

type InactiveCredentials = Answer<"/api/v1/credentials/inactive">;
export function Settings() {
  const client = useQueryClient();
  const query = useData<SettingsData>("/settings");
  const catalog = useData<AvatarCatalog>("/discussions/avatars");
  const action = useWrites();
  const [label, setLabel] = useState("");
  // Null until the person picks one: the form previews the server's suggestion, and creating
  // sends no avatar, so the server draws a free one then. Another agent may take the suggestion
  // meanwhile, which only the person's own choice can collide with.
  const [avatar, setAvatar] = useState<string | null>(null);
  const shownAvatar = avatar ?? catalog.data?.suggested;
  const avatarTaken = !!(
    catalog.data &&
    avatar &&
    !catalog.data.items.some(
      (entry) => entry.available && entry.name === avatar,
    )
  );
  const [token, setToken] = useState("");
  const [credentialMessage, setCredentialMessage] = useState("");
  const [message, setMessage] = useState("");
  const data = query.data;
  if (!data)
    return (
      <>
        <ErrorMessage error={query.error} />
        <p>Loading settings…</p>
      </>
    );
  return (
    <>
      <header>
        <h1>Settings</h1>
        <p className="lede">
          Preferences, backups and agent access for this machine.
        </p>
      </header>
      <ErrorMessage error={action.error} />
      {localStore
        .keys()
        .some(
          (key) =>
            /^worklog:.*:(draft|roadmap-structure):/.test(key) &&
            !key.startsWith("worklog:" + getDataContext() + ":"),
        ) && (
        <p className="warning">
          Local drafts from another data folder or backup identity are retained
          in this browser. They are isolated from this worklog and will not be
          applied here.
        </p>
      )}
      <div className="two-column">
        <section>
          <h2>Preferences</h2>
          <form
            className="field-action"
            onSubmit={async (e) => {
              e.preventDefault();
              const form = new FormData(e.currentTarget);
              await action
                .mutateAsync(() =>
                  commands.updateSettings({
                    timezone: String(form.get("timezone")),
                  }),
                )
                .then((settings) => {
                  client.setQueryData<{
                    csrfToken: string;
                    today: string;
                    timezone: string;
                  }>(["session"], (old) =>
                    old
                      ? {
                          ...old,
                          today: settings.today,
                          timezone: settings.timezone,
                        }
                      : old,
                  );
                })
                .catch(() => undefined);
            }}
          >
            <label>
              Day boundary / IANA timezone
              <input
                name="timezone"
                defaultValue={data.timezone}
                placeholder="America/Chicago"
                required
              />
            </label>
            <button>Save timezone</button>
          </form>
          <label>
            Appearance
            <select
              defaultValue={localStore.read("theme").value ?? "system"}
              onChange={(e) => {
                localStore.write("theme", e.target.value);
                document.documentElement.dataset.theme = e.target.value;
              }}
            >
              <option value="system">Follow system</option>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </select>
          </label>
          <small>
            Worklog {data.version}, local date {data.today}
          </small>
        </section>
        <section>
          <h2>Storage & portability</h2>
          <dl className="metrics">
            <dt>Database</dt>
            <dd>{formatBytes(data.storage.databaseBytes)}</dd>
            <dt>Backups</dt>
            <dd>
              {formatBytes(data.storage.backupBytes)} in{" "}
              {data.storage.backupCount} files
            </dd>
            <dt>Free disk space</dt>
            <dd>{formatBytes(data.storage.diskFreeBytes)}</dd>
          </dl>
          {data.storage.backupCount > 0 && (
            <p className="muted" aria-label="Backups by kind">
              {Object.entries(data.storage.backupKinds)
                .map(
                  ([kind, k]) => `${k.count} ${kind} (${formatBytes(k.bytes)})`,
                )
                .join(", ")}
            </p>
          )}
          {data.storage.pruning.confirmed ? (
            <p className="muted">
              Worklog keeps the newest {data.storage.pruning.keep} manual
              backups and those you mark to keep.
            </p>
          ) : (
            data.storage.pruning.candidates.length > 0 && (
              <div className="warning" role="status">
                <p>
                  Keeping the newest {data.storage.pruning.keep} manual backups
                  and those you mark to keep would remove{" "}
                  {data.storage.pruning.candidates.length} older ones (
                  {formatBytes(data.storage.pruning.candidateBytes)}), marked
                  below. Nothing is removed until you confirm.
                </p>
                <button
                  disabled={action.isPending}
                  onClick={async () => {
                    await action
                      .mutateAsync(() => commands.confirmBackupPruning())
                      .then((result) =>
                        setMessage(
                          `Removed ${result.removed.length} old manual backups.`,
                        ),
                      )
                      .catch(() => undefined);
                  }}
                >
                  Prune old manual backups
                </button>
              </div>
            )
          )}
          {data.storage.warning && (
            <p className="warning">{data.storage.warning}</p>
          )}
          <div className="toolbar">
            <button
              disabled={action.isPending}
              onClick={async () => {
                await action
                  .mutateAsync(() => commands.createBackup())
                  .then(() => setMessage("Backup created."))
                  .catch(() => undefined);
              }}
            >
              Create backup
            </button>
            <a className="button" href={download("/export")}>
              Export everything (.zip)
            </a>
          </div>
          <p role="status">{message}</p>
          {data.backups.map((b) => (
            <div className="line" key={b.name}>
              <code>{b.name}</code>
              <small>{formatBytes(b.size)}</small>
              <small>{new Date(b.createdAt).toLocaleString()}</small>
              {b.kind === "manual" && (
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    aria-label={`Keep ${b.name}`}
                    checked={b.kept}
                    disabled={action.isPending}
                    onChange={(e) =>
                      action.mutate(() =>
                        commands.keepBackup(b.name, e.target.checked),
                      )
                    }
                  />
                  Keep
                </label>
              )}
              {b.prunable && (
                <small className="warning">Would be removed</small>
              )}
            </div>
          ))}
          <p className="muted">
            Recovery is an offline operation. Stop Worklog and use the backup
            recovery command documented in docs/OPERATIONS.md.
          </p>
        </section>
      </div>
      <section>
        <h2>Agent permissions</h2>
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={data.requireProposalApproval}
            disabled={action.isPending}
            onChange={(e) =>
              action.mutate(() =>
                commands.updateSettings({
                  requireProposalApproval: e.target.checked,
                }),
              )
            }
          />
          Require my approval for agent proposals
        </label>
        <p className="muted">
          {data.requireProposalApproval
            ? "A submitted proposal waits in Review until you approve or reject it."
            : "A proposal is applied as soon as its agent submits it, and Review marks it approved automatically. Each change is still recorded in its record's history under the agent's name. Proposals already waiting in Review still need your decision."}
        </p>
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={data.agentRepositoryRegistration}
            disabled={action.isPending}
            onChange={(e) =>
              action.mutate(() =>
                commands.updateSettings({
                  agentRepositoryRegistration: e.target.checked,
                }),
              )
            }
          />
          Agents may register repositories
        </label>
        <p className="muted">
          {data.agentRepositoryRegistration
            ? "An agent registers a repository it works in that is not yet in the catalog. Repositories shows it as unreviewed until you confirm or edit it."
            : "An agent can report work only in repositories already in the catalog, and proposes new ones for you to approve in Review."}
        </p>
      </section>
      <section>
        <h2>Agent credentials</h2>
        <InactiveCleanup disabled={action.isPending || !!token} />
        <p>
          Agents can propose changes, and discussion messages keep a stable
          agent identity across token rotation. A new token is shown once; store
          it before dismissing. An agent with a credential can also register a
          separate identity for itself with <code>worklog agent register</code>;
          its credential is listed here with the agent that registered it.
        </p>
        <form
          className="inline"
          onSubmit={async (e) => {
            e.preventDefault();
            await action
              .mutateAsync(() =>
                commands.issueCredential(
                  avatar ? { label, avatar } : { label },
                ),
              )
              .then((result) => {
                const issued = result.token;
                if (typeof issued === "string") {
                  setToken(issued);
                  const agent = data.agents.find(
                    (entry) => entry.id === result.agentId,
                  );
                  setCredentialMessage(
                    agent
                      ? `New credential for ${agent.label}.`
                      : "New credential created.",
                  );
                } else
                  setCredentialMessage(
                    "This credential was already issued and its token cannot be shown again. Revoke it and create a new credential if you did not save the token.",
                  );
                setLabel("");
                setAvatar(null);
              })
              .catch(() => undefined);
          }}
        >
          {catalog.data && shownAvatar && (
            <AvatarPicker
              value={shownAvatar}
              catalog={catalog.data}
              suggested={avatar === null}
              taken={avatarTaken}
              onChange={setAvatar}
            />
          )}
          <input
            aria-label="Credential label"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Agent name / purpose"
            required
          />
          <button disabled={action.isPending || !!token || avatarTaken}>
            Create credential
          </button>
        </form>
        <ErrorMessage error={catalog.error} />
        {credentialMessage && (
          <p className="warning" role="status">
            {credentialMessage}
          </p>
        )}
        {token && (
          <div className="token">
            <strong>Copy this token now. It will not be shown again.</strong>
            <code>{token}</code>
            <div className="toolbar">
              <button onClick={() => navigator.clipboard.writeText(token)}>
                Copy token
              </button>
              <button onClick={() => setToken("")}>I have saved it</button>
            </div>
          </div>
        )}
        {data.agents.length > 0 && (
          <div
            className="discussion-profile-list"
            aria-label="Agent identities"
          >
            <h3>Agent identities</h3>
            {data.agents.map((agent) => (
              <div className="line" key={agent.id}>
                <Avatar name={agent.avatar} />
                <strong>{agent.label}</strong>
                <small>Identity {agent.id}</small>
              </div>
            ))}
          </div>
        )}
        {data.credentials.map((c) => (
          <div className="line" key={c.id}>
            <span className="credential-identity">
              <strong>{c.label}</strong>
              <small>
                Agent identity:{" "}
                {data.agents.find((agent) => agent.id === c.agentId)?.label ??
                  "Unavailable"}
              </small>
              {c.registeredBy && (
                <small>
                  Registered by{" "}
                  <a href={"#agents/" + c.registeredBy.id}>
                    {c.registeredBy.label}
                  </a>
                  {c.chatId && (
                    <>
                      {" "}
                      for chat <code>{c.chatId}</code>
                    </>
                  )}
                </small>
              )}
              {!c.revoked && c.registeredActive > 0 && (
                <small>
                  Registered {c.registeredActive} active agent
                  {c.registeredActive === 1 ? "" : "s"}; revoking this
                  credential revokes them too
                </small>
              )}
            </span>
            <small>{new Date(c.createdAt).toLocaleString()}</small>
            <small>{c.revoked ? "Revoked" : "Active"}</small>
            <button
              type="button"
              disabled={action.isPending || !!token}
              onClick={async () => {
                await action
                  .mutateAsync(() => commands.rotateCredential(c.id, {}))
                  .then((result) => {
                    const issued = result.token;
                    const identity = data.agents.find(
                      (agent) => agent.id === c.agentId,
                    );
                    if (typeof issued === "string") {
                      setToken(issued);
                      setCredentialMessage(
                        `Rotated ${c.label}; its agent identity remains ${identity?.label ?? "the same identity"}. The old token was revoked.`,
                      );
                    } else {
                      setCredentialMessage(
                        "The credential was rotated, but its one-time token could not be recovered. Check the credential list for the replacement before rotating again.",
                      );
                    }
                  })
                  .catch(() => undefined);
              }}
            >
              {c.revoked ? "Replace token" : "Rotate token"}
            </button>
            {!c.revoked && (
              <button
                type="button"
                disabled={action.isPending || !!token}
                onClick={() =>
                  action.mutate(() => commands.revokeCredential(c.id))
                }
              >
                {c.registeredActive > 0
                  ? `Revoke with ${c.registeredActive} registered`
                  : "Revoke"}
              </button>
            )}
          </div>
        ))}
      </section>
      <section>
        <h2>Archive & recovery</h2>
        <p>
          Archived work and roadmaps retain their history. Use the archive
          switches in Work and Roadmaps to recover them. Notes, files and paths
          can be recovered inside their owning record.
        </p>
        <div className="toolbar">
          <a className="button" href="#work">
            Open work archive
          </a>
          <a className="button" href="#roadmaps">
            Open roadmap archive
          </a>
        </div>
      </section>
    </>
  );
}

const COLOR_NAMES = Object.keys(AVATAR_COLORS) as AvatarParts["color"][];

/** Shows the avatar a new agent will get; the parts change it, Shuffle draws a free one. */
function AvatarPicker({
  value,
  catalog,
  suggested,
  taken,
  onChange,
}: {
  value: string;
  catalog: AvatarCatalog;
  /** The server's suggestion, not yet the person's choice. */
  suggested: boolean;
  taken: boolean;
  onChange: (name: string) => void;
}) {
  const parts = avatarParts(value) ?? avatarParts(catalog.suggested);
  if (!parts) return null;
  const free = catalog.items.filter((entry) => entry.available);
  const part = <K extends keyof AvatarParts>(
    key: K,
    label: string,
    options: readonly AvatarParts[K][],
  ) => (
    <label>
      {label}
      <select
        value={parts[key]}
        onChange={(e) =>
          onChange(
            avatarName({ ...parts, [key]: e.target.value as AvatarParts[K] }),
          )
        }
      >
        {options.map((option) => (
          <option key={option}>{option}</option>
        ))}
      </select>
    </label>
  );
  return (
    <fieldset className="avatar-picker">
      <legend>Avatar</legend>
      <Avatar name={value} size={36} />
      {part("color", "Colour", COLOR_NAMES)}
      {part("eyes", "Eyes", AVATAR_EYES)}
      {part("top", "Top", AVATAR_TOPS)}
      <button
        type="button"
        disabled={!free.length}
        onClick={() =>
          onChange(free[Math.floor(Math.random() * free.length)].name)
        }
      >
        Shuffle
      </button>
      {suggested && (
        <small className="muted">
          Suggested. Pick your own, or leave it and Worklog gives the agent a
          free avatar.
        </small>
      )}
      {taken && (
        <small className="warning" role="status">
          An active agent already shows this avatar. Choose another.
        </small>
      )}
    </fieldset>
  );
}

function InactiveCleanup({ disabled }: { disabled: boolean }) {
  const query = useData<InactiveCredentials>("/credentials/inactive");
  const revoke = useCommand(commands.revokeInactiveCredentials);
  const [preview, setPreview] = useState<InactiveCredentials | null>(null);
  const [result, setResult] = useState("");
  const data = query.data;
  return (
    <div>
      <ErrorMessage error={query.error} />
      <ErrorMessage error={revoke.error} />
      {data && (
        <p>
          {data.items.length} eligible for inactive cleanup.{" "}
          {data.activeCount} of {data.activeLimit} self-registration slots in use.
        </p>
      )}
      {result && <p role="status">{result}</p>}
      {data && data.items.length > 0 && (
        <button
          type="button"
          aria-expanded={preview !== null}
          disabled={disabled || revoke.isPending || query.isError}
          onClick={() => {
            revoke.reset();
            setPreview(preview ? null : data);
          }}
        >
          Review inactive credentials
        </button>
      )}
      {preview && (
        <div>
          <p>Revoke these credentials after {preview.days} days of inactivity?</p>
          <ul aria-label="Credentials selected for revocation">
            {preview.items.map((item) => (
              <li key={item.id}>
                <a href={"#agents/" + item.agentId}>{item.label}</a>
              </li>
            ))}
          </ul>
          <div className="toolbar">
            <button
              type="button"
              className="danger"
              disabled={disabled || revoke.isPending}
              onClick={async () => {
                const answer = await revoke
                  .mutateAsync({
                    days: preview.days,
                    credentialIds: preview.items.map((item) => item.id),
                  })
                  .catch(() => undefined);
                if (!answer) return;
                const skipped = preview.items.length - answer.revoked.length;
                setResult(
                  `Revoked ${answer.revoked.length} of ${preview.items.length} selected credentials. Cleanup left ${answer.activeCount} of ${preview.activeLimit} self-registration slots in use.` +
                    (skipped ? " Some selected credentials were no longer eligible." : ""),
                );
                setPreview(null);
              }}
            >
              Revoke selected inactive credentials
            </button>
            <button
              type="button"
              disabled={revoke.isPending}
              onClick={() => setPreview(null)}
            >
              Cancel cleanup
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
