import type { LiveAgentNode, LiveRepoNode } from "./apiTypes";

export const STATES: Record<LiveAgentNode["state"], string> = {
  working: "Working",
  waiting: "Waiting on you",
  reporting: "Reporting work",
  stale: "Stale reports",
  idle: "Idle",
  revoked: "Credential revoked",
};

/** A repository's slots, execution policy and overlap, as its Live card and a roadmap's Live panel show them. */
export function RepoChips({ repo }: { repo: LiveRepoNode }) {
  return (
    <>
      {typeof repo.maxActiveLeases === "number" && (
        <div className="live-chips live-slot-chips">
          <span className={repo.maxActiveLeases === 0 ? "live-warning" : undefined}>
            {repo.maxActiveLeases === 0
              ? "Frozen (0/0)"
              : `Slots ${repo.activeLeases}/${repo.maxActiveLeases}`}
          </span>
          {repo.queuedLeases > 0 && (
            <span className="live-warning">+{repo.queuedLeases} queued</span>
          )}
          {repo.baseReadonly && <span>Base locked</span>}
          {repo.dirtySlots > 0 && (
            <span className="live-warning">{repo.dirtySlots} dirty</span>
          )}
          {repo.rescuedLeases > 0 && (
            <span>{repo.rescuedLeases} rescued</span>
          )}
        </div>
      )}
      {(repo.tier != null ||
        repo.effectiveWipCap != null ||
        repo.frozenWaveName ||
        repo.pendingRepinsCount > 0) && (
        <div className="live-chips">
          {repo.tier != null && <span>Tier {repo.tier}</span>}
          {repo.effectiveWipCap != null && (
            <span className={repo.overWipCap ? "live-warning" : undefined}>
              {repo.overWipCap ? "Over cap: " : "WIP "}
              {repo.agentCount}/{repo.effectiveWipCap}
            </span>
          )}
          {repo.doingStepCount > 0 && <span>{repo.doingStepCount} doing</span>}
          {repo.frozenWaveName && (
            <span className="live-warning">Frozen: {repo.frozenWaveName}</span>
          )}
          {repo.pendingRepinsCount > 0 && (
            <span className="live-warning">{repo.pendingRepinsCount} re-pin pending</span>
          )}
        </div>
      )}
      {repo.overlapCount >= 2 && repo.effectiveWipCap == null && (
        <strong className="live-warning">Overlap: {repo.overlapCount} agents</strong>
      )}
    </>
  );
}
