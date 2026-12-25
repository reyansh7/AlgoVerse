"""Planted files, other users and other local pages get nothing from the pre-release review's paths."""
from __future__ import annotations

import os
import subprocess
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from algoverse.adapters import tools
from algoverse.adapters.gdbmi import _mi_quote
from algoverse.runtime import hub_client
from algoverse.viewer import service


def test_the_hub_does_not_import_from_the_current_directory(tmp_path, monkeypatch):
    seen = {}

    def fake_popen(args, **kwargs):
        seen["args"] = args
        raise RuntimeError("stop here")

    monkeypatch.setattr(subprocess, "Popen", fake_popen)
    with pytest.raises(RuntimeError):
        hub_client.ensure_hub(home=tmp_path)
    assert "-P" in seen["args"][:seen["args"].index("-m")]


def test_a_program_planted_in_the_current_directory_is_not_a_tool(tmp_path, monkeypatch):
    planted = tmp_path / ("avplanted.exe" if os.name == "nt" else "avplanted")
    planted.write_bytes(b"MZ")
    planted.chmod(0o755)
    monkeypatch.chdir(tmp_path)
    monkeypatch.delenv("NoDefaultCurrentDirectoryInExePath", raising=False)
    monkeypatch.setenv("PATH", str(tmp_path / "nowhere"))
    assert not [p for p, how in tools.which_all("avplanted") if how == "PATH"]
    monkeypatch.setenv("PATH", str(tmp_path))  # the user put it there on purpose
    assert [p for p, how in tools.which_all("avplanted") if how == "PATH"]


def test_another_users_standard_folder_is_not_probed(tmp_path, monkeypatch):
    (tmp_path / "gdb.exe").write_bytes(b"MZ")
    (tmp_path / "gdb").write_bytes(b"#!")
    monkeypatch.setenv("PATH", str(tmp_path / "nowhere"))
    monkeypatch.setattr(tools, "standard_roots", lambda name: [tmp_path])
    monkeypatch.setattr(tools, "toolchain_dirs", lambda: [])
    monkeypatch.setattr(tools, "_pinned", lambda *a: None)
    monkeypatch.setattr(tools, "_trusted_location", lambda path: False)
    assert tools.which_all("gdb") == []
    monkeypatch.setattr(tools, "_trusted_location", lambda path: True)
    assert tools.which_all("gdb")


def test_a_file_the_current_user_made_is_trusted(tmp_path):
    made = tmp_path / "tool.exe"
    made.write_bytes(b"MZ")
    assert tools._trusted_location(made)


def test_a_debugger_command_cannot_be_split_by_a_newline():
    with pytest.raises(ValueError):
        _mi_quote("a.cpp\nshell calc")


def test_the_decorator_opens_a_file_not_a_server(monkeypatch):
    opened: list[str] = []
    monkeypatch.setattr(service.webbrowser, "open", opened.append)
    monkeypatch.setattr(service, "ensure_viewer", lambda *a: pytest.fail("no server is needed"))
    doc = {"version": "0.1", "algorithm": "x</script>", "events": []}
    assert service.try_open_viewer(doc) is True
    page = Path(urllib.request.url2pathname(opened[0].split("file:", 1)[1]))
    assert opened[0].startswith("file:") and "x\\u003c/script>" in page.read_text(encoding="utf-8")


@pytest.fixture
def viewer():
    server = service.ViewerServer(("127.0.0.1", 0), service._ViewerHandler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield server.server_address[1]
    server.shutdown()
    server.server_close()


def test_another_local_page_cannot_replace_the_trace(viewer):
    request = urllib.request.Request(
        f"http://127.0.0.1:{viewer}{service._LOAD_PATH}", data=b'{"trace": {}}', method="POST",
        headers={"Content-Type": "application/json", "Origin": "http://localhost:5999"})
    with pytest.raises(urllib.error.HTTPError) as refused:
        urllib.request.urlopen(request, timeout=5)
    assert refused.value.code == 403


def test_the_latest_trace_is_not_written_through_a_guessable_name(tmp_path, monkeypatch):
    target = tmp_path / "cache.json"
    monkeypatch.setenv("ALGOVERSE_TRACE_CACHE", str(target))
    victim = tmp_path / "victim.txt"
    victim.write_text("keep")
    guessed = target.with_suffix(".tmp")
    guessed.write_text("untouched")
    service._write_trace_cache({"a": 1})
    assert guessed.read_text() == "untouched" and target.read_text() == '{"a": 1}'


def test_a_file_left_under_the_default_name_is_not_served(tmp_path, monkeypatch):
    """The default name holds only this process's number, so another user can create it first."""
    monkeypatch.delenv("ALGOVERSE_TRACE_CACHE", raising=False)
    monkeypatch.setattr(service.tempfile, "gettempdir", lambda: str(tmp_path))
    service.trace_cache_path().write_text('{"planted": true}', encoding="utf-8")
    assert service._read_trace_cache() is None
