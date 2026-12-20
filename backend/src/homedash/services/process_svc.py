"""Host processes declared in the registry (e.g. `uv run my-app`).

Both projects run their apps on the host, not in Docker (only OPA/Postgres are containers),
so "launch the project" means starting a registered argv in the project directory.
"""

from __future__ import annotations

import json
import os
import signal
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

from ..registry import ProcessConfig, ProjectConfig
from .runner import run

IS_WINDOWS = sys.platform.startswith("win")


def port_open(port: int, host: str = "127.0.0.1", timeout: float = 0.3) -> bool:
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


def http_ok(url: str, timeout: float = 1.5) -> tuple[bool, int | None]:
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "home-dashboard"})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return 200 <= r.status < 400, r.status
    except urllib.error.HTTPError as e:
        return False, e.code
    except (urllib.error.URLError, OSError, ValueError):
        return False, None


def _pid_alive(pid: int) -> bool:
    if IS_WINDOWS:
        r = run(["tasklist", "/FI", f"PID eq {pid}", "/NH"], timeout=5)
        return str(pid) in r.stdout
    try:
        os.kill(pid, 0)
    except OSError:
        return False
    return True


class ProcessManager:
    def __init__(self, state_dir: Path):
        self.state_dir = state_dir
        self.state_file = state_dir / "processes.json"
        self._lock = threading.Lock()
        self._procs: dict[str, subprocess.Popen] = {}

    # --------------------------------------------------------- state file
    def _load(self) -> dict[str, dict[str, Any]]:
        if self.state_file.is_file():
            try:
                return json.loads(self.state_file.read_text())
            except json.JSONDecodeError:
                return {}
        return {}

    def _save(self, state: dict[str, dict[str, Any]]) -> None:
        self.state_file.write_text(json.dumps(state, indent=2))

    @staticmethod
    def key(project: ProjectConfig, proc: ProcessConfig) -> str:
        return f"{project.id}:{proc.id}"

    def log_path(self, project: ProjectConfig, proc: ProcessConfig) -> Path:
        return self.state_dir / f"{project.id}__{proc.id}.log"

    # --------------------------------------------------------- operations
    def status(self, project: ProjectConfig, proc: ProcessConfig) -> dict[str, Any]:
        st = self._load().get(self.key(project, proc))
        managed = False
        if st:
            p = self._procs.get(self.key(project, proc))
            managed = (p.poll() is None) if p else _pid_alive(int(st["pid"]))
        listening = port_open(proc.port) if proc.port else None
        healthy, code = (http_ok(proc.health_url) if proc.health_url and listening else (None, None))
        if managed:
            state = "running"
        elif listening:
            state = "running (external)"  # something we did not start holds the port
        else:
            state = "stopped"
        return {
            "id": proc.id, "label": proc.label, "state": state, "managed": managed,
            "pid": st["pid"] if (st and managed) else None,
            "started_at": st.get("started_at") if (st and managed) else None,
            "port": proc.port, "listening": listening, "healthy": healthy, "http_status": code,
            "web_url": proc.web_url, "argv": proc.argv, "requires": proc.requires,
        }

    def start(self, project: ProjectConfig, proc: ProcessConfig) -> dict[str, Any]:
        with self._lock:
            cur = self.status(project, proc)
            if cur["state"] != "stopped":
                raise RuntimeError(f"{proc.label} is already {cur['state']}")
            if not project.root.is_dir():
                raise FileNotFoundError(f"project directory not found: {project.root}")
            log = self.log_path(project, proc).open("ab")
            log.write(f"\n=== start {time.strftime('%Y-%m-%d %H:%M:%S')} {proc.argv}\n".encode())
            log.flush()
            env = {**os.environ, **proc.env}
            kwargs: dict[str, Any] = {}
            if IS_WINDOWS:
                kwargs["creationflags"] = (subprocess.CREATE_NEW_PROCESS_GROUP
                                           | subprocess.CREATE_NO_WINDOW)
            else:
                kwargs["start_new_session"] = True
            p = subprocess.Popen(
                proc.argv, cwd=project.root, stdout=log, stderr=subprocess.STDOUT,
                stdin=subprocess.DEVNULL, env=env, **kwargs,
            )
            self._procs[self.key(project, proc)] = p
            state = self._load()
            state[self.key(project, proc)] = {"pid": p.pid,
                                              "started_at": time.strftime("%Y-%m-%dT%H:%M:%S")}
            self._save(state)
            return {"pid": p.pid}

    def stop(self, project: ProjectConfig, proc: ProcessConfig) -> dict[str, Any]:
        with self._lock:
            k = self.key(project, proc)
            st = self._load().get(k)
            if not st:
                raise RuntimeError(f"{proc.label} was not started by the dashboard; stop it where "
                                   "it was started")
            pid = int(st["pid"])
            if IS_WINDOWS:
                run(["taskkill", "/PID", str(pid), "/T", "/F"], timeout=15)
            else:
                try:
                    os.killpg(pid, signal.SIGTERM)
                except ProcessLookupError:
                    pass
            p = self._procs.pop(k, None)
            if p:
                try:
                    p.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    if not IS_WINDOWS:
                        os.killpg(pid, signal.SIGKILL)
            state = self._load()
            state.pop(k, None)
            self._save(state)
            return {"stopped": pid}

    def logs(self, project: ProjectConfig, proc: ProcessConfig, tail: int = 200) -> str:
        path = self.log_path(project, proc)
        if not path.is_file():
            return ""
        tail = max(1, min(int(tail), 2000))
        with path.open("rb") as f:
            f.seek(0, 2)
            size = f.tell()
            f.seek(max(0, size - 256_000))
            lines = f.read().decode("utf-8", errors="replace").splitlines()
        return "\n".join(lines[-tail:])
