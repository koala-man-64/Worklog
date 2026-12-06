import type { CurrentOperation } from "./reviewDiff";

/** A record a proposal changes, as the decision bar names it. */
export type ScopeRecord = {
  type: string;
  id: string;
  title: string | null;
  /** The roadmap a step sits in, so a link to the step can open it there. */
  roadmapId?: string;
};

/**
 * What a proposal changes, named in one link for the decision bar: the one record it changes;
 * else the one roadmap all its changes land in; else its first record and how many others.
 * A record the proposal creates has no page yet, so it counts as the roadmap it lands in.
 * Null when the current values name nothing (still loading, or none of its kinds name a record).
 */
export function proposalScope(
  previews: readonly CurrentOperation[] | undefined,
): { record: ScopeRecord; others: number } | null {
  const records = new Map<string, ScopeRecord>();
  const roadmaps = new Map<string, string | null>();
  let outsideRoadmaps = false;
  for (const preview of previews ?? []) {
    const roadmap =
      preview.related?.find((record) => record.type === "roadmap") ??
      (preview.approvalTarget?.type === "roadmap" ? preview.approvalTarget : undefined);
    const created = preview.state === "new" || preview.state === "staged";
    const target = created ? roadmap : (preview.target ?? roadmap);
    if (!target) {
      outsideRoadmaps = true;
      continue;
    }
    const roadmapId = target.type === "roadmap" ? target.id : roadmap?.id;
    if (roadmapId) roadmaps.set(roadmapId, target.type === "roadmap" ? target.title : (roadmap?.title ?? null));
    else outsideRoadmaps = true;
    const key = `${target.type}:${target.id}`;
    if (!records.has(key))
      records.set(key, { type: target.type, id: target.id, title: target.title, roadmapId });
  }
  const [first] = records.values();
  if (!first) return null;
  if (records.size === 1) return { record: first, others: 0 };
  if (!outsideRoadmaps && roadmaps.size === 1) {
    const [[id, title]] = roadmaps;
    return { record: { type: "roadmap", id, title, roadmapId: id }, others: 0 };
  }
  return { record: first, others: records.size - 1 };
}
