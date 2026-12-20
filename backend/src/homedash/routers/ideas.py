"""Idea bank rooms and creating/opening projects from the dashboard."""

from __future__ import annotations

import json
import shutil
from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from ..db import now_iso
from ..security import audit
from ..services.claude_svc import brainstorm_reply
from ..services.ideas import OllamaError, add_message, room_messages
from ..services.records import ResearchIn
from ..services.workspace import WorkspaceError

router = APIRouter(prefix="/api")


def svc(request: Request):
    return request.app.state.svc


def _idea(request: Request, iid: int) -> dict:
    row = svc(request).db.one("SELECT * FROM ideas WHERE id = ?", (iid,))
    if not row:
        raise HTTPException(404, "idea not found")
    return row


# ------------------------------------------------------------------ workspace

class NewProjectIn(BaseModel):
    name: str = Field(min_length=3, max_length=80)
    description: str = Field(default="", max_length=2000)
    git_init: bool = True


@router.get("/workspace")
def workspace_info(request: Request):
    s = svc(request)
    root = s.settings.projects_root
    return {"enabled": bool(root and root.is_dir()), "root": str(root) if root else None,
            "claude_available": shutil.which("claude") is not None,
            "vscode_available": shutil.which("code") is not None,
            "ollama_url": s.settings.ollama_url}


@router.post("/workspace/projects")
def new_project(body: NewProjectIn, request: Request):
    try:
        cfg = svc(request).workspace.create(name=body.name, description=body.description,
                                            git_init=body.git_init)
    except WorkspaceError as e:
        raise HTTPException(400, str(e)) from None
    return {"id": cfg.id, "path": cfg.path}


class OpenIn(BaseModel):
    launcher: Literal["claude_code", "vscode", "folder"]


@router.post("/projects/{project_id}/open")
def open_project(project_id: str, body: OpenIn, request: Request):
    s = svc(request)
    try:
        p = s.registry.get(project_id)
    except KeyError:
        raise HTTPException(404, "unknown project") from None
    try:
        return s.workspace.open(p, body.launcher)
    except WorkspaceError as e:
        raise HTTPException(400, str(e)) from None


# ------------------------------------------------------------------ ideas

class IdeaIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    summary: str = Field(default="", max_length=10_000)
    tags: str = Field(default="", max_length=200)


class IdeaPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    summary: str | None = Field(default=None, max_length=10_000)
    tags: str | None = Field(default=None, max_length=200)
    status: Literal["new", "exploring", "parked"] | None = None


@router.get("/ideas")
def list_ideas(request: Request):
    return svc(request).db.all(
        "SELECT i.*, (SELECT COUNT(*) FROM idea_messages m WHERE m.idea_id = i.id) AS messages "
        "FROM ideas i ORDER BY i.updated_at DESC")


@router.post("/ideas")
def create_idea(body: IdeaIn, request: Request):
    ts = now_iso()
    iid = svc(request).db.insert("ideas", {**body.model_dump(), "created_at": ts,
                                           "updated_at": ts})
    return _idea(request, iid)


@router.get("/ideas/models")
def models(request: Request):
    s = svc(request)
    return {"ollama": s.ollama.models(), "claude": s.settings.anthropic_configured}


@router.get("/ideas/{iid}")
def get_idea(iid: int, request: Request):
    idea = _idea(request, iid)
    msgs = svc(request).db.all("SELECT * FROM idea_messages WHERE idea_id = ? ORDER BY id", (iid,))
    for m in msgs:
        m["meta"] = json.loads(m["meta"])
    return {**idea, "messages": msgs}


@router.patch("/ideas/{iid}")
def patch_idea(iid: int, body: IdeaPatch, request: Request):
    _idea(request, iid)
    vals = body.model_dump(exclude_unset=True)
    if vals:
        svc(request).db.update("ideas", iid, {**vals, "updated_at": now_iso()})
    return _idea(request, iid)


@router.delete("/ideas/{iid}")
def delete_idea(iid: int, request: Request):
    _idea(request, iid)
    svc(request).db.execute("DELETE FROM ideas WHERE id = ?", (iid,))
    return {"ok": True}


class VaultIdeaIn(BaseModel):
    path: str = Field(max_length=400)


@router.post("/ideas/import-vault")
def import_from_vault(body: VaultIdeaIn, request: Request):
    s = svc(request)
    if not s.vault.enabled:
        raise HTTPException(400, "No Obsidian vault configured")
    match = next((i for i in s.vault.ideas() if i["path"] == body.path), None)
    if not match:
        raise HTTPException(404, "no idea note with that path")
    if s.db.one("SELECT 1 FROM ideas WHERE tags LIKE ?", (f"%vault:{body.path}%",)):
        raise HTTPException(409, "already imported")
    ts = now_iso()
    iid = s.db.insert("ideas", {"title": match["title"][:200], "summary": match["summary"][:10_000],
                                "tags": f"vault:{body.path}"[:200], "created_at": ts,
                                "updated_at": ts})
    return _idea(request, iid)


class PostIn(BaseModel):
    content: str = Field(min_length=1, max_length=20_000)


@router.post("/ideas/{iid}/messages")
def post_message(iid: int, body: PostIn, request: Request):
    _idea(request, iid)
    return add_message(svc(request).db, iid, "user", body.content)


class AskIn(BaseModel):
    participant: str = Field(min_length=1, max_length=120)  # "claude" or an Ollama model name


@router.post("/ideas/{iid}/ask")
def ask(iid: int, body: AskIn, request: Request):
    """One participant replies to the room. The UI calls this once per selected model, in
    order, so each reply appears as soon as it is ready."""
    s = svc(request)
    idea = _idea(request, iid)
    if body.participant == "claude":
        transcript = s.db.all("SELECT author, content FROM idea_messages WHERE idea_id = ? "
                              "ORDER BY id", (iid,))
        text = brainstorm_reply(s.assistant, idea, transcript)
        audit(s.db, actor="user", action="ideas.ask_claude", target=str(iid), decision="allowed")
        return add_message(s.db, iid, "claude", text, {"model": s.settings.model})
    installed = {m["name"] for m in s.ollama.models().get("models", [])}
    if body.participant not in installed:
        raise HTTPException(400, f"{body.participant!r} is not an installed Ollama model")
    author = f"ollama:{body.participant}"
    try:
        out = s.ollama.chat(body.participant, room_messages(s.db, idea, author))
    except OllamaError as e:
        raise HTTPException(502, str(e)) from None
    if not out["text"]:
        raise HTTPException(502, f"{body.participant} returned an empty reply")
    return add_message(s.db, iid, author, out["text"],
                       {"tokens": out["eval_count"], "seconds": out["duration_s"]})


class PromoteIn(BaseModel):
    target: Literal["project", "research"]
    name: str | None = Field(default=None, min_length=3, max_length=80)


@router.post("/ideas/{iid}/promote")
def promote(iid: int, body: PromoteIn, request: Request):
    s = svc(request)
    idea = _idea(request, iid)
    if idea["status"] == "promoted":
        raise HTTPException(409, f"already promoted to {idea['promoted_to']}")
    if body.target == "project":
        try:
            cfg = s.workspace.create(name=body.name or idea["title"],
                                     description=idea["summary"] or idea["title"],
                                     git_init=True, idea=idea["summary"])
        except WorkspaceError as e:
            raise HTTPException(400, str(e)) from None
        ref = f"project:{cfg.id}"
    else:
        r = s.records.create_research(ResearchIn(title=idea["title"][:200],
                                                 question=idea["summary"][:2000],
                                                 abstract=idea["summary"]))
        ref = f"research:{r['id']}"
    s.db.update("ideas", iid, {"status": "promoted", "promoted_to": ref,
                               "updated_at": now_iso()})
    return {"ok": True, "promoted_to": ref}
