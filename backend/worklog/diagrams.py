"""Versioned diagrams. Each write stores one complete validated snapshot."""

import json
import sqlite3
from collections.abc import Callable
from typing import Annotated, Literal, Self, get_args

from fastapi import FastAPI, Request
from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

from . import search
from .common import AppError, event, now, require_revision, uid
from .db import Database

Key = Annotated[str, Field(pattern=r"^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$")]
Coord = Annotated[int, Field(ge=-100000, le=100000)]
Size = Annotated[int, Field(ge=40, le=50000)]
Port = Literal["left", "right", "top", "bottom"]
Shape = Literal[
    "card",
    "rectangle",
    "rounded",
    "pill",
    "cylinder",
    "diamond",
    "hexagon",
    "parallelogram",
    "cloud",
    "document",
    "circle",
    "queue",
]
NAMED_COLORS: tuple[str, ...] = (
    "slate",
    "teal",
    "blue",
    "azure",
    "gcp",
    "cyan",
    "green",
    "emerald",
    "amber",
    "orange",
    "red",
    "rose",
    "purple",
    "indigo",
)
Color = Annotated[
    str,
    Field(
        pattern=(
            r"^(|slate|teal|blue|azure|gcp|cyan|green|emerald|amber|orange|red|rose|purple|indigo"
            r"|#[0-9a-fA-F]{6})$"
        )
    ),
]
LineStyle = Literal["", "solid", "dashed", "dotted", "dash-dot", "thick", "double"]
Routing = Literal["", "orthogonal", "straight", "curved"]
Direction = Literal["forward", "backward", "both", "none"]
IconId = Literal[
    "",
    # AI & LLM development
    "ai-llm",
    "ai-agent",
    "ai-multi-agent",
    "ai-orchestrator",
    "ai-rag",
    "ai-vector-db",
    "ai-embeddings",
    "ai-prompt",
    "ai-mcp",
    "ai-tool",
    "ai-memory",
    "ai-guardrails",
    "ai-eval",
    "ai-training",
    "ai-inference",
    "ai-gpu",
    "ai-knowledge-graph",
    "ai-vision",
    "ai-speech",
    "ai-gateway",
    # Microsoft Azure
    "azure-cloud",
    "azure-openai",
    "azure-aks",
    "azure-container-apps",
    "azure-functions",
    "azure-app-service",
    "azure-vm",
    "azure-storage",
    "azure-sql",
    "azure-cosmos-db",
    "azure-service-bus",
    "azure-event-hubs",
    "azure-apim",
    "azure-key-vault",
    "azure-entra-id",
    "azure-vnet",
    "azure-front-door",
    "azure-monitor",
    "azure-ai-search",
    "azure-devops",
    "azure-acr",
    "azure-data-explorer",
    # Google Cloud (GCP)
    "gcp-cloud",
    "gcp-vertex-ai",
    "gcp-gemini",
    "gcp-gke",
    "gcp-cloud-run",
    "gcp-cloud-functions",
    "gcp-compute-engine",
    "gcp-cloud-storage",
    "gcp-bigquery",
    "gcp-cloud-sql",
    "gcp-spanner",
    "gcp-bigtable",
    "gcp-firestore",
    "gcp-pubsub",
    "gcp-dataflow",
    "gcp-dataproc",
    "gcp-composer",
    "gcp-vpc",
    "gcp-cloud-armor",
    "gcp-api-gateway",
    "gcp-secret-manager",
    "gcp-cloud-logging",
    # Core development & infrastructure
    "dev-api",
    "dev-database",
    "dev-cache",
    "dev-queue",
    "dev-container",
    "dev-worker",
    "dev-cron",
    "dev-webhook",
    "dev-repo",
    "dev-cicd",
    "dev-user",
    "dev-browser",
    "dev-mobile",
    "dev-security",
    "dev-network",
    "dev-observability",
]
SHAPES: tuple[str, ...] = get_args(Shape)
LINE_STYLES: tuple[str, ...] = tuple(s for s in get_args(LineStyle) if s)
ROUTINGS: tuple[str, ...] = tuple(r for r in get_args(Routing) if r)
DIRECTIONS: tuple[str, ...] = get_args(Direction)
ICONS: tuple[str, ...] = tuple(i for i in get_args(IconId) if i)
Url = Annotated[str, Field(pattern=r"^https?://[^\s]+$")]
Ref = Annotated[
    str, Field(pattern=r"^(roadmaps|tickets|repositories)/[a-f0-9-]{36}(/[a-f0-9-]{36})?$")
]


def palette() -> dict[str, object]:
    """Visual styling options accepted on diagram components, frames, and edges."""
    return {
        "shapes": list(SHAPES),
        "colors": list(NAMED_COLORS),
        "customColorFormat": "#RRGGBB",
        "lineStyles": list(LINE_STYLES),
        "routings": list(ROUTINGS),
        "directions": list(DIRECTIONS),
        "icons": {
            "ai": [i for i in ICONS if i.startswith("ai-")],
            "azure": [i for i in ICONS if i.startswith("azure-")],
            "gcp": [i for i in ICONS if i.startswith("gcp-")],
            "dev": [i for i in ICONS if i.startswith("dev-")],
        },
    }


class Model(BaseModel):
    model_config = ConfigDict(extra="forbid", str_max_length=10000, strict=True)


class Component(Model):
    id: Key
    title: str = Field(min_length=1)
    kind: str = "Service"
    shape: Shape = "card"
    color: Color = ""
    icon: IconId = ""
    description: str = ""
    source: str = ""
    output: str = ""
    url: Url | None = None
    manifest: Url | None = None
    refs: list[Ref] = []
    repo: str = ""
    status: str = ""
    trigger: str = ""
    cron: str = ""
    event: str = ""
    workload: bool = False


class Box(Model):
    id: Key
    x: Coord
    y: Coord
    w: Size
    h: Size


class Frame(Box):
    title: str
    description: str = ""
    color: Color = ""
    icon: IconId = ""


class View(Box):
    title: str
    description: str = ""
    hidden: list[str] = []


class Placement(Box):
    component: Key
    section: Key | None = None


class Edge(Model):
    id: Key
    start: Key
    end: Key
    label: str = ""
    kind: Literal["flow", "queue", "database", "proposed", "source-only", "trace"] = "flow"
    color: Color = ""
    lineStyle: LineStyle = ""
    routing: Routing = ""
    direction: Direction = "forward"
    outPort: Port = "right"
    inPort: Port = "left"
    via: list[list[Coord]] = Field(default_factory=list, max_length=100)


class Document(Model):
    format: Literal[1] = 1
    title: str = Field(min_length=1, max_length=250)
    description: str = ""
    refs: list[Ref] = []
    components: list[Component] = []
    placements: list[Placement] = []
    edges: list[Edge] = []
    sections: list[Frame] = []
    annotations: list[Frame] = []
    views: list[View] = []

    @model_validator(mode="after")
    def check_graph(self) -> Self:
        for group in GROUPS:
            items = getattr(self, group)
            if len({item.id for item in items}) != len(items):
                raise ValueError(f"Duplicate IDs in {group}")
        if len(self.placements) > 1000 or len(self.edges) > 3000:
            raise ValueError("Limit diagrams to 1000 placements and 3000 connections")
        sections = {s.id for s in self.sections}
        placements = {p.id for p in self.placements}
        if {c.id for c in self.components} != {p.component for p in self.placements}:
            raise ValueError(
                "Every component must have a placement and every placement a component"
            )
        for p in self.placements:
            if p.section and p.section not in sections:
                raise ValueError(f"Missing section for {p.id}")
        for e in self.edges:
            if (
                e.start not in placements
                or e.end not in placements
                or any(len(v) != 2 for v in e.via)
            ):
                raise ValueError(f"Invalid endpoints or waypoints on {e.id}")
        return self


GROUPS = ("components", "placements", "edges", "sections", "annotations", "views")


def changed(doc: dict, changes: dict) -> dict:
    """Partial updates by stable key. A null value removes the corresponding item."""
    result = dict(doc)
    for group, edits in changes.items():
        if group in ("title", "description", "refs"):
            result[group] = edits
        elif group in GROUPS and isinstance(edits, dict):
            rows = {item["id"]: item for item in doc[group]}
            for key, fields in edits.items():
                if fields is None and key in rows:
                    del rows[key]
                elif isinstance(fields, dict) and "id" not in fields:
                    rows[key] = {**rows.get(key, {}), **fields, "id": key}
                else:
                    raise ValueError(f"Invalid edit to {group}.{key}")
            result[group] = list(rows.values())
        else:
            raise ValueError(f"Invalid change group {group}")
    return Document.model_validate(result).model_dump()


class Write(Model):
    document: Document | None = None
    changes: dict | None = None
    revision: int | None = None
    version: int | None = None
    summary: str = Field(default="", max_length=300)


class Receipt(Model):
    id: str
    revision: int
    title: str
    archived: bool
    updatedAt: str


class Record(Receipt):
    document: Document
    # What each Worklog path in the document names, so a page shows a link by its record's title.
    refTitles: dict[str, str] = {}


class Version(Model):
    revision: int
    author: str
    summary: str
    createdAt: str


JOIN = " FROM diagrams d JOIN diagram_versions v ON d.id=v.diagram_id AND d.revision=v.revision "


def record(row: sqlite3.Row) -> dict:
    return dict(
        id=row["id"],
        revision=row["revision"],
        archived=bool(row["archived"]),
        updatedAt=row["updated_at"],
        title=row["title"],
        document=json.loads(row["document"]),
    )


def fetch(c: sqlite3.Connection, identity: str) -> sqlite3.Row:
    row = c.execute("SELECT d.*,v.document" + JOIN + "WHERE d.id=?", (identity,)).fetchone()
    if not row:
        raise AppError(404, "not_found", "Diagram not found")
    return row


def get(c: sqlite3.Connection, identity: str) -> dict:
    return record(fetch(c, identity))


def ref_titles(c: sqlite3.Connection, doc: dict) -> dict[str, str]:
    """The title of each record the diagram or one of its components links to."""
    titles = {}
    for ref in {*doc["refs"], *(r for item in doc["components"] for r in item["refs"])}:
        kind, target, *step = ref.split("/")
        if kind == "tickets":
            row = c.execute("SELECT number,title FROM tickets WHERE id=?", (target,)).fetchone()
            title = row and f"T-{row['number']} {row['title']}"
        elif kind == "repositories":
            row = c.execute("SELECT name FROM repositories WHERE id=?", (target,)).fetchone()
            title = row and row["name"]
        else:
            table, identity = ("steps", step[0]) if step else ("roadmaps", target)
            row = c.execute(f"SELECT title FROM {table} WHERE id=?", (identity,)).fetchone()
            title = row and row["title"]
        if title:
            titles[ref] = title[:300]
    return titles


def read(c: sqlite3.Connection, row: sqlite3.Row) -> Record:
    data = record(row)
    return Record(**data, refTitles=ref_titles(c, data["document"]))


def save(c: sqlite3.Connection, actor: dict, identity: str, verb: str, body: Write) -> dict:
    stamp = now()
    before = None
    archived = False
    revision = 1
    if verb == "create":
        if not body.document:
            raise AppError(422, "validation", "Provide a diagram")
        doc = body.document.model_dump()
        identity = uid()
    else:
        before = get(c, identity)
        doc = before.pop("document")
        require_revision(before, body.revision)
        revision = before["revision"] + 1
        archived = before["archived"]
        if verb in ("archive", "recover"):
            if actor["kind"] != "human":
                raise AppError(403, "agent_scope", "Only the person can archive or recover")
            archived = verb == "archive"
        elif archived:
            raise AppError(409, "archived", "Recover this diagram before editing")
        elif verb == "restore":
            row = c.execute(
                "SELECT document FROM diagram_versions WHERE diagram_id=? AND revision=?",
                (identity, body.version),
            ).fetchone()
            if not row:
                raise AppError(404, "not_found", "Diagram version not found")
            doc = json.loads(row[0])
        elif verb == "edit" and body.document:
            doc = body.document.model_dump()
        elif verb == "edit" and body.changes:
            try:
                doc = changed(doc, body.changes)
            except (ValidationError, ValueError) as exc:
                raise AppError(422, "validation", str(exc)[:500]) from exc
        else:
            raise AppError(422, "validation", "Provide a document or changes")
    refs = {
        (ref, item["id"])
        for item in [*doc["components"], {"id": "", "refs": doc["refs"]}]
        for ref in item["refs"]
    }
    for ref, _ in refs:
        kind, target, *step = ref.split("/")
        table = {"roadmaps": "roadmaps", "repositories": "repositories", "tickets": "tickets"}[kind]
        if not c.execute(f"SELECT 1 FROM {table} WHERE id=?", (target,)).fetchone() or (
            step
            and (
                kind != "roadmaps"
                or not c.execute(
                    "SELECT 1 FROM steps WHERE id=? AND roadmap_id=?", (step[0], target)
                ).fetchone()
            )
        ):
            raise AppError(422, "validation", f"Unknown Worklog reference {ref}")
    title = doc["title"]
    c.execute(
        """INSERT INTO diagrams(id,title,revision,archived,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,revision=excluded.revision,archived=excluded.archived,updated_at=excluded.updated_at""",
        (identity, title, revision, archived, stamp),
    )
    summary = body.summary or (
        f"Restore revision {body.version}" if verb == "restore" else verb.capitalize()
    )
    c.execute(
        "INSERT INTO diagram_versions(diagram_id,revision,document,author,summary,created_at) VALUES(?,?,?,?,?,?)",
        (identity, revision, json.dumps(doc, ensure_ascii=False), actor["label"], summary, stamp),
    )
    c.execute("DELETE FROM diagram_refs WHERE diagram_id=?", (identity,))
    c.executemany(
        "INSERT INTO diagram_refs(diagram_id,target,component) VALUES(?,?,?)",
        [(identity, r, k) for r, k in refs],
    )
    search.put(
        c,
        identity,
        "diagram",
        title,
        doc["description"]
        + " "
        + " ".join(i["title"] + " " + i["description"] for i in doc["components"]),
        identity,
        archived,
    )
    after = dict(id=identity, title=title, revision=revision, archived=archived, updatedAt=stamp)
    event(c, actor, "diagram." + verb, identity, before, after)
    return after


def install_diagram_routes(app: FastAPI, db: Database, mutate: Callable) -> None:
    @app.get("/api/v1/diagrams")
    def diagrams(archived: bool = False, target: str = "", q: str = "") -> list[Record]:
        return db.snapshot(
            lambda c: [
                read(c, r)
                for r in c.execute(
                    "SELECT d.*,v.document"
                    + JOIN
                    + """WHERE d.archived=? AND (?='' OR d.id IN (SELECT diagram_id FROM diagram_refs WHERE target=?)) AND d.title LIKE ? ORDER BY d.updated_at DESC""",
                    (archived, target, target, "%" + q + "%"),
                )
            ]
        )

    @app.get("/api/v1/diagrams/{identity}")
    def diagram(identity: str) -> Record:
        return db.snapshot(lambda c: read(c, fetch(c, identity)))

    @app.get("/api/v1/diagrams/{identity}/history")
    def versions(identity: str) -> list[Version]:
        return db.snapshot(
            lambda c: [
                Version(**dict(r))
                for r in c.execute(
                    "SELECT revision,author,summary,created_at AS createdAt FROM diagram_versions WHERE diagram_id=? ORDER BY revision DESC",
                    (identity,),
                )
            ]
        )

    def write(request: Request, body: Write, identity: str, verb: str) -> dict:
        return mutate(
            request,
            body.model_dump(),
            lambda c, a: save(c, a, identity, verb, body),
            communication=True,
            required_key=True,
        )

    @app.post("/api/v1/diagrams", response_model=Receipt)
    def create_diagram(request: Request, body: Write) -> dict:
        return write(request, body, "", "create")

    @app.patch("/api/v1/diagrams/{identity}", response_model=Receipt)
    def edit_diagram(request: Request, identity: str, body: Write) -> dict:
        return write(request, body, identity, "edit")

    @app.post("/api/v1/diagrams/{identity}/restore", response_model=Receipt)
    def restore_diagram(request: Request, identity: str, body: Write) -> dict:
        return write(request, body, identity, "restore")

    @app.post("/api/v1/diagrams/{identity}/{verb}", response_model=Receipt)
    def archive_diagram(request: Request, identity: str, verb: str, body: Write) -> dict:
        if verb not in {"archive", "recover"}:
            raise AppError(404, "not_found", "Unknown diagram command")
        return write(request, body, identity, verb)
