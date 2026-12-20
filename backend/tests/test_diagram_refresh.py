import json
from copy import deepcopy
from uuid import uuid4

from fastapi.testclient import TestClient
from worklog.app import create_app
from worklog.diagram_refresh import reconcile
from worklog.diagrams import Document


def sample():
    frames = [
        dict(id=name, title=name, x=x, y=0, w=1500, h=800)
        for name, x in [("apps", 0), ("deployment", 2000)]
    ]
    doc = Document.model_validate(dict(title="Example", views=frames, sections=frames)).model_dump()
    profile = dict(
        region="west",
        owners={"svc": "app"},
        sections={"app": "apps"},
        aliases={},
        managed=["apps", "deployment"],
    )

    def app(**targets):
        return dict(
            region="west", image="svc", status="Running", trigger="", cron="", targets=targets
        )

    facts = dict(
        inventory={"one": app(API_ORIGIN="two"), "two": app()},
        source={},
        events={},
        calls={},
        unavailable=[],
        stamp="2026-01-05",
    )
    return doc, profile, facts


def test_refresh_identity_layout_and_route_evidence():
    doc, p, f = sample()
    reconcile(doc, p, f)
    assert doc["edges"][0]["evidence"].startswith("Configured")
    assert reconcile(deepcopy(doc), p, f) == doc
    original = deepcopy(doc["placements"])
    f["inventory"]["new"] = f["inventory"].pop("one")
    p["aliases"]["new"] = "one"
    f["calls"]["new|two"] = "12:00"
    reconcile(doc, p, f)
    assert doc["placements"] == original
    assert doc["components"][0]["title"] == "new"
    assert doc["edges"][0]["evidence"].startswith("Observed")
    f["inventory"]["three"] = deepcopy(f["inventory"]["two"])
    f["inventory"]["new"]["targets"]["API_ORIGIN"] = "three"
    reconcile(doc, p, f)
    assert len(doc["edges"]) == 1 and doc["edges"][0]["end"] == "three"
    assert doc["edges"][0]["evidence"].startswith("Configured")
    f["inventory"]["three"]["status"] = "Stopped"
    reconcile(doc, p, f)
    assert doc["placements"][2]["section"] == "deployment"
    assert doc["edges"][0]["evidence"].startswith("Stale")
    p["retired"] = ["three"]
    reconcile(doc, p, f)
    assert doc["placements"] == original and not doc["edges"]
    Document.model_validate(doc)


def test_unavailable_and_ambiguous_keep_the_map():
    doc, p, f = sample()
    reconcile(doc, p, f)
    original = deepcopy(doc["placements"])
    f["inventory"]["other"] = deepcopy(f["inventory"]["two"])
    p["aliases"]["other"] = "two"
    reconcile(doc, p, f)
    assert "Ambiguous" in doc["views"][1]["description"]
    f.update(inventory={}, unavailable=["Container Apps", "Dependency logs"], stamp="2026-01-06")
    reconcile(doc, p, f)
    assert "2026-01-05" in doc["edges"][0]["evidence"]
    assert doc["placements"] == original
    assert all(c["status"].startswith("Stale") for c in doc["components"])


def test_preview_is_local_revision_checked_and_does_not_publish(tmp_path, monkeypatch):
    doc, profile, facts = sample()

    monkeypatch.setattr("worklog.diagram_refresh.observe", lambda p: facts)
    origin = "http://127.0.0.1:8877"
    with TestClient(create_app(tmp_path, testing=True), base_url=origin) as c:
        c.headers["Origin"] = origin
        c.headers["X-CSRF-Token"] = c.post(
            "/api/v1/session/bootstrap", headers={"X-Worklog-Bootstrap": "1"}, json={}
        ).json()["csrfToken"]

        def post(url, **args):
            return c.post(url, json=args, headers={"Idempotency-Key": str(uuid4())})

        base = "/api/v1/diagrams"
        identity = post(base, document=doc).json()["id"]
        url = base + "/" + identity
        route = url + "/evidence/preview"
        assert post(route, document=doc, revision=1).status_code == 422
        root = tmp_path / "diagram-sources"
        root.mkdir()
        (root / (identity + ".json")).write_text(json.dumps(profile))
        assert c.get(url).json()["refreshAvailable"]
        assert post(route, document=doc, revision=2).status_code == 409
        doc["title"] = "Draft"
        result = post(route, document=doc, revision=1)
        assert result.status_code == 200, result.text
        assert result.json()["title"] == "Draft"
        assert result.json()["edges"][0]["evidence"].startswith("Configured")
        assert c.get(url).json()["document"]["title"] == "Example"
        edited = result.json()
        edited["components"][0]["status"] = "Hand edit"
        assert post(route, document=edited, revision=1).status_code == 409


def test_drop_only_confirmed_removed_settings():
    doc, p, f = sample()
    reconcile(doc, p, f)
    f["inventory"]["one"].update(settings=["API_ORIGIN"], targets={})
    reconcile(doc, p, f)
    assert doc["edges"][0]["evidence"].startswith("Stale")
    f["inventory"]["one"]["settings"] = []
    reconcile(doc, p, f)
    assert not doc["edges"]
