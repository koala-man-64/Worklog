import { useEffect, useState, type ReactNode } from "react";
import { commands } from "./commands";
import { useData, useWrites } from "./hooks";
import { RepositoryName } from "./RepositoryControls";
import { SlotSummaryPills } from "./RepositorySlots";
import { DraftField, hasUnsavedDraft } from "./ui/DraftField";
import { Markdown } from "./ui/Markdown";
import { ErrorMessage } from "./ui/Messages";
import type { RepositoryDetail, RepositorySlots } from "./apiTypes";

type Section = RepositoryDetail["sections"][number];
type SectionKey = Section["section"];

/** A repository's reference sections, in the order its article shows them. */
export const SECTIONS: { key: SectionKey; label: string; hint: string }[] = [
  {
    key: "contents",
    label: "What lives here",
    hint: "The services, packages and entry points someone will find in it.",
  },
  {
    key: "upstream",
    label: "Upstream dependencies",
    hint: "The repositories, services, APIs, packages or data this repository depends on.",
  },
  {
    key: "downstream",
    label: "Downstream dependencies",
    hint: "The repositories, services, consumers or workflows that depend on this repository.",
  },
  {
    key: "delivery",
    label: "Build and ship",
    hint: "How it builds, what its checks cover and how a change reaches production.",
  },
  {
    key: "guardrails",
    label: "Guardrails",
    hint: "The standing rules for anyone who changes it.",
  },
  {
    key: "gotchas",
    label: "Gotchas",
    hint: "What has caught people or agents out before.",
  },
];

/**
 * Where a repository's host lists its pull requests, for the hosts whose address says so. The
 * identity is the remote as Worklog compares it, so an SSH remote reads the same as an HTTPS one.
 */
export function pullRequestsUrl(repo: {
  url: string;
  remoteIdentity?: string | null;
}): string | null {
  const identity = repo.remoteIdentity ?? "";
  const parts = identity.split("/");
  if (parts[0] === "github.com" && parts.length === 3 && parts[1] && parts[2])
    return `https://${identity}/pulls`;
  const azure = "https://dev.azure.com/";
  const url = repo.url.endsWith("/") ? repo.url.slice(0, -1) : repo.url;
  if (
    url.startsWith(azure) &&
    url.includes("/_git/") &&
    !url.split("/_git/")[1].includes("/")
  )
    return url + "/pullrequests";
  return null;
}

const checkedOn = (stamp: string) =>
  new Date(stamp).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });

/**
 * One section of the article. Text that is there opens to be read, with the day it was last
 * saved or confirmed; a section nobody has written says what belongs in it.
 */
function ArticleSection({
  repo,
  spec,
  saved,
  readOnly,
}: {
  repo: RepositoryDetail;
  spec: (typeof SECTIONS)[number];
  saved: Section | undefined;
  readOnly: boolean;
}) {
  const draftKey = `repository-section-${spec.key}-${repo.id}`;
  const [writing, setWriting] = useState(false);
  // "Write" goes away as its field opens, so the caret moves into the field.
  useEffect(() => {
    if (writing) document.getElementById(draftKey)?.focus();
  }, [writing, draftKey]);
  const action = useWrites();
  const body = saved?.body ?? "";
  // The text "Still true" last confirmed. The day beside it may not change, so the section says
  // so itself, until the text is edited.
  const [confirmedBody, setConfirmedBody] = useState<string | null>(null);
  return (
    <section
      className="repository-section"
      aria-labelledby={draftKey + "-heading"}
    >
      <div className="repository-section-head">
        <h2 id={draftKey + "-heading"}>{spec.label}</h2>
        {saved && (
          <span className="muted">
            Checked {checkedOn(saved.verifiedAt)}
            {/* Mounted while empty, so the confirmation is announced when it arrives. */}
            <span role="status">
              {confirmedBody === saved.body ? " · Confirmed just now" : ""}
            </span>
            {!readOnly && (
              <>
                {" "}
                <button
                  className="quiet"
                  aria-label={`${spec.label} is still true`}
                  disabled={action.isPending}
                  onClick={() =>
                    action.mutate(
                      () =>
                        commands.updateRepository(repo.id, {
                          revision: repo.revision,
                          sections: { [spec.key]: saved.body },
                        }),
                      { onSuccess: () => setConfirmedBody(saved.body) },
                    )
                  }
                >
                  Still true
                </button>
              </>
            )}
          </span>
        )}
      </div>
      <ErrorMessage error={action.error} />
      {readOnly ? (
        body ? (
          <Markdown text={body} />
        ) : (
          <p className="muted">Not written.</p>
        )
      ) : body || writing || hasUnsavedDraft(draftKey) ? (
        <DraftField
          readFirst
          labelHidden
          draftKey={draftKey}
          label={spec.label}
          initial={body}
          revision={repo.revision}
          maxLength={20000}
          placeholder={spec.hint}
          save={(value, revision) =>
            commands.updateRepository(repo.id, {
              revision,
              sections: { [spec.key]: value },
            })
          }
        />
      ) : (
        <p className="muted">
          Not written yet. {spec.hint}{" "}
          <button
            className="quiet"
            aria-label={"Write " + spec.label}
            onClick={() => setWriting(true)}
          >
            Write
          </button>
        </p>
      )}
    </section>
  );
}

function RepositoryLinks({ ids }: { ids: string[] }) {
  return (
    <>
      {ids.map((id, index) => (
        <span key={id}>
          {index > 0 && ", "}
          <a href={"#repositories/" + id}>
            <RepositoryName id={id} />
          </a>
        </span>
      ))}
    </>
  );
}

/** The facts Worklog already holds about a repository, beside its article. */
function Facts({ repo }: { repo: RepositoryDetail }) {
  // Read once here; the Agents tab keeps the same answer fresh while it is open.
  // A merged record has no slots: the record that answers for it took them.
  const slots = useData<RepositorySlots>(
    `/repositories/${repo.id}/slots`,
    undefined,
    { enabled: !repo.mergedInto },
  );
  const policy = slots.data?.policy?.configured ? slots.data.policy : undefined;
  const by = repo.registeredBy;
  const rows: [string, ReactNode][] = [];
  if (repo.url)
    rows.push([
      "Remote",
      /^https?:\/\//.test(repo.url) ? (
        <a href={repo.url} target="_blank" rel="noreferrer">
          {repo.url}
        </a>
      ) : (
        repo.url
      ),
    ]);
  const pulls = pullRequestsUrl(repo);
  if (pulls)
    rows.push([
      "Pull requests",
      <a href={pulls} target="_blank" rel="noreferrer">
        Open on{" "}
        {pulls.startsWith("https://github.com/") ? "GitHub" : "Azure DevOps"}
      </a>,
    ]);
  if (repo.tier != null) rows.push(["Tier", repo.tier]);
  if (repo.upstreamIds?.length)
    rows.push(["Depends on", <RepositoryLinks ids={repo.upstreamIds} />]);
  if (repo.downstreamIds?.length)
    rows.push(["Required by", <RepositoryLinks ids={repo.downstreamIds} />]);
  if (policy?.defaultBranch)
    rows.push(["Default branch", <code>{policy.defaultBranch}</code>]);
  if (policy?.baseCheckoutPath)
    rows.push(["Base checkout", <code>{policy.baseCheckoutPath}</code>]);
  if (!repo.mergedInto && repo.slotSummary)
    rows.push([
      "Checkout slots",
      <SlotSummaryPills summary={repo.slotSummary} />,
    ]);
  if (repo.wipCap != null) rows.push(["WIP cap", repo.wipCap]);
  if (by)
    rows.push([
      "Registered by",
      by.kind === "agent" && by.agentId ? (
        <a href={"#agents/" + by.agentId}>{by.label}</a>
      ) : (
        by.label
      ),
    ]);
  return (
    <aside className="repository-facts" aria-label="Repository facts">
      <dl>
        {rows.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </aside>
  );
}

/**
 * A repository's article: its description as the summary, the reference sections and the
 * facts beside them. A merged record's article is read only; an archived one can still be
 * corrected, as its description always could.
 */
export function RepositoryArticle({ repo }: { repo: RepositoryDetail }) {
  const merged = !!repo.mergedInto;
  return (
    <div className="repository-article">
      <div className="repository-article-text">
        {merged ? (
          repo.description && <Markdown text={repo.description} />
        ) : (
          <DraftField
            readFirst
            draftKey={`repository-description-${repo.id}`}
            label="Description"
            initial={repo.description}
            revision={repo.revision}
            maxLength={10000}
            placeholder="A paragraph on what this repository is and what it is for."
            save={(value, revision) =>
              commands.updateRepository(repo.id, {
                revision,
                description: value,
              })
            }
          />
        )}
        {SECTIONS.map((spec) => (
          <ArticleSection
            key={spec.key}
            repo={repo}
            spec={spec}
            saved={(repo.sections ?? []).find((s) => s.section === spec.key)}
            readOnly={merged}
          />
        ))}
      </div>
      <Facts repo={repo} />
    </div>
  );
}
