import type { Answer, Attachment, Operation } from "./apiTypes";

export type ProposalCurrent = Answer<"/api/v1/proposals/{identity}/current">;
export type CurrentOperation = ProposalCurrent["operations"][number];

export type WordDiffPart = {
  kind: "same" | "removed" | "added";
  text: string;
};

export type FieldChange = {
  key: string;
  beforeValue: unknown;
  afterValue: unknown;
  hasBefore: boolean;
  beforeMissing: boolean;
  isNewField: boolean;
};

export type StepReviseFieldDiff = {
  key: "title" | "outcome" | "description" | "workClass" | "repositoryIds";
  beforeValue: unknown;
  afterValue: unknown;
};

export type StepReviseChangeKind =
  | "added"
  | "changed"
  | "moved"
  | "changed_and_moved"
  | "retired"
  | "restored";

export type StepReviseChange = {
  key: string;
  id?: string;
  kind: StepReviseChangeKind;
  title: string;
  beforeTitle?: string;
  parentBeforeLabel?: string;
  parentAfterLabel?: string;
  parentChanged: boolean;
  reordered: boolean;
  fields: StepReviseFieldDiff[];
  addedFields?: Record<string, unknown>;
};

export type RoadmapReviseDiff = {
  changes: StepReviseChange[];
  addedCount: number;
  changedCount: number;
  movedCount: number;
  retiredCount: number;
  restoredCount: number;
  unchangedCount: number;
  currentStepsUnavailable: boolean;
};

export type AnalyzedOperation = {
  index: number;
  number: number;
  operation: Operation;
  preview?: CurrentOperation;
  recordKey: string;
  recordType: string;
  recordTitle: string;
  isNewRecord: boolean;
  isStagedRecord: boolean;
  visibleFields: FieldChange[];
  hiddenFieldCount: number;
  hiddenNames: { key: string; names: string[]; declares: boolean }[];
  reviseDiff?: RoadmapReviseDiff;
  changedFieldNames: string[];
  structuralChangeCount: number;
  isStale: boolean;
  isUnavailable: boolean;
  isInvalid: boolean;
};

export type OperationGroup = {
  key: string;
  recordType: string;
  title: string;
  items: AnalyzedOperation[];
  changedFields: string[];
  structuralCount: number;
  staleCount: number;
  unavailableCount: number;
  invalidCount: number;
};

export type ProposalDiffSummary = {
  totalOperations: number;
  distinctRecords: number;
  distinctFieldChanges: number;
  structuralChanges: number;
  staleTargets: number;
  unavailableTargets: number;
  actionCounts: { action: string; count: number }[];
  incomplete: boolean;
  incompleteReason: string | null;
};

export type AnalyzedProposal = {
  operations: AnalyzedOperation[];
  groups: OperationGroup[];
  summary: ProposalDiffSummary;
  declared: Map<string, number>;
};

// Matches backend operations.NAME and Review.tsx NAME_FIELDS.
export const NAME = /^@[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const NAME_FIELDS = new Set([
  "id",
  "itemId",
  "roadmapId",
  "stepId",
  "waveId",
  "parentId",
  "personId",
  "ownerId",
  "targetId",
  "repositoryIds",
  "roadmapIds",
  "stepIds",
  "deliverableId",
  "todoListId",
  "upstreamIds",
]);

const EXCLUDED_COUNT_FIELDS = new Set(["id", "revision"]);
const STRUCTURAL_VERBS = new Set([
  "create",
  "archive",
  "recover",
  "retire",
  "delete",
  "merge",
  "move",
  "reorder",
  "split",
  "link",
  "unlink",
  "submit",
  "accept",
  "reopen",
  "resolve",
  "confirm",
  "set",
]);

const WORD_TOKENS = /[\p{L}\p{N}_'-]+|\s+|[^\p{L}\p{N}_\s'-]+/gu;
const MAX_LCS_CELLS = 200_000;

export function namesIn(key: string, value: unknown): string[] {
  if (key === "target" && value && typeof value === "object") {
    const id = (value as { id?: unknown }).id;
    return typeof id === "string" && NAME.test(id) ? [id] : [];
  }
  if (!NAME_FIELDS.has(key)) return [];
  return (Array.isArray(value) ? value : [value]).filter(
    (v): v is string => typeof v === "string" && NAME.test(v),
  );
}

export function declaredTargets(operations: Operation[]): Map<string, number> {
  const first = new Map<string, number>();
  operations.forEach(({ action, payload }, index) => {
    if (action.endsWith(".create") && namesIn("id", payload.id).length) {
      const name = payload.id as string;
      if (!first.has(name)) first.set(name, index);
    }
    if (action === "step.split" && Array.isArray(payload.children)) {
      for (const child of payload.children as unknown[]) {
        const id = (child as { id?: unknown } | null)?.id;
        if (typeof id === "string" && !first.has(id)) first.set(id, index);
      }
    }
    if (action !== "roadmap.create" && action !== "roadmap.revise") return;
    if (!Array.isArray(payload.steps)) return;
    for (const step of payload.steps as unknown[]) {
      const id = (step as { id?: unknown } | null)?.id;
      if (typeof id === "string" && !first.has(id)) first.set(id, index);
    }
  });
  return first;
}

export function displayValue(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (typeof a === "object" && typeof b === "object") {
    const objA = a as Record<string, unknown>;
    const objB = b as Record<string, unknown>;
    const keysA = Object.keys(objA);
    const keysB = Object.keys(objB);
    if (keysA.length !== keysB.length) return false;
    for (const key of keysA) {
      if (!Object.prototype.hasOwnProperty.call(objB, key)) return false;
      if (!deepEqual(objA[key], objB[key])) return false;
    }
    return true;
  }
  return false;
}

function coalesceParts(parts: WordDiffPart[]): WordDiffPart[] {
  const compact = (list: WordDiffPart[]) => {
    const merged: WordDiffPart[] = [];
    for (const part of list) {
      if (!part.text) continue;
      const prev = merged[merged.length - 1];
      if (prev && prev.kind === part.kind) {
        prev.text += part.text;
      } else {
        merged.push({ ...part });
      }
    }
    return merged;
  };

  // Absorb whitespace-only "same" tokens sandwiched between changed runs so
  // "slow legacy" -> "fast reliable" renders as one removed/added phrase.
  const first = compact(parts);
  const bridged: WordDiffPart[] = [];
  for (let i = 0; i < first.length; i += 1) {
    const cur = first[i];
    const prev = first[i - 1];
    const next = first[i + 1];
    if (
      cur.kind === "same" &&
      /^[ \t]+$/.test(cur.text) &&
      prev &&
      next &&
      prev.kind !== "same" &&
      next.kind !== "same"
    ) {
      bridged.push({ kind: "removed", text: cur.text });
      bridged.push({ kind: "added", text: cur.text });
    } else {
      bridged.push(cur);
    }
  }
  // Group contiguous removed+added runs so Current sees one <del> and Proposed sees one <ins>.
  const normalized: WordDiffPart[] = [];
  let i = 0;
  while (i < bridged.length) {
    if (bridged[i].kind === "same") {
      normalized.push(bridged[i]);
      i += 1;
      continue;
    }
    let removedText = "";
    let addedText = "";
    while (i < bridged.length && bridged[i].kind !== "same") {
      if (bridged[i].kind === "removed") removedText += bridged[i].text;
      else addedText += bridged[i].text;
      i += 1;
    }
    if (removedText) normalized.push({ kind: "removed", text: removedText });
    if (addedText) normalized.push({ kind: "added", text: addedText });
  }
  return compact(normalized);
}

function lcsDiffTokens(a: string[], b: string[]): WordDiffPart[] {
  const m = a.length;
  const n = b.length;
  const cols = n + 1;
  const dp = new Int32Array((m + 1) * cols);

  for (let i = m - 1; i >= 0; i -= 1) {
    const row = i * cols;
    const nextRow = (i + 1) * cols;
    for (let j = n - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) {
        dp[row + j] = dp[nextRow + j + 1] + 1;
      } else {
        const down = dp[nextRow + j];
        const right = dp[row + j + 1];
        dp[row + j] = down >= right ? down : right;
      }
    }
  }

  const out: WordDiffPart[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push({ kind: "same", text: a[i] });
      i += 1;
      j += 1;
    } else if (dp[(i + 1) * cols + j] >= dp[i * cols + j + 1]) {
      out.push({ kind: "removed", text: a[i] });
      i += 1;
    } else {
      out.push({ kind: "added", text: b[j] });
      j += 1;
    }
  }
  while (i < m) {
    out.push({ kind: "removed", text: a[i] });
    i += 1;
  }
  while (j < n) {
    out.push({ kind: "added", text: b[j] });
    j += 1;
  }
  return out;
}

function diffTokenList(a: string[], b: string[]): WordDiffPart[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) {
    start += 1;
  }
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }

  const parts: WordDiffPart[] = [];
  if (start > 0) {
    parts.push({ kind: "same", text: a.slice(0, start).join("") });
  }
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  if (midA.length === 0) {
    if (midB.length > 0) parts.push({ kind: "added", text: midB.join("") });
  } else if (midB.length === 0) {
    parts.push({ kind: "removed", text: midA.join("") });
  } else if (midA.length * midB.length <= MAX_LCS_CELLS) {
    parts.push(...lcsDiffTokens(midA, midB));
  } else {
    const midBefore = midA.join("");
    const midAfter = midB.join("");
    const linesA = midBefore.split(/(\r?\n)/);
    const linesB = midAfter.split(/(\r?\n)/);
    if (linesA.length * linesB.length <= MAX_LCS_CELLS) {
      parts.push(...lcsDiffTokens(linesA, linesB));
    } else {
      parts.push({ kind: "removed", text: midBefore });
      parts.push({ kind: "added", text: midAfter });
    }
  }
  if (endA < a.length) {
    parts.push({ kind: "same", text: a.slice(endA).join("") });
  }
  return coalesceParts(parts);
}

export function diffWords(before: string, after: string): WordDiffPart[] {
  if (before === after) {
    return before ? [{ kind: "same", text: before }] : [];
  }
  const a = before.match(WORD_TOKENS) ?? [];
  const b = after.match(WORD_TOKENS) ?? [];
  return diffTokenList(a, b);
}

type StepLike = Record<string, unknown>;

function asSteps(value: unknown): StepLike[] | null {
  if (!Array.isArray(value)) return null;
  return value.filter(
    (entry): entry is StepLike =>
      entry !== null && typeof entry === "object" && !Array.isArray(entry),
  );
}

function normParent(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function normPosition(step: StepLike, fallback: number): number {
  return typeof step.position === "number" && Number.isFinite(step.position)
    ? step.position
    : fallback;
}

function keptInOrder(values: number[]): Set<number> {
  // Longest strictly increasing subsequence (mirrors backend plans._kept_in_order).
  const tails: number[] = [];
  const ends: number[] = [];
  const before = new Array<number>(values.length).fill(-1);
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (tails[mid] < value) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) before[index] = ends[lo - 1];
    if (lo === tails.length) {
      tails.push(value);
      ends.push(index);
    } else {
      tails[lo] = value;
      ends[lo] = index;
    }
  }
  const kept = new Set<number>();
  let idx = ends.length > 0 ? ends[ends.length - 1] : -1;
  while (idx >= 0) {
    kept.add(values[idx]);
    idx = before[idx];
  }
  return kept;
}

export function diffRoadmapSteps(
  beforeRaw: unknown,
  afterRaw: unknown,
): RoadmapReviseDiff {
  const afterSteps = asSteps(afterRaw) ?? [];
  const beforeSteps = asSteps(beforeRaw);
  if (beforeSteps === null) {
    return {
      changes: afterSteps.map((step, index) => {
        const id = typeof step.id === "string" ? step.id : undefined;
        const title =
          typeof step.title === "string" && step.title
            ? step.title
            : id ?? `Step ${index + 1}`;
        return {
          key: id ?? `proposed-${index}`,
          id,
          kind: "added",
          title,
          parentChanged: false,
          reordered: false,
          fields: [],
          addedFields: step,
        };
      }),
      addedCount: 0,
      changedCount: 0,
      movedCount: 0,
      retiredCount: 0,
      restoredCount: 0,
      unchangedCount: 0,
      currentStepsUnavailable: true,
    };
  }

  const beforeById = new Map<string, { step: StepLike; index: number }>();
  const activeBeforeById = new Map<string, { step: StepLike; index: number }>();
  beforeSteps.forEach((step, index) => {
    if (typeof step.id === "string" && step.id) {
      beforeById.set(step.id, { step, index });
      if (!step.retired) {
        activeBeforeById.set(step.id, { step, index });
      }
    }
  });

  const afterById = new Map<string, { step: StepLike; index: number }>();
  afterSteps.forEach((step, index) => {
    if (typeof step.id === "string" && step.id) {
      afterById.set(step.id, { step, index });
    }
  });

  const parentLabel = (parentId: string | null): string => {
    if (parentId === null) return "Top level";
    const afterParent = afterById.get(parentId)?.step;
    if (afterParent && typeof afterParent.title === "string" && afterParent.title) {
      return afterParent.title;
    }
    const beforeParent = beforeById.get(parentId)?.step;
    if (beforeParent && typeof beforeParent.title === "string" && beforeParent.title) {
      return beforeParent.title;
    }
    return parentId;
  };

  // Detect moves using the same K4 rule as backend plans._moved.
  const parentChangedIds = new Set<string>();
  const reorderedIds = new Set<string>();
  const staying = new Map<string | null, { id: string; step: StepLike; afterIndex: number }[]>();

  afterSteps.forEach((step, afterIndex) => {
    const id = typeof step.id === "string" ? step.id : "";
    if (!id) return;
    const oldEntry = activeBeforeById.get(id);
    if (!oldEntry) return;
    const oldParent = normParent(oldEntry.step.parentId);
    const newParent = normParent(step.parentId);
    if (oldParent !== newParent) {
      parentChangedIds.add(id);
    } else {
      const bucket = staying.get(newParent) ?? [];
      bucket.push({ id, step, afterIndex });
      staying.set(newParent, bucket);
    }
  });

  for (const siblings of staying.values()) {
    const beforeSorted = [...siblings].sort((a, b) => {
      const oldA = activeBeforeById.get(a.id)!;
      const oldB = activeBeforeById.get(b.id)!;
      const posDiff = normPosition(oldA.step, oldA.index) - normPosition(oldB.step, oldB.index);
      return posDiff !== 0 ? posDiff : a.id.localeCompare(b.id);
    });
    const rank = new Map<string, number>();
    beforeSorted.forEach((entry, n) => rank.set(entry.id, n));

    const afterSorted = [...siblings].sort((a, b) => {
      const posDiff = normPosition(a.step, a.afterIndex) - normPosition(b.step, b.afterIndex);
      return posDiff !== 0 ? posDiff : a.id.localeCompare(b.id);
    });
    const kept = keptInOrder(afterSorted.map((entry) => rank.get(entry.id)!));
    for (const entry of afterSorted) {
      if (!kept.has(rank.get(entry.id)!)) {
        reorderedIds.add(entry.id);
      }
    }
  }

  const changes: StepReviseChange[] = [];
  let addedCount = 0;
  let changedCount = 0;
  let movedCount = 0;
  let retiredCount = 0;
  let restoredCount = 0;
  let unchangedCount = 0;

  const compareFields: StepReviseFieldDiff["key"][] = [
    "title",
    "outcome",
    "description",
    "workClass",
    "repositoryIds",
  ];

  afterSteps.forEach((step, index) => {
    const id = typeof step.id === "string" && step.id ? step.id : undefined;
    const oldEntry = id ? beforeById.get(id) : undefined;
    const title =
      typeof step.title === "string" && step.title
        ? step.title
        : typeof oldEntry?.step.title === "string" && oldEntry.step.title
          ? oldEntry.step.title
          : id ?? `Step ${index + 1}`;

    if (!oldEntry) {
      addedCount += 1;
      changes.push({
        key: `add:${id ?? index}`,
        id,
        kind: "added",
        title,
        parentAfterLabel: parentLabel(normParent(step.parentId)),
        parentChanged: false,
        reordered: false,
        fields: [],
        addedFields: step,
      });
      return;
    }

    const oldStep = oldEntry.step;
    const fieldDiffs: StepReviseFieldDiff[] = [];
    for (const field of compareFields) {
      const proposed = step[field];
      // Mirror plans.keep_outcomes: omitted null/undefined optional fields keep stored values.
      if (proposed === undefined || proposed === null) continue;
      const currentVal = oldStep[field] ?? (field === "repositoryIds" ? [] : "");
      if (!deepEqual(currentVal, proposed)) {
        fieldDiffs.push({
          key: field,
          beforeValue: currentVal,
          afterValue: proposed,
        });
      }
    }

    const oldParent = normParent(oldStep.parentId);
    const newParent = normParent(step.parentId);
    const parentChanged = id ? parentChangedIds.has(id) : false;
    const reordered = id ? reorderedIds.has(id) : false;

    if (oldStep.retired) {
      restoredCount += 1;
      changes.push({
        key: `restore:${id}`,
        id,
        kind: "restored",
        title,
        beforeTitle: typeof oldStep.title === "string" ? oldStep.title : undefined,
        parentBeforeLabel: parentLabel(oldParent),
        parentAfterLabel: parentLabel(newParent),
        parentChanged: oldParent !== newParent,
        reordered: false,
        fields: fieldDiffs,
      });
      return;
    }

    const isMoved = parentChanged || reordered;
    const isChanged = fieldDiffs.length > 0;
    if (!isMoved && !isChanged) {
      unchangedCount += 1;
      return;
    }
    if (isMoved) movedCount += 1;
    if (isChanged) changedCount += 1;

    changes.push({
      key: `edit:${id}`,
      id,
      kind:
        isMoved && isChanged
          ? "changed_and_moved"
          : isMoved
            ? "moved"
            : "changed",
      title,
      beforeTitle: typeof oldStep.title === "string" ? oldStep.title : undefined,
      parentBeforeLabel: parentLabel(oldParent),
      parentAfterLabel: parentLabel(newParent),
      parentChanged,
      reordered,
      fields: fieldDiffs,
    });
  });

  beforeSteps.forEach((step, index) => {
    if (step.retired) return;
    const id = typeof step.id === "string" && step.id ? step.id : undefined;
    if (id && afterById.has(id)) return;
    retiredCount += 1;
    const title =
      typeof step.title === "string" && step.title
        ? step.title
        : id ?? `Step ${index + 1}`;
    changes.push({
      key: `retire:${id ?? index}`,
      id,
      kind: "retired",
      title,
      beforeTitle: title,
      parentBeforeLabel: parentLabel(normParent(step.parentId)),
      parentChanged: false,
      reordered: false,
      fields: [],
    });
  });

  return {
    changes,
    addedCount,
    changedCount,
    movedCount,
    retiredCount,
    restoredCount,
    unchangedCount,
    currentStepsUnavailable: false,
  };
}

function targetKind(action: string): string {
  if (action === "progress.set") return "step";
  if (action === "person.link" || action === "person.unlink") return "personLink";
  return action.split(".", 1)[0];
}

function actionVerb(action: string): string {
  const dot = action.indexOf(".");
  return dot >= 0 ? action.slice(dot + 1) : action;
}

function firstNonEmptyString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return null;
}

function resolveRecordIdentity(
  operation: Operation,
  number: number,
  preview: CurrentOperation | undefined,
  aliases: Map<string, string>,
  files: Attachment[],
  beforeState?: Record<string, unknown>,
): { recordKey: string; recordType: string; recordTitle: string } {
  const { action, payload } = operation;
  const kind = targetKind(action);
  const rawId = typeof payload.id === "string" ? payload.id : "";
  const holder = preview?.registeredRepository;
  const resolvedId = holder?.id ?? (rawId ? (aliases.get(rawId) ?? rawId) : "");

  if (action === "entry.upsert") {
    const itemId = typeof payload.itemId === "string" ? (aliases.get(payload.itemId) ?? payload.itemId) : "";
    const date = typeof payload.date === "string" ? payload.date : "";
    const id = preview?.target?.id ?? `${itemId}/${date}`;
    const itemTitle = preview?.target?.title ?? firstNonEmptyString(beforeState?.title);
    return {
      recordKey: `entry:${id}`,
      recordType: "entry",
      recordTitle: itemTitle ? `${itemTitle} (${date})` : `Daily entry ${date || number}`,
    };
  }

  if (action === "person.link" || action === "person.unlink") {
    const personId = typeof payload.personId === "string" ? (aliases.get(payload.personId) ?? payload.personId) : "";
    const targetType = typeof payload.targetType === "string" ? payload.targetType : "";
    const targetId = typeof payload.targetId === "string" ? (aliases.get(payload.targetId) ?? payload.targetId) : "";
    const personTitle = preview?.related?.find((r) => r.type === "person")?.title ?? personId;
    const linkedTitle = preview?.related?.find((r) => r.type === targetType)?.title ?? targetId;
    return {
      recordKey: `personLink:${personId}:${targetType}:${targetId}`,
      recordType: "personLink",
      recordTitle:
        personTitle && linkedTitle
          ? `${personTitle} ↔ ${linkedTitle}`
          : action,
    };
  }

  if (action === "attachment.create") {
    const attachmentId = typeof payload.attachmentId === "string" ? payload.attachmentId : "";
    const file = files.find((candidate) => candidate.id === attachmentId);
    const owner = preview?.related?.[0];
    const title = file?.name
      ? owner?.title
        ? `${file.name} → ${owner.title}`
        : file.name
      : owner?.title
        ? `Attachment on ${owner.title}`
        : `Attachment (change ${number})`;
    return {
      recordKey: `attachment:op:${number}`,
      recordType: "attachment",
      recordTitle: title,
    };
  }

  if (action === "note.create" && !resolvedId) {
    const owner = preview?.related?.[0];
    const ownerType = typeof payload.ownerType === "string" ? payload.ownerType : "";
    const title =
      firstNonEmptyString(payload.title) ??
      (owner?.title
        ? `Note on ${owner.title}`
        : ownerType === "item"
          ? "Work item scratchpad note"
          : `New note (change ${number})`);
    return {
      recordKey: `note:op:${number}`,
      recordType: "note",
      recordTitle: title,
    };
  }

  const canonicalType = preview?.target?.type ?? kind;
  const canonicalId = preview?.target?.id ?? resolvedId;
  const recordKey = canonicalId
    ? `${canonicalType}:${canonicalId}`
    : `new:${canonicalType}:op:${number}`;

  const recordTitle =
    firstNonEmptyString(
      preview?.target?.title,
      holder?.name,
      beforeState?.title,
      beforeState?.name,
      beforeState?.text,
      beforeState?.question,
      payload.title,
      payload.name,
      payload.text,
      payload.question,
      canonicalId,
    ) ?? action;

  return { recordKey, recordType: canonicalType, recordTitle };
}

function mergeReviseSteps(
  beforeSteps: StepLike[] | null,
  afterSteps: StepLike[],
): StepLike[] {
  const beforeById = new Map<string, StepLike>();
  if (beforeSteps) {
    for (const step of beforeSteps) {
      if (typeof step.id === "string" && step.id) {
        beforeById.set(step.id, step);
      }
    }
  }
  const afterById = new Set<string>();
  const result: StepLike[] = afterSteps.map((step) => {
    const id = typeof step.id === "string" && step.id ? step.id : "";
    if (id) afterById.add(id);
    const old = id ? beforeById.get(id) : undefined;
    return {
      ...(old ?? {}),
      ...step,
      outcome: step.outcome ?? old?.outcome ?? "",
      description: step.description ?? old?.description ?? "",
      workClass: step.workClass ?? old?.workClass ?? "",
      repositoryIds: step.repositoryIds ?? old?.repositoryIds ?? [],
      retired: false,
    };
  });
  // Keep retired steps in the staged roadmap snapshot so later operations see them as retired.
  if (beforeSteps) {
    for (const old of beforeSteps) {
      const id = typeof old.id === "string" && old.id ? old.id : "";
      if (id && !afterById.has(id)) {
        result.push({ ...old, retired: true });
      }
    }
  }
  return result;
}

export function analyzeProposal(
  operations: Operation[],
  previews?: CurrentOperation[],
  options?: {
    previewPending?: boolean;
    previewError?: unknown;
    files?: Attachment[];
    /**
     * The proposal is no longer waiting (approved, rejected, withdrawn or back in draft): there is
     * nothing to compare with, since after approval the current record holds its own values. Each
     * change shows the values it set, without the id and revision that only addressed the record.
     */
    decided?: boolean;
  },
): AnalyzedProposal {
  const decided = options?.decided ?? false;
  const previewPending = options?.previewPending ?? false;
  const previewError = options?.previewError;
  const files = options?.files ?? [];
  const declared = declaredTargets(operations);

  const aliases = new Map<string, string>();
  const staged = new Map<string, Record<string, unknown>>();
  const analyzedOps: AnalyzedOperation[] = [];
  const distinctRecords = new Set<string>();
  const distinctFieldPairs = new Set<string>();
  const actionCountMap = new Map<string, number>();

  let structuralChanges = 0;
  let staleTargets = 0;
  let unavailableTargets = 0;
  let missingRevisePreview = false;

  operations.forEach((operation, index) => {
    const number = index + 1;
    const { action, payload } = operation;
    const preview = previews?.[index];
    actionCountMap.set(action, (actionCountMap.get(action) ?? 0) + 1);

    const rawId = typeof payload.id === "string" ? payload.id : "";
    const holder = preview?.registeredRepository;
    if (action === "repository.create" && holder && NAME.test(rawId)) {
      aliases.set(rawId, holder.id);
    }

    const kind = targetKind(action);
    const resolvedId = holder?.id ?? (rawId ? (aliases.get(rawId) ?? rawId) : "");
    const lookupKey =
      preview?.target
        ? `${preview.target.type}:${preview.target.id}`
        : resolvedId
          ? `${kind}:${resolvedId}`
          : "";
    const priorStaged = lookupKey ? staged.get(lookupKey) : undefined;
    const serverCurrent = preview?.current ?? undefined;
    const combinedBefore: Record<string, unknown> | undefined =
      serverCurrent || priorStaged
        ? { ...(serverCurrent ?? {}), ...(priorStaged ?? {}) }
        : undefined;

    const { recordKey, recordType, recordTitle } = resolveRecordIdentity(
      operation,
      number,
      preview,
      aliases,
      files,
      combinedBefore,
    );
    distinctRecords.add(recordKey);

    const isStagedRecord = preview?.state === "staged";
    const isNewRecord = preview?.state === "new" || isStagedRecord;
    const isStale = preview?.conflict === true;
    const isUnavailable = preview?.state === "unavailable";
    const isInvalid = preview?.state === "invalid";
    if (isStale) staleTargets += 1;
    if (isUnavailable || isInvalid) unavailableTargets += 1;

    const creating = action.endsWith(".create");
    const comparableRevision = preview?.currentRevision ?? combinedBefore?.revision;

    const visibleFields: FieldChange[] = [];
    const hiddenNames: { key: string; names: string[]; declares: boolean }[] = [];
    const changedFieldNames: string[] = [];
    let hiddenFieldCount = 0;
    let reviseDiff: RoadmapReviseDiff | undefined;
    let opStructural = 0;

    const entries = Object.entries(payload);
    const canCompare =
      preview !== undefined &&
      !previewPending &&
      !isUnavailable &&
      !isInvalid;

    if (action === "roadmap.revise" && Array.isArray(payload.steps) && canCompare) {
      reviseDiff = diffRoadmapSteps(combinedBefore?.steps, payload.steps);
      if (reviseDiff.currentStepsUnavailable) {
        missingRevisePreview = true;
      } else {
        for (const change of reviseDiff.changes) {
          const stepKey = change.id ? `step:${change.id}` : `${recordKey}:${change.key}`;
          distinctRecords.add(stepKey);
          if (
            change.kind === "added" ||
            change.kind === "retired" ||
            change.kind === "restored" ||
            change.kind === "moved" ||
            change.kind === "changed_and_moved"
          ) {
            opStructural += 1;
          }
          if (change.kind === "added" && change.addedFields) {
            for (const [fKey, fVal] of Object.entries(change.addedFields)) {
              if (EXCLUDED_COUNT_FIELDS.has(fKey)) continue;
              if (fVal === "" || fVal === null || fVal === undefined) continue;
              if (Array.isArray(fVal) && fVal.length === 0) continue;
              distinctFieldPairs.add(`${stepKey}:${fKey}`);
            }
          }
          for (const fieldDiff of change.fields) {
            distinctFieldPairs.add(`${stepKey}:${fieldDiff.key}`);
          }
        }
        const parts: string[] = [];
        if (reviseDiff.addedCount) parts.push(`${reviseDiff.addedCount} added`);
        if (reviseDiff.changedCount) parts.push(`${reviseDiff.changedCount} changed`);
        if (reviseDiff.movedCount) parts.push(`${reviseDiff.movedCount} moved`);
        if (reviseDiff.retiredCount) parts.push(`${reviseDiff.retiredCount} retired`);
        if (reviseDiff.restoredCount) parts.push(`${reviseDiff.restoredCount} restored`);
        if (parts.length > 0) {
          changedFieldNames.push(`steps (${parts.join(", ")})`);
        }
      }
    }

    for (const [key, value] of entries) {
      if (key === "steps" && reviseDiff && !reviseDiff.currentStepsUnavailable) {
        // Rendered via structured step-by-step RoadmapReviseStepsDiff.
        continue;
      }

      const recordHiddenName = () => {
        const names = namesIn(key, value);
        if (names.length > 0) {
          hiddenNames.push({ key, names, declares: creating && key === "id" });
        }
      };

      // Case 0: a decided proposal shows what it set; id and revision only addressed the record.
      if (decided) {
        if (key === "revision" || (key === "id" && !creating)) {
          hiddenFieldCount += 1;
          if (key === "id") recordHiddenName();
          continue;
        }
        visibleFields.push({
          key,
          beforeValue: undefined,
          afterValue: value,
          hasBefore: false,
          beforeMissing: false,
          isNewField: true,
        });
        if (!EXCLUDED_COUNT_FIELDS.has(key)) {
          changedFieldNames.push(key);
          distinctFieldPairs.add(`${recordKey}:${key}`);
        }
        continue;
      }

      // Case 1: brand-new record (not linked to an existing registered repo).
      if (preview?.state === "new") {
        visibleFields.push({
          key,
          beforeValue: undefined,
          afterValue: value,
          hasBefore: false,
          beforeMissing: false,
          isNewField: true,
        });
        if (!EXCLUDED_COUNT_FIELDS.has(key)) {
          changedFieldNames.push(key);
          distinctFieldPairs.add(`${recordKey}:${key}`);
        }
        continue;
      }

      // Case 2: staged record created earlier in the same proposal.
      if (isStagedRecord) {
        if (key === "id") {
          hiddenFieldCount += 1;
          recordHiddenName();
          continue;
        }
        if (key === "revision" && !isStale) {
          hiddenFieldCount += 1;
          continue;
        }
        if (priorStaged && Object.prototype.hasOwnProperty.call(priorStaged, key)) {
          if (deepEqual(priorStaged[key], value)) {
            hiddenFieldCount += 1;
            recordHiddenName();
            continue;
          }
          visibleFields.push({
            key,
            beforeValue: priorStaged[key],
            afterValue: value,
            hasBefore: true,
            beforeMissing: false,
            isNewField: false,
          });
          if (!EXCLUDED_COUNT_FIELDS.has(key)) {
            changedFieldNames.push(key);
            distinctFieldPairs.add(`${recordKey}:${key}`);
          }
        } else {
          visibleFields.push({
            key,
            beforeValue: undefined,
            afterValue: value,
            hasBefore: false,
            beforeMissing: false,
            isNewField: true,
          });
          if (!EXCLUDED_COUNT_FIELDS.has(key)) {
            changedFieldNames.push(key);
            distinctFieldPairs.add(`${recordKey}:${key}`);
          }
        }
        continue;
      }

      // Case 3: preview unavailable, invalid, pending, or missing -> show payload honestly.
      if (!canCompare) {
        visibleFields.push({
          key,
          beforeValue:
            key === "revision" && comparableRevision != null
              ? comparableRevision
              : combinedBefore && key in combinedBefore
                ? combinedBefore[key]
                : undefined,
          afterValue: value,
          hasBefore: true,
          beforeMissing:
            !(key === "revision" && comparableRevision != null) &&
            !(combinedBefore && key in combinedBefore),
          isNewField: false,
        });
        if (!EXCLUDED_COUNT_FIELDS.has(key)) {
          changedFieldNames.push(key);
          distinctFieldPairs.add(`${recordKey}:${key}`);
        }
        continue;
      }

      // Case 4: existing record with ready preview.
      if (key === "revision") {
        if (!isStale && comparableRevision != null && deepEqual(comparableRevision, value)) {
          hiddenFieldCount += 1;
          continue;
        }
        if (!isStale && comparableRevision == null) {
          hiddenFieldCount += 1;
          continue;
        }
        visibleFields.push({
          key,
          beforeValue: comparableRevision,
          afterValue: value,
          hasBefore: true,
          beforeMissing: comparableRevision == null,
          isNewField: false,
        });
        continue;
      }

      if (action === "progress.set" && key === "cascade" && value !== true) {
        // How far a status set reaches, not a field of the step; left off, it reaches only the step.
        hiddenFieldCount += 1;
        continue;
      }

      if (key === "id") {
        // On ready existing records, id identifies the target rather than changing it.
        hiddenFieldCount += 1;
        recordHiddenName();
        continue;
      }

      if (combinedBefore && Object.prototype.hasOwnProperty.call(combinedBefore, key)) {
        const beforeVal = combinedBefore[key];
        if (deepEqual(beforeVal, value)) {
          hiddenFieldCount += 1;
          recordHiddenName();
          continue;
        }
        visibleFields.push({
          key,
          beforeValue: beforeVal,
          afterValue: value,
          hasBefore: true,
          beforeMissing: false,
          isNewField: false,
        });
        if (!EXCLUDED_COUNT_FIELDS.has(key)) {
          changedFieldNames.push(key);
          distinctFieldPairs.add(`${recordKey}:${key}`);
        }
      } else {
        visibleFields.push({
          key,
          beforeValue: undefined,
          afterValue: value,
          hasBefore: true,
          beforeMissing: true,
          isNewField: false,
        });
        if (!EXCLUDED_COUNT_FIELDS.has(key)) {
          changedFieldNames.push(key);
          distinctFieldPairs.add(`${recordKey}:${key}`);
        }
      }
    }

    // Structural / lifecycle change count for non-roadmap.revise actions.
    if (action !== "roadmap.revise") {
      const verb = actionVerb(action);
      if (STRUCTURAL_VERBS.has(verb)) {
        opStructural += 1;
      }
    }
    structuralChanges += opStructural;

    // Advance staged state in approval order unless this operation is invalid/unavailable/stale.
    if (!isUnavailable && !isInvalid && !isStale) {
      const nextState: Record<string, unknown> = {
        ...(combinedBefore ?? {}),
        ...payload,
      };
      if (action === "roadmap.revise" && Array.isArray(payload.steps)) {
        const mergedSteps = mergeReviseSteps(
          asSteps(combinedBefore?.steps),
          asSteps(payload.steps) ?? [],
        );
        nextState.steps = mergedSteps;
        for (const step of mergedSteps) {
          if (typeof step.id === "string" && step.id) {
            staged.set(`step:${step.id}`, {
              ...(staged.get(`step:${step.id}`) ?? {}),
              ...step,
            });
          }
        }
      } else if (action === "roadmap.create" && Array.isArray(payload.steps)) {
        for (const step of asSteps(payload.steps) ?? []) {
          if (typeof step.id === "string" && step.id) {
            staged.set(`step:${step.id}`, { ...step, revision: 1 });
          }
        }
      } else if (action === "step.split" && Array.isArray(payload.children)) {
        for (const child of asSteps(payload.children) ?? []) {
          if (typeof child.id === "string" && child.id) {
            staged.set(`step:${child.id}`, { ...child, revision: 1 });
          }
        }
      }
      if (lookupKey || recordKey) {
        staged.set(lookupKey || recordKey, nextState);
      }
    }

    analyzedOps.push({
      index,
      number,
      operation,
      preview,
      recordKey,
      recordType,
      recordTitle,
      isNewRecord,
      isStagedRecord,
      visibleFields,
      hiddenFieldCount,
      hiddenNames,
      reviseDiff,
      changedFieldNames,
      structuralChangeCount: opStructural,
      isStale,
      isUnavailable,
      isInvalid,
    });
  });

  // Group operations by canonical record key in order of first appearance.
  const groupMap = new Map<string, OperationGroup>();
  const groups: OperationGroup[] = [];
  for (const item of analyzedOps) {
    let group = groupMap.get(item.recordKey);
    if (!group) {
      group = {
        key: item.recordKey,
        recordType: item.recordType,
        title: item.recordTitle,
        items: [],
        changedFields: [],
        structuralCount: 0,
        staleCount: 0,
        unavailableCount: 0,
        invalidCount: 0,
      };
      groupMap.set(item.recordKey, group);
      groups.push(group);
    }
    group.items.push(item);
    for (const field of item.changedFieldNames) {
      if (!group.changedFields.includes(field)) {
        group.changedFields.push(field);
      }
    }
    group.structuralCount += item.structuralChangeCount;
    if (item.isStale) group.staleCount += 1;
    if (item.isUnavailable) group.unavailableCount += 1;
    if (item.isInvalid) group.invalidCount += 1;
  }

  let incomplete = false;
  let incompleteReason: string | null = null;
  if (decided) {
    // A decided proposal is counted from what it set, which needs no current values.
  } else if (previewPending) {
    incomplete = true;
    incompleteReason = "Counts incomplete while current values load.";
  } else if (previewError) {
    incomplete = true;
    incompleteReason = "Counts incomplete because current values failed to load.";
  } else if (previews === undefined && operations.length > 0) {
    incomplete = true;
    incompleteReason = "Counts incomplete because preview data is unavailable.";
  } else if (unavailableTargets > 0) {
    incomplete = true;
    incompleteReason = `Counts incomplete — preview unavailable for ${unavailableTargets} ${unavailableTargets === 1 ? "change" : "changes"}.`;
  } else if (missingRevisePreview) {
    incomplete = true;
    incompleteReason = "Counts incomplete — current roadmap steps unavailable for comparison.";
  }

  const summary: ProposalDiffSummary = {
    totalOperations: operations.length,
    distinctRecords: distinctRecords.size,
    distinctFieldChanges: distinctFieldPairs.size,
    structuralChanges,
    staleTargets,
    unavailableTargets,
    actionCounts: Array.from(actionCountMap.entries()).map(([action, count]) => ({
      action,
      count,
    })),
    incomplete,
    incompleteReason,
  };

  return {
    operations: analyzedOps,
    groups,
    summary,
    declared,
  };
}
