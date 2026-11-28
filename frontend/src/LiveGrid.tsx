import { useMemo } from "react";
import { Avatar } from "./Avatar";
import { liveConnections, nodeKey as key, type LiveFocus as Focus } from "./liveFilter";
import { buildLiveGrid, type GridRow } from "./liveGridModel";
import { RepoChips, STATES } from "./liveParts";
import type { LivePulse, LiveSnapshot } from "./apiTypes";

const ROW_LABEL: Record<"roadmap" | "untracked", { text: string; title: string }> = {
  roadmap: {
    text: "Roadmap level",
    title: "Agents tied to this roadmap and to none of its steps shown",
  },
  untracked: { text: "No tracked work", title: "Agents tied to no roadmap, step or work item shown" },
};

// One table instead of lines: a row for each step, a column for each repository, and in each cell
// the agents working on that step in that repository.
export function LiveGrid({
  snapshot,
  focus,
  pulse,
  compact,
  onFocus,
}: {
  snapshot: LiveSnapshot;
  focus: Focus | null;
  pulse: LivePulse | null;
  compact: boolean;
  onFocus: (focus: Focus) => void;
}) {
  const model = useMemo(() => buildLiveGrid(snapshot), [snapshot]);
  const related = liveConnections(snapshot, focus, pulse);
  const agents = new Map(snapshot.agents.map((agent) => [agent.id, agent]));
  const selected = (nodeKey: string) => Boolean(focus && key(focus.kind, focus.id) === nodeKey);
  // Lit when the selection touches any of these, faded when it touches none of them.
  const mark = (nodeKeys: string[]) => {
    if (!related.active) return "";
    return nodeKeys.some((nodeKey) => related.nodes.has(nodeKey)) ? " is-highlighted" : " is-dimmed";
  };

  if (model.groups.length === 0) {
    return (
      <section className="live-grid" aria-label="Steps by repository">
        <p className="live-muted live-lanes-empty">No planned work is moving in this window.</p>
      </section>
    );
  }

  const rowHead = (row: GridRow) => {
    if (row.kind === "roadmap" || row.kind === "untracked") {
      const label = ROW_LABEL[row.kind];
      return (
        <span className="grid-row-plain" title={label.title}>
          {label.text}
        </span>
      );
    }
    const node = row.node!;
    return (
      <>
        <button
          type="button"
          className="grid-row-button"
          aria-pressed={selected(key("work", node.id))}
          onClick={() => onFocus({ kind: "work", id: node.id })}
        >
          <span className={`live-status status-${node.status}`} title={node.status}>
            <i />
            {row.kind === "item" ? "item" : "step"}
          </span>
          <strong>{node.title}</strong>
        </button>
        {node.needsYou && <span className="live-warning">Needs you</span>}
        {!compact && node.outcome && <p className="grid-outcome">{node.outcome}</p>}
      </>
    );
  };

  return (
    <section
      className={`live-grid${compact ? " is-compact" : ""}`}
      aria-label="Steps by repository"
    >
      <table>
        <thead>
          <tr>
            <th scope="col" className="grid-corner">
              Step and what it produces
            </th>
            {model.columns.map(({ id, repo }) => (
              <th
                key={id}
                scope="col"
                className={`grid-repo${repo?.overWipCap ? " is-over-cap" : ""}${repo ? mark([key("repo", repo.id)]) : ""}`}
              >
                {repo ? (
                  <>
                    <button
                      type="button"
                      className="grid-head-button"
                      aria-pressed={selected(key("repo", repo.id))}
                      onClick={() => onFocus({ kind: "repo", id: repo.id })}
                    >
                      {repo.name}
                    </button>
                    {repo.unreviewed && <span className="live-neutral">unreviewed</span>}
                    <RepoChips repo={repo} />
                  </>
                ) : (
                  <span title="Work whose agent reports no repository shown here">No repository</span>
                )}
              </th>
            ))}
          </tr>
        </thead>
        {model.groups.map((group) => (
          <tbody key={group.id || "outside"}>
            <tr className="grid-group">
              <th scope="rowgroup">
                {group.roadmap ? (
                  <button
                    type="button"
                    className="grid-head-button"
                    aria-pressed={selected(key("work", group.roadmap.id))}
                    onClick={() => onFocus({ kind: "work", id: group.roadmap!.id })}
                  >
                    {group.title}
                  </button>
                ) : (
                  <span>{group.title ?? "Outside roadmaps"}</span>
                )}
                {group.roadmap?.needsYou && (
                  <span className="live-warning">
                    Needs you: {group.roadmap.openQuestions} questions /{" "}
                    {group.roadmap.waitingProposals} proposals
                  </span>
                )}
              </th>
              {/* The repositories again under each roadmap: the table's own header scrolls away. */}
              {model.columns.map(({ id, repo }) => (
                <td key={id}>{repo ? repo.name : "No repository"}</td>
              ))}
            </tr>
            {group.rows.map((row) => (
              <tr key={row.id}>
                <th
                  scope="row"
                  className={`grid-row-head${mark(row.workIds.map((id) => key("work", id)))}`}
                >
                  {rowHead(row)}
                </th>
                {row.cells.map((cell, index) => {
                  const column = model.columns[index];
                  return (
                    <td
                      key={column.id}
                      className={column.repo?.overWipCap ? "is-over-cap" : undefined}
                    >
                      {cell.agents.map((placed) => {
                        const agent = agents.get(placed.agentId)!;
                        const nodeKey = key("agent", agent.id);
                        const state = STATES[agent.state];
                        return (
                          <button
                            key={agent.id}
                            type="button"
                            className={`grid-agent agent-${agent.state}${placed.active ? "" : " is-stale"}${mark([nodeKey])}`}
                            aria-pressed={selected(nodeKey)}
                            title={[state, placed.branch].filter(Boolean).join(" / ")}
                            onClick={() => onFocus({ kind: "agent", id: agent.id })}
                          >
                            <span className="live-agent-avatar">
                              <Avatar name={agent.avatar} size={compact ? 18 : 22} />
                            </span>
                            <span className="grid-agent-text">
                              <strong>{agent.label}</strong>
                              {!compact && (
                                <small>{[state, placed.branch].filter(Boolean).join(" · ")}</small>
                              )}
                            </span>
                          </button>
                        );
                      })}
                      {cell.agents.length === 0 && cell.planned && (
                        <span className="grid-planned" title="The step names this repository; no agent reports work on it here">
                          Planned
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </section>
  );
}
