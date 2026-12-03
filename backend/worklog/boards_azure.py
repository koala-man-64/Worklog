"""Reads Azure Boards work item states for `worklog boards sync`, from the command line alone.

The person's own Azure CLI sign-in supplies the access token, so Worklog stores no Azure
credential. The token goes only to an organization address boards.parse_link gives, never to a
redirect, and never to the output. Any failure to read is an error: a state Azure did not give
is never taken to mean nothing changed.
"""

from __future__ import annotations

import http.client
import json
import shutil
import subprocess
from collections.abc import Callable
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import HTTPRedirectHandler, Request, build_opener

from .boards import CATEGORIES, is_organization

# Azure DevOps' own application ID, the resource an Azure CLI token for it names.
AZURE_DEVOPS_RESOURCE = "499b84ac-1321-427f-aa17-267ca6975798"
API_VERSION = "7.1"
BATCH = 200  # the most IDs one workitemsbatch request takes
FIELDS = ["System.Id", "System.State", "System.WorkItemType", "System.TeamProject", "System.ChangedDate"]
TIMEOUT = 30
RESPONSE_LIMIT = 5_000_000

# (url, token, body) -> the JSON answer; a body of None is a GET.
Send = Callable[[str, str, dict[str, Any] | None], Any]


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req: Any, fp: Any, code: int, msg: str, headers: Any, newurl: str) -> None:
        return None


def azure_cli_token() -> str:
    """An Azure DevOps access token from the person's Azure CLI sign-in."""
    executable = shutil.which("az")
    if executable is None:
        raise RuntimeError("The Azure CLI (az) is not installed or not on PATH; boards sync reads Azure Boards with its sign-in")
    if Path(executable).resolve().parent == Path.cwd().resolve():
        # Windows looks in the current directory first: never take a sign-in from a file found there.
        raise RuntimeError("Refusing the az found in the current directory; run boards sync from another directory")
    try:
        done = subprocess.run(
            [executable, "account", "get-access-token", "--resource", AZURE_DEVOPS_RESOURCE,
             "--query", "accessToken", "--output", "tsv"],
            capture_output=True, text=True, timeout=120, check=False)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise RuntimeError("The Azure CLI did not return an access token: " + type(exc).__name__) from exc
    token = done.stdout.strip()
    if done.returncode != 0 or not token or any(character.isspace() for character in token):
        raise RuntimeError("The Azure CLI has no usable sign-in for Azure DevOps; run `az login` and try again")
    return token


def send_json(url: str, token: str, body: dict[str, Any] | None = None) -> Any:
    """One JSON request to Azure DevOps with the token, refusing redirects: a POST of body, or a GET."""
    request = Request(url, data=None if body is None else json.dumps(body).encode(),
                      method="GET" if body is None else "POST",
                      headers={"Authorization": "Bearer " + token, "Content-Type": "application/json",
                               "Accept": "application/json"})
    try:
        with build_opener(_NoRedirect()).open(request, timeout=TIMEOUT) as response:
            status, kind, raw = response.status, response.headers.get_content_type(), response.read(RESPONSE_LIMIT + 1)
    except HTTPError as exc:
        hint = "; run `az login` and check your access to the organization" if exc.code in {401, 403} else ""
        raise RuntimeError(f"Azure DevOps answered HTTP {exc.code}{hint}") from exc
    except (URLError, OSError, http.client.HTTPException) as exc:
        raise RuntimeError("Azure DevOps could not be reached: " + type(exc).__name__) from exc
    # A sign-in page arrives as 203 with HTML when Azure DevOps does not accept the token.
    if status != 200 or kind != "application/json" or len(raw) > RESPONSE_LIMIT:
        raise RuntimeError(f"Azure DevOps did not return JSON (HTTP {status}); run `az login` and try again")
    try:
        return json.loads(raw)
    except ValueError as exc:
        raise RuntimeError("Azure DevOps returned an unreadable answer") from exc


def _categories(organization: str, project: str, kind: str, token: str, send: Send) -> dict[str, str]:
    """The category of each state one work item type has in one project, by state name."""
    answer = send(f"{organization}/{quote(project, safe='')}/_apis/wit/workitemtypes/{quote(kind, safe='')}/states"
                  f"?api-version={API_VERSION}", token, None)
    values = answer.get("value") if isinstance(answer, dict) else None
    if not isinstance(values, list) or not values:
        raise RuntimeError(f"Azure DevOps returned no states for {kind} in {project}")
    found: dict[str, str] = {}
    for value in values:
        name, category = (value.get("name"), value.get("category")) if isinstance(value, dict) else (None, None)
        if not isinstance(name, str) or category not in CATEGORIES:
            raise RuntimeError(f"Azure DevOps returned an unexpected state for {kind} in {project}")
        found[name] = category
    return found


def fetch_states(organization: str, ids: list[int], token: str, *, send: Send = send_json) -> dict[int, dict[str, str]]:
    """The state of each of these Boards items in one organization:
    {id: {state,category,workItemType,changedAt}}.

    `category` is what Azure DevOps says the state means (Proposed, InProgress, Resolved, Completed
    or Removed), read from the item's own type and project, so a custom state is never guessed from
    its name. An ID Azure DevOps does not return (deleted, or out of the person's reach) is left
    out, for the caller to report. Anything else unexpected in an answer is an error.
    """
    if not is_organization(organization):
        raise RuntimeError("Not an Azure DevOps organization address; no token was sent")
    read: dict[int, dict[str, str]] = {}
    wanted = sorted(set(ids))
    for start in range(0, len(wanted), BATCH):
        chunk = wanted[start:start + BATCH]
        answer = send(f"{organization}/_apis/wit/workitemsbatch?api-version={API_VERSION}", token,
                      {"ids": chunk, "fields": FIELDS, "errorPolicy": "Omit"})
        values = answer.get("value") if isinstance(answer, dict) else None
        if not isinstance(values, list):
            raise RuntimeError("Azure DevOps returned an unexpected answer for work items")
        for value in values:
            if value is None:
                continue  # errorPolicy Omit: an item that could not be read
            fields = value.get("fields") if isinstance(value, dict) else None
            identity = value.get("id") if isinstance(value, dict) else None
            if isinstance(identity, bool) or not isinstance(identity, int) or not isinstance(fields, dict) or identity not in chunk:
                raise RuntimeError("Azure DevOps returned an unexpected work item")
            state, kind, project = fields.get("System.State"), fields.get("System.WorkItemType"), fields.get("System.TeamProject")
            if (not isinstance(state, str) or not isinstance(kind, str) or not isinstance(project, str)
                    or not state.strip() or not kind.strip() or not project.strip()):
                raise RuntimeError(f"Azure DevOps returned no state, type or project for work item {identity}")
            read[identity] = {"state": state, "workItemType": kind, "project": project,
                              "changedAt": str(fields.get("System.ChangedDate") or "")}
    categories: dict[tuple[str, str], dict[str, str]] = {}
    found: dict[int, dict[str, str]] = {}
    for identity, item in read.items():
        key = (item["project"], item["workItemType"])
        if key not in categories:
            categories[key] = _categories(organization, *key, token, send)
        category = categories[key].get(item["state"])
        if category is None:
            raise RuntimeError(f"Azure DevOps lists no state {item['state']!r} for work item {identity}'s type")
        found[identity] = {"state": item["state"], "category": category, "workItemType": item["workItemType"],
                           "changedAt": item["changedAt"]}
    return found
