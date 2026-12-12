"""Validated write contracts. Unknown fields and coercive booleans are rejected."""

from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, model_validator

Revision = Annotated[StrictInt, Field(ge=0)]
# A ticket's state.
State = Literal["open", "doing", "blocked", "done"]
# A roadmap step's state, which can also be parked/deferred.
StepState = Literal["open", "doing", "blocked", "parked", "done"]
# A work item's state, which can also be waiting on someone else (v15).
ItemState = Literal["open", "doing", "waiting", "blocked", "done"]


class Command(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Expected(Command):
    revision: Revision


class ItemCreate(Command):
    repositoryIds: list[str] = Field(default_factory=list, max_length=100)
    title: str
    description: str = ""
    adoUrl: str | None = None
    roadmapId: str | None = None
    stepId: str | None = None
    day: str | None = None
    worked: StrictBool = False


class ItemUpdate(Expected):
    repositoryIds: list[str] = Field(default_factory=list, max_length=100)
    title: str | None = None
    description: str | None = None
    status: ItemState | None = None
    adoUrl: str | None = None
    roadmapId: str | None = None
    stepId: str | None = None


class EntryUpdate(Expected):
    planned: StrictBool | None = None
    worked: StrictBool | None = None
    outcome: str | None = None


class Reorder(Expected):
    ids: list[str]


class Move(Expected):
    direction: Literal["up", "down"]


class Rank(Expected):
    """revision is the item's own; a rank past the last moves the item last."""
    rank: Annotated[StrictInt, Field(ge=1)]


class Reschedule(Expected):
    itemId: str
    targetDate: str
    targetRevision: Revision = 0


NoteKind = Literal["general", "context", "meeting", "handoff", "risk", "reference"]


class NoteCreate(Command):
    ownerType: Literal["item", "roadmap", "step"]
    ownerId: str
    title: str = ""
    text: str = ""
    kind: NoteKind = "general"
    tags: list[str] = Field(default_factory=list, max_length=20)
    pinned: StrictBool = False


class NoteUpdate(Expected):
    title: str | None = None
    text: str | None = None
    kind: NoteKind | None = None
    tags: list[str] | None = Field(default=None, max_length=20)
    pinned: StrictBool | None = None


class AttachmentCreate(Command):
    """A copy of a file uploaded to a proposal as evidence, attached when Worklog applies the proposal."""
    ownerType: Literal["item", "roadmap", "step", "repository", "resource"]
    ownerId: str
    attachmentId: str
    # The proposal that holds the file. Worklog sets it when it applies the proposal; an agent cannot.
    proposalId: str


class LinkCreate(Command):
    ownerType: Literal["item", "roadmap"]
    ownerId: str
    url: str
    title: str = ""
    description: str = ""


class LinkUpdate(Expected):
    url: str | None = None
    title: str | None = None
    description: str | None = None


class ChatCreate(Command):
    repositoryIds: list[str] = Field(default_factory=list, max_length=100)
    ownerType: Literal["item", "roadmap"]
    ownerId: str
    chatId: str
    title: str
    createdDate: str | None = None
    provider: str = ""
    model: str = ""
    repos: list[str] = Field(default_factory=list)
    stepIds: list[str] = Field(default_factory=list)


SESSION_MODEL_PATTERN = r"^[A-Za-z0-9][A-Za-z0-9_.:/+\[\]-]*$"
CLAUDE_SESSION_EFFORTS = ("low", "medium", "high", "xhigh", "max")
CLAUDE_PERMISSION_MODES = ("default", "plan", "acceptEdits", "auto", "bypassPermissions", "dontAsk")
CODEX_SANDBOX_MODES = ("read-only", "workspace-write", "danger-full-access")
SessionReasoningEffort = Literal["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra", "persistent"]
SessionLaunchMode = Literal["prepare", "background"]
AgentAssignmentMode = Literal["none", "new", "continue"]


class SessionStart(Command):
    provider: Literal["codex", "claude", "antigravity"]
    repositoryId: str | None = Field(default=None, min_length=1, max_length=200)
    cwd: str | None = Field(default=None, max_length=2000)
    branch: str = Field(default="", max_length=200)
    mode: Literal["shared", "exclusive"] = "shared"
    priority: Literal["normal", "pr_fixup", "wave", "incident"] = "normal"
    prompt: str = Field(min_length=1, max_length=12000)
    model: str | None = Field(default=None, max_length=200, pattern=SESSION_MODEL_PATTERN)
    reasoningEffort: SessionReasoningEffort | None = None
    launchMode: SessionLaunchMode | None = None
    permissionMode: str | None = Field(default=None, max_length=64)
    agentAssignmentMode: AgentAssignmentMode | None = None
    agentId: str | None = Field(default=None, min_length=1, max_length=200)
    agentLabel: str | None = Field(default=None, min_length=1, max_length=200)
    antigravityProjectId: str | None = Field(default=None, max_length=200)
    antigravityModel: str | None = Field(default=None, max_length=200)


class SessionOpen(Command):
    stopBackground: StrictBool = False


class SessionStop(Command):
    releaseLease: StrictBool = False
    reason: str = Field(default="", max_length=500)


class AntigravityBridgeUpdate(Command):
    address: str | None = Field(default=None, max_length=200)
    csrfToken: str | None = Field(default=None, max_length=1024)
    defaultProjectId: str | None = Field(default=None, max_length=200)
    defaultModel: str | None = Field(default=None, max_length=200)
    projectMap: dict[str, str] | None = None
    clear: StrictBool = False


class StepSessionPair(Command):
    provider: Literal["claude", "codex", "antigravity"]
    sessionId: str = Field(min_length=1, max_length=500)
    mode: Literal["attach", "replace"] = "attach"
    replaceChatRecordId: str | None = Field(default=None, min_length=1, max_length=200)
    dispatchId: str | None = Field(default=None, min_length=1, max_length=200)
    title: str | None = Field(default=None, max_length=1000)
    transferLease: StrictBool = True
    agentAssignmentMode: AgentAssignmentMode = "none"
    agentId: str | None = Field(default=None, min_length=1, max_length=200)
    agentLabel: str | None = Field(default=None, min_length=1, max_length=200)


class ChatUpdate(Expected):
    repositoryIds: list[str] = Field(default_factory=list, max_length=100)
    chatId: str | None = None
    title: str | None = None
    createdDate: str | None = None
    provider: str | None = None
    model: str | None = None
    repos: list[str] | None = None
    stepIds: list[str] | None = None


class GithubRefCreate(Command):
    ownerType: Literal["item", "roadmap"]
    ownerId: str
    kind: Literal["commit", "pr"]
    url: str
    reference: str = ""
    title: str = ""
    description: str = ""
    chatId: str | None = None
    submittedBy: str = Field(default="", max_length=200)


class GithubRefUpdate(Expected):
    kind: Literal["commit", "pr"] | None = None
    url: str | None = None
    reference: str | None = None
    title: str | None = None
    description: str | None = None
    chatId: str | None = None
    submittedBy: str | None = Field(default=None, max_length=200)


class QuestionCreate(Command):
    roadmapId: str
    title: str
    details: str = ""


class QuestionUpdate(Expected):
    title: str | None = None
    details: str | None = None
    answer: str | None = None
    status: Literal["open", "answered"] | None = None


class DecisionCreate(Command):
    roadmapId: str
    title: str
    rationale: str = ""
    decidedDate: str | None = None


class DecisionUpdate(Expected):
    title: str | None = None
    rationale: str | None = None
    decidedDate: str | None = None


RiskSeverity = Literal["low", "medium", "high"]
RiskStatus = Literal["open", "mitigated", "accepted", "occurred"]


class RiskCreate(Command):
    roadmapId: str
    title: str
    details: str = ""
    mitigation: str = ""
    severity: RiskSeverity = "medium"
    status: RiskStatus = "open"
    # One step of the same roadmap the risk threatens, or none.
    stepId: str | None = None


class RiskUpdate(Expected):
    title: str | None = None
    details: str | None = None
    mitigation: str | None = None
    severity: RiskSeverity | None = None
    status: RiskStatus | None = None
    # An empty string takes the risk off its step.
    stepId: str | None = None


TicketKind = Literal["bug", "incident", "task"]
TicketPriority = Literal["low", "normal", "high", "urgent"]


class TicketCreate(Command):
    repositoryIds: list[str] = Field(default_factory=list, max_length=100)
    title: str
    description: str = ""
    kind: TicketKind = "bug"
    priority: TicketPriority = "normal"
    status: State = "open"
    resolution: str = ""
    labels: list[str] = Field(default_factory=list, max_length=20)
    itemId: str | None = None
    # The person ("local-user") or an agent identity; advisory only.
    assigneeId: str | None = None


class TicketUpdate(Expected):
    repositoryIds: list[str] | None = Field(default=None, max_length=100)
    title: str | None = None
    description: str | None = None
    kind: TicketKind | None = None
    priority: TicketPriority | None = None
    status: State | None = None
    resolution: str | None = None
    labels: list[str] | None = Field(default=None, max_length=20)
    # Null unlinks the work item or clears the assignee; omitted keeps them.
    itemId: str | None = None
    assigneeId: str | None = None


class TicketCommentCreate(Command):
    text: str = Field(min_length=1, max_length=100_000)


class ResourceCreate(Command):
    title: str
    # What the page is for, in a sentence: lists show it in place of the page's text.
    summary: str = ""
    body: str = ""


class ResourceUpdate(Expected):
    title: str | None = None
    summary: str | None = None
    body: str | None = None


class PersonCreate(Command):
    name: str
    title: str = ""
    team: str = ""
    # Who they are and what to go to them for, in a sentence or two; notes hold the rest.
    description: str = ""
    email: str = ""
    phone: str = ""
    # A chat handle, such as a Teams or Slack name.
    chat: str = ""
    # Where they are, or their time zone.
    location: str = ""
    notes: str = ""


class PersonUpdate(Expected):
    name: str | None = None
    title: str | None = None
    team: str | None = None
    description: str | None = None
    email: str | None = None
    phone: str | None = None
    chat: str | None = None
    location: str | None = None
    notes: str | None = None


# What a person can be tied to; relationship is their role there, such as Owner or Reviewer.
PersonTarget = Literal["item", "roadmap", "repository"]


class PersonLinkCreate(Command):
    personId: str
    targetType: PersonTarget
    targetId: str
    relationship: str = ""


class PersonLinkRemove(Command):
    personId: str
    targetType: PersonTarget
    targetId: str


class RoadmapContent(Command):
    title: str
    overview: str = ""
    steps: list[dict[str, Any]] = Field(default_factory=list)


class RoadmapCreate(RoadmapContent):
    parentId: str | None = None


class RoadmapRevision(RoadmapContent):
    revision: Revision
    note: str = ""


class DeliverableUrl(Command):
    kind: Literal["url"]
    url: str = Field(min_length=1, max_length=2048)
    label: str = Field(default="", max_length=1000)


class DeliverableRecordReference(Command):
    kind: Literal["repository", "resource", "attachment"]
    id: str = Field(min_length=1, max_length=200)
    label: str = Field(default="", max_length=1000)
    refresh: StrictBool = False


class DeliverableProposalAttachment(Command):
    kind: Literal["proposal_attachment"]
    id: str = Field(min_length=1, max_length=200)
    label: str = Field(default="", max_length=1000)


DeliverableReferenceInput = Annotated[
    DeliverableUrl | DeliverableRecordReference | DeliverableProposalAttachment, Field(discriminator="kind")
]


class DeliverableRequirementInput(Command):
    id: str | None = Field(default=None, min_length=1, max_length=200)
    text: str = Field(min_length=1, max_length=4000)
    checked: StrictBool = False
    verificationNote: str = Field(default="", max_length=8000)
    evidence: list[DeliverableReferenceInput] = Field(default_factory=list, max_length=50)


class DeliverableContent(Command):
    description: str = Field(default="", max_length=100_000)
    stepIds: list[Annotated[str, Field(min_length=1, max_length=200)]] = Field(default_factory=list, max_length=500)
    requirements: list[DeliverableRequirementInput] = Field(default_factory=list, max_length=200)
    inputs: list[DeliverableReferenceInput] = Field(default_factory=list, max_length=100)
    outputs: list[DeliverableReferenceInput] = Field(default_factory=list, max_length=100)


class DeliverableCreate(DeliverableContent):
    title: str = Field(min_length=1, max_length=1000)


class DeliverableUpdate(DeliverableContent, Expected):
    title: str | None = Field(default=None, min_length=1, max_length=1000)


class DeliverableAccept(Expected):
    note: str = Field(default="", max_length=8000)


class DeliverableReopen(Expected):
    reason: str = Field(min_length=1, max_length=8000)


class RoadmapMove(Expected):
    parentId: str | None


class RoadmapReorder(Command):
    parentId: str | None = None
    roadmapIds: list[Annotated[str, Field(min_length=1, max_length=200)]] = Field(min_length=1, max_length=5000)


class Restore(Expected):
    number: Annotated[StrictInt, Field(ge=1)]


class Progress(Expected):
    status: StepState
    cascade: StrictBool = False


WorkClass = Literal["", "stabilization", "critical_path", "standard", "refactor", "gate"]


class StepUpdate(Expected):
    """revision is the step's own. A field given replaces the step's text, repositories or work class;
    one left out keeps it."""
    title: str | None = None
    description: str | None = None
    # What the step's work produces: the goal it is done for.
    outcome: str | None = None
    repositoryIds: list[str] | None = Field(default=None, max_length=100)
    workClass: WorkClass | None = None

    @model_validator(mode="after")
    def _gives_text(self):
        # Checked by the model, a change with no fields is refused at submit, not only at approve.
        if (self.title is None and self.description is None and self.outcome is None
                and self.repositoryIds is None and self.workClass is None):
            raise ValueError("Give the step's title, description, outcome, repositoryIds or workClass")
        return self


class StepCreate(Expected):
    """revision is the roadmap's own. Inserts one step without rewriting the full tree."""
    id: str | None = None
    parentId: str | None = None
    title: str
    description: str = ""
    outcome: str = ""
    position: Annotated[StrictInt, Field(ge=0)] | None = None
    repositoryIds: list[str] = Field(default_factory=list, max_length=100)
    workClass: WorkClass = ""


class SplitChild(Command):
    id: str | None = None
    title: str
    description: str = ""
    outcome: str = ""
    repositoryIds: list[str] = Field(default_factory=list, max_length=100)
    workClass: WorkClass | None = None
    status: StepState | None = None


class StepSplit(Expected):
    """revision is the target leaf step's own. Creates single-repo child steps under it."""
    children: list[SplitChild] = Field(min_length=2, max_length=50)
    clearParentRepositories: StrictBool = True
    rehomeToChildIndex: Annotated[StrictInt, Field(ge=0)] | None = None


class StepMove(Expected):
    """revision is the roadmap's own. Moves one step to another parent or position."""
    parentId: str | None = None
    position: Annotated[StrictInt, Field(ge=0)] | None = None


class Operation(Command):
    action: Literal["repository.create", "repository.update", "repository.archive", "repository.recover",
                    "dependency.create", "dependency.confirm", "dependency.archive",
                    "item.create", "item.update", "item.archive", "item.recover", "entry.upsert",
                    "note.create", "note.update",
                    "roadmap.create", "roadmap.revise", "roadmap.move", "roadmap.reorder", "progress.set", "step.update",
                    "step.create", "step.split", "step.move",
                    "blocker.update", "blocker.resolve", "blocker.reopen",
                    "deliverable.create", "deliverable.update", "deliverable.submit", "deliverable.accept", "deliverable.reopen",
                    "todo_list.create", "todo_list.update", "todo_item.create", "todo_item.update",
                    "person.create", "person.update", "person.archive", "person.recover",
                    "person.link", "person.unlink",
                    "link.create", "link.update", "link.archive", "link.recover", "attachment.create",
                    "chat.create", "chat.update", "chat.archive", "chat.recover",
                    "github.create", "github.update", "github.archive", "github.recover",
                    "question.create", "question.update", "question.archive", "question.recover",
                    "decision.create", "decision.update", "decision.archive", "decision.recover",
                    "risk.create", "risk.update", "risk.archive", "risk.recover",
                    "resource.create", "resource.update", "resource.archive", "resource.recover",
                    "ticket.create", "ticket.update"]
    payload: dict[str, Any]


class ProposalCreate(Command):
    title: str
    rationale: str
    operations: list[Operation] = Field(default_factory=list)
    supersedesId: str | None = None


class ProposalTransition(Expected):
    """revision is the proposal's own. Returning a proposal to draft or rejecting it may say why: the
    proposal keeps the reason until its next transition, and a return quotes it to its agent."""
    reason: str = Field(default="", max_length=4000)


class ProposalUpdate(Expected):
    title: str | None = None
    rationale: str | None = None
    operations: list[Operation] | None = None


class CredentialCreate(Command):
    label: str
    # A name from GET /discussions/avatars; omitted draws the least-used one.
    avatar: str | None = Field(default=None, min_length=1, max_length=100)


class CredentialRotate(Command):
    label: str | None = None


class BackupKeep(Command):
    kept: StrictBool


class SettingsUpdate(Command):
    timezone: str | None = None
    # False applies an agent's proposal as soon as it is submitted.
    requireProposalApproval: StrictBool | None = None
    # False keeps agents from registering repositories; they propose repository.create instead.
    agentRepositoryRegistration: StrictBool | None = None


# What a reminder may name (v20).
ReminderTarget = Literal["item", "ticket", "roadmap", "person", "repository", "chat"]


class ReminderCreate(Command):
    title: str
    notes: str = ""
    # The day it is due, YYYY-MM-DD, and the time on it, HH:MM, by the clock of the Worklog
    # timezone. Without a time it is due all day.
    date: str
    time: str | None = None
    # Both or neither: the record it is about. A ticket can be named by its key (T-12).
    targetType: ReminderTarget | None = None
    targetId: str | None = None


class ReminderUpdate(Expected):
    title: str | None = None
    notes: str | None = None
    date: str | None = None
    # Null makes it an all-day reminder; omitted keeps its time.
    time: str | None = None
    state: Literal["open", "done"] | None = None
    # Null for both stops naming a record; omitted keeps the one it names.
    targetType: ReminderTarget | None = None
    targetId: str | None = None



# The pages the browser counts as the person opens them (usage.py): the sidebar's
# (frontend/src/navigation.ts), then the Guide page's view for agents (frontend/src/Guide.tsx);
# test_usage.py keeps the lists equal.
Page = Literal["today", "work", "tickets", "reminders", "roadmaps", "diagrams", "repositories", "pull-requests", "people",
               "resources", "live", "agents", "chats", "discussions", "review", "settings", "usage", "guide",
               "agent-guide"]
# Who made a use the usage counts keep (usage.py): the person or an agent. GET /usage reports
# either alone on asking.
Actor = Literal["person", "agent"]


class PageView(Command):
    page: Page
