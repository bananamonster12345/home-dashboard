"""Aggregated project state, built only from things that can be checked."""

from __future__ import annotations

import re
import tomllib
from concurrent.futures import ThreadPoolExecutor
from typing import Any

from ..db import Database
from ..registry import ProjectConfig
from .docker_svc import DockerService
from .git_svc import GitService
from .process_svc import ProcessManager


def read_version(p: ProjectConfig) -> dict[str, Any]:
    if not p.version_file:
        return {"value": None, "source": None}
    try:
        path = p.resolve_inside(p.version_file)
        if path.suffix == ".toml":
            data = tomllib.loads(path.read_text(encoding="utf-8"))
            v = (data.get("project") or {}).get("version")
            return {"value": v, "source": p.version_file}
        if path.name == "package.json":
            import json
            return {"value": json.loads(path.read_text()).get("version"), "source": p.version_file}
    except (OSError, ValueError, PermissionError):
        pass
    return {"value": None, "source": p.version_file}


def roadmap_progress(p: ProjectConfig) -> dict[str, Any] | None:
    """Count done/total phases in the roadmap file. Recognises table rows or list items marked
    with ✅ / [x] versus [ ]. Returns None when there is no roadmap or nothing to count, so the
    UI shows 'no evidence' instead of a made-up percentage."""
    if not p.context.roadmap:
        return None
    try:
        text = p.resolve_inside(p.context.roadmap).read_text(encoding="utf-8", errors="replace")
    except (OSError, PermissionError):
        return None
    done = total = 0
    items: list[dict[str, Any]] = []
    for line in text.splitlines():
        s = line.strip()
        m_tbl = re.match(r"^\|\s*\*{0,2}([^|]+?)\*{0,2}\s*\|", s)
        if s.startswith("|") and m_tbl and not set(m_tbl.group(1)) <= set("-: ") and \
                m_tbl.group(1).strip().lower() not in {"phase", "step"}:
            name = m_tbl.group(1).replace("**", "").strip()
            cells = [c.strip().lower() for c in s.strip("|").split("|")]
            is_done = "✅" in s or "done" in cells
            total += 1
            done += int(bool(is_done))
            items.append({"name": name.replace("✅", "").strip(), "done": bool(is_done)})
        elif re.match(r"^[-*]\s+\[( |x|X)\]", s):
            is_done = s[3].lower() == "x"
            total += 1
            done += int(is_done)
            items.append({"name": s[6:].strip(), "done": is_done})
    if total == 0:
        return None
    return {"done": done, "total": total, "source": p.context.roadmap, "items": items}


class ProjectsService:
    def __init__(self, db: Database, docker: DockerService, git: GitService,
                 procs: ProcessManager):
        self.db, self.docker, self.git, self.procs = db, docker, git, procs

    def runtime(self, p: ProjectConfig) -> dict[str, Any]:
        compose = self.docker.compose_status(p)
        processes = [self.procs.status(p, pr) for pr in p.processes]
        running_services = [s for s in compose.get("services", []) if s.get("state") == "running"]
        running_procs = [x for x in processes if x["state"] != "stopped"]
        return {
            "compose": compose, "processes": processes,
            "running": bool(running_services or running_procs),
            "summary": f"{len(running_procs)}/{len(processes)} processes, "
                       f"{len(running_services)}/{len(compose.get('services', []))} containers",
        }

    def task_counts(self, project_id: str) -> dict[str, int]:
        rows = self.db.all("SELECT status, COUNT(*) AS n FROM tasks WHERE project_id = ? "
                           "GROUP BY status", (project_id,))
        out = {"backlog": 0, "in_progress": 0, "blocked": 0, "done": 0}
        out.update({r["status"]: r["n"] for r in rows})
        return out

    def attention(self, p: ProjectConfig, git: dict[str, Any], runtime: dict[str, Any],
                  tasks: dict[str, int]) -> list[str]:
        reasons = []
        if not p.root.is_dir():
            reasons.append("project directory not found")
        if git.get("available") and git.get("content_changed_files"):
            reasons.append(f"{len(git['content_changed_files'])} uncommitted file(s) with "
                           "content changes")
        if git.get("ahead"):
            reasons.append(f"{git['ahead']} commit(s) not pushed")
        if tasks.get("blocked"):
            reasons.append(f"{tasks['blocked']} blocked task(s)")
        for pr in runtime["processes"]:
            if pr["state"] != "stopped" and pr.get("healthy") is False:
                reasons.append(f"{pr['label']} is up but its health check fails")
        p0 = self.db.one("SELECT COUNT(*) AS n FROM recommendations WHERE project_id = ? AND "
                         "status = 'open' AND priority = 'P0'", (p.id,))
        if p0 and p0["n"]:
            reasons.append(f"{p0['n']} open P0 recommendation(s)")
        return reasons

    def overview(self, p: ProjectConfig) -> dict[str, Any]:
        with ThreadPoolExecutor(max_workers=2) as ex:
            f_git = ex.submit(self.git.summary, p)
            f_rt = ex.submit(self.runtime, p)
            git, rt = f_git.result(), f_rt.result()
        tasks = self.task_counts(p.id)
        milestone = self.db.one(
            "SELECT milestone, MIN(due_date) AS due FROM tasks WHERE project_id = ? AND "
            "milestone IS NOT NULL AND status != 'done' GROUP BY milestone ORDER BY due LIMIT 1",
            (p.id,))
        return {
            "id": p.id, "name": p.name, "description": p.description, "path": p.path,
            "path_exists": p.root.is_dir(), "repo_url": p.repo_url, "stack": p.stack,
            "links": [link.model_dump() for link in p.links], "related": p.related,
            "version": read_version(p), "roadmap": roadmap_progress(p),
            "git": git, "runtime": rt, "tasks": tasks,
            "next_milestone": milestone,
            "attention": self.attention(p, git, rt, tasks),
        }
