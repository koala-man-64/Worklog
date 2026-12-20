"""Reconcile only profile-owned facts. The client saves a validated preview at its base revision."""

import hashlib
import json
import re
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from uuid import UUID

from .common import AppError
from .diagram_azure import observe


def profile_path(db: Path, identity: str) -> Path:
    # Only a local administrator can register an evidence source. Diagram text
    # must never control a command, host, workspace, or filesystem path.
    return db.parent / "diagram-sources" / (str(UUID(identity)) + ".json")


def preview(document: dict, path: Path) -> dict:
    try:
        profile = json.loads(path.read_text(encoding="utf-8-sig"))
        facts = observe(profile)
        facts["stamp"] = datetime.now(UTC).isoformat(timespec="seconds")
        return reconcile(document, profile, facts)
    except (StopIteration, OSError, ValueError, KeyError, TypeError) as exc:
        raise AppError(
            422, "validation", "Check the local evidence profile and diagram sections."
        ) from exc


def place(doc, component, section):
    """Keep existing positions. Fill the first free grid cell inside a reserved section."""
    frame = next(s for s in doc["sections"] if s["id"] == section)
    cells = doc["placements"] + doc["annotations"]
    for y in range(frame["y"] + 70, frame["y"] + frame["h"] - 166, 184):
        for x in range(frame["x"] + 20, frame["x"] + frame["w"] - 350, 360):
            if any(
                p["x"] < x + 350
                and x < p["x"] + p["w"] + 10
                and p["y"] < y + 175
                and y < p["y"] + p["h"] + 10
                for p in cells
            ):
                continue
            doc["placements"].append(
                dict(id=component, component=component, section=section, x=x, y=y, w=340, h=164)
            )
            return True
    return False


def remove(doc, ids):
    gone = {p["id"] for p in doc["placements"] if p["component"] in ids}
    doc["components"] = [c for c in doc["components"] if c["id"] not in ids]
    doc["placements"] = [p for p in doc["placements"] if p["id"] not in gone]
    doc["edges"] = [e for e in doc["edges"] if e["start"] not in gone and e["end"] not in gone]


def route_id(key, setting):
    return "route-" + hashlib.sha256((key + "/" + setting).encode()).hexdigest()[:16]


def reconcile(doc, profile, facts):
    stamp = facts["stamp"]
    issues = list(facts["unavailable"])
    inventory = facts["inventory"]
    retired = set(profile.get("retired", []))
    remove(doc, retired)
    cards = {c["id"]: c for c in doc["components"]}
    by_id: dict[str, list[str]] = {}
    for name, r in inventory.items():
        key = (
            profile["aliases"].get(name, name)
            if r["region"] == profile["region"]
            else profile["aliases"].get("other-" + name, "other-" + name)
        )
        if key in retired:
            continue
        by_id.setdefault(key, []).append(name)
    known = {}
    for key, names in sorted(by_id.items()):
        if len(names) != 1:
            issues.append("Ambiguous: " + ", ".join(names))
            continue
        name = names[0]
        r = inventory[name]
        owner = profile["owners"].get(r["image"])
        inactive = r["status"] == "Stopped" or r["region"] != profile["region"]
        section = (
            profile.get("placements", {}).get(key, profile["sections"].get(owner, "deployment"))
            if not inactive
            else "deployment"
        )
        c = cards.get(key)
        if c and not c.get("workload"):
            issues.append("Check identity: " + name)
            continue
        if not owner:
            section = "deployment"
            issues.append("Check image: " + name)
        if not c:
            if any(x["id"] == key for x in doc["placements"]) or not place(doc, key, section):
                issues.append("Place manually: " + name)
                continue
            c = dict(
                id=key,
                title=name,
                kind="Azure job" if r["trigger"] else "Container App",
                workload=True,
                description="",
                repo=owner or "",
                refs=list(profile.get("refs", {}).get(owner, [])),
            )
            doc["components"].append(c)
            cards[key] = c
        known[name] = key
        if owner and c.get("repo") != owner:
            c["repo"] = owner
            for ref in profile.get("refs", {}).get(owner, []):
                if ref not in c["refs"]:
                    c["refs"].append(ref)
        if profile["aliases"].get(c["title"], c["title"]) == key and name in profile["aliases"]:
            c["title"] = name
        c.update(
            trigger=r["trigger"], cron=r["cron"], status=r["status"] if owner else "Check image"
        )
        event = facts["events"].get(name)
        if "history " + name in issues:
            if not c.get("event", "").startswith("Stale"):
                c["event"] = "Stale · " + c.get("event", "Unknown")
        else:
            c["event"] = f"{name} · {r['region']} · {stamp}"
            if event:
                c["event"] += f" · Last terminal result within 48h {event[1]} at {event[0]}"
            elif r["trigger"]:
                c["event"] += " · No terminal event observed within 48h"
        if inactive or not owner:
            c["status"] = "Stopped" if r["status"] == "Stopped" else "Check deployment"
        positions = [p for p in doc["placements"] if p["component"] == key]
        if (
            positions
            and (
                len(positions) == 1
                or section == "deployment"
                or positions[0]["section"] == "deployment"
            )
            and positions[0]["section"] in profile["managed"]
            and positions[0]["section"] != section
        ):
            old = positions[0]
            index = doc["placements"].index(old)
            doc["placements"].remove(old)
            if place(doc, key, section):
                doc["placements"][-1]["id"] = old["id"]
                doc["placements"].insert(index, doc["placements"].pop())
            else:
                doc["placements"].insert(index, old)
                issues.append("Check placement: " + name)
    stale = set()
    for key, c in cards.items():
        if c.get("workload") and key not in known.values():
            if inventory:
                issues.append("Unmatched: " + key)
            if not c.get("status", "").startswith("Stale"):
                c["status"] = "Stale · " + c.get("status", "Unknown")
        for field in ("url", "manifest"):
            if not c.get(field):
                continue
            link = urlsplit(c[field])
            if "/_git/" not in link.path:
                continue
            repo = link.path.split("/_git/", 1)[1].split("/")[0]
            source = facts["source"].get(repo)
            if link.hostname != "dev.azure.com":
                continue
            if not source:
                stale.add(key)
                continue
            path = parse_qs(link.query).get("path", [""])[0]
            if path and path not in source["files"]:
                stale.add(key)
                issues.append("Check " + field + ": " + key)
                continue
            c[field] = re.sub(r"([?&]version=GC)[0-9a-f]{40}", r"\g<1>" + source["sha"], c[field])
    endpoints = {p["component"]: p["id"] for p in reversed(doc["placements"])}
    endpoints_by_place = {p["id"]: p["component"] for p in doc["placements"]}
    edges = {e["id"]: e for e in doc["edges"]}
    seen = set()
    settings = {}
    for name, key in known.items():
        if "settings" in inventory[name] and cards[key]["status"] == "Running":
            settings[key] = {route_id(key, s) for s in inventory[name]["settings"]}
    doc["edges"] = [
        e
        for e in doc["edges"]
        if not (
            re.fullmatch(r"route-[0-9a-f]{16}", e["id"])
            and endpoints_by_place[e["start"]] in settings
            and e["id"] not in settings[endpoints_by_place[e["start"]]]
        )
    ]
    for name, key in known.items():
        if cards[key]["status"] != "Running":
            continue
        for setting, dest in inventory[name]["targets"].items():
            if dest not in known or cards[known[dest]]["status"] != "Running":
                issues.append("Check destination: " + name + " / " + setting)
                continue
            target = known[dest]
            eid = route_id(key, setting)
            seen.add(eid)
            e = edges.get(eid)
            if e is None:
                e = dict(
                    id=eid, start=endpoints[key], end=endpoints[target], kind="trace", label=""
                )
                doc["edges"].append(e)
            if endpoints_by_place[e["end"]] != target:
                e.update(end=endpoints[target], kind="trace", via=[], evidence="")
            previous = e.get("evidence", "")
            if "Dependency logs" in issues and previous.startswith("Observed"):
                e.update(
                    color="amber",
                    lineStyle="dashed",
                    evidence="Stale · Dependency logs unavailable. Last result · " + previous,
                )
                continue
            if "Dependency logs" in issues and previous.startswith(
                "Stale · Dependency logs unavailable"
            ):
                continue
            call = facts["calls"].get(name + "|" + dest)
            evidence = f"{name} → {dest} via {setting}. Azure configuration checked {stamp}."
            if call:
                e.update(
                    color="green",
                    lineStyle="solid",
                    evidence=f"Observed · Successful HTTP dependency at {call}. " + evidence,
                )
            else:
                e.update(
                    color="blue",
                    lineStyle="solid",
                    evidence="Configured · "
                    + evidence
                    + (
                        " Stale runtime evidence. Dependency logs unavailable."
                        if "Dependency logs" in issues
                        else " No matching HTTP call verified in the 48-hour sample."
                    ),
                )
    for e in doc["edges"]:
        if e["id"] in seen:
            continue
        if re.fullmatch(r"route-[0-9a-f]{16}", e["id"]):
            issues.append(
                "Recheck " + endpoints_by_place[e["start"]] + " → " + endpoints_by_place[e["end"]]
            )
            if not e.get("evidence", "").startswith("Stale"):
                e.update(
                    color="amber", lineStyle="dashed", evidence="Stale · " + e.get("evidence", "")
                )
            continue
        if e["kind"] == "proposed":
            e.update(
                color="purple",
                lineStyle="dotted",
                evidence="Proposed · Design only. No deployment or authorization implied.",
            )
            continue
        if e["id"].startswith("flow-"):
            e.update(
                color="slate",
                lineStyle="dashed",
                evidence="Logical workflow · Inspect the focused view for service evidence.",
            )
            continue
        if any(endpoints_by_place[e[k]] in stale for k in ("start", "end")):
            if not e.get("evidence", "").startswith("Stale"):
                e.update(
                    color="amber",
                    lineStyle="dashed",
                    evidence="Stale · Source unavailable or path missing. " + e.get("evidence", ""),
                )
            continue
        sources = []
        for place_id in [e["start"], e["end"]]:
            item = cards[endpoints_by_place[place_id]]
            if item.get("url"):
                sources.append(item["title"] + " · " + item["url"])
        e.update(
            color="slate",
            lineStyle="dashed",
            evidence=f"Source map · Reviewed against inventory {stamp}. "
            + (" | ".join(sources) or "Curated relationship")
            + " · Connection activity unverified.",
        )
    deployment = next(v for v in doc["views"] if v["id"] == "deployment")
    deployment["description"] = (
        f"Checked {stamp}. {len(inventory)} resources returned. {len(facts['source'])} repositories checked. "
        + ("Review · " + " · ".join(issues) if issues else "No unresolved matches.")
    )
    return doc
