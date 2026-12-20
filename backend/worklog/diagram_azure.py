"""Read-only Azure observations. Only a local profile selects subscription, project and scope."""

import base64
import http.client
import json
import os
import re
import shutil
import subprocess
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from pathlib import Path
from urllib.parse import quote, urlsplit


def read(host, path, auth, body=None):
    conn = http.client.HTTPSConnection(host, timeout=15)
    try:
        conn.request(
            "POST" if body else "GET",
            path,
            json.dumps(body) if body else None,
            {"Authorization": auth, "Content-Type": "application/json"},
        )
        response = conn.getresponse()
        if response.status != 200:
            raise OSError("Unavailable evidence")
        return json.loads(response.read())
    finally:
        conn.close()


def token(resource):
    az = shutil.which("az")
    if not az:
        raise OSError("Azure CLI unavailable")
    raw = subprocess.check_output(
        [
            az,
            "account",
            "get-access-token",
            "--resource",
            resource,
            "--query",
            "accessToken",
            "-o",
            "tsv",
        ],
        env={**os.environ, "AZURE_CONFIG_DIR": str(Path.home() / ".azure")},
        stderr=subprocess.DEVNULL,
        timeout=30,
        text=True,
    )
    return "Bearer " + raw.strip()


def observe(profile):
    facts: dict = {"inventory": {}, "source": {}, "events": {}, "calls": {}, "unavailable": []}

    def attempt(key, fn):
        try:
            return fn()
        except (
            OSError,
            ValueError,
            KeyError,
            TypeError,
            IndexError,
            http.client.HTTPException,
            subprocess.SubprocessError,
        ):
            facts["unavailable"].append(key)
            return None

    arm = attempt("Azure login", lambda: token("https://management.azure.com/"))
    prefix = (
        "/subscriptions/"
        + quote(profile["subscription"], safe="")
        + "/resourceGroups/"
        + quote(profile["group"], safe="")
        + "/providers/Microsoft.App/"
    )

    def resources(resource):
        result = []
        path = prefix + resource + "?api-version=2024-03-01"
        for _ in range(20):
            page = read("management.azure.com", path, arm)
            result.extend(page["value"])
            if not page.get("nextLink"):
                return result
            link = urlsplit(page["nextLink"])
            if not link.path.startswith(prefix):
                raise ValueError("Unexpected page")
            path = link.path + "?" + link.query
        raise ValueError("Truncated list")

    cutoff = datetime.now(UTC) - timedelta(hours=48)

    def latest(name):
        rows = resources("jobs/" + quote(name, safe="") + "/executions")
        return max(
            (
                (e["properties"].get("endTime"), e["properties"].get("status"))
                for e in rows
                if e["properties"].get("endTime")
                and datetime.fromisoformat(e["properties"]["endTime"]) >= cutoff
            ),
            default=None,
        )

    hosts = {}

    def inventory():
        apps = resources("containerApps")
        jobs = resources("jobs")
        targets = {
            a["properties"].get("configuration", {}).get("ingress", {}).get("fqdn"): a["name"]
            for a in apps
            if a["properties"].get("configuration", {}).get("ingress")
        }
        targets.pop(None, None)
        hosts.update(targets)

        def environment(props):
            return props.get("environmentId") or props.get("managedEnvironmentId")

        environments = {
            a["name"]: environment(a["properties"]) for a in apps if a["name"] in targets.values()
        }
        for item in apps + jobs:
            props = item["properties"]
            container = props["template"]["containers"][0]
            image = container["image"].split("@")[0].split(":")[0].partition("/")[2]
            cfg = props.get("configuration", {})
            destinations = {}
            for env in container.get("env") or []:
                if not re.fullmatch(r"[A-Z0-9_]+(?:BASE_URL|ORIGIN|UPSTREAM)", env["name"]):
                    continue
                value = env.get("value") or ""
                host = urlsplit(value if "://" in value else "//" + value).hostname
                if host in targets:
                    destinations[env["name"]] = targets[host]
                elif host and environments.get(host) and environments[host] == environment(props):
                    destinations[env["name"]] = host
            if item["name"] in facts["inventory"]:
                raise ValueError("Ambiguous resource identity")
            facts["inventory"][item["name"]] = dict(
                region=item["location"].lower().replace(" ", ""),
                image=image,
                status=props.get("runningStatus") or "Defined",
                trigger=cfg.get("triggerType", ""),
                cron=(cfg.get("scheduleTriggerConfig") or {}).get("cronExpression", ""),
                targets=destinations,
                settings=[e["name"] for e in container.get("env") or []],
            )
        with ThreadPoolExecutor(max_workers=5) as pool:
            names = [
                j["name"]
                for j in jobs
                if j["location"].lower().replace(" ", "") == profile["region"]
            ]
            for name, event in zip(
                names,
                pool.map(lambda n: attempt("history " + n, lambda: latest(n)), names),
                strict=True,
            ):
                if event:
                    facts["events"][name] = event
        return True

    def traces():
        auth = token("https://api.loganalytics.io")
        query = """AppDependencies | where TimeGenerated > ago(48h) and Success == true and DependencyType == 'HTTP'
        | summarize lastSeen=max(TimeGenerated) by AppRoleName, Target"""
        data = read(
            "api.loganalytics.azure.com",
            "/v1/workspaces/" + quote(profile["workspace"], safe="") + "/query",
            auth,
            {"query": query},
        )
        if "error" in data:
            raise ValueError("Partial")
        for role, target, stamp in data["tables"][0]["rows"]:
            origin = profile["roles"].get(role)
            target_name = hosts.get(target.split(":")[0].lower())
            if origin and target_name:
                facts["calls"][origin + "|" + target_name] = stamp

    def repository(repo):
        pat = os.environ["AZURE_DEVOPS_EXT_PAT"]
        auth = "Basic " + base64.b64encode((":" + pat).encode()).decode()
        path = (
            "/"
            + "/".join(quote(profile[k], safe="") for k in ("organization", "project"))
            + "/_apis/git/repositories/"
            + quote(repo, safe="")
        )

        def get(route):
            return read("dev.azure.com", path + route + "&api-version=7.1", auth)

        branch = get("?includeLinks=false")["defaultBranch"]
        ref = next(
            (
                r
                for r in get("/refs?filter=" + quote(branch.removeprefix("refs/")))["value"]
                if r["name"] == branch
            ),
            None,
        )
        if not ref:
            raise ValueError("No branch")
        sha = ref["objectId"]
        files = get(
            "/items?recursionLevel=Full&versionDescriptor.versionType=commit&versionDescriptor.version="
            + sha
        )
        facts["source"][repo] = {"sha": sha, "files": {i["path"] for i in files["value"]}}

    with ThreadPoolExecutor(max_workers=5) as pool:
        tasks = [
            pool.submit(attempt, repo, lambda r=repo: repository(r))
            for repo in profile["repositories"]
        ]

        if arm and not attempt("Container Apps", inventory):
            facts["inventory"].clear()
        attempt("Dependency logs", traces)
        for task in tasks:
            task.result()
    facts["unavailable"].sort()
    return facts
