import { useState } from "react";
import { Markdown } from "./ui/Markdown";
import { ErrorMessage } from "./ui/Messages";
import { useWrites } from "./hooks";
import { commands } from "./commands";
import type { RoadmapRisk } from "./apiTypes";

type Severity = RoadmapRisk["severity"];
type RiskStatus = RoadmapRisk["status"];
/** A step a risk can name: its id and title, and whether it is still in the plan. */
export type RiskStep = { id: string; title: string; retired?: boolean };

export const SEVERITIES: { value: Severity; label: string }[] = [
  { value: "high", label: "High" },
  { value: "medium", label: "Medium" },
  { value: "low", label: "Low" },
];
export const RISK_STATUSES: { value: RiskStatus; label: string }[] = [
  { value: "open", label: "Open" },
  { value: "mitigated", label: "Mitigated" },
  { value: "accepted", label: "Accepted" },
  { value: "occurred", label: "Occurred" },
];
const label = <T extends string>(
  list: { value: T; label: string }[],
  value: T,
) => list.find((o) => o.value === value)?.label ?? value;

export function SeverityBadge({ severity }: { severity: Severity }) {
  return (
    <span className={"badge risk-severity " + severity}>
      {label(SEVERITIES, severity)}
    </span>
  );
}

/** Open risks of the roadmap, as the server orders them: most severe first. */
export function openRisks(risks: RoadmapRisk[] = []) {
  return risks.filter((r) => !r.archived && r.status === "open");
}

/**
 * A roadmap's risks: the open ones first, most severe first, then those handled (mitigated,
 * accepted or occurred). Each may name one step of the roadmap.
 */
export function RisksSection({
  roadmapId,
  risks = [],
  steps,
  disabled = false,
}: {
  roadmapId: string;
  risks?: RoadmapRisk[];
  steps: RiskStep[];
  disabled?: boolean;
}) {
  const action = useWrites();
  const [editing, setEditing] = useState<string | null>(null);
  const active = risks.filter((r) => !r.archived);
  const open = active.filter((r) => r.status === "open");
  const handled = active.filter((r) => r.status !== "open");
  const stepTitle = new Map(steps.map((s) => [s.id, s]));
  const row = (r: RoadmapRisk) => {
    if (editing === r.id && !disabled)
      return (
        <RiskForm
          key={r.id}
          initial={r}
          steps={steps}
          submit="Save risk"
          onSave={(fields) =>
            action
              .mutateAsync(() =>
                commands.updateRisk(r.id, { revision: r.revision, ...fields }),
              )
              .then(() => setEditing(null))
          }
          onCancel={() => setEditing(null)}
        />
      );
    const step = r.stepId ? stepTitle.get(r.stepId) : undefined;
    return (
      <article className="roadmap-record" key={r.id}>
        <div className="roadmap-record-head">
          <SeverityBadge severity={r.severity} />
          <strong>{r.title}</strong>
          {/* The status menu names it; read-only, the status is said in words. */}
          {disabled && r.status !== "open" && (
            <small>{label(RISK_STATUSES, r.status)}</small>
          )}
          {!disabled && (
            <>
              <select
                aria-label={"Status of risk " + r.title}
                value={r.status}
                disabled={action.isPending}
                onChange={(e) =>
                  action.mutate(() =>
                    commands.updateRisk(r.id, {
                      revision: r.revision,
                      status: e.target.value as RiskStatus,
                    }),
                  )
                }
              >
                {RISK_STATUSES.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="quiet"
                aria-label={"Edit risk " + r.title}
                onClick={() => setEditing(r.id)}
              >
                Edit
              </button>
              <button
                type="button"
                className="quiet"
                aria-label={"Archive risk " + r.title}
                disabled={action.isPending}
                onClick={() =>
                  action.mutate(() =>
                    commands.setArchived("risks", r.id, true, {
                      revision: r.revision,
                    }),
                  )
                }
              >
                Archive
              </button>
            </>
          )}
        </div>
        {r.stepId && (
          <p className="risk-step">
            Step:{" "}
            {step && !step.retired ? (
              <a href={`#roadmaps/${roadmapId}/${step.id}`}>{step.title}</a>
            ) : (
              <span className="muted">
                {step
                  ? step.title + " (removed from the plan)"
                  : "a removed step"}
              </span>
            )}
          </p>
        )}
        {r.details && <Markdown text={r.details} />}
        {r.mitigation && (
          <div className="risk-mitigation">
            <h4>Mitigation</h4>
            <Markdown text={r.mitigation} />
          </div>
        )}
      </article>
    );
  };
  return (
    <>
      <section>
        <h3>
          Open risks <span className="count">{open.length}</span>
        </h3>
        {open.map(row)}
        {!open.length && <p className="muted">No open risks.</p>}
        {!disabled && (
          <RiskForm
            steps={steps}
            submit="Add risk"
            disabled={action.isPending}
            onSave={(fields) =>
              action.mutateAsync(() =>
                commands.createRisk({ roadmapId, ...fields }),
              )
            }
          />
        )}
        <ErrorMessage error={action.error} />
      </section>
      {handled.length > 0 && (
        <section>
          <h3>
            Handled <span className="count">{handled.length}</span>
          </h3>
          {handled.map(row)}
        </section>
      )}
    </>
  );
}

type RiskFields = {
  title: string;
  severity: Severity;
  status: RiskStatus;
  stepId: string;
  details: string;
  mitigation: string;
};

function RiskForm({
  initial,
  steps,
  submit,
  disabled = false,
  onSave,
  onCancel,
}: {
  initial?: RoadmapRisk;
  steps: RiskStep[];
  submit: string;
  disabled?: boolean;
  onSave: (fields: RiskFields) => Promise<unknown>;
  onCancel?: () => void;
}) {
  const blank: RiskFields = {
    title: "",
    severity: "medium",
    status: "open",
    stepId: "",
    details: "",
    mitigation: "",
  };
  const [fields, setFields] = useState<RiskFields>(
    initial
      ? {
          title: initial.title,
          severity: initial.severity,
          status: initial.status,
          stepId: initial.stepId ?? "",
          details: initial.details,
          mitigation: initial.mitigation,
        }
      : blank,
  );
  const set = <K extends keyof RiskFields>(key: K, value: RiskFields[K]) =>
    setFields((f) => ({ ...f, [key]: value }));
  const ready = !!fields.title.trim() && !disabled;
  // A step can be named while it is in the plan; a removed one stays listed only while named.
  const choices = steps.filter((s) => !s.retired || s.id === fields.stepId);
  const prefix = initial ? "Risk" : "New risk";
  return (
    <form
      className={
        initial
          ? "roadmap-record roadmap-record-form"
          : "quick-add roadmap-record-form"
      }
      onSubmit={async (e) => {
        e.preventDefault();
        if (!ready) return;
        await onSave({ ...fields, title: fields.title.trim() })
          .then(() => {
            if (!initial) setFields(blank);
          })
          .catch(() => undefined);
      }}
    >
      <div className="inline">
        <input
          aria-label={initial ? "Risk" : "New risk"}
          placeholder="What could go wrong…"
          value={fields.title}
          onChange={(e) => set("title", e.target.value)}
          maxLength={1000}
          required
        />
        <select
          aria-label={prefix + " severity"}
          value={fields.severity}
          onChange={(e) => set("severity", e.target.value as Severity)}
        >
          {SEVERITIES.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        {initial && (
          <select
            aria-label={prefix + " status"}
            value={fields.status}
            onChange={(e) => set("status", e.target.value as RiskStatus)}
          >
            {RISK_STATUSES.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        )}
        <select
          aria-label={prefix + " step"}
          value={fields.stepId}
          onChange={(e) => set("stepId", e.target.value)}
        >
          <option value="">No step</option>
          {choices.map((s) => (
            <option key={s.id} value={s.id}>
              {s.title}
            </option>
          ))}
        </select>
      </div>
      <textarea
        aria-label={prefix + " details"}
        placeholder="Why it matters, in Markdown (optional)…"
        value={fields.details}
        onChange={(e) => set("details", e.target.value)}
      />
      <textarea
        aria-label={prefix + " mitigation"}
        placeholder="How we reduce or handle it, in Markdown (optional)…"
        value={fields.mitigation}
        onChange={(e) => set("mitigation", e.target.value)}
      />
      <div className="toolbar">
        <button
          type="submit"
          className={initial ? "primary" : undefined}
          disabled={!ready}
        >
          {submit}
        </button>
        {onCancel && (
          <button type="button" className="quiet" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

/** The open risks that name one step, for that step's page. Handled ones live on the Risks view. */
export function StepRisks({
  roadmapId,
  stepId,
  risks = [],
}: {
  roadmapId: string;
  stepId: string;
  risks?: RoadmapRisk[];
}) {
  const here = openRisks(risks).filter((r) => r.stepId === stepId);
  if (!here.length) return null;
  return (
    <section>
      <h3>
        Open risks <span className="count">{here.length}</span>
      </h3>
      <ul className="step-risks">
        {here.map((r) => (
          <li key={r.id}>
            <SeverityBadge severity={r.severity} />{" "}
            <a href={`#roadmaps/${roadmapId}/risks`}>{r.title}</a>
          </li>
        ))}
      </ul>
    </section>
  );
}
