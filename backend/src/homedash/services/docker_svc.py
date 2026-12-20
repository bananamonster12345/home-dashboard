"""Docker integration through the Docker CLI, limited to registered compose services.

Why the CLI and not the Engine socket: the backend runs on the host as the user, so it has
exactly the user's Docker rights and no more. Mounting the Docker socket into a container
would hand that container root-equivalent access to the machine.
"""

from __future__ import annotations

import json
from typing import Any, Literal

from ..registry import ProjectConfig
from .runner import Result, run

ComposeVerb = Literal["start", "stop", "restart"]


class DockerService:
    def __init__(self, docker_bin: str = "docker"):
        self.bin = docker_bin

    # ------------------------------------------------------------- engine
    def engine(self) -> dict[str, Any]:
        r = run([self.bin, "version", "--format", "{{json .}}"], timeout=10)
        if not r.ok:
            return {"available": False, "error": r.error or r.stderr.strip()[:300]}
        try:
            v = json.loads(r.stdout)
            return {"available": True, "client": v.get("Client", {}).get("Version"),
                    "server": (v.get("Server") or {}).get("Version")}
        except json.JSONDecodeError:
            return {"available": True, "client": None, "server": None}

    def containers(self) -> dict[str, Any]:
        r = run([self.bin, "ps", "-a", "--no-trunc", "--format", "{{json .}}"], timeout=15)
        if not r.ok:
            return {"available": False, "error": r.error or r.stderr.strip()[:300], "items": []}
        items = [json.loads(line) for line in r.stdout.splitlines() if line.strip()]
        stats = self._stats()
        out = []
        for c in items:
            labels = _labels(c.get("Labels", ""))
            s = stats.get(c.get("ID", "")[:12]) or stats.get(c.get("Names", ""))
            out.append({
                "id": c.get("ID", "")[:12], "name": c.get("Names"), "image": c.get("Image"),
                "state": c.get("State"), "status": c.get("Status"), "ports": c.get("Ports"),
                "compose_project": labels.get("com.docker.compose.project"),
                "compose_service": labels.get("com.docker.compose.service"),
                "compose_dir": labels.get("com.docker.compose.project.working_dir"),
                "cpu": s.get("CPUPerc") if s else None, "mem": s.get("MemUsage") if s else None,
                "mem_pct": s.get("MemPerc") if s else None,
            })
        return {"available": True, "items": out}

    def _stats(self) -> dict[str, dict[str, str]]:
        r = run([self.bin, "stats", "--no-stream", "--format", "{{json .}}"], timeout=20)
        if not r.ok:
            return {}
        out: dict[str, dict[str, str]] = {}
        for line in r.stdout.splitlines():
            if line.strip():
                d = json.loads(line)
                out[d.get("ID", "")[:12]] = d
                out[d.get("Name", "")] = d
        return out

    # ------------------------------------------------------------- compose
    def _compose(self, p: ProjectConfig, *args: str, timeout: float = 120) -> Result:
        assert p.compose is not None
        compose_file = p.resolve_inside(p.compose.file)
        return run([self.bin, "compose", "-f", str(compose_file), "--project-directory",
                    str(p.root), *args], cwd=p.root, timeout=timeout)

    def _check_services(self, p: ProjectConfig, services: list[str] | None) -> list[str]:
        if p.compose is None:
            raise PermissionError(f"{p.id} has no registered compose file")
        allowed = p.compose.services
        chosen = services or allowed
        bad = [s for s in chosen if s not in allowed]
        if bad:
            raise PermissionError(f"services not allowlisted for {p.id}: {bad}")
        return chosen

    def compose_status(self, p: ProjectConfig) -> dict[str, Any]:
        if p.compose is None:
            return {"configured": False, "services": []}
        r = self._compose(p, "ps", "-a", "--format", "json", timeout=20)
        if not r.ok:
            return {"configured": True, "available": False,
                    "error": r.error or r.stderr.strip()[:300], "services": []}
        rows: list[dict[str, Any]] = []
        text = r.stdout.strip()
        if text.startswith("["):
            rows = json.loads(text)
        else:
            rows = [json.loads(line) for line in text.splitlines() if line.strip()]
        by_service = {row.get("Service"): row for row in rows}
        services = []
        for s in p.compose.services:
            row = by_service.get(s)
            services.append({
                "service": s,
                "container": row.get("Name") if row else None,
                "state": row.get("State") if row else "not created",
                "health": row.get("Health") if row else None,
                "status": row.get("Status") if row else None,
                "ports": row.get("Publishers") if row else None,
            })
        return {"configured": True, "available": True, "services": services}

    def compose_action(self, p: ProjectConfig, verb: ComposeVerb,
                       services: list[str] | None = None) -> Result:
        chosen = self._check_services(p, services)
        if verb == "start":
            return self._compose(p, "up", "-d", *chosen)
        if verb == "stop":
            return self._compose(p, "stop", *chosen)
        if verb == "restart":
            return self._compose(p, "restart", *chosen)
        raise PermissionError(f"verb {verb!r} not allowed")

    def compose_logs(self, p: ProjectConfig, service: str, tail: int = 200) -> Result:
        self._check_services(p, [service])
        tail = max(1, min(int(tail), 2000))
        return self._compose(p, "logs", "--no-color", "--tail", str(tail), service, timeout=20)

    def compose_config(self, p: ProjectConfig) -> dict[str, Any]:
        """The compose file as written, plus docker's resolved view if Docker is reachable."""
        if p.compose is None:
            return {"configured": False}
        path = p.resolve_inside(p.compose.file)
        raw = path.read_text(encoding="utf-8", errors="replace") if path.is_file() else None
        return {"configured": True, "file": str(path), "raw": raw,
                "allowed_services": p.compose.services}


def _labels(s: str) -> dict[str, str]:
    out = {}
    for part in s.split(","):
        if "=" in part:
            k, _, v = part.partition("=")
            out[k] = v
    return out
