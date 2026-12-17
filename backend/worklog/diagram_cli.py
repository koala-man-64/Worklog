"""Diagram commands and isolated, local rendering with the same SVG module as the editor."""

import argparse
import json
import shutil
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any
from urllib.parse import urlencode

from .diagrams import Document, changed, palette


def parser(actions: Any) -> None:
    group = actions.add_parser(
        "diagrams", help="Explore and edit architecture diagrams"
    ).add_subparsers(dest="verb", required=True)
    for name in (
        "list",
        "show",
        "inspect",
        "create",
        "apply",
        "history",
        "restore",
        "validate",
        "preview",
        "export",
        "palette",
    ):
        p = group.add_parser(name)
        if name == "list":
            p.add_argument("--q", default="")
            p.add_argument("--target", default="")
            p.add_argument("--archived", action="store_true")
        if name in ("show", "inspect", "apply", "history", "restore", "export"):
            p.add_argument("diagram")
        if name in ("preview", "validate"):
            p.add_argument(
                "diagram",
                nargs="?",
                help="Existing diagram to preview, optionally with --file changes",
            )
        if name in ("preview", "validate", "create", "apply"):
            p.add_argument("--file", type=Path, required=name in ("create", "apply"))
        if name in ("create", "apply", "restore"):
            p.add_argument("--request-id", required=True)
            p.add_argument("--summary", default="")
        if name in ("apply", "restore"):
            p.add_argument("--revision", type=int, required=True)
        if name == "restore":
            p.add_argument("--version", type=int, required=True)
        if name == "inspect":
            p.add_argument("--component")
        if name in ("inspect", "preview", "export", "validate"):
            crop = p.add_mutually_exclusive_group()
            crop.add_argument("--section")
            crop.add_argument("--region", type=int, nargs=4, metavar=("X", "Y", "W", "H"))
        if name in ("preview", "export"):
            p.add_argument("--output", type=Path, required=True)
            p.add_argument("--format", choices=["svg", "png", "html", "json"])


def render(doc: dict, box: dict | None, fmt: str, path: Path | None) -> list:
    frontend = Path(__file__).resolve().parents[2] / "frontend"
    source = (frontend / "diagram.js").read_text(encoding="utf8")
    settings = json.dumps(dict(doc=doc, box=box, format=fmt)).replace("<", r"\u003c")
    page = (
        '<!doctype html><meta charset="utf-8"><style>body{margin:0}</style><main></main><script type="module">'
        + source
        + "\nstandalone("
        + settings
        + ")</script>"
    )
    if fmt == "json" and path:
        path.write_text(json.dumps(doc, indent=2, ensure_ascii=False), encoding="utf8")
        return []
    if fmt == "html" and path:
        path.write_text(page, encoding="utf8")
        return []
    node = shutil.which("node")
    if not node:
        raise ValueError("Install Node.js and run npm ci in frontend for visual checks")
    with TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        file = Path(tmp) / "diagram.html"
        file.write_text(page, encoding="utf8")
        try:
            process = subprocess.run(
                [
                    node,
                    str(frontend / "render-diagram.mjs"),
                    file.as_uri(),
                    fmt,
                    str(path.resolve()) if path else "",
                ],
                capture_output=True,
                timeout=90,
                check=True,
            )
            return json.loads(process.stdout)
        except subprocess.SubprocessError as exc:
            raise ValueError(
                "Diagram rendering failed. Check frontend npm ci and Edge or Playwright Chromium availability."
            ) from exc


def command(client: Any, args: argparse.Namespace) -> dict:
    verb = args.verb
    if verb == "palette":
        return palette()
    route = "/diagrams"
    identity = getattr(args, "diagram", None)
    if identity:
        route += "/" + identity
    if verb == "list":
        rows = client.request(
            "GET",
            route + "?" + urlencode(dict(q=args.q, target=args.target, archived=args.archived)),
        )
        return {"items": [{k: v for k, v in r.items() if k != "document"} for r in rows]}
    if verb == "history":
        return {"items": client.request("GET", route + "/history")}
    if verb == "show":
        return client.request("GET", route)
    data = (
        json.loads(args.file.read_text(encoding="utf-8-sig"))
        if getattr(args, "file", None)
        else None
    )
    if data is not None and not isinstance(data, dict):
        raise ValueError("Provide a JSON object")
    if verb in ("create", "apply", "restore"):
        payload: dict = {"summary": args.summary}
        if verb == "create":
            payload["document"] = Document.model_validate(data).model_dump()
        else:
            payload["revision"] = args.revision
            if verb == "restore":
                route += "/restore"
                payload["version"] = args.version
            else:
                payload["changes"] = data
        receipt = client.request(
            "PATCH" if verb == "apply" else "POST", route, payload, request_id=args.request_id
        )
        if verb == "apply" and data is not None:
            receipt["changed"] = {k: len(v) if isinstance(v, dict) else 1 for k, v in data.items()}
        return receipt
    if identity:
        doc = client.request("GET", route)["document"]
        if data is not None:
            doc = changed(doc, data)
    else:
        doc = Document.model_validate(data).model_dump()
    box = None
    if args.section:
        box = next((s for s in doc["sections"] if s["id"] == args.section), None)
        if not box:
            raise ValueError("Unknown section")
    elif args.region:
        box = dict(zip(("x", "y", "w", "h"), args.region, strict=True))
        if min(box["w"], box["h"]) <= 0:
            raise ValueError("Region dimensions must be positive")
    if verb == "inspect":
        items = [
            p
            for p in doc["placements"]
            if not box
            or (
                p["x"] < box["x"] + box["w"]
                and p["x"] + p["w"] > box["x"]
                and p["y"] < box["y"] + box["h"]
                and p["y"] + p["h"] > box["y"]
            )
        ]
        ids = {p["id"] for p in items if not args.component or p["component"] == args.component}
        if args.component and not ids:
            raise ValueError("Component not found in this region")
        edges = [e for e in doc["edges"] if e["start"] in ids or e["end"] in ids]
        nearby = ids | {e[k] for e in edges for k in ("start", "end")}
        return dict(
            ports=["left", "right", "top", "bottom"],
            placements=[p for p in doc["placements"] if p["id"] in nearby],
            edges=edges,
            sections=doc["sections"],
            components=[
                c for c in doc["components"] if not args.component or c["id"] == args.component
            ],
        )
    path = getattr(args, "output", None)
    fmt = (args.format or path.suffix[1:].lower()) if path else "validate"
    if fmt not in ("png", "svg", "json", "html", "validate"):
        raise ValueError("Choose .png, .svg, .html or .json")
    return {
        "output": str(path) if path else None,
        "components": len(doc["components"]),
        "issues": render(doc, box, fmt, path),
    }
