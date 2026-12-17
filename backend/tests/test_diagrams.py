import uuid

import pytest
from fastapi.testclient import TestClient
from worklog.app import create_app
from worklog.diagrams import Document, changed


def test_diagram_lifecycle(tmp_path):
    origin = "http://127.0.0.1:8877"
    with TestClient(create_app(tmp_path, testing=True), base_url=origin) as c:
        c.headers["Origin"] = origin
        c.headers["X-CSRF-Token"] = c.post(
            "/api/v1/session/bootstrap", headers={"X-Worklog-Bootstrap": "1"}, json={}
        ).json()["csrfToken"]
        path = "/api/v1/diagrams"
        key = {"Idempotency-Key": str(uuid.uuid4())}
        data = {"document": {"title": "System map"}}
        created = c.post(path, json=data, headers=key)
        assert created.status_code == 200, created.text
        assert c.post(path, json=data, headers=key).json() == created.json()
        one = path + "/" + created.json()["id"]
        assert c.get(path).json()[0]["id"] == created.json()["id"]

        def write(method, suffix, rev, **body):
            return c.request(
                method,
                one + suffix,
                headers={"Idempotency-Key": str(uuid.uuid4())},
                json={"revision": rev, **body},
            )

        assert write("PATCH", "", 1, changes={"title": "Gateway"}).status_code == 200
        assert write("PATCH", "", 1, changes={"title": "Collision"}).status_code == 409
        assert (
            write(
                "PATCH", "", 2, changes={"edges": {"a": {"start": "unknown", "end": "a"}}}
            ).status_code
            == 422
        )
        assert c.get("/api/v1/search?q=Gateway").json()["items"][0]["routeType"] == "diagrams"
        # A read names each linked record, on the diagram or on one of its components.
        road = c.post(
            "/api/v1/roadmaps",
            json={"title": "Order pipeline"},
            headers={"Idempotency-Key": str(uuid.uuid4())},
        ).json()["id"]
        ticket = c.post(
            "/api/v1/tickets",
            json={"title": "Retry storm"},
            headers={"Idempotency-Key": str(uuid.uuid4())},
        ).json()
        linked = {
            "refs": [f"roadmaps/{road}"],
            "components": {"api": {"title": "API", "refs": [f"tickets/{ticket['id']}"]}},
            "placements": {"p": {"component": "api", "x": 0, "y": 0, "w": 400, "h": 200}},
        }
        assert write("PATCH", "", 2, changes=linked).status_code == 200
        titles = {
            f"roadmaps/{road}": "Order pipeline",
            f"tickets/{ticket['id']}": f"{ticket['key']} Retry storm",
        }
        assert c.get(one).json()["refTitles"] == titles
        assert c.get(path).json()[0]["refTitles"] == titles
        assert c.get(one + "/history").json()[0]["revision"] == 3
        unlinked = {"refs": [], "components": {"api": None}, "placements": {"p": None}}
        assert write("PATCH", "", 3, changes=unlinked).status_code == 200
        assert c.get(one).json()["refTitles"] == {}
        assert write("POST", "/restore", 4, version=1).json()["title"] == "System map"
        assert len(c.get(one + "/history").json()) == 5
        assert write("POST", "/archive", 5).json()["archived"]
        assert not c.get(path).json()
        assert write("POST", "/recover", 6).json()["revision"] == 7


def test_patch_integrity():
    doc = Document(title="Map").model_dump()
    edits = {
        "components": {"app": {"title": "API"}},
        "placements": {"p": {"component": "app", "x": 10, "y": 0, "w": 400, "h": 200}},
    }
    updated = changed(doc, edits)
    assert changed(updated, {"placements": {"p": {"x": 40}}})["placements"][0]["y"] == 0
    with pytest.raises(ValueError):
        changed(updated, {"components": {"app": None}})
    with pytest.raises(ValueError):
        changed(updated, {"components": {"app": {"url": "javascript:alert(0)"}}})


def test_diagram_backup_restore_and_export(tmp_path):
    import sqlite3
    from contextlib import closing
    from io import BytesIO
    from zipfile import ZipFile

    from worklog.db import Database
    from worklog.diagrams import Write, get, save
    from worklog.recovery import backup_database, export_database, restore_database

    path = tmp_path / "worklog.sqlite3"
    db = Database(path)
    db.initialize()
    with db.transaction() as c:
        receipt = save(
            c,
            {"id": "local-user", "kind": "human", "label": "You"},
            "",
            "create",
            Write(document=Document(title="Service graph")),
        )
    backups = tmp_path / "backups"
    backup = backup_database(path, backups)
    copy = tmp_path / "restored" / "worklog.sqlite3"
    copy.parent.mkdir()
    restore_database(copy, backups / backup["name"], backups)
    with closing(sqlite3.connect(copy)) as c:
        c.row_factory = sqlite3.Row
        assert get(c, receipt["id"])["document"]["title"] == "Service graph"
    with ZipFile(BytesIO(export_database(copy))) as archive:
        assert b"Service graph" in archive.read("records/diagram_versions.json")


def test_diagram_visual_styles_and_icons():
    from worklog.diagrams import (
        DIRECTIONS,
        ICON_CATEGORIES,
        ICONS,
        LINE_STYLES,
        NAMED_COLORS,
        ROUTINGS,
        SHAPES,
    )

    doc = Document.model_validate(
        {
            "title": "Hybrid Cloud AI",
            "sections": [
                {
                    "id": "sec-azure",
                    "title": "Azure Production",
                    "x": 0,
                    "y": 0,
                    "w": 1100,
                    "h": 500,
                    "color": "azure",
                    "icon": "azure-cloud",
                }
            ],
            "annotations": [
                {
                    "id": "note-1",
                    "title": "Safety",
                    "description": "PII filtered",
                    "x": 40,
                    "y": 340,
                    "w": 360,
                    "h": 120,
                    "color": "#a1430a",
                    "icon": "ai-guardrails",
                }
            ],
            "components": [
                {
                    "id": "orch",
                    "title": "Agent Orchestrator",
                    "shape": "hexagon",
                    "color": "purple",
                    "icon": "ai-orchestrator",
                },
                {
                    "id": "aks",
                    "title": "AKS Cluster",
                    "shape": "rounded",
                    "color": "#0078d4",
                    "icon": "azure-aks",
                },
                {
                    "id": "bq",
                    "title": "BigQuery",
                    "shape": "cylinder",
                    "color": "gcp",
                    "icon": "gcp-bigquery",
                },
            ],
            "placements": [
                {"id": "p1", "component": "orch", "section": "sec-azure", "x": 40, "y": 80, "w": 300, "h": 160},
                {"id": "p2", "component": "aks", "section": "sec-azure", "x": 400, "y": 80, "w": 300, "h": 160},
                {"id": "p3", "component": "bq", "x": 760, "y": 80, "w": 300, "h": 160},
            ],
            "edges": [
                {
                    "id": "e1",
                    "start": "p1",
                    "end": "p2",
                    "label": "Dispatch",
                    "color": "azure",
                    "lineStyle": "thick",
                    "routing": "curved",
                    "direction": "both",
                },
                {
                    "id": "e2",
                    "start": "p2",
                    "end": "p3",
                    "label": "Stream",
                    "color": "#1a73e8",
                    "lineStyle": "double",
                    "routing": "straight",
                    "direction": "backward",
                },
            ],
        }
    ).model_dump()
    assert doc["components"][0]["shape"] == "hexagon"
    assert doc["components"][0]["icon"] == "ai-orchestrator"
    assert doc["sections"][0]["color"] == "azure"
    assert doc["edges"][0]["direction"] == "both"
    assert doc["edges"][1]["lineStyle"] == "double"

    # Incremental patch preserves untouched visual styling and updates requested fields.
    patched = changed(
        doc,
        {
            "components": {
                "orch": {"shape": "diamond", "icon": "gcp-vertex-ai"},
                "aks": {"icon": "aws-lambda", "color": "aws"},
                "bq": {"icon": "data-postgresql"},
            },
            "sections": {"sec-azure": {"icon": "provider-cloudflare"}},
            "annotations": {"note-1": {"icon": "infra-kubernetes"}},
            "edges": {"e1": {"direction": "none", "lineStyle": "dash-dot"}},
        },
    )
    orch = next(c for c in patched["components"] if c["id"] == "orch")
    assert orch["shape"] == "diamond"
    assert orch["color"] == "purple"
    assert orch["icon"] == "gcp-vertex-ai"
    aks = next(c for c in patched["components"] if c["id"] == "aks")
    assert aks["icon"] == "aws-lambda"
    assert aks["color"] == "aws"
    bq = next(c for c in patched["components"] if c["id"] == "bq")
    assert bq["icon"] == "data-postgresql"
    assert patched["sections"][0]["icon"] == "provider-cloudflare"
    assert patched["annotations"][0]["icon"] == "infra-kubernetes"
    e1 = next(e for e in patched["edges"] if e["id"] == "e1")
    assert e1["direction"] == "none"
    assert e1["lineStyle"] == "dash-dot"
    assert e1["routing"] == "curved"

    # Legacy documents omitting all new visual fields validate with backward-compatible defaults.
    legacy = Document.model_validate(
        {
            "title": "Legacy",
            "components": [{"id": "a", "title": "API"}, {"id": "b", "title": "DB"}],
            "placements": [
                {"id": "p1", "component": "a", "x": 0, "y": 0, "w": 300, "h": 160},
                {"id": "p2", "component": "b", "x": 400, "y": 0, "w": 300, "h": 160},
            ],
            "edges": [{"id": "e1", "start": "p1", "end": "p2"}],
            "sections": [{"id": "s1", "title": "Core", "x": 0, "y": 0, "w": 900, "h": 400}],
        }
    ).model_dump()
    assert legacy["components"][0]["shape"] == "card"
    assert legacy["components"][0]["color"] == ""
    assert legacy["components"][0]["icon"] == ""
    assert legacy["edges"][0]["direction"] == "forward"
    assert legacy["edges"][0]["lineStyle"] == ""
    assert legacy["edges"][0]["routing"] == ""
    assert legacy["sections"][0]["color"] == ""
    assert legacy["sections"][0]["icon"] == ""

    # Every invalid visual field is rejected.
    for bad_patch in (
        {"components": {"orch": {"shape": "star"}}},
        {"components": {"orch": {"color": "neon"}}},
        {"components": {"orch": {"color": "#123"}}},
        {"components": {"orch": {"color": "red;onclick=alert(1)"}}},
        {"components": {"orch": {"icon": "unknown-vendor-icon"}}},
        {"sections": {"sec-azure": {"color": "invalid"}}},
        {"sections": {"sec-azure": {"icon": "missing-icon"}}},
        {"edges": {"e1": {"lineStyle": "wavy"}}},
        {"edges": {"e1": {"routing": "zigzag"}}},
        {"edges": {"e1": {"direction": "sideways"}}},
    ):
        with pytest.raises(ValueError):
            changed(doc, bad_patch)

    assert len(SHAPES) == 12
    assert len(NAMED_COLORS) == 15
    assert len(LINE_STYLES) == 6
    assert len(ROUTINGS) == 3
    assert len(DIRECTIONS) == 4
    assert len(ICON_CATEGORIES) == 9
    assert len(ICONS) == 419
    assert all(
        any(icon.startswith(f"{category}-") for category in ICON_CATEGORIES)
        for icon in ICONS
    )


def test_diagram_palette_cli_needs_no_credential_or_server(monkeypatch, capsys):
    import json

    from worklog import cli

    monkeypatch.delenv("WORKLOG_AGENT_TOKEN", raising=False)

    def unreachable(*args, **kwargs):
        raise AssertionError("`worklog agent diagrams palette` must not contact Worklog")

    monkeypatch.setattr(cli, "_open", unreachable)
    assert cli.main(["agent", "diagrams", "palette"]) == 0
    data = json.loads(capsys.readouterr().out)
    assert "cylinder" in data["shapes"]
    assert "azure" in data["colors"]
    assert "gcp" in data["colors"]
    assert "aws" in data["colors"]
    assert "double" in data["lineStyles"]
    assert "curved" in data["routings"]
    assert "both" in data["directions"]
    expected = {
        "ai": "ai-anthropic",
        "azure": "azure-blob-storage",
        "gcp": "gcp-alloydb",
        "aws": "aws-lambda",
        "provider": "provider-cloudflare",
        "data": "data-postgresql",
        "infra": "infra-kubernetes",
        "tech": "tech-python",
        "dev": "dev-api",
    }
    assert set(data["icons"]) == set(expected)
    for category, icon_id in expected.items():
        assert icon_id in data["icons"][category]
    assert sum(len(items) for items in data["icons"].values()) == 419
