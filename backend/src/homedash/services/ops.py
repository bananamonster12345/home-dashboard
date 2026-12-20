"""Project control operations, shared by the REST API and confirmed Claude actions.

Every call is validated against the registry here, whoever asked for it, and audited.
"""

from __future__ import annotations

from typing import Any, Literal

from ..db import Database
from ..registry import Registry
from ..security import audit, log_activity
from .docker_svc import DockerService
from .process_svc import ProcessManager

Action = Literal["start", "stop", "restart"]
TargetKind = Literal["process", "compose"]


class OpError(Exception):
    pass


class ProjectOps:
    def __init__(self, db: Database, registry: Registry, docker: DockerService,
                 procs: ProcessManager):
        self.db, self.registry, self.docker, self.procs = db, registry, docker, procs

    def run(self, *, project_id: str, kind: TargetKind, target_id: str, action: Action,
            actor: str) -> dict[str, Any]:
        params = {"project_id": project_id, "kind": kind, "target_id": target_id,
                  "action": action}
        try:
            project = self.registry.get(project_id)
        except KeyError:
            audit(self.db, actor=actor, action=f"project.{action}", target=project_id,
                  params=params, decision="denied", result="unknown project")
            raise OpError(f"unknown project {project_id!r}") from None
        if action not in ("start", "stop", "restart"):
            raise OpError(f"action {action!r} not allowed")
        try:
            if kind == "process":
                proc = project.process(target_id)
                if action == "start":
                    out = self.procs.start(project, proc)
                elif action == "stop":
                    out = self.procs.stop(project, proc)
                else:
                    self.procs.stop(project, proc)
                    out = self.procs.start(project, proc)
                label = proc.label
            elif kind == "compose":
                services = None if target_id == "*" else [target_id]
                r = self.docker.compose_action(project, action, services)
                if not r.ok:
                    raise OpError(r.error or r.stderr.strip()[-800:] or "docker compose failed")
                out = {"output": (r.stdout + r.stderr)[-2000:]}
                label = "all containers" if target_id == "*" else f"container {target_id}"
            else:
                raise OpError(f"unknown target kind {kind!r}")
        except KeyError:
            audit(self.db, actor=actor, action=f"project.{action}", target=project_id,
                  params=params, decision="denied", result="target not registered")
            raise OpError(f"{target_id!r} is not a registered {kind} of {project_id}") from None
        except (PermissionError, RuntimeError, FileNotFoundError, OpError) as e:
            audit(self.db, actor=actor, action=f"project.{action}", target=project_id,
                  params=params, decision="error", result=str(e)[:500])
            raise OpError(str(e)) from None
        audit(self.db, actor=actor, action=f"project.{action}", target=project_id,
              params=params, decision="allowed", result="ok")
        kind_map = {"start": "launch", "stop": "shutdown", "restart": "launch"}
        log_activity(self.db, kind_map[action], f"{project.name}: {action} {label}",
                     project_id, {"actor": actor, **params})
        return {"ok": True, **out}

    # ---- one-click launch / stop: support services first, then the app processes ----
    def launch(self, *, project_id: str, actor: str) -> dict[str, Any]:
        """Start the project's registered containers, then every registered process that is
        stopped. Only what projects.yaml declares is touched; each step is audited by run()."""
        project = self._project(project_id, "launch", actor)
        steps: list[dict[str, Any]] = []
        if project.compose and project.compose.services:
            try:
                self.run(project_id=project_id, kind="compose", target_id="*", action="start",
                         actor=actor)
                steps.append({"target": "containers", "ok": True,
                              "detail": ", ".join(project.compose.services)})
            except OpError as e:
                steps.append({"target": "containers", "ok": False, "detail": str(e)})
                # The apps need these services; starting them anyway would only fail later.
                return {"ok": False, "steps": steps}
        for proc in project.processes:
            if self.procs.status(project, proc)["state"] != "stopped":
                steps.append({"target": proc.label, "ok": True, "detail": "already running"})
                continue
            try:
                out = self.run(project_id=project_id, kind="process", target_id=proc.id,
                               action="start", actor=actor)
                steps.append({"target": proc.label, "ok": True, "detail": f"pid {out.get('pid')}",
                              "web_url": proc.web_url})
            except OpError as e:
                steps.append({"target": proc.label, "ok": False, "detail": str(e)})
        return {"ok": all(s["ok"] for s in steps), "steps": steps}

    def shutdown(self, *, project_id: str, actor: str) -> dict[str, Any]:
        """Stop the processes the dashboard started, then the project's containers."""
        project = self._project(project_id, "shutdown", actor)
        steps: list[dict[str, Any]] = []
        for proc in project.processes:
            if not self.procs.status(project, proc)["managed"]:
                continue
            try:
                self.run(project_id=project_id, kind="process", target_id=proc.id,
                         action="stop", actor=actor)
                steps.append({"target": proc.label, "ok": True, "detail": "stopped"})
            except OpError as e:
                steps.append({"target": proc.label, "ok": False, "detail": str(e)})
        if project.compose and project.compose.services:
            try:
                self.run(project_id=project_id, kind="compose", target_id="*", action="stop",
                         actor=actor)
                steps.append({"target": "containers", "ok": True, "detail": "stopped"})
            except OpError as e:
                steps.append({"target": "containers", "ok": False, "detail": str(e)})
        return {"ok": all(s["ok"] for s in steps), "steps": steps}

    def _project(self, project_id: str, action: str, actor: str):
        try:
            return self.registry.get(project_id)
        except KeyError:
            audit(self.db, actor=actor, action=f"project.{action}", target=project_id,
                  params={"project_id": project_id}, decision="denied", result="unknown project")
            raise OpError(f"unknown project {project_id!r}") from None
