from __future__ import annotations

from conftest import free_port

from homedash import desktop
from homedash.config import Settings
from homedash.security import hash_password


def test_backend_starts_and_stops_in_process(tmp_path, monkeypatch):
    port = free_port()
    reg = tmp_path / "projects.yaml"
    reg.write_text("projects: []\n")
    s = Settings(data_dir=tmp_path / "data", registry_path=reg,
                 password_hash=hash_password("x" * 12, n=2**10), port=port)
    s.data_dir.mkdir()
    s.logs_dir.mkdir()
    b = desktop.Backend(s)
    b.start()
    assert desktop.wait_healthy(f"http://127.0.0.1:{port}/api/health", 15)
    b.stop()
    assert not desktop._get_ok(f"http://127.0.0.1:{port}/api/health", timeout=0.5)


def test_dependency_autostart_can_be_disabled(tmp_path, monkeypatch):
    monkeypatch.setenv("HOMEDASH_AUTOSTART_DOCKER", "0")
    monkeypatch.setenv("HOMEDASH_AUTOSTART_OLLAMA", "0")
    s = Settings(data_dir=tmp_path, registry_path=tmp_path / "none.yaml")
    assert desktop.ensure_docker(s).startswith("skipped")
    assert desktop.ensure_ollama(s).startswith("skipped")


def test_missing_docker_is_reported_not_fatal(tmp_path, monkeypatch):
    monkeypatch.delenv("HOMEDASH_AUTOSTART_DOCKER", raising=False)
    s = Settings(data_dir=tmp_path, registry_path=tmp_path / "none.yaml",
                 docker_bin=str(tmp_path / "no-such-docker"))
    assert "not" in desktop.ensure_docker(s)


def test_backup_and_restore_roundtrip(tmp_path):
    import sqlite3

    from homedash.backup import backup, restore
    db = tmp_path / "homedash.sqlite"
    con = sqlite3.connect(db)
    con.execute("CREATE TABLE t (v TEXT)")
    con.execute("INSERT INTO t VALUES ('kept')")
    con.commit()
    con.close()
    snaps = [backup(db, tmp_path / "bk", keep=2) for _ in range(3)]
    assert all(snaps) and len(list((tmp_path / "bk").glob("homedash-*.sqlite"))) <= 2
    con = sqlite3.connect(db)
    con.execute("DELETE FROM t")
    con.commit()
    con.close()
    prev = restore(snaps[-1], db)
    assert prev and prev.is_file()
    assert sqlite3.connect(db).execute("SELECT v FROM t").fetchall() == [("kept",)]


def test_backend_stays_up_while_window_polls(tmp_path, monkeypatch):
    import threading
    import time
    import urllib.request
    port = free_port()
    reg = tmp_path / "projects.yaml"
    reg.write_text("projects: []\n")
    s = Settings(data_dir=tmp_path / "data", registry_path=reg,
                 password_hash=hash_password("x" * 12, n=2**10), port=port)
    s.data_dir.mkdir()
    s.logs_dir.mkdir()
    monkeypatch.setattr(desktop, "IDLE_SECONDS", 1.5)
    b = desktop.Backend(s)
    b.start()
    assert desktop.wait_healthy(f"http://127.0.0.1:{port}/api/health", 15)

    def poll():
        for _ in range(4):
            urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health").read()
            time.sleep(0.5)
    t0 = time.monotonic()
    threading.Thread(target=poll).start()
    desktop.wait_until_idle(b)
    assert time.monotonic() - t0 >= 2.5  # waited through the polling, then for the idle gap
    b.stop()


def test_runner_hides_console_windows_on_windows():
    import subprocess
    import sys

    from homedash.services import runner
    expected = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
    assert runner._NO_WINDOW == expected


def test_stale_backend_detection(tmp_path, monkeypatch):
    port = free_port()
    reg = tmp_path / "projects.yaml"
    reg.write_text("projects: []\n")
    s = Settings(data_dir=tmp_path / "data", registry_path=reg,
                 password_hash=hash_password("x" * 12, n=2**10), port=port)
    s.data_dir.mkdir()
    s.logs_dir.mkdir()
    b = desktop.Backend(s)
    b.start()
    base = f"http://127.0.0.1:{port}"
    try:
        assert desktop.wait_healthy(f"{base}/api/health", 15)
        h = desktop._health(base)
        assert h["code"] and h["pid"]
        # Same code on disk: reuse it.
        assert desktop.replace_stale_backend(base) is False
        # Code changed on disk, but the pid is our own process: never kill ourselves.
        boxes = []
        monkeypatch.setattr("homedash.buildstamp.code_stamp", lambda: "different")
        monkeypatch.setattr(desktop, "message_box", boxes.append)
        assert desktop.replace_stale_backend(base) is False
        assert boxes and "older copy" in boxes[0]
    finally:
        b.stop()
