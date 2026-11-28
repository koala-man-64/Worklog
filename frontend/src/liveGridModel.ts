import type { LiveRepoEdge, LiveRepoNode, LiveSnapshot, LiveWorkNode } from "./apiTypes";

/** The column for work that names no repository the snapshot shows. */
export const NO_REPOSITORY = "none";
const OUTSIDE = "";
const UNTRACKED = "untracked";

export type GridAgent = {
  agentId: string;
  branch: string;
  /** False when the report that puts the agent here is stale or no longer holds. */
  active: boolean;
};
export type GridCell = {
  agents: GridAgent[];
  /** The step names this repository, whether or not anyone works there yet. */
  planned: boolean;
};
export type GridRow = {
  id: string;
  /**
   * A step, a work item under no step shown, a roadmap's own row for agents tied to no step of
   * it, or the row of agents tied to no work at all.
   */
  kind: "step" | "item" | "roadmap" | "untracked";
  node: LiveWorkNode | null;
  /** The row's own work and the work items counted into it. */
  workIds: string[];
  cells: GridCell[];
};
export type GridColumn = { id: string; repo: LiveRepoNode | null };
export type GridGroup = {
  id: string;
  title: string | null;
  roadmap: LiveWorkNode | null;
  rows: GridRow[];
};
export type LiveGridModel = { columns: GridColumn[]; groups: GridGroup[] };

type DraftRow = {
  id: string;
  kind: GridRow["kind"];
  node: LiveWorkNode | null;
  groupId: string;
  workIds: string[];
  planned: string[];
};

const KIND_ORDER: Record<GridRow["kind"], number> = { roadmap: 0, step: 1, item: 2, untracked: 3 };

/**
 * Lays the live picture out as a table: a row for each step (grouped by roadmap), a column for
 * each repository, and in each cell the agents working on that step in that repository.
 *
 * An agent's place comes from the most exact evidence there is:
 * 1. a participation that names both the work and the repository;
 * 2. otherwise its tie to the work, in the repositories it reports that the step plans (in all
 *    of its repositories when none of them is planned or the step plans none);
 * 3. a tie to a roadmap alone, when it has no place on a step of that roadmap or of one under it;
 * 4. an agent tied to no work shown, in the last row.
 */
export function buildLiveGrid(snapshot: LiveSnapshot): LiveGridModel {
  const workById = new Map(snapshot.work.map((node) => [node.id, node]));
  const repoIds = new Set(snapshot.repositories.map((repo) => repo.id));
  const agentOrder = new Map(snapshot.agents.map((agent, index) => [agent.id, index]));

  const rows = new Map<string, DraftRow>();
  for (const node of snapshot.work) {
    if (node.kind !== "step") continue;
    rows.set(node.id, {
      id: node.id,
      kind: "step",
      node,
      groupId: node.roadmapId ?? OUTSIDE,
      workIds: [node.id],
      planned: node.repositoryIds.filter((id) => repoIds.has(id)),
    });
  }
  for (const node of snapshot.work) {
    if (node.kind !== "item") continue;
    const parent = node.parentId ? rows.get(node.parentId) : undefined;
    if (parent) {
      parent.workIds.push(node.id);
    } else {
      rows.set(node.id, {
        id: node.id,
        kind: "item",
        node,
        groupId: node.roadmapId ?? OUTSIDE,
        workIds: [node.id],
        planned: [],
      });
    }
  }
  const rowFor = (workId: string): DraftRow | null => {
    const node = workById.get(workId);
    if (!node) return null;
    if (node.kind === "item") {
      return (node.parentId ? rows.get(node.parentId) : undefined) ?? rows.get(node.id) ?? null;
    }
    if (node.kind === "step") return rows.get(node.id) ?? null;
    const id = `roadmap:${node.id}`;
    const known = rows.get(id);
    if (known) return known;
    const row: DraftRow = {
      id,
      kind: "roadmap",
      node,
      groupId: node.id,
      workIds: [node.id],
      planned: [],
    };
    rows.set(id, row);
    return row;
  };

  // row, then column, then agent.
  const placed = new Map<string, Map<string, Map<string, GridAgent>>>();
  const rowsOf = new Map<string, Set<string>>();
  const place = (row: DraftRow, columnId: string, agent: GridAgent) => {
    const columns = placed.get(row.id) ?? new Map<string, Map<string, GridAgent>>();
    placed.set(row.id, columns);
    const cell = columns.get(columnId) ?? new Map<string, GridAgent>();
    columns.set(columnId, cell);
    cell.set(agent.agentId, agent);
    rowsOf.set(agent.agentId, (rowsOf.get(agent.agentId) ?? new Set<string>()).add(row.id));
  };

  // 1. Participations that name the work and the repository; the freshest one names the branch.
  const spans = snapshot.lanes
    .filter(
      (span) =>
        !span.endedAt &&
        span.workId !== null &&
        span.repositoryId !== null &&
        repoIds.has(span.repositoryId) &&
        agentOrder.has(span.agentId),
    )
    .sort((a, b) => a.lastSeenAt.localeCompare(b.lastSeenAt));
  for (const span of spans) {
    const row = rowFor(span.workId!);
    if (!row) continue;
    place(row, span.repositoryId!, {
      agentId: span.agentId,
      branch: span.branch,
      active: !span.stale,
    });
  }

  const reposOf = new Map<string, LiveRepoEdge[]>();
  for (const edge of snapshot.repoEdges) {
    if (!repoIds.has(edge.repositoryId)) continue;
    reposOf.set(edge.agentId, [...(reposOf.get(edge.agentId) ?? []), edge]);
  }
  const spread = (row: DraftRow, agentId: string, active: boolean) => {
    const edges = reposOf.get(agentId) ?? [];
    const planned = edges.filter((edge) => row.planned.includes(edge.repositoryId));
    const chosen = planned.length > 0 ? planned : edges;
    if (chosen.length === 0) {
      place(row, NO_REPOSITORY, { agentId, branch: "", active });
      return;
    }
    for (const edge of chosen) place(row, edge.repositoryId, { agentId, branch: edge.branch, active });
  };

  // 2. Ties to a step or a work item that no such participation covers.
  const exact = new Map([...rowsOf].map(([agentId, ids]) => [agentId, new Set(ids)]));
  const spreadRows = new Set<string>();
  for (const edge of snapshot.workEdges) {
    if (edge.workKind === "roadmap" || !agentOrder.has(edge.agentId)) continue;
    const row = rowFor(edge.workId);
    if (!row || exact.get(edge.agentId)?.has(row.id)) continue;
    const once = `${edge.agentId} ${row.id}`;
    if (spreadRows.has(once)) continue;
    spreadRows.add(once);
    spread(row, edge.agentId, edge.active && !edge.stale);
  }

  // 3. Ties to a roadmap alone. A roadmap's row is for an agent with no place on its steps, or
  // on a roadmap under it: those already say where the agent is.
  const parentOf = new Map(snapshot.roadmaps.map((roadmap) => [roadmap.id, roadmap.parentId]));
  const within = (roadmapId: string, ancestorId: string) => {
    let current: string | null | undefined = roadmapId;
    for (let hops = 0; current && hops < 64; hops += 1) {
      if (current === ancestorId) return true;
      current = parentOf.get(current);
    }
    return false;
  };
  const roadmapEdges = snapshot.workEdges.filter(
    (edge) =>
      edge.workKind === "roadmap" && agentOrder.has(edge.agentId) && workById.has(edge.workId),
  );
  const onSteps = new Map([...rowsOf].map(([agentId, ids]) => [agentId, [...ids]]));
  for (const edge of roadmapEdges) {
    const covered =
      (onSteps.get(edge.agentId) ?? []).some((rowId) =>
        within(rows.get(rowId)!.groupId, edge.workId),
      ) ||
      roadmapEdges.some(
        (other) =>
          other.agentId === edge.agentId &&
          other.workId !== edge.workId &&
          within(other.workId, edge.workId),
      );
    if (covered) continue;
    const row = rowFor(edge.workId);
    if (row && !rowsOf.get(edge.agentId)?.has(row.id)) {
      spread(row, edge.agentId, edge.active && !edge.stale);
    }
  }

  // 4. Agents tied to no work the snapshot shows.
  for (const agent of snapshot.agents) {
    if (rowsOf.has(agent.id)) continue;
    const row = rows.get(UNTRACKED) ?? {
      id: UNTRACKED,
      kind: "untracked" as const,
      node: null,
      groupId: OUTSIDE,
      workIds: [],
      planned: [],
    };
    rows.set(UNTRACKED, row);
    spread(row, agent.id, true);
  }

  const usesNoRepository = [...placed.values()].some((columns) => columns.has(NO_REPOSITORY));
  const columns: GridColumn[] = [
    ...snapshot.repositories.map((repo) => ({ id: repo.id, repo })),
    ...(usesNoRepository ? [{ id: NO_REPOSITORY, repo: null }] : []),
  ];

  // Roadmaps in the order the server sends them; work outside every roadmap comes last.
  const groupIds: string[] = [];
  for (const node of snapshot.work) {
    const id = node.roadmapId ?? OUTSIDE;
    if (id !== OUTSIDE && !groupIds.includes(id)) groupIds.push(id);
  }
  if ([...rows.values()].some((row) => row.groupId === OUTSIDE)) groupIds.push(OUTSIDE);

  const groups = groupIds.map((id): GridGroup => {
    const roadmap = workById.get(id);
    const members = [...rows.values()]
      .filter((row) => row.groupId === id)
      .map((row, index) => ({ row, index }))
      .sort((a, b) => KIND_ORDER[a.row.kind] - KIND_ORDER[b.row.kind] || a.index - b.index)
      .map(({ row }) => row);
    return {
      id,
      title:
        id === OUTSIDE
          ? null
          : (roadmap?.title ??
            snapshot.work.find((node) => node.roadmapId === id)?.roadmapTitle ??
            null),
      roadmap: roadmap?.kind === "roadmap" ? roadmap : null,
      rows: members.map((row) => ({
        id: row.id,
        kind: row.kind,
        node: row.node,
        workIds: row.workIds,
        cells: columns.map((column) => ({
          agents: [...(placed.get(row.id)?.get(column.id)?.values() ?? [])].sort(
            (a, b) => agentOrder.get(a.agentId)! - agentOrder.get(b.agentId)!,
          ),
          planned: row.planned.includes(column.id),
        })),
      })),
    };
  });
  return { columns, groups };
}
