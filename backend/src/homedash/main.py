"""FastAPI application factory."""

from __future__ import annotations

from dataclasses import dataclass

from fastapi import Depends, FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from .config import Settings, load_settings
from .db import Database
from .registry import Registry, load_registry
from .security import GuardMiddleware, log_activity, require_session
from .services.claude_svc import AIUnavailable, Assistant
from .services.context import ContextService
from .services.docker_svc import DockerService
from .services.git_svc import GitService
from .services.ideas import Ollama
from .services.ops import OpError, ProjectOps
from .services.process_svc import ProcessManager
from .services.projects import ProjectsService
from .services.records import Records
from .services.vault import Vault
from .services.workspace import Workspace


@dataclass
class Services:
    settings: Settings
    db: Database
    registry: Registry
    docker: DockerService
    git: GitService
    procs: ProcessManager
    context: ContextService
    projects: ProjectsService
    records: Records
    ops: ProjectOps
    assistant: Assistant
    workspace: Workspace
    ollama: Ollama
    vault: Vault


def build_services(settings: Settings, registry: Registry | None = None) -> Services:
    db = Database(settings.db_path)
    db.migrate()
    registry = registry or load_registry(settings.registry_path)
    docker = DockerService(settings.docker_bin)
    git = GitService(settings.git_bin)
    procs = ProcessManager(settings.logs_dir)
    context = ContextService(db)
    projects = ProjectsService(db, docker, git, procs)
    records = Records(db, registry)
    ops = ProjectOps(db, registry, docker, procs)
    vault = Vault(db, context, settings.obsidian_vault, settings.vault_inbox)
    assistant = Assistant(settings, db, registry, context, projects, git, records, ops, vault)
    workspace = Workspace(db, registry, settings.projects_root)
    workspace.load_created()
    return Services(settings, db, registry, docker, git, procs, context, projects, records, ops,
                    assistant, workspace, Ollama(settings.ollama_url), vault)


def create_app(settings: Settings | None = None, services: Services | None = None) -> FastAPI:
    settings = settings or load_settings()
    svc = services or build_services(settings)
    app = FastAPI(title="Home Dashboard API", version="0.1.0",
                  docs_url="/api/docs", openapi_url="/api/openapi.json", redoc_url=None)
    app.state.svc = svc
    app.state.db = svc.db
    app.add_middleware(GuardMiddleware, allowed_hosts=settings.allowed_hosts, port=settings.port,
                       per_min=settings.rate_limit_per_min,
                       ai_per_min=settings.ai_rate_limit_per_min)

    @app.exception_handler(AIUnavailable)
    async def _ai(_: Request, e: AIUnavailable):
        return JSONResponse({"detail": str(e), "ai_unavailable": True}, status_code=503)

    @app.exception_handler(OpError)
    async def _op(_: Request, e: OpError):
        return JSONResponse({"detail": str(e)}, status_code=400)

    @app.exception_handler(PermissionError)
    async def _perm(_: Request, e: PermissionError):
        return JSONResponse({"detail": str(e)}, status_code=403)

    from .routers import core, ideas, knowledge, work

    app.include_router(core.public)
    for r in (core.router, work.router, knowledge.router, ideas.router):
        app.include_router(r, dependencies=[Depends(require_session)])

    dist = settings.frontend_dist
    if dist and (dist / "index.html").is_file():
        app.mount("/assets", StaticFiles(directory=dist / "assets"), name="assets")

        @app.get("/{path:path}", include_in_schema=False)
        async def spa(path: str):
            if path.startswith("api/"):
                return JSONResponse({"detail": "not found"}, status_code=404)
            candidate = (dist / path).resolve()
            if path and candidate.is_file() and dist.resolve() in candidate.parents:
                return FileResponse(candidate)
            # Never cache the page itself, so a rebuilt UI shows up on the next open.
            return FileResponse(dist / "index.html", headers={"Cache-Control": "no-cache"})

    log_activity(svc.db, "system", "Dashboard backend started", None,
                 {"projects": svc.registry.ids})
    return app
