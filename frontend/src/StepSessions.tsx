import { useEffect, useId, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getDataContext, request } from "./api";
import type {
  HandoffBrief,
  LocalSessions,
  Schema,
  SessionLaunch,
  StepLinkedChat,
  StepSessionsView,
} from "./apiTypes";
import { commands } from "./commands";
import { refreshAfterWrite, useData, useWrites } from "./hooks";
import { CopyButton } from "./ui/CopyButton";
import { Empty, ErrorMessage } from "./ui/Messages";

type Provider = Schema["SessionStart"]["provider"];
type LaunchMode = NonNullable<Schema["SessionStart"]["launchMode"]>;
type AgentAssignmentMode = NonNullable<
  Schema["SessionStart"]["agentAssignmentMode"]
>;
type ReasoningEffort = NonNullable<Schema["SessionStart"]["reasoningEffort"]>;

const ACTIVE_LAUNCH_STATUSES = new Set<SessionLaunch["status"]>([
  "queued",
  "provisioning",
  "starting",
  "preparing",
  "running",
]);

const REASONING_EFFORTS: Record<
  Exclude<Provider, "antigravity">,
  ReasoningEffort[]
> = {
  codex: [
    "none",
    "minimal",
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
    "ultra",
    "persistent",
  ],
  claude: ["low", "medium", "high", "xhigh", "max"],
};

const CODEX_PERMISSIONS: { value: string; label: string }[] = [
  { value: "workspace-write", label: "Workspace write (Recommended)" },
  { value: "read-only", label: "Read-only" },
  { value: "danger-full-access", label: "Full access" },
];

const CLAUDE_PERMISSIONS: { value: string; label: string }[] = [
  { value: "acceptEdits", label: "Accept edits (Recommended)" },
  { value: "plan", label: "Plan only (read-only)" },
  { value: "default", label: "Default" },
  { value: "auto", label: "Auto" },
  { value: "dontAsk", label: "Don't ask (deny unsafe)" },
  { value: "bypassPermissions", label: "Bypass permissions" },
];

const PROVIDER_LABELS: Record<string, string> = {
  codex: "Codex",
  claude: "Claude",
  antigravity: "Antigravity",
};

function providerLabel(provider: string | null | undefined) {
  if (!provider) return "Session";
  return PROVIDER_LABELS[provider] ?? provider;
}

function statusBadgeLabel(status: string) {
  switch (status) {
    case "ready_manual":
      return "Brief ready";
    case "running":
      return "Running";
    case "stopped":
      return "Stopped";
    case "queued":
      return "Queued";
    case "provisioning":
      return "Provisioning";
    case "preparing":
    case "starting":
      return "Preparing";
    case "ready":
      return "Ready";
    case "failed":
      return "Failed";
    case "cancelled":
      return "Cancelled";
    default:
      return status;
  }
}

function shortId(value: string | null | undefined) {
  if (!value) return "";
  return value.length > 14 ? value.slice(0, 12) + "…" : value;
}

function isLocalWindowsPath(path: string) {
  return /^[a-zA-Z]:[\\/]/.test(path);
}

function folderBasename(path: string) {
  return (
    path
      .replace(/[\\/]+$/, "")
      .split(/[\\/]/)
      .pop() ?? path
  );
}

type PairTarget = {
  mode: "attach" | "replace";
  replaceChatRecordId?: string;
  replaceTitle?: string;
  dispatchId?: string;
  suggestedProvider?: Provider;
  suggestedAgentId?: string | null;
};

/**
 * Launch, monitor, stop, hand off, and pair Codex, Claude, and Antigravity sessions
 * directly from a Roadmap Step in the right-hand Outline panel.
 */
export function StepSessions({
  stepId,
  archived,
  retired,
}: {
  stepId: string;
  roadmapId: string;
  archived: boolean;
  retired: boolean;
}) {
  const baseId = useId();
  const queryClient = useQueryClient();
  const writes = useWrites();
  const stepPath = `/steps/${encodeURIComponent(stepId)}/sessions`;

  const sessionsQuery = useData<StepSessionsView>(stepPath, (data) => {
    const hasActive = data?.launches.some((l) =>
      ACTIVE_LAUNCH_STATUSES.has(l.status),
    );
    return hasActive ? 2000 : 10000;
  });

  const data = sessionsQuery.data;
  const readOnly = archived || retired;

  // Launch form state.
  const [provider, setProvider] = useState<Provider>("codex");
  const [launchMode, setLaunchMode] = useState<LaunchMode>("background");
  const [permissionMode, setPermissionMode] = useState("workspace-write");
  const [agentMode, setAgentMode] = useState<AgentAssignmentMode>("new");
  const [selectedAgentId, setSelectedAgentId] = useState("");
  const [agentLabel, setAgentLabel] = useState("");
  const [selectedRepoId, setSelectedRepoId] = useState("");
  const [repoInitialized, setRepoInitialized] = useState(false);
  const [branch, setBranch] = useState("");
  const [cwd, setCwd] = useState("");
  const [model, setModel] = useState("");
  const [reasoningEffort, setReasoningEffort] = useState<ReasoningEffort | "">(
    "",
  );
  const [antigravityProjectId, setAntigravityProjectId] = useState("");
  const [prompt, setPrompt] = useState("");
  const [promptEdited, setPromptEdited] = useState(false);
  const [formError, setFormError] = useState<unknown>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Handoff brief preview state.
  const [handoff, setHandoff] = useState<HandoffBrief | null>(null);
  const [handoffLoadingId, setHandoffLoadingId] = useState<string | null>(null);

  // Pair / replace local session drawer state.
  const [pairOpen, setPairOpen] = useState(false);
  const [pairTarget, setPairTarget] = useState<PairTarget>({ mode: "attach" });
  const [pairProviderFilter, setPairProviderFilter] = useState<
    "all" | Provider
  >("all");
  const [pairUntrackedOnly, setPairUntrackedOnly] = useState(true);
  const [manualProvider, setManualProvider] = useState<Provider>("antigravity");
  const [manualSessionId, setManualSessionId] = useState("");
  const [pairTransferLease, setPairTransferLease] = useState(true);
  const [pairAgentMode, setPairAgentMode] =
    useState<AgentAssignmentMode>("none");
  const [pairAgentId, setPairAgentId] = useState("");

  useEffect(() => {
    if (!data) return;
    if (!promptEdited) {
      setPrompt(data.defaultPrompt);
    }
    if (!repoInitialized) {
      setSelectedRepoId(data.defaultRepositoryId ?? "");
      setRepoInitialized(true);
    }
    if (!selectedAgentId && data.availableAgents.length > 0) {
      setSelectedAgentId(data.availableAgents[0].id);
    }
  }, [data, promptEdited, repoInitialized, selectedAgentId]);

  const localSessionsPath =
    "/local-sessions?limit=50" +
    (pairProviderFilter !== "all" ? `&provider=${pairProviderFilter}` : "") +
    (pairUntrackedOnly ? "&untrackedOnly=true" : "");

  const localSessionsQuery = useQuery<LocalSessions>({
    queryKey: [getDataContext(), localSessionsPath],
    queryFn: () => request<LocalSessions>(localSessionsPath),
    enabled: pairOpen,
  });

  function switchProvider(next: Provider) {
    setProvider(next);
    setFormError(null);
    if (next === "codex") {
      setPermissionMode("workspace-write");
    } else if (next === "claude") {
      setPermissionMode("acceptEdits");
      if (
        reasoningEffort &&
        !REASONING_EFFORTS.claude.includes(reasoningEffort)
      ) {
        setReasoningEffort("");
      }
    } else {
      setPermissionMode("");
    }
  }

  const selectedRepo = data?.repositories.find((r) => r.id === selectedRepoId);
  const needsManualFolder =
    provider !== "antigravity" &&
    (!selectedRepoId || (!!selectedRepo && !selectedRepo.baseCheckoutPath));

  async function handleStart(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (readOnly || writes.isPending) return;
    setFormError(null);
    setNotice(null);

    const trimmedCwd = cwd.trim();
    if (needsManualFolder) {
      if (!trimmedCwd) {
        setFormError(
          new Error(
            "Choose a repository with a configured checkout or enter a local working folder.",
          ),
        );
        return;
      }
      if (!isLocalWindowsPath(trimmedCwd)) {
        setFormError(
          new Error(
            "Enter an absolute local Windows path, such as C:\\Projects\\repo.",
          ),
        );
        return;
      }
    } else if (trimmedCwd && !isLocalWindowsPath(trimmedCwd)) {
      setFormError(
        new Error(
          "Enter an absolute local Windows path, such as C:\\Projects\\repo.",
        ),
      );
      return;
    }
    if (!prompt.trim()) {
      setFormError(new Error("Enter a prompt for this step session."));
      return;
    }
    if (agentMode === "continue" && !selectedAgentId) {
      setFormError(new Error("Choose an existing agent identity to continue."));
      return;
    }

    const body: Pick<Schema["SessionStart"], "provider" | "prompt"> &
      Partial<Schema["SessionStart"]> = {
      provider,
      prompt: prompt.trim(),
      launchMode,
      agentAssignmentMode: agentMode,
    };
    if (selectedRepoId) body.repositoryId = selectedRepoId;
    if (trimmedCwd) body.cwd = trimmedCwd;
    if (branch.trim()) body.branch = branch.trim();
    if (launchMode === "background" && permissionMode) {
      body.permissionMode = permissionMode;
    }
    if (provider !== "antigravity") {
      if (model.trim()) body.model = model.trim();
      if (reasoningEffort) body.reasoningEffort = reasoningEffort;
    } else if (antigravityProjectId.trim()) {
      body.antigravityProjectId = antigravityProjectId.trim();
    }
    if (agentMode === "new" && agentLabel.trim()) {
      body.agentLabel = agentLabel.trim();
    }
    if (agentMode === "continue" && selectedAgentId) {
      body.agentId = selectedAgentId;
    }

    try {
      const started = await writes.mutateAsync(() =>
        commands.startStepSession(stepId, body),
      );
      setNotice(started.message);
      await refreshAfterWrite(queryClient);
    } catch (err) {
      setFormError(err);
    }
  }

  async function handleStop(launchId: string) {
    setActionError(null);
    setNotice(null);
    try {
      const stopped = await writes.mutateAsync(() =>
        commands.stopSessionLaunch(launchId, { releaseLease: false }),
      );
      setNotice(stopped.message);
      await refreshAfterWrite(queryClient);
    } catch (err) {
      setActionError(err);
    }
  }

  async function handleOpen(launchId: string, isRunning: boolean) {
    setActionError(null);
    setNotice(null);
    try {
      const opened = await writes.mutateAsync(() =>
        commands.openSessionLaunch(launchId, { stopBackground: isRunning }),
      );
      setNotice(opened.message);
      await refreshAfterWrite(queryClient);
    } catch (err) {
      setActionError(err);
    }
  }

  async function handleCancel(dispatchId: string) {
    setActionError(null);
    setNotice(null);
    try {
      await writes.mutateAsync(() =>
        commands.cancelDispatch(dispatchId, {
          reason: "Cancelled from Roadmap Sessions tab",
        }),
      );
      setNotice("Queued session cancelled.");
      await refreshAfterWrite(queryClient);
    } catch (err) {
      setActionError(err);
    }
  }

  async function handleLoadHandoff(chatRecordId: string) {
    setActionError(null);
    setHandoffLoadingId(chatRecordId);
    try {
      const brief = await request<HandoffBrief>(
        `/chats/${encodeURIComponent(chatRecordId)}/handoff-brief`,
      );
      setHandoff(brief);
    } catch (err) {
      setActionError(err);
    } finally {
      setHandoffLoadingId(null);
    }
  }

  function openPairDrawer(target: PairTarget) {
    setPairTarget(target);
    setPairOpen(true);
    setPairProviderFilter(target.suggestedProvider ?? "all");
    if (target.suggestedProvider) {
      setManualProvider(target.suggestedProvider);
    }
    if (target.suggestedAgentId) {
      setPairAgentMode("continue");
      setPairAgentId(target.suggestedAgentId);
    } else {
      setPairAgentMode("none");
    }
  }

  async function handlePair(
    pairProvider: Provider,
    sessionIdToPair: string,
    discoveredTitle?: string,
  ) {
    setActionError(null);
    setNotice(null);
    const trimmed = sessionIdToPair.trim();
    if (!trimmed) {
      setActionError(new Error("Enter or pick a session ID to pair."));
      return;
    }
    try {
      const paired = await writes.mutateAsync(() =>
        commands.pairStepSession(stepId, {
          provider: pairProvider,
          sessionId: trimmed,
          mode: pairTarget.mode,
          replaceChatRecordId:
            pairTarget.mode === "replace"
              ? pairTarget.replaceChatRecordId
              : undefined,
          dispatchId: pairTarget.dispatchId,
          title: discoveredTitle || undefined,
          transferLease: pairTransferLease,
          agentAssignmentMode: pairAgentMode,
          agentId:
            pairAgentMode === "continue"
              ? pairAgentId || undefined
              : undefined,
        }),
      );
      setNotice(paired.message);
      setManualSessionId("");
      setPairOpen(false);
      setPairTarget({ mode: "attach" });
      await refreshAfterWrite(queryClient);
    } catch (err) {
      setActionError(err);
    }
  }

  if (sessionsQuery.isLoading && !data) {
    return <p className="muted step-sessions-loading">Loading step sessions…</p>;
  }
  if (sessionsQuery.error && !data) {
    return <ErrorMessage error={sessionsQuery.error} />;
  }
  if (!data) return null;

  const linkedChatIds = new Set(data.linkedChats.map((c) => c.id));
  const linkedSessionIds = new Set(data.linkedChats.map((c) => c.chatId));
  // Show launches that aren't already represented by a linkedChat card (e.g. queued, provisioning, ready_manual, failed, or Codex before thread.started).
  const standaloneLaunches = data.launches.filter((launch) => {
    if (launch.chat?.id && linkedChatIds.has(launch.chat.id)) return false;
    if (launch.sessionId && linkedSessionIds.has(launch.sessionId)) return false;
    return launch.status !== "cancelled";
  });

  const activeLaunchMap = new Map(data.launches.map((l) => [l.id, l]));

  return (
    <div
      className="panel-body detail step-sessions"
      role="region"
      aria-label="Step sessions"
    >
      <ErrorMessage error={actionError || sessionsQuery.error} />
      {notice && (
        <p className="step-session-notice" role="status">
          {notice}
        </p>
      )}

      <section className="step-sessions-section" aria-label="Active and linked sessions">
        <div className="step-sessions-head">
          <h3>Sessions on this step</h3>
          {!readOnly && (
            <button
              type="button"
              className="quiet"
              onClick={() =>
                pairOpen
                  ? setPairOpen(false)
                  : openPairDrawer({ mode: "attach" })
              }
            >
              {pairOpen ? "Hide pair picker" : "Pair existing session"}
            </button>
          )}
        </div>

        {standaloneLaunches.length === 0 && data.linkedChats.length === 0 && (
          <Empty>
            No sessions linked to this step yet. Start one below or pair a
            running local session.
          </Empty>
        )}

        <ul className="step-session-list">
          {standaloneLaunches.map((launch) => {
            const briefId = `${baseId}-brief-${launch.id}`;
            const isRunning = launch.status === "running";
            const isQueued = launch.status === "queued";
            return (
              <li className="step-session-card" key={`launch-${launch.id}`}>
                <div className="step-session-card-head">
                  <span className="badge">{providerLabel(launch.provider)}</span>
                  <span className={`badge step-session-status is-${launch.status}`}>
                    {statusBadgeLabel(launch.status)}
                  </span>
                  {launch.launchMode && (
                    <small className="muted">
                      {launch.launchMode === "background"
                        ? "Background"
                        : "Desktop prep"}
                    </small>
                  )}
                  {launch.queuePosition != null && (
                    <small className="muted">Queue #{launch.queuePosition}</small>
                  )}
                </div>
                <p className="step-session-message">{launch.message}</p>
                <div className="step-session-meta">
                  {launch.agentLabel && (
                    <span className="badge">
                      {launch.agentLabel}
                      {launch.agentSlug ? ` (--as ${launch.agentSlug})` : ""}
                    </span>
                  )}
                  {launch.repositoryName && (
                    <small className="muted">
                      {launch.repositoryName}
                      {launch.slotIndex != null
                        ? ` · Slot ${launch.slotIndex}`
                        : ""}
                      {launch.branch ? ` · ${launch.branch}` : ""}
                    </small>
                  )}
                </div>

                {launch.copyablePrompt && (
                  <div className="step-session-brief">
                    <pre id={briefId}>{launch.copyablePrompt}</pre>
                    <div className="toolbar">
                      <CopyButton targetId={briefId} label="Copy slot brief" />
                      {!readOnly && (
                        <button
                          type="button"
                          onClick={() =>
                            openPairDrawer({
                              mode: "attach",
                              dispatchId: launch.dispatchId ?? launch.id,
                              suggestedProvider: launch.provider,
                              suggestedAgentId: launch.agentId,
                            })
                          }
                        >
                          Pair started session
                        </button>
                      )}
                    </div>
                  </div>
                )}

                <div className="toolbar step-session-actions">
                  {launch.canStop && isRunning && (
                    <button
                      type="button"
                      className="quiet"
                      disabled={writes.isPending}
                      onClick={() => void handleStop(launch.id)}
                    >
                      Stop
                    </button>
                  )}
                  {launch.canOpenInApp && (
                    <button
                      type="button"
                      disabled={writes.isPending}
                      onClick={() => void handleOpen(launch.id, isRunning)}
                    >
                      {isRunning ? "Stop & open in app" : "Open in app"}
                    </button>
                  )}
                  {isQueued && launch.dispatchId && (
                    <button
                      type="button"
                      className="quiet"
                      disabled={writes.isPending}
                      onClick={() => void handleCancel(launch.dispatchId!)}
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </li>
            );
          })}

          {data.linkedChats.map((chat: StepLinkedChat) => {
            const linkedLaunch = chat.dispatchId
              ? activeLaunchMap.get(chat.dispatchId)
              : undefined;
            const isRunning = chat.dispatchStatus === "running";
            const cliTargetId = `${baseId}-cli-${chat.id}`;
            return (
              <li className="step-session-card" key={`chat-${chat.id}`}>
                <div className="step-session-card-head">
                  <span className="badge">{providerLabel(chat.provider)}</span>
                  {chat.sessionState && (
                    <span
                      className={`session-state-pill is-${chat.sessionState}`}
                    >
                      <span
                        className={`session-state-dot is-${chat.sessionState}`}
                        aria-hidden="true"
                      />
                      {chat.sessionState}
                    </span>
                  )}
                  {chat.dispatchStatus && (
                    <span
                      className={`badge step-session-status is-${chat.dispatchStatus}`}
                    >
                      {statusBadgeLabel(chat.dispatchStatus)}
                    </span>
                  )}
                  {chat.model && <small className="muted">{chat.model}</small>}
                </div>

                <div className="step-session-title-row">
                  <a href={`#chats/${encodeURIComponent(chat.id)}`}>
                    <strong>{chat.title}</strong>
                  </a>
                  <code title={chat.chatId}>{shortId(chat.chatId)}</code>
                </div>

                <div className="step-session-meta">
                  {chat.agentLabel && (
                    <a
                      className="badge"
                      href={`#agents/${encodeURIComponent(chat.agentId ?? "")}`}
                    >
                      {chat.agentLabel}
                      {chat.agentSlug ? ` (--as ${chat.agentSlug})` : ""}
                    </a>
                  )}
                  {chat.branch && (
                    <small className="muted">
                      Branch: <code>{chat.branch}</code>
                    </small>
                  )}
                  {chat.worktreePath && (
                    <small className="muted" title={chat.worktreePath}>
                      Folder: <code>{folderBasename(chat.worktreePath)}</code>
                    </small>
                  )}
                  {chat.messageCount > 0 && (
                    <small className="muted">
                      {chat.messageCount} message
                      {chat.messageCount === 1 ? "" : "s"}
                    </small>
                  )}
                </div>

                {linkedLaunch?.message && (
                  <p className="step-session-message muted">
                    {linkedLaunch.message}
                  </p>
                )}

                {chat.cliAttachCommand && (
                  <code id={cliTargetId} className="visually-hidden">
                    {chat.cliAttachCommand}
                  </code>
                )}

                <div className="toolbar step-session-actions">
                  <a
                    className="button quiet"
                    href={`#chats/${encodeURIComponent(chat.id)}`}
                  >
                    View transcript
                  </a>
                  {chat.dispatchId && chat.canOpenInApp && (
                    <button
                      type="button"
                      disabled={writes.isPending}
                      onClick={() =>
                        void handleOpen(chat.dispatchId!, isRunning)
                      }
                    >
                      {isRunning ? "Stop & open in app" : "Open in app"}
                    </button>
                  )}
                  {chat.dispatchId && chat.canStop && isRunning && (
                    <button
                      type="button"
                      className="quiet"
                      disabled={writes.isPending}
                      onClick={() => void handleStop(chat.dispatchId!)}
                    >
                      Stop
                    </button>
                  )}
                  {chat.cliAttachCommand && (
                    <CopyButton targetId={cliTargetId} label="Copy resume CLI" />
                  )}
                  <button
                    type="button"
                    className="quiet"
                    disabled={handoffLoadingId === chat.id}
                    onClick={() => void handleLoadHandoff(chat.id)}
                  >
                    {handoffLoadingId === chat.id
                      ? "Building brief…"
                      : "Handoff brief"}
                  </button>
                  {!readOnly && (
                    <button
                      type="button"
                      className="quiet"
                      onClick={() =>
                        openPairDrawer({
                          mode: "replace",
                          replaceChatRecordId: chat.id,
                          replaceTitle: chat.title,
                          dispatchId: chat.dispatchId ?? undefined,
                          suggestedAgentId: chat.agentId,
                        })
                      }
                    >
                      Replace / pair
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      {handoff && (
        <section
          className="step-session-handoff"
          aria-label="Session handoff brief"
        >
          <div className="step-sessions-head">
            <h4>Handoff brief: {handoff.title}</h4>
            <button
              type="button"
              className="quiet"
              onClick={() => setHandoff(null)}
            >
              Close
            </button>
          </div>
          <pre id={`${baseId}-handoff-text`}>{handoff.brief}</pre>
          <div className="toolbar">
            <CopyButton
              targetId={`${baseId}-handoff-text`}
              label="Copy handoff brief"
              className="primary"
            />
            {handoff.continueCommand && (
              <>
                <code
                  id={`${baseId}-handoff-continue`}
                  className="visually-hidden"
                >
                  {handoff.continueCommand}
                </code>
                <CopyButton
                  targetId={`${baseId}-handoff-continue`}
                  label="Copy continue command"
                />
              </>
            )}
          </div>
        </section>
      )}

      {pairOpen && !readOnly && (
        <section
          className="step-session-pair"
          aria-label="Pair existing local session"
        >
          <div className="step-sessions-head">
            <h3>
              {pairTarget.mode === "replace"
                ? `Replace "${pairTarget.replaceTitle ?? "session"}"`
                : "Pair existing local session"}
            </h3>
            <button
              type="button"
              className="quiet"
              onClick={() => {
                setPairOpen(false);
                setPairTarget({ mode: "attach" });
              }}
            >
              Close
            </button>
          </div>

          <div className="step-pair-filters">
            <label>
              Provider
              <select
                aria-label="Filter local sessions by provider"
                value={pairProviderFilter}
                onChange={(e) =>
                  setPairProviderFilter(e.target.value as "all" | Provider)
                }
              >
                <option value="all">All providers</option>
                <option value="codex">Codex</option>
                <option value="claude">Claude</option>
                <option value="antigravity">Antigravity</option>
              </select>
            </label>
            <label className="checkbox-inline">
              <input
                type="checkbox"
                checked={pairUntrackedOnly}
                onChange={(e) => setPairUntrackedOnly(e.target.checked)}
              />{" "}
              Untracked only
            </label>
            <button
              type="button"
              className="quiet"
              onClick={() => void localSessionsQuery.refetch()}
            >
              Refresh
            </button>
          </div>

          <div className="step-pair-options">
            {(pairTarget.mode === "replace" || pairTarget.dispatchId) && (
              <label className="checkbox-inline">
                <input
                  type="checkbox"
                  checked={pairTransferLease}
                  onChange={(e) => setPairTransferLease(e.target.checked)}
                />{" "}
                Transfer checkout slot lease
              </label>
            )}
            <label>
              Agent binding
              <select
                aria-label="Paired session agent binding"
                value={pairAgentMode}
                onChange={(e) =>
                  setPairAgentMode(e.target.value as AgentAssignmentMode)
                }
              >
                <option value="none">Track chat only</option>
                <option value="new">Create new Worklog agent</option>
                {data.availableAgents.length > 0 && (
                  <option value="continue">Continue existing agent</option>
                )}
              </select>
            </label>
            {pairAgentMode === "continue" && (
              <label>
                Agent to continue
                <select
                  aria-label="Existing agent to continue on pair"
                  value={pairAgentId}
                  onChange={(e) => setPairAgentId(e.target.value)}
                >
                  <option value="">Choose agent…</option>
                  {data.availableAgents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label}
                      {a.slug ? ` (--as ${a.slug})` : ""}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          <ErrorMessage error={localSessionsQuery.error} />
          {localSessionsQuery.isLoading ? (
            <p className="muted">Scanning local sessions…</p>
          ) : localSessionsQuery.data &&
            localSessionsQuery.data.items.length > 0 ? (
            <ul className="step-local-list">
              {localSessionsQuery.data.items.map((item) => (
                <li
                  className="step-local-row"
                  key={`${item.provider}-${item.sessionId}`}
                >
                  <div className="step-local-info">
                    <div>
                      <span className="badge">
                        {providerLabel(item.provider)}
                      </span>{" "}
                      <span
                        className={`session-state-pill is-${item.status}`}
                      >
                        {item.status}
                      </span>{" "}
                      <strong>{item.name || shortId(item.sessionId)}</strong>
                    </div>
                    <small className="muted">
                      <code>{shortId(item.sessionId)}</code>
                      {item.cwd ? ` · ${folderBasename(item.cwd)}` : ""}
                      {item.model ? ` · ${item.model}` : ""}
                    </small>
                  </div>
                  <button
                    type="button"
                    className="primary"
                    disabled={writes.isPending}
                    onClick={() =>
                      void handlePair(item.provider, item.sessionId, item.name)
                    }
                  >
                    {pairTarget.mode === "replace" ? "Replace" : "Pair"}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">
              No matching local sessions found. Start a session in Codex,
              Claude, or Antigravity, or paste its session ID below.
            </p>
          )}

          <div className="step-pair-manual">
            <label>
              Provider
              <select
                aria-label="Manual session provider"
                value={manualProvider}
                onChange={(e) => setManualProvider(e.target.value as Provider)}
              >
                <option value="codex">Codex</option>
                <option value="claude">Claude</option>
                <option value="antigravity">Antigravity</option>
              </select>
            </label>
            <label>
              Session ID
              <input
                aria-label="Manual session ID"
                placeholder="UUID or local_…"
                value={manualSessionId}
                onChange={(e) => setManualSessionId(e.target.value)}
              />
            </label>
            <button
              type="button"
              disabled={writes.isPending || !manualSessionId.trim()}
              onClick={() => void handlePair(manualProvider, manualSessionId)}
            >
              {pairTarget.mode === "replace" ? "Replace by ID" : "Pair by ID"}
            </button>
          </div>
        </section>
      )}

      <section className="step-sessions-section" aria-label="Start a step session">
        <h3>Start a session</h3>

        {data.advisories.length > 0 && (
          <ul className="step-session-advisories" aria-label="Launch advisories">
            {data.advisories.map((adv, idx) => (
              <li
                key={`${adv.kind}-${idx}`}
                className={`step-advisory is-${adv.severity}`}
              >
                {adv.message}
              </li>
            ))}
          </ul>
        )}

        <form className="step-session-form" onSubmit={handleStart}>
          <fieldset className="provider-fieldset">
            <legend>Provider</legend>
            <div className="provider-pills" role="radiogroup" aria-label="Provider">
              {(["codex", "claude", "antigravity"] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  role="radio"
                  aria-checked={provider === p}
                  className={provider === p ? "primary" : "quiet"}
                  disabled={readOnly}
                  onClick={() => switchProvider(p)}
                >
                  {providerLabel(p)}
                </button>
              ))}
            </div>
          </fieldset>

          <div className="step-form-grid">
            <label>
              Launch mode
              <select
                aria-label="Launch mode"
                value={launchMode}
                disabled={readOnly}
                onChange={(e) => setLaunchMode(e.target.value as LaunchMode)}
              >
                <option value="background">Run in background</option>
                <option value="prepare">
                  {provider === "antigravity"
                    ? "Prepare slot brief (manual)"
                    : "Prepare & open in Desktop"}
                </option>
              </select>
            </label>

            {launchMode === "background" && provider !== "antigravity" && (
              <label>
                {provider === "codex" ? "Sandbox mode" : "Permission mode"}
                <select
                  aria-label={
                    provider === "codex" ? "Sandbox mode" : "Permission mode"
                  }
                  value={permissionMode}
                  disabled={readOnly}
                  onChange={(e) => setPermissionMode(e.target.value)}
                >
                  {(provider === "codex"
                    ? CODEX_PERMISSIONS
                    : CLAUDE_PERMISSIONS
                  ).map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          {provider === "antigravity" && (
            <div
              className={`step-bridge-banner${data.antigravityBridge.healthy ? " is-healthy" : ""}`}
            >
              <div>
                <strong>Antigravity bridge:</strong>{" "}
                {data.antigravityBridge.healthy
                  ? "Connected"
                  : data.antigravityBridge.configured
                    ? "Offline (will create copyable brief)"
                    : "Not configured (will create copyable brief)"}
              </div>
              <small className="muted">{data.antigravityBridge.message}</small>
              {data.antigravityBridge.healthy && launchMode === "background" && (
                <label>
                  Antigravity project ID (optional)
                  <input
                    aria-label="Antigravity project ID"
                    placeholder={
                      data.antigravityBridge.defaultProjectId ||
                      "Uses mapped or default project"
                    }
                    value={antigravityProjectId}
                    disabled={readOnly}
                    onChange={(e) => setAntigravityProjectId(e.target.value)}
                  />
                </label>
              )}
            </div>
          )}

          <div className="step-form-grid">
            <label>
              Worklog agent identity
              <select
                aria-label="Worklog agent identity"
                value={agentMode}
                disabled={readOnly}
                onChange={(e) =>
                  setAgentMode(e.target.value as AgentAssignmentMode)
                }
              >
                <option value="new">Create new agent identity</option>
                {data.availableAgents.length > 0 && (
                  <option value="continue">Continue existing agent</option>
                )}
                <option value="none">Track chat only</option>
              </select>
            </label>

            {agentMode === "new" && (
              <label>
                Agent label (optional)
                <input
                  aria-label="Agent label"
                  placeholder={`${providerLabel(provider)} — ${data.step.title.slice(0, 32)}`}
                  value={agentLabel}
                  maxLength={200}
                  disabled={readOnly}
                  onChange={(e) => setAgentLabel(e.target.value)}
                />
              </label>
            )}

            {agentMode === "continue" && (
              <label>
                Existing agent
                <select
                  aria-label="Existing agent"
                  value={selectedAgentId}
                  disabled={readOnly}
                  onChange={(e) => setSelectedAgentId(e.target.value)}
                >
                  {data.availableAgents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label}
                      {a.slug ? ` (--as ${a.slug})` : ""}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          <div className="step-form-grid">
            <label>
              Repository checkout slot
              <select
                aria-label="Repository checkout slot"
                value={selectedRepoId}
                disabled={readOnly}
                onChange={(e) => setSelectedRepoId(e.target.value)}
              >
                <option value="">Custom local folder…</option>
                {data.repositories.map((repo) => (
                  <option key={repo.id} value={repo.id}>
                    {repo.name}
                    {repo.linkedToStep ? " ★" : ""} ({repo.availableSlots}/
                    {repo.maxActiveLeases} free)
                  </option>
                ))}
              </select>
            </label>

            <label>
              Branch (optional)
              <input
                aria-label="Branch"
                placeholder="e.g. feat/step-work"
                value={branch}
                maxLength={200}
                disabled={readOnly}
                onChange={(e) => setBranch(e.target.value)}
              />
            </label>
          </div>

          {(needsManualFolder || !selectedRepoId) && (
            <label>
              Working folder{needsManualFolder ? "" : " (optional)"}
              <input
                aria-label="Working folder"
                placeholder="C:\Projects\my-repo"
                value={cwd}
                maxLength={2000}
                disabled={readOnly}
                onChange={(e) => setCwd(e.target.value)}
              />
            </label>
          )}

          {provider !== "antigravity" && (
            <div className="step-form-grid">
              <label>
                Model (optional)
                <input
                  aria-label="Model"
                  placeholder={provider === "codex" ? "Default Codex" : "Default Claude"}
                  value={model}
                  maxLength={200}
                  disabled={readOnly}
                  onChange={(e) => setModel(e.target.value)}
                />
              </label>
              <label>
                Reasoning effort (optional)
                <select
                  aria-label="Reasoning effort"
                  value={reasoningEffort}
                  disabled={readOnly}
                  onChange={(e) =>
                    setReasoningEffort(e.target.value as ReasoningEffort | "")
                  }
                >
                  <option value="">Provider default</option>
                  {REASONING_EFFORTS[provider].map((effort) => (
                    <option key={effort} value={effort}>
                      {effort}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}

          <label>
            Task prompt
            <textarea
              aria-label="Task prompt"
              rows={6}
              maxLength={12000}
              value={prompt}
              disabled={readOnly}
              onChange={(e) => {
                setPrompt(e.target.value);
                setPromptEdited(true);
              }}
            />
          </label>

          <ErrorMessage error={formError} />

          <div className="toolbar">
            <button
              type="submit"
              className="primary"
              disabled={readOnly || writes.isPending}
            >
              {writes.isPending
                ? "Starting…"
                : launchMode === "background"
                  ? provider === "antigravity" &&
                    !data.antigravityBridge.healthy
                    ? "Create Antigravity brief"
                    : "Start background session"
                  : provider === "antigravity"
                    ? "Create Antigravity brief"
                    : "Prepare & open in Desktop"}
            </button>
            {promptEdited && (
              <button
                type="button"
                className="quiet"
                onClick={() => {
                  setPrompt(data.defaultPrompt);
                  setPromptEdited(false);
                }}
              >
                Reset prompt
              </button>
            )}
          </div>
        </form>
      </section>
    </div>
  );
}
