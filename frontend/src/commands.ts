import { request } from "./api";
import type { Answer, Schema } from "./apiTypes";
import type {
  DeliverableCreateBody,
  DeliverableUpdateBody,
} from "./deliverableTypes";
/** A command archives a record, or recovers it. */
const verb = (archived: boolean) => (archived ? "archive" : "recover");
/** The records whose routes archive and recover them as /{kind}/{id}/archive and /recover. */
export type ArchiveKind =
  | "notes"
  | "references"
  | "attachments"
  | "links"
  | "chats"
  | "github"
  | "questions"
  | "decisions";
/** What a proposal's author or the person can do to it next. */
export type ProposalVerb =
  "submit" | "withdraw" | "reopen" | "approve" | "reject";
/**
 * Every write a page makes, each with the body the backend's schema takes and the answer it
 * gives. A page calls these, inside useCommand or useWrites, rather than a path of its own.
 */
export const commands = {
  createItem: (body: Schema["ItemCreate"]) =>
    request<Answer<"/api/v1/work-items", "post">>("/work-items", "POST", body),
  createDependency: (body: Schema["DependencyCreate"]) =>
    request<Answer<"/api/v1/dependencies", "post">>("/dependencies", "POST", body),
  confirmDependency: (id: string, body: Schema["DependencyConfirm"]) =>
    request<Answer<"/api/v1/dependencies/{identity}/confirm", "post">>(
      `/dependencies/${encodeURIComponent(id)}/confirm`,
      "POST",
      body,
    ),
  archiveDependency: (id: string, body: Schema["Expected"]) =>
    request<Answer<"/api/v1/dependencies/{identity}/archive", "post">>(
      `/dependencies/${encodeURIComponent(id)}/archive`,
      "POST",
      body,
    ),
  updateItem: (id: string, body: Schema["ItemUpdate"]) =>
    request<Answer<"/api/v1/work-items/{identity}", "patch">>(
      "/work-items/" + id,
      "PATCH",
      body,
    ),
  rankItem: (id: string, body: Schema["Rank"]) =>
    request<Answer<"/api/v1/work-items/{identity}/rank", "post">>(
      `/work-items/${id}/rank`,
      "POST",
      body,
    ),
  upsertEntry: (date: string, id: string, body: Schema["EntryUpdate"]) =>
    request<Answer<"/api/v1/days/{date}/entries/{item_id}", "put">>(
      `/days/${date}/entries/${id}`,
      "PUT",
      body,
    ),
  createNote: (
    body: Pick<Schema["NoteCreate"], "ownerType" | "ownerId"> &
      Partial<Schema["NoteCreate"]>,
  ) => request<Answer<"/api/v1/notes", "post">>("/notes", "POST", body),
  updateNote: (id: string, body: Schema["NoteUpdate"]) =>
    request<Answer<"/api/v1/notes/{identity}", "patch">>(
      "/notes/" + id,
      "PATCH",
      body,
    ),
  createRoadmap: (body: Schema["RoadmapCreate"]) =>
    request<Answer<"/api/v1/roadmaps", "post">>("/roadmaps", "POST", body),
  reviseRoadmap: (id: string, body: Schema["RoadmapRevision"]) =>
    request<Answer<"/api/v1/roadmaps/{identity}/revisions", "post">>(
      `/roadmaps/${id}/revisions`,
      "POST",
      body,
    ),
  /** Fields left out start empty. */
  createPerson: (
    body: Pick<Schema["PersonCreate"], "name"> &
      Partial<Schema["PersonCreate"]>,
  ) => request<Answer<"/api/v1/people", "post">>("/people", "POST", body),
  updatePerson: (id: string, body: Schema["PersonUpdate"]) =>
    request<Answer<"/api/v1/people/{identity}", "patch">>(
      "/people/" + id,
      "PATCH",
      body,
    ),
  linkPerson: (body: Schema["PersonLinkCreate"]) =>
    request<Answer<"/api/v1/person-links", "post">>(
      "/person-links",
      "POST",
      body,
    ),
  unlinkPerson: (body: Schema["PersonLinkRemove"]) =>
    request<Answer<"/api/v1/person-links/unlink", "post">>(
      "/person-links/unlink",
      "POST",
      body,
    ),
  createLink: (body: Schema["LinkCreate"]) =>
    request<Answer<"/api/v1/links", "post">>("/links", "POST", body),
  createChat: (body: Schema["ChatCreate"]) =>
    request<Answer<"/api/v1/chats", "post">>("/chats", "POST", body),
  updateChat: (id: string, body: Schema["ChatUpdate"]) =>
    request<Answer<"/api/v1/chats/{identity}", "patch">>(
      "/chats/" + id,
      "PATCH",
      body,
    ),
  createGithubRef: (body: Schema["GithubRefCreate"]) =>
    request<Answer<"/api/v1/github", "post">>("/github", "POST", body),
  updateGithubRef: (id: string, body: Schema["GithubRefUpdate"]) =>
    request<Answer<"/api/v1/github/{identity}", "patch">>(
      "/github/" + id,
      "PATCH",
      body,
    ),
  createTicket: (body: Schema["TicketCreate"]) =>
    request<Answer<"/api/v1/tickets", "post">>("/tickets", "POST", body),
  updateTicket: (id: string, body: Schema["TicketUpdate"]) =>
    request<Answer<"/api/v1/tickets/{ref}", "patch">>(
      "/tickets/" + id,
      "PATCH",
      body,
    ),
  commentOnTicket: (id: string, body: Schema["TicketCommentCreate"]) =>
    request<Answer<"/api/v1/tickets/{ref}/comments", "post">>(
      `/tickets/${id}/comments`,
      "POST",
      body,
    ),
  setTicketArchived: (
    id: string,
    archived: boolean,
    body: Schema["Expected"],
  ) =>
    request<Answer<"/api/v1/tickets/{ref}/{verb}", "post">>(
      `/tickets/${id}/${verb(archived)}`,
      "POST",
      body,
    ),
  createResource: (body: Schema["ResourceCreate"]) =>
    request<Answer<"/api/v1/resources", "post">>("/resources", "POST", body),
  updateResource: (id: string, body: Schema["ResourceUpdate"]) =>
    request<Answer<"/api/v1/resources/{identity}", "patch">>(
      "/resources/" + id,
      "PATCH",
      body,
    ),
  setResourceArchived: (
    id: string,
    archived: boolean,
    body: Schema["Expected"],
  ) =>
    request<Answer<"/api/v1/resources/{identity}/{verb}", "post">>(
      `/resources/${id}/${verb(archived)}`,
      "POST",
      body,
    ),

  // Work items and days.
  setItemArchived: (id: string, archived: boolean, body: Schema["Expected"]) =>
    request<Answer<"/api/v1/work-items/{identity}/{verb}", "post">>(
      `/work-items/${id}/${verb(archived)}`,
      "POST",
      body,
    ),
  removeEntry: (date: string, itemId: string, body: Schema["Expected"]) =>
    request<Answer<"/api/v1/days/{date}/entries/{item_id}/remove", "post">>(
      `/days/${date}/entries/${itemId}/remove`,
      "POST",
      body,
    ),
  reorderDay: (date: string, body: Schema["Reorder"]) =>
    request<Answer<"/api/v1/days/{date}/reorder", "post">>(
      `/days/${date}/reorder`,
      "POST",
      body,
    ),
  rescheduleEntry: (date: string, body: Schema["Reschedule"]) =>
    request<Answer<"/api/v1/days/{date}/reschedule", "post">>(
      `/days/${date}/reschedule`,
      "POST",
      body,
    ),

  // Supporting records.
  setArchived: <K extends ArchiveKind>(
    kind: K,
    id: string,
    archived: boolean,
    body: Schema["Expected"],
  ) =>
    request<Answer<`/api/v1/${K}/{identity}/archive`, "post">>(
      `/${kind}/${id}/${verb(archived)}`,
      "POST",
      body,
    ),
  createReference: (body: Schema["ReferenceCreate"]) =>
    request<Answer<"/api/v1/references", "post">>("/references", "POST", body),
  /** Keeps a copy of the file, named as it is, on the record. */
  uploadAttachment: (ownerType: string, ownerId: string, file: File) =>
    request<Answer<"/api/v1/attachments", "post">>(
      `/attachments?ownerType=${ownerType}&ownerId=${ownerId}&name=${encodeURIComponent(file.name)}`,
      "POST",
      file,
    ),
  createQuestion: (body: Schema["QuestionCreate"]) =>
    request<Answer<"/api/v1/questions", "post">>("/questions", "POST", body),
  updateQuestion: (id: string, body: Schema["QuestionUpdate"]) =>
    request<Answer<"/api/v1/questions/{identity}", "patch">>(
      "/questions/" + id,
      "PATCH",
      body,
    ),
  createDecision: (body: Schema["DecisionCreate"]) =>
    request<Answer<"/api/v1/decisions", "post">>("/decisions", "POST", body),
  updateDecision: (id: string, body: Schema["DecisionUpdate"]) =>
    request<Answer<"/api/v1/decisions/{identity}", "patch">>(
      "/decisions/" + id,
      "PATCH",
      body,
    ),

  // Roadmaps and steps.
  createTodoList: (roadmapId: string, body: Schema["TodoListCreate"]) =>
    request<Answer<"/api/v1/roadmaps/{identity}/todo-lists", "post">>(
      `/roadmaps/${encodeURIComponent(roadmapId)}/todo-lists`,
      "POST",
      body,
    ),
  updateTodoList: (id: string, body: Schema["TodoListUpdate"]) =>
    request<Answer<"/api/v1/todo-lists/{identity}", "patch">>(
      `/todo-lists/${encodeURIComponent(id)}`,
      "PATCH",
      body,
    ),
  setTodoListArchived: (id: string, archived: boolean, body: Schema["Expected"]) =>
    request<Answer<"/api/v1/todo-lists/{identity}/archive", "post">>(
      `/todo-lists/${encodeURIComponent(id)}/${verb(archived)}`,
      "POST",
      body,
    ),
  createTodoItem: (listId: string, body: Schema["TodoItemCreate"]) =>
    request<Answer<"/api/v1/todo-lists/{identity}/items", "post">>(
      `/todo-lists/${encodeURIComponent(listId)}/items`,
      "POST",
      body,
    ),
  updateTodoItem: (id: string, body: Schema["TodoItemUpdate"]) =>
    request<Answer<"/api/v1/todo-items/{identity}", "patch">>(
      `/todo-items/${encodeURIComponent(id)}`,
      "PATCH",
      body,
    ),
  setTodoItemArchived: (id: string, archived: boolean, body: Schema["Expected"]) =>
    request<Answer<"/api/v1/todo-items/{identity}/archive", "post">>(
      `/todo-items/${encodeURIComponent(id)}/${verb(archived)}`,
      "POST",
      body,
    ),
  createDeliverable: (roadmapId: string, body: DeliverableCreateBody) =>
    request<Answer<"/api/v1/roadmaps/{identity}/deliverables", "post">>(
      `/roadmaps/${encodeURIComponent(roadmapId)}/deliverables`,
      "POST",
      body,
    ),
  updateDeliverable: (id: string, body: DeliverableUpdateBody) =>
    request<Answer<"/api/v1/deliverables/{identity}", "patch">>(
      `/deliverables/${encodeURIComponent(id)}`,
      "PATCH",
      body,
    ),
  submitDeliverable: (id: string, body: Schema["Expected"]) =>
    request<Answer<"/api/v1/deliverables/{identity}/submit", "post">>(
      `/deliverables/${encodeURIComponent(id)}/submit`,
      "POST",
      body,
    ),
  acceptDeliverable: (id: string, body: Schema["DeliverableAccept"]) =>
    request<Answer<"/api/v1/deliverables/{identity}/accept", "post">>(
      `/deliverables/${encodeURIComponent(id)}/accept`,
      "POST",
      body,
    ),
  reopenDeliverable: (id: string, body: Schema["DeliverableReopen"]) =>
    request<Answer<"/api/v1/deliverables/{identity}/reopen", "post">>(
      `/deliverables/${encodeURIComponent(id)}/reopen`,
      "POST",
      body,
    ),
  setDeliverableArchived: (
    id: string,
    archived: boolean,
    body: Schema["Expected"],
  ) => {
    const deliverableId = encodeURIComponent(id);
    return archived
      ? request<Answer<"/api/v1/deliverables/{identity}/archive", "post">>(
          `/deliverables/${deliverableId}/archive`,
          "POST",
          body,
        )
      : request<Answer<"/api/v1/deliverables/{identity}/recover", "post">>(
          `/deliverables/${deliverableId}/recover`,
          "POST",
          body,
        );
  },
  setRoadmapArchived: (
    id: string,
    archived: boolean,
    body: Schema["Expected"],
  ) =>
    request<Answer<"/api/v1/roadmaps/{identity}/{verb}", "post">>(
      `/roadmaps/${id}/${verb(archived)}`,
      "POST",
      body,
    ),
  moveRoadmap: (id: string, body: Schema["RoadmapMove"]) =>
    request<Answer<"/api/v1/roadmaps/{identity}/move", "post">>(
      `/roadmaps/${id}/move`,
      "POST",
      body,
    ),
  /** Makes a saved version the roadmap's text again, as a new revision. */
  restoreRoadmap: (id: string, body: Schema["Restore"]) =>
    request<Answer<"/api/v1/roadmaps/{identity}/restore", "post">>(
      `/roadmaps/${id}/restore`,
      "POST",
      body,
    ),
  updateStep: (id: string, body: Schema["StepUpdate"]) =>
    request<Answer<"/api/v1/steps/{identity}", "patch">>(
      "/steps/" + id,
      "PATCH",
      body,
    ),
  createStep: (roadmapId: string, body: Schema["StepCreate"]) =>
    request<Answer<"/api/v1/roadmaps/{identity}/steps", "post">>(
      `/roadmaps/${roadmapId}/steps`,
      "POST",
      body,
    ),
  splitStep: (id: string, body: Schema["StepSplit"]) =>
    request<Answer<"/api/v1/steps/{identity}/split", "post">>(
      `/steps/${id}/split`,
      "POST",
      body,
    ),
  setStepProgress: (id: string, body: Schema["Progress"]) =>
    request<Answer<"/api/v1/steps/{identity}/progress", "patch">>(
      `/steps/${id}/progress`,
      "PATCH",
      body,
    ),
  reportBlocker: (stepId: string, body: Schema["BlockerCreate"]) =>
    request<Answer<"/api/v1/steps/{identity}/blockers", "post">>(
      `/steps/${encodeURIComponent(stepId)}/blockers`,
      "POST",
      body,
    ),
  updateBlocker: (id: string, body: Schema["BlockerUpdate"]) =>
    request<Answer<"/api/v1/blockers/{identity}", "patch">>(
      `/blockers/${encodeURIComponent(id)}`,
      "PATCH",
      body,
    ),
  transitionBlocker: (
    id: string,
    transition: "resolve" | "reopen",
    body: Schema["BlockerTransition"],
  ) =>
    request<Schema["StepBlocker"]>(
      `/blockers/${encodeURIComponent(id)}/${transition}`,
      "POST",
      body,
    ),
  createStepGate: (stepId: string, body: Schema["GateCreate"]) =>
    request<Answer<"/api/v1/steps/{identity}/gates", "post">>(
      `/steps/${encodeURIComponent(stepId)}/gates`,
      "POST",
      body,
    ),
  updateGate: (id: string, body: Schema["GateUpdate"]) =>
    request<Answer<"/api/v1/gates/{identity}", "patch">>(
      `/gates/${encodeURIComponent(id)}`,
      "PATCH",
      body,
    ),
  passGate: (id: string, body: Schema["GatePass"]) =>
    request<Answer<"/api/v1/gates/{identity}/pass", "post">>(
      `/gates/${encodeURIComponent(id)}/pass`,
      "POST",
      body,
    ),
  waiveGate: (id: string, body: Schema["GateWaive"]) =>
    request<Answer<"/api/v1/gates/{identity}/waive", "post">>(
      `/gates/${encodeURIComponent(id)}/waive`,
      "POST",
      body,
    ),
  reopenGate: (id: string, body: Schema["GateReopen"]) =>
    request<Answer<"/api/v1/gates/{identity}/reopen", "post">>(
      `/gates/${encodeURIComponent(id)}/reopen`,
      "POST",
      body,
    ),
  setGateArchived: (id: string, archived: boolean, body: Schema["Expected"]) => {
    const gateId = encodeURIComponent(id);
    return archived
      ? request<Answer<"/api/v1/gates/{identity}/archive", "post">>(
          `/gates/${gateId}/archive`,
          "POST",
          body,
        )
      : request<Answer<"/api/v1/gates/{identity}/recover", "post">>(
          `/gates/${gateId}/recover`,
          "POST",
          body,
        );
  },
  // Synchronized release waves.
  createWave: (roadmapId: string, body: Schema["WaveCreate"]) =>
    request<Answer<"/api/v1/roadmaps/{identity}/waves", "post">>(
      `/roadmaps/${roadmapId}/waves`,
      "POST",
      body,
    ),
  updateWave: (id: string, body: Schema["WaveUpdate"]) =>
    request<Answer<"/api/v1/waves/{identity}", "patch">>(
      `/waves/${id}`,
      "PATCH",
      body,
    ),
  setWaveSteps: (id: string, body: Schema["WaveStepsUpdate"]) =>
    request<Answer<"/api/v1/waves/{identity}/steps", "post">>(
      `/waves/${id}/steps`,
      "POST",
      body,
    ),
  setWaveStatus: (id: string, body: Schema["WaveStatusChange"]) =>
    request<Answer<"/api/v1/waves/{identity}/status", "post">>(
      `/waves/${id}/status`,
      "POST",
      body,
    ),
  setWaveFreeze: (id: string, body: Schema["WaveFreezeUpdate"]) =>
    request<Answer<"/api/v1/waves/{identity}/freeze", "post">>(
      `/waves/${id}/freeze`,
      "POST",
      body,
    ),
  reportWaveRepin: (id: string, body: Schema["WaveRepinReport"]) =>
    request<Answer<"/api/v1/waves/{identity}/repins/report", "post">>(
      `/waves/${id}/repins/report`,
      "POST",
      body,
    ),
  verifyWaveRepin: (id: string, body: Schema["WaveRepinVerify"]) =>
    request<Answer<"/api/v1/waves/{identity}/repins/verify", "post">>(
      `/waves/${id}/repins/verify`,
      "POST",
      body,
    ),
  setWaveArchived: (id: string, archived: boolean, body: Schema["Expected"]) =>
    request<Answer<"/api/v1/waves/{identity}/{verb}", "post">>(
      `/waves/${id}/${verb(archived)}`,
      "POST",
      body,
    ),
  // People.
  setPersonArchived: (
    id: string,
    archived: boolean,
    body: Schema["Expected"],
  ) =>
    request<Answer<"/api/v1/people/{identity}/{verb}", "post">>(
      `/people/${id}/${verb(archived)}`,
      "POST",
      body,
    ),

  // Repositories.
  registerRepository: (body: Schema["RepositoryCreate"]) =>
    request<Answer<"/api/v1/repositories", "post">>(
      "/repositories",
      "POST",
      body,
    ),
  updateRepository: (id: string, body: Schema["RepositoryUpdate"]) =>
    request<Answer<"/api/v1/repositories/{identity}", "patch">>(
      "/repositories/" + id,
      "PATCH",
      body,
    ),
  /** Marks a repository an agent registered as one the person knows. */
  confirmRepository: (id: string, body: Schema["Expected"]) =>
    request<Answer<"/api/v1/repositories/{identity}/confirm", "post">>(
      `/repositories/${id}/confirm`,
      "POST",
      body,
    ),
  mergeRepository: (id: string, body: Schema["RepositoryMerge"]) =>
    request<Answer<"/api/v1/repositories/{identity}/merge", "post">>(
      `/repositories/${id}/merge`,
      "POST",
      body,
    ),
  setRepositoryArchived: (
    id: string,
    archived: boolean,
    body: Schema["Expected"],
  ) =>
    request<Answer<"/api/v1/repositories/{identity}/{verb}", "post">>(
      `/repositories/${id}/${verb(archived)}`,
      "POST",
      body,
    ),
  updateSlotPolicy: (id: string, body: Schema["SlotPolicyUpdate"]) =>
    request<Answer<"/api/v1/repositories/{identity}/slot-policy", "patch">>(
      `/repositories/${id}/slot-policy`,
      "PATCH",
      body,
    ),
  setRepositoryBaseLock: (id: string, body: Schema["BaseLockRequest"]) =>
    request<Answer<"/api/v1/repositories/{identity}/base-lock", "post">>(
      `/repositories/${id}/base-lock`,
      "POST",
      body,
    ),
  reorderRepositoryQueue: (
    id: string,
    body: Schema["RepositoryQueueReorder"],
  ) =>
    request<Answer<"/api/v1/repositories/{identity}/queue/reorder", "post">>(
      `/repositories/${id}/queue/reorder`,
      "POST",
      body,
    ),
  releaseLease: (
    id: string,
    body: Pick<Schema["LeaseRelease"], "revision"> &
      Partial<Schema["LeaseRelease"]>,
  ) =>
    request<Answer<"/api/v1/leases/{identity}/release", "post">>(
      `/leases/${id}/release`,
      "POST",
      body,
    ),
  rescueLease: (
    id: string,
    body: Pick<Schema["LeaseRescue"], "revision"> &
      Partial<Schema["LeaseRescue"]>,
  ) =>
    request<Answer<"/api/v1/leases/{identity}/rescue", "post">>(
      `/leases/${id}/rescue`,
      "POST",
      body,
    ),
  cancelDispatch: (id: string, body: Partial<Schema["DispatchCancel"]> = {}) =>
    request<Answer<"/api/v1/dispatch-queue/{identity}/cancel", "post">>(
      `/dispatch-queue/${id}/cancel`,
      "POST",
      body,
    ),
  openDispatch: (id: string, body: Partial<Schema["SessionOpen"]> = {}) =>
    request<Answer<"/api/v1/dispatch-queue/{identity}/open", "post">>(
      `/dispatch-queue/${id}/open`,
      "POST",
      body,
    ),
  startStepSession: (
    stepId: string,
    body: Pick<Schema["SessionStart"], "provider" | "prompt"> &
      Partial<Schema["SessionStart"]>,
  ) =>
    request<Answer<"/api/v1/steps/{identity}/sessions", "post">>(
      `/steps/${encodeURIComponent(stepId)}/sessions`,
      "POST",
      body,
    ),
  pairStepSession: (
    stepId: string,
    body: Pick<Schema["StepSessionPair"], "provider" | "sessionId"> &
      Partial<Schema["StepSessionPair"]>,
  ) =>
    request<Answer<"/api/v1/steps/{identity}/sessions/pair", "post">>(
      `/steps/${encodeURIComponent(stepId)}/sessions/pair`,
      "POST",
      body,
    ),
  openSessionLaunch: (id: string, body: Partial<Schema["SessionOpen"]> = {}) =>
    request<Answer<"/api/v1/session-launches/{identity}/open", "post">>(
      `/session-launches/${encodeURIComponent(id)}/open`,
      "POST",
      body,
    ),
  stopSessionLaunch: (id: string, body: Partial<Schema["SessionStop"]> = {}) =>
    request<Answer<"/api/v1/session-launches/{identity}/stop", "post">>(
      `/session-launches/${encodeURIComponent(id)}/stop`,
      "POST",
      body,
    ),
  updateAntigravityBridge: (body: Partial<Schema["AntigravityBridgeUpdate"]>) =>
    request<Answer<"/api/v1/integrations/antigravity/bridge", "post">>(
      "/integrations/antigravity/bridge",
      "POST",
      body,
    ),

  // Agents, their runs and ties, and chats.
  endAgentRun: (id: string, body: Schema["Expected"]) =>
    request<Answer<"/api/v1/agent-runs/{identity}/end", "post">>(
      `/agent-runs/${id}/end`,
      "POST",
      body,
    ),

  // Discussions.
  startDiscussion: (body: Schema["DiscussionCreate"]) =>
    request<Answer<"/api/v1/discussions", "post">>(
      "/discussions",
      "POST",
      body,
    ),
  postMessage: (id: string, body: Schema["MessageCreate"]) =>
    request<Answer<"/api/v1/discussions/{identity}/messages", "post">>(
      `/discussions/${id}/messages`,
      "POST",
      body,
    ),
  /** Archives a thread, or recovers it, as the body's `archived` says. */
  setDiscussionArchived: (id: string, body: Schema["Archive"]) =>
    request<Answer<"/api/v1/discussions/{identity}/archive", "post">>(
      `/discussions/${id}/archive`,
      "POST",
      body,
    ),
  acknowledgeMessage: (id: string, body: Schema["Acknowledge"]) =>
    request<
      Answer<"/api/v1/discussions/messages/{identity}/acknowledge", "post">
    >(`/discussions/messages/${id}/acknowledge`, "POST", body),
  cancelRequest: (id: string, body: Schema["Empty"]) =>
    request<Answer<"/api/v1/discussions/messages/{identity}/cancel", "post">>(
      `/discussions/messages/${id}/cancel`,
      "POST",
      body,
    ),
  releaseRequest: (id: string, body: Schema["ReleaseRequest"]) =>
    request<Answer<"/api/v1/discussions/messages/{identity}/release", "post">>(
      `/discussions/messages/${id}/release`,
      "POST",
      body,
    ),
  createRole: (body: Schema["RoleCreate"]) =>
    request<Answer<"/api/v1/discussions/roles", "post">>(
      "/discussions/roles",
      "POST",
      body,
    ),
  reassignRole: (id: string, body: Schema["RoleReassign"]) =>
    request<Answer<"/api/v1/discussions/roles/{identity}/reassign", "post">>(
      `/discussions/roles/${id}/reassign`,
      "POST",
      body,
    ),

  // Proposals.
  transitionProposal: (
    id: string,
    to: ProposalVerb,
    body: Schema["Expected"],
  ) =>
    request<Answer<"/api/v1/proposals/{identity}/{verb}", "post">>(
      `/proposals/${id}/${to}`,
      "POST",
      body,
    ),

  /** Counts one visit to a page the sidebar or the Guide shows (usage.ts). */
  countPageView: (body: Schema["PageView"]) =>
    request<Answer<"/api/v1/page-views", "post">>("/page-views", "POST", body),

  // Settings, credentials and backups: the person's alone.
  updateSettings: (body: Schema["SettingsUpdate"]) =>
    request<Answer<"/api/v1/settings", "patch">>("/settings", "PATCH", body),
  issueCredential: (body: Schema["CredentialCreate"]) =>
    request<Answer<"/api/v1/credentials", "post">>(
      "/credentials",
      "POST",
      body,
    ),
  revokeInactiveCredentials: (body: Schema["InactiveRevocation"]) =>
    request<Answer<"/api/v1/credentials/revoke-inactive", "post">>(
      "/credentials/revoke-inactive",
      "POST",
      body,
    ),
  rotateCredential: (id: string, body: Schema["CredentialRotate"]) =>
    request<Answer<"/api/v1/credentials/{identity}/rotate", "post">>(
      `/credentials/${id}/rotate`,
      "POST",
      body,
    ),
  // The route takes no body; an empty one keeps the request what it was.
  revokeCredential: (id: string) =>
    request<Answer<"/api/v1/credentials/{identity}/revoke", "post">>(
      `/credentials/${id}/revoke`,
      "POST",
      {},
    ),
  // The route takes no body; an empty one keeps the request what it was.
  createBackup: () =>
    request<Answer<"/api/v1/backups", "post">>("/backups", "POST", {}),
  // Confirms the rule for manual backups once, and prunes by it now.
  confirmBackupPruning: () =>
    request<Answer<"/api/v1/backups/pruning", "post">>(
      "/backups/pruning",
      "POST",
      {},
    ),
  keepBackup: (name: string, kept: boolean) =>
    request<Answer<"/api/v1/backups/{name}/keep", "post">>(
      `/backups/${encodeURIComponent(name)}/keep`,
      "POST",
      { kept },
    ),
};
