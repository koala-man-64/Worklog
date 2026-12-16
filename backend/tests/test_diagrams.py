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
