import { useId, useState, type FormEvent } from "react";
import { commands } from "./commands";
import { useData, useWrites } from "./hooks";
import { RepositoryName, RepositoryPicker } from "./RepositoryControls";
import {
  BaseLock,
  MAX_SLOTS,
  MAX_TTL_SECONDS,
  MAX_WIP_CAP,
  MIN_TTL_SECONDS,
} from "./RepositorySlots";
import { ErrorMessage } from "./ui/Messages";
import type {
  Answer,
  Repository,
  RepositoryDetail,
  RepositoryQueue,
  RepositorySlots,
} from "./apiTypes";

// What the person has typed over the saved record, field by field. A field not named here shows
// what is saved, so a change made elsewhere still reaches an untouched field.
type RecordEdits = {
  name?: string;
  url?: string;
  tier?: string;
  upstreamIds?: string[];
  wipCap?: string;
};
type PolicyEdits = {
  maxActive?: string;
  ttlMinutes?: string;
  defaultBranch?: string;
  baseCheckoutPath?: string;
  slotRootPath?: string;
  autoRescueDirty?: boolean;
};

const sameIds = (a: string[], b: string[]) =>
  a.length === b.length && a.every((id, index) => id === b[index]);

/**
 * Everything set once about a repository, in one form with one Save: its name and remote, its
 * place in the dependency order, how many agents may write in it, and its checkout slots. Under
 * the form are the actions that are not settings: locking the base checkout, merging the record
 * into another, and archiving it.
 */
export function RepositorySettings({
  repo,
  queue,
  queueError,
}: {
  repo: RepositoryDetail;
  queue: RepositoryQueue | undefined;
  queueError: unknown;
}) {
  const slots = useData<RepositorySlots>(`/repositories/${repo.id}/slots`);
  // Guard against test mocks that answer an unknown path with an empty list.
  const policy = slots.data?.policy ? slots.data.policy : undefined;
  const action = useWrites();
  const archive = useWrites();
  const [record, setRecord] = useState<RecordEdits>({});
  const [slot, setSlot] = useState<PolicyEdits>({});
  const [saved, setSaved] = useState(false);
  const capHelpId = useId();
  const slotRootHelpId = useId();
  const locked = repo.archived || action.isPending;

  const savedUpstreams = repo.upstreamIds ?? [];
  const name = record.name ?? repo.name;
  const url = record.url ?? repo.url;
  const tier = record.tier ?? (repo.tier != null ? String(repo.tier) : "");
  const upstreamIds = record.upstreamIds ?? savedUpstreams;
  const wipCap =
    record.wipCap ?? (repo.wipCap == null ? "" : String(repo.wipCap));
  const parsedTier = tier === "" ? null : Number.parseInt(tier, 10);
  const parsedCap = wipCap === "" ? null : Number(wipCap);

  const patch: Partial<
    Pick<
      Parameters<typeof commands.updateRepository>[1],
      "name" | "url" | "tier" | "upstreamIds" | "wipCap"
    >
  > = {};
  if (name.trim() !== repo.name) patch.name = name.trim();
  if (url.trim() !== repo.url) patch.url = url.trim();
  if (parsedTier !== (repo.tier ?? null)) patch.tier = parsedTier;
  if (!sameIds(upstreamIds, savedUpstreams)) patch.upstreamIds = upstreamIds;
  if (parsedCap !== (repo.wipCap ?? null)) patch.wipCap = parsedCap;
  const recordChanged = Object.keys(patch).length > 0;

  const maxActive = slot.maxActive ?? String(policy?.maxActiveLeases ?? "");
  const ttlMinutes =
    slot.ttlMinutes ?? String((policy?.defaultTtlSeconds ?? 0) / 60);
  const defaultBranch = slot.defaultBranch ?? policy?.defaultBranch ?? "";
  const baseCheckoutPath =
    slot.baseCheckoutPath ?? policy?.baseCheckoutPath ?? "";
  const slotRootPath = slot.slotRootPath ?? policy?.slotRootPath ?? "";
  const autoRescueDirty =
    slot.autoRescueDirty ?? policy?.autoRescueDirty ?? false;
  // Only what was typed counts: saving an untouched slot policy would write its defaults, and
  // with them a WIP cap, onto a repository that has none.
  const slotChanged =
    !!policy &&
    (Number.parseInt(maxActive, 10) !== policy.maxActiveLeases ||
      Math.round(Number(ttlMinutes) * 60) !== policy.defaultTtlSeconds ||
      (defaultBranch.trim() || "main") !== (policy.defaultBranch || "main") ||
      baseCheckoutPath.trim() !== policy.baseCheckoutPath ||
      slotRootPath.trim() !== policy.slotRootPath ||
      autoRescueDirty !== policy.autoRescueDirty);
  const changed = recordChanged || slotChanged;

  const edit = (next: RecordEdits) => {
    setSaved(false);
    setRecord({ ...record, ...next });
  };
  const editSlot = (next: PolicyEdits) => {
    setSaved(false);
    setSlot({ ...slot, ...next });
  };

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!changed || locked) return;
    setSaved(false);
    try {
      // Two records, each on its own revision: the repository first, then its slot policy. What
      // was saved leaves the form's edits, so a second press sends only what is still unsaved.
      if (recordChanged) {
        await action.mutateAsync(() =>
          commands.updateRepository(repo.id, {
            revision: repo.revision,
            ...patch,
          }),
        );
        setRecord({});
      }
      if (slotChanged && policy) {
        const parsedMax = Number.parseInt(maxActive, 10);
        const parsedTtl = Math.round(Number(ttlMinutes) * 60);
        await action.mutateAsync(() =>
          commands.updateSlotPolicy(repo.id, {
            revision: policy.revision,
            maxActiveLeases: Number.isFinite(parsedMax)
              ? parsedMax
              : policy.maxActiveLeases,
            defaultTtlSeconds: Number.isFinite(parsedTtl)
              ? parsedTtl
              : policy.defaultTtlSeconds,
            baseCheckoutPath: baseCheckoutPath.trim(),
            slotRootPath: slotRootPath.trim(),
            defaultBranch: defaultBranch.trim() || "main",
            autoRescueDirty,
          }),
        );
        setSlot({});
      }
      setSaved(true);
    } catch {
      // The refusal shows under the form, and what was typed stays.
    }
  }

  const effectiveCap =
    queue && queue.wipCap === repo.wipCap ? queue.effectiveWipCap : undefined;
  const downstreams = repo.downstreamIds ?? [];

  return (
    <section className="repository-settings" aria-label="Repository settings">
      <form className="settings-form" onSubmit={save}>
        <fieldset disabled={repo.archived}>
          <legend>Details</legend>
          <label>
            Repository name
            <input
              required
              maxLength={200}
              value={name}
              disabled={locked}
              onChange={(e) => edit({ name: e.target.value })}
            />
          </label>
          <label>
            Remote URL
            <input
              maxLength={2000}
              value={url}
              disabled={locked}
              onChange={(e) => edit({ url: e.target.value })}
            />
          </label>
        </fieldset>

        <fieldset disabled={repo.archived}>
          <legend>Order and capacity</legend>
          <label>
            Dependency tier
            <select
              value={tier}
              disabled={locked}
              onChange={(e) => edit({ tier: e.target.value })}
            >
              <option value="">Unset</option>
              <option value="1">Tier 1 (Foundation / Contracts)</option>
              <option value="2">Tier 2 (Services)</option>
              <option value="3">Tier 3 (Edge / UI)</option>
              {[4, 5, 6, 7, 8, 9].map((n) => (
                <option key={n} value={n}>
                  Tier {n}
                </option>
              ))}
            </select>
          </label>
          {/* The help stands beside the label, not in it: inside, it would be read as the
              field's name. */}
          <div>
            <label>
              WIP cap
              <input
                aria-describedby={capHelpId}
                type="number"
                min={1}
                max={MAX_WIP_CAP}
                placeholder="Default"
                value={wipCap}
                disabled={locked}
                onChange={(e) => edit({ wipCap: e.target.value })}
              />
            </label>
            <small id={capHelpId} className="muted">
              How many agents may write here at once. It counts agents with a
              fresh report or a held slot, not Doing steps. Left empty, the cap
              is the number of checkout slots, or none without a slot policy.{" "}
              <span aria-live="polite">
                In effect now:{" "}
                <strong>
                  {effectiveCap === undefined
                    ? queueError
                      ? "unavailable"
                      : "…"
                    : (effectiveCap ?? "no cap")}
                </strong>
                .
              </span>
            </small>
          </div>
          <div className="settings-wide">
            <RepositoryPicker
              label="Upstream repositories"
              value={upstreamIds}
              onChange={(ids) =>
                edit({ upstreamIds: ids.filter((id) => id !== repo.id) })
              }
              disabled={locked}
            />
            {downstreams.length > 0 && (
              <p className="muted">
                Required by:{" "}
                {downstreams.map((id, index) => (
                  <span key={id}>
                    {index > 0 && ", "}
                    <a href={"#repositories/" + id}>
                      <RepositoryName id={id} />
                    </a>
                  </span>
                ))}
              </p>
            )}
          </div>
        </fieldset>

        {policy && (
          <fieldset disabled={repo.archived}>
            <legend>Checkout slots</legend>
            {!policy.configured && (
              <p className="muted settings-wide">
                No slot policy yet. The values below are the defaults; changing
                any of them and saving creates the policy.
              </p>
            )}
            <label>
              Max active slots
              <input
                type="number"
                min={0}
                max={MAX_SLOTS}
                required
                value={maxActive}
                disabled={locked}
                onChange={(e) => editSlot({ maxActive: e.target.value })}
              />
            </label>
            <label>
              Lease length (minutes)
              <input
                type="number"
                min={MIN_TTL_SECONDS / 60}
                max={MAX_TTL_SECONDS / 60}
                step="any"
                required
                value={ttlMinutes}
                disabled={locked}
                onChange={(e) => editSlot({ ttlMinutes: e.target.value })}
              />
            </label>
            <label>
              Default branch
              <input
                maxLength={200}
                value={defaultBranch}
                disabled={locked}
                onChange={(e) => editSlot({ defaultBranch: e.target.value })}
              />
            </label>
            <label>
              Base checkout path
              <input
                placeholder={"C:\\Projects\\my-repo"}
                maxLength={2000}
                value={baseCheckoutPath}
                disabled={locked}
                onChange={(e) => editSlot({ baseCheckoutPath: e.target.value })}
              />
            </label>
            <div>
              <label>
                Slot root path (optional)
                <input
                  aria-label="Slot root path"
                  aria-describedby={slotRootHelpId}
                  maxLength={2000}
                  value={slotRootPath}
                  disabled={locked}
                  onChange={(e) => editSlot({ slotRootPath: e.target.value })}
                />
              </label>
              <small id={slotRootHelpId} className="muted">
                Left empty, slots go in <code>.worklog-slots</code> beside the
                base checkout.
              </small>
            </div>
            <label className="checkbox-label settings-wide">
              <input
                type="checkbox"
                checked={autoRescueDirty}
                disabled={locked}
                onChange={(e) =>
                  editSlot({ autoRescueDirty: e.target.checked })
                }
              />
              Auto-rescue dirty expired slots to refs/worklog-rescue
            </label>
          </fieldset>
        )}
        <ErrorMessage error={action.error || slots.error} />
        {!repo.archived && (
          <div className="settings-save">
            <button
              type="submit"
              className="primary"
              disabled={!changed || action.isPending}
            >
              Save settings
            </button>
            {changed && (
              <button
                type="button"
                disabled={action.isPending}
                onClick={() => {
                  setRecord({});
                  setSlot({});
                }}
              >
                Discard changes
              </button>
            )}
            {/* Mounted while empty, so the confirmation is announced when it arrives. */}
            <span role="status" className="muted">
              {saved && !changed ? "Saved." : ""}
            </span>
          </div>
        )}
      </form>

      {policy && (
        <>
          <h2>Base checkout</h2>
          <BaseLock repo={repo} policy={policy} />
        </>
      )}

      <h2>Merge</h2>
      <MergeInto source={repo} />

      <h2>{repo.archived ? "Recover" : "Archive"}</h2>
      <p className="muted">
        {repo.archived
          ? "Recovering puts the repository back in the list and lets it take new links and files."
          : "An archived repository leaves the list. Its links, files and reports stay visible on this page, and it can be recovered."}
      </p>
      <button
        disabled={archive.isPending}
        onClick={() =>
          archive.mutate(() =>
            commands.setRepositoryArchived(repo.id, !repo.archived, {
              revision: repo.revision,
            }),
          )
        }
      >
        {repo.archived ? "Recover repository" : "Archive repository"}
      </button>
      <ErrorMessage error={archive.error} />
    </section>
  );
}

// Folding one record into another is the person's call; it cannot be undone.
function MergeInto({ source }: { source: Repository }) {
  const [q, setQ] = useState("");
  const [target, setTarget] = useState(source.duplicateOf ?? "");
  const choices = useData<Answer<"/api/v1/repositories">>(
    `/repositories?limit=50&q=${encodeURIComponent(q)}`,
  );
  const options = (choices.data?.items ?? []).filter(
    (repo) => repo.id !== source.id,
  );
  return (
    <details open={!!source.duplicateOf}>
      <summary>Merge into another repository</summary>
      <p className="muted">
        Merging moves this repository’s work and chat links, people, tickets,
        files, reported activity and updates to the other record, archives this
        one as merged, and makes its remote answer with the other. It cannot be
        undone.
      </p>
      <input
        aria-label="Find a repository to merge into"
        placeholder="Find repositories…"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      <select
        aria-label="Merge into"
        value={target}
        onChange={(e) => setTarget(e.target.value)}
      >
        <option value="">Choose a repository</option>
        {target && !options.some((repo) => repo.id === target) && (
          <option value={target}>Selected repository</option>
        )}
        {options.map((repo) => (
          <option key={repo.id} value={repo.id}>
            {repo.name}
            {repo.url ? ` · ${repo.url}` : ""}
          </option>
        ))}
      </select>
      <ErrorMessage error={choices.error} />
      {target && (
        <MergeConfirm key={target} source={source} targetId={target} />
      )}
    </details>
  );
}
function MergeConfirm({
  source,
  targetId,
}: {
  source: Repository;
  targetId: string;
}) {
  const target = useData<RepositoryDetail>("/repositories/" + targetId);
  const action = useWrites();
  const [confirm, setConfirm] = useState(false);
  const into = target.data;
  if (!into) return <ErrorMessage error={target.error} />;
  return confirm ? (
    <div className="decision">
      <strong>
        Merge {source.name} into {into.name}?
      </strong>
      <div className="toolbar">
        <button
          className="danger"
          disabled={action.isPending}
          onClick={() =>
            // The refetch shows this record merged and unmounts this control before a
            // mutate-level onSuccess would run, so follow the settled promise instead.
            action
              .mutateAsync(() =>
                commands.mergeRepository(source.id, {
                  revision: source.revision,
                  intoId: into.id,
                  intoRevision: into.revision,
                }),
              )
              .then(() => {
                location.hash = "repositories/" + into.id;
              })
              .catch(() => undefined)
          }
        >
          Confirm merge
        </button>
        <button onClick={() => setConfirm(false)}>Cancel</button>
      </div>
      <ErrorMessage error={action.error} />
    </div>
  ) : (
    <button onClick={() => setConfirm(true)}>Merge into {into.name}…</button>
  );
}
