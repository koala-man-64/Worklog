/** How Review says a proposal's changes in words, in place of API action and field names. */

const VERBS: Record<string, string> = {
  create: "Add",
  update: "Edit",
  archive: "Archive",
  recover: "Restore",
  restore: "Restore",
  retire: "Retire",
  move: "Move",
  reorder: "Reorder",
  revise: "Revise",
  split: "Split",
  merge: "Merge",
  submit: "Submit",
  accept: "Accept",
  reopen: "Reopen",
  resolve: "Resolve",
  upsert: "Record",
  link: "Link",
  unlink: "Unlink",
  delete: "Delete",
  answer: "Answer",
};

const KINDS: Record<string, string> = {
  item: "work item",
  todo_list: "to-do list",
  todo_item: "to-do",
  github: "GitHub reference",
  entry: "day entry",
  person: "person",
  attachment: "file",
};

const words = (name: string) => name.replace(/_/g, " ");
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** A change's action in words: "step.update" reads "Edit step", "progress.set" "Set progress". */
export function changeVerb(action: string): string {
  if (action === "progress.set") return "Set progress";
  if (action === "roadmap.reorder") return "Reorder roadmaps";
  const [kind = "", verb = ""] = action.split(".");
  const doing = VERBS[verb] ?? capitalize(words(verb));
  return `${doing} ${KINDS[kind] ?? words(kind)}`.trim();
}

const FIELDS: Record<string, string> = {
  repositoryIds: "Repositories",
  roadmapIds: "Roadmaps",
  stepIds: "Steps",
  upstreamIds: "Upstream repositories",
  workClass: "Work class",
};

/** A field's name in words: "title" reads "Title", "workClass" "Work class". */
export function fieldLabel(key: string): string {
  if (FIELDS[key]) return FIELDS[key];
  const spaced = key
    .replace(/Ids?$/, (suffix) => (suffix === "Ids" ? "s" : ""))
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/_/g, " ")
    .toLowerCase();
  return capitalize(spaced || key);
}

/** The fields that point at another record, and how a change reads with that record named. */
const REFERENCES: Record<string, string> = {
  ownerId: "On",
  roadmapId: "Roadmap",
  parentId: "Under",
  itemId: "Work item",
  stepId: "Step",
  personId: "Person",
  targetId: "Linked to",
  todoListId: "To-do list",
  deliverableId: "Deliverable",
};
/** The type field that goes with a reference, shown only in a change's details once it is named. */
const REFERENCE_TYPES: Record<string, string> = { ownerId: "ownerType", targetId: "targetType" };

export type NamedRecord = { type: string; id: string; title: string | null };

/**
 * The records a change's reference fields point at, named from the records the current values
 * relate to it, and the fields that then go to the change's details. A reference the current
 * values don't name (one not found), or one to a name such as `@fix` that this proposal gives a
 * record it creates, stays a field: that record has no page yet, and its row says which change
 * creates it.
 */
export function namedReferences(
  payload: Record<string, unknown>,
  related: readonly NamedRecord[] | undefined,
): { references: { key: string; label: string; record: NamedRecord }[]; detailKeys: Set<string> } {
  const references: { key: string; label: string; record: NamedRecord }[] = [];
  const detailKeys = new Set<string>();
  for (const [key, label] of Object.entries(REFERENCES)) {
    const value = payload[key];
    if (typeof value !== "string" || value.startsWith("@")) continue;
    const record = related?.find((candidate) => candidate.id === value);
    if (!record) continue;
    references.push({ key, label, record });
    detailKeys.add(key);
    if (REFERENCE_TYPES[key]) detailKeys.add(REFERENCE_TYPES[key]);
  }
  return { references, detailKeys };
}
