"""CLI routes for reading roadmap to-do lists."""

import io
import json
from urllib.parse import parse_qs, urlsplit

import pytest
from worklog import cli

ROADMAP_ID = "11111111-1111-4111-8111-111111111111"
LIST_ID = "22222222-2222-4222-8222-222222222222"
TOKEN = "private-agent-token"


@pytest.fixture
def transport(monkeypatch):
    captured = []
    monkeypatch.setattr(cli, "_stored_token", lambda _path: TOKEN)

    def respond(request, **kwargs):
        captured.append(request)
        return io.BytesIO(json.dumps({"items": [], "total": 0, "limit": 50, "offset": 0}).encode("ascii"))

    monkeypatch.setattr(cli, "_open", respond)
    return captured


def test_todo_list_cli_passes_archived_filter_and_paging(transport, capsys):
    assert cli.main([
        "agent", "--as", "todo-tests", "roadmap", "todo-lists", ROADMAP_ID,
        "--archived", "--limit", "7", "--offset", "3",
    ]) == 0
    capsys.readouterr()
    request = transport[-1]
    parsed = urlsplit(request.full_url)
    assert (request.method, parsed.path) == ("GET", f"/api/v1/roadmaps/{ROADMAP_ID}/todo-lists")
    assert parse_qs(parsed.query) == {
        "archived": ["true"], "limit": ["7"], "offset": ["3"],
    }
    assert request.get_header("Authorization") == "Bearer " + TOKEN


def test_todo_list_cli_reads_one_list_by_id(transport, capsys):
    assert cli.main(["agent", "--as", "todo-tests", "roadmap", "todo-list", LIST_ID]) == 0
    capsys.readouterr()
    request = transport[-1]
    parsed = urlsplit(request.full_url)
    assert (request.method, parsed.path, parsed.query) == ("GET", f"/api/v1/todo-lists/{LIST_ID}", "")
    assert request.get_header("Authorization") == "Bearer " + TOKEN
