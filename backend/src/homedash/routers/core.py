"""Auth, overview, projects, infrastructure, audit and settings endpoints."""

from __future__ import annotations

import json
import os
import re
import shutil
import sys
from concurrent.futures import ThreadPoolExecutor
from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field

from ..buildstamp import STAMP
from ..db import now_iso
from ..security import (
    SESSION_COOKIE,
    create_session,
    end_session,
    session_valid,
    verify_audit_chain,
    verify_password,
)

public = APIRouter(prefix="/api")
router = APIRouter(prefix="/api")


def svc(request: Request):
    return request.app.state.svc


def project_or_404(request: Request, project_id: str):
    try:
        return svc(request).registry.get(project_id)
    except KeyError:
        raise HTTPException(404, f"unknown project {project_id}") from None


# ------------------------------------------------------------------ auth

class LoginIn(BaseModel):
    password: str = Field(min_length=1, max_length=200)


@public.get("/health")
def health(request: Request):
    # code/pid let the desktop launcher replace a backend left running from before an update.
    return {"ok": True, "db": svc(request).db.ping(), "code": STAMP, "pid": os.getpid()}


@public.get("/auth/status")
def auth_status(request: Request):
    s = svc(request)
    return {"configured": bool(s.settings.password_hash),
            "logged_in": session_valid(s.db, request.cookies.get(SESSION_COOKIE))}


@public.post("/auth/login")
def login(body: LoginIn, request: Request, response: Response):
    s = svc(request)
    if not s.settings.password_hash:
        raise HTTPException(503, "No password configured. Run `uv run homedash hash-password` and "
                                 "put the result in .env as HOMEDASH_PASSWORD_HASH.")
    from ..security import audit
    if not verify_password(body.password, s.settings.password_hash):
        audit(s.db, actor="user", action="auth.login", decision="denied", result="bad password")
        raise HTTPException(401, "wrong password")
    token = create_session(s.db, s.settings.session_hours)
    response.set_cookie(SESSION_COOKIE, token, httponly=True, samesite="strict",
                        max_age=s.settings.session_hours * 3600, path="/")
    audit(s.db, actor="user", action="auth.login", decision="allowed")
    return {"ok": True}


@public.post("/auth/logout")
def logout(request: Request, response: Response):
    end_session(svc(request).db, request.cookies.get(SESSION_COOKIE))
    response.delete_cookie(SESSION_COOKIE, path="/")
    return {"ok": True}


# ------------------------------------------------------------------ overview

@router.get("/overview")
def overview(request: Request):
    s = svc(request)
    with ThreadPoolExecutor(max_workers=4) as ex:
        projects = list(ex.map(s.projects.overview, s.registry.projects))
    tasks = s.db.one("SELECT SUM(status != 'done') AS open, SUM(status = 'blocked') AS blocked, "
                     "SUM(status = 'in_progress') AS in_progress FROM tasks") or {}
    research = s.db.one("SELECT COUNT(*) AS n FROM research_projects WHERE stage < 10") or {}
    recs = s.db.all("SELECT * FROM recommendations WHERE status = 'open' ORDER BY priority, "
                    "id DESC LIMIT 20")
    for r in recs:
        r["evidence"] = json.loads(r["evidence"])
    return {
        "stats": {
            "projects": len(projects),
            "running": sum(1 for p in projects if p["runtime"]["running"]),
            "attention": sum(1 for p in projects if p["attention"]),
            "open_tasks": tasks.get("open") or 0,
            "blocked_tasks": tasks.get("blocked") or 0,
            "in_progress_tasks": tasks.get("in_progress") or 0,
            "research_active": research.get("n") or 0,
        },
        "projects": projects,
        "recommendations": recs,
        "activity": activity_feed(request, limit=40),
        "generated_at": now_iso(),
    }


@router.get("/activity")
def activity_feed(request: Request, limit: int = Query(50, ge=1, le=300)):
    s = svc(request)
    rows = s.db.all("SELECT * FROM activity ORDER BY ts DESC, id DESC LIMIT ?", (limit,))
    items = [{"ts": r["ts"], "kind": r["kind"], "project_id": r["project_id"],
              "title": r["title"], "detail": json.loads(r["detail"])} for r in rows]
    for p in s.registry.projects:
        for c in s.git.log(p, 15):
            items.append({"ts": c["date"], "kind": "commit", "project_id": p.id,
                          "title": c["subject"],
                          "detail": {"sha": c["short"], "files": c["files"],
                                     "insertions": c["insertions"], "deletions": c["deletions"]}})
    items.sort(key=lambda x: _ts_key(x["ts"]), reverse=True)
    return items[:limit]


def _ts_key(ts: str) -> str:
    from datetime import UTC, datetime
    try:
        return datetime.fromisoformat(ts).astimezone(UTC).isoformat()
    except ValueError:
        return ts


# ------------------------------------------------------------------ projects

@router.get("/projects")
def list_projects(request: Request):
    s = svc(request)
    with ThreadPoolExecutor(max_workers=4) as ex:
        return list(ex.map(s.projects.overview, s.registry.projects))


@router.get("/projects/{project_id}")
def get_project(project_id: str, request: Request):
    p = project_or_404(request, project_id)
    s = svc(request)
    ov = s.projects.overview(p)
    ov["processes_config"] = [pr.model_dump() for pr in p.processes]
    ov["compose_config"] = p.compose.model_dump() if p.compose else None
    ov["recent_activity"] = [a for a in activity_feed(request, 120)
                             if a["project_id"] == p.id][:25]
    return ov


class ControlIn(BaseModel):
    kind: Literal["process", "compose"]
    target_id: str = Field(min_length=1, max_length=80)
    action: Literal["start", "stop", "restart"]


@router.post("/projects/{project_id}/control")
def control(project_id: str, body: ControlIn, request: Request):
    project_or_404(request, project_id)
    return svc(request).ops.run(project_id=project_id, kind=body.kind,
                                target_id=body.target_id, action=body.action, actor="user")


@router.post("/projects/{project_id}/launch")
def launch(project_id: str, request: Request):
    """One click: registered containers first, then every registered app process."""
    project_or_404(request, project_id)
    return svc(request).ops.launch(project_id=project_id, actor="user")


@router.post("/projects/{project_id}/shutdown")
def shutdown(project_id: str, request: Request):
    project_or_404(request, project_id)
    return svc(request).ops.shutdown(project_id=project_id, actor="user")


@router.get("/projects/{project_id}/logs")
def logs(project_id: str, request: Request, kind: Literal["process", "compose"],
         target_id: str, tail: int = Query(200, ge=1, le=2000)):
    p = project_or_404(request, project_id)
    s = svc(request)
    if kind == "process":
        try:
            proc = p.process(target_id)
        except KeyError:
            raise HTTPException(404, "unknown process") from None
        return {"text": s.procs.logs(p, proc, tail)}
    r = s.docker.compose_logs(p, target_id, tail)
    if not r.ok:
        raise HTTPException(502, r.error or r.stderr[-500:])
    return {"text": r.stdout + r.stderr}


@router.get("/projects/{project_id}/compose")
def compose_config(project_id: str, request: Request):
    p = project_or_404(request, project_id)
    s = svc(request)
    return {**s.docker.compose_config(p), "status": s.docker.compose_status(p)}


@router.get("/projects/{project_id}/commits")
def commits(project_id: str, request: Request, n: int = Query(50, ge=1, le=200)):
    return svc(request).git.log(project_or_404(request, project_id), n)


@router.post("/projects/{project_id}/reindex")
def reindex(project_id: str, request: Request):
    return svc(request).context.reindex(project_or_404(request, project_id))


@router.get("/projects/{project_id}/files")
def files(project_id: str, request: Request):
    p = project_or_404(request, project_id)
    s = svc(request)
    if not s.context.files(p.id):
        s.context.reindex(p)
    return s.context.files(p.id)


@router.get("/projects/{project_id}/file")
def read_file(project_id: str, request: Request, path: str = Query(max_length=400)):
    p = project_or_404(request, project_id)
    return {"path": path, "text": svc(request).context.read(p, path, 200_000)}


@router.get("/projects/{project_id}/search")
def search(project_id: str, request: Request, q: str = Query(min_length=2, max_length=200)):
    p = project_or_404(request, project_id)
    s = svc(request)
    s.context.reindex(p)
    return s.context.search(p, q, 15)


ROUTE_RE = re.compile(
    r"@(?:app|router|\w+_router)\.(get|post|put|patch|delete)\(\s*[\"']([^\"']+)[\"']")


@router.get("/projects/{project_id}/endpoints")
def endpoints(project_id: str, request: Request):
    """HTTP routes declared in the project's indexed Python code (FastAPI decorators)."""
    p = project_or_404(request, project_id)
    s = svc(request)
    if not s.context.files(p.id):
        s.context.reindex(p)
    out = []
    for f in s.context.files(p.id):
        if not f["path"].endswith(".py") or "/tests/" in f"/{f['path']}":
            continue
        text = s.context.read(p, f["path"], 400_000)
        for m in ROUTE_RE.finditer(text):
            line = text.count("\n", 0, m.start()) + 1
            out.append({"method": m.group(1).upper(), "path": m.group(2), "file": f["path"],
                        "line": line})
    return out


@router.get("/projects/{project_id}/experiments")
def project_experiments(project_id: str, request: Request):
    from ..services.experiments import project_experiments as pe
    return pe(project_or_404(request, project_id))


@router.get("/projects/{project_id}/open-directory")
def open_directory(project_id: str, request: Request):
    """Opens the project folder in the OS file manager on the machine running the backend."""
    p = project_or_404(request, project_id)
    from ..security import audit
    from ..services.runner import run
    if not p.root.is_dir():
        raise HTTPException(404, "project directory not found")
    if sys.platform.startswith("win"):
        run(["explorer", str(p.root)], timeout=5)
    elif sys.platform == "darwin":
        run(["open", str(p.root)], timeout=5)
    elif shutil.which("xdg-open"):
        run(["xdg-open", str(p.root)], timeout=5)
    else:
        raise HTTPException(501, "no file manager available")
    audit(svc(request).db, actor="user", action="project.open_directory", target=p.id,
          decision="allowed")
    return {"ok": True, "path": p.path}


# ------------------------------------------------------------------ infrastructure

@router.get("/infra")
def infra(request: Request):
    s = svc(request)
    with ThreadPoolExecutor(max_workers=3) as ex:
        f_engine = ex.submit(s.docker.engine)
        f_cont = ex.submit(s.docker.containers)
        f_git = {p.id: ex.submit(s.git.summary, p) for p in s.registry.projects}
        engine, containers = f_engine.result(), f_cont.result()
        gits = {k: v.result() for k, v in f_git.items()}
    by_dir = {}
    for p in s.registry.projects:
        by_dir[str(p.root).lower().rstrip("\\/")] = p.id
    for c in containers.get("items", []):
        d = (c.get("compose_dir") or "").lower().rstrip("\\/")
        c["project_id"] = by_dir.get(d)
    last_sync = s.db.one("SELECT MAX(ts) AS ts FROM activity") or {}
    return {
        "docker": {**engine, "containers": containers},
        "repos": [{"project_id": p.id, "path": p.path, "exists": p.root.is_dir(),
                   "urls": [pr.web_url for pr in p.processes if pr.web_url],
                   "git": gits[p.id]} for p in s.registry.projects],
        "platform": {
            "backend": {"ok": True, "python": sys.version.split()[0]},
            "database": {"ok": s.db.ping(), "path": str(s.settings.db_path)},
            "claude": {"configured": s.settings.anthropic_configured, "model": s.settings.model,
                       "note": "use /api/infra/claude to test connectivity"},
            "docker": {"ok": engine.get("available", False)},
            "worker": {"ok": None, "note": "no background worker in v0.1; long jobs run "
                                           "in the request"},
            "last_activity": last_sync.get("ts"),
        },
    }


@router.get("/infra/claude")
def claude_health(request: Request):
    return svc(request).assistant.health()


# ------------------------------------------------------------------ audit & settings

@router.get("/audit")
def audit_log(request: Request, limit: int = Query(200, ge=1, le=1000),
              actor: str | None = None):
    s = svc(request)
    if actor:
        return s.db.all("SELECT * FROM audit_log WHERE actor = ? ORDER BY id DESC LIMIT ?",
                        (actor, limit))
    return s.db.all("SELECT * FROM audit_log ORDER BY id DESC LIMIT ?", (limit,))


@router.get("/audit/verify")
def audit_verify(request: Request):
    return verify_audit_chain(svc(request).db)


@router.get("/settings")
def settings_view(request: Request):
    s = svc(request)
    st = s.settings
    return {
        "model": st.model, "effort": st.effort, "web_research": st.web_research,
        "anthropic_configured": st.anthropic_configured,
        "allowed_hosts": st.allowed_hosts, "bind": f"{st.host}:{st.port}",
        "registry_path": str(st.registry_path), "data_dir": str(st.data_dir),
        "context_char_budget": st.context_char_budget,
        "rate_limits": {"per_min": st.rate_limit_per_min, "ai_per_min": st.ai_rate_limit_per_min},
        "registry": [p.model_dump() for p in s.registry.projects],
    }
