"""Tasks, recommendations, the assistant and confirmation of Claude's pending actions."""

from __future__ import annotations

import json

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, Field

from ..db import now_iso
from ..security import audit, log_activity
from ..services.claude_svc import MODES
from ..services.ideas import OllamaError
from ..services.local_assistant import local_chat
from ..services.ops import OpError
from ..services.records import TaskIn, TaskPatch

router = APIRouter(prefix="/api")


def svc(request: Request):
    return request.app.state.svc


# ------------------------------------------------------------------ tasks

@router.get("/tasks")
def list_tasks(request: Request, project_id: str | None = None, status: str | None = None,
               q: str | None = Query(None, max_length=100)):
    tasks = svc(request).records.list_tasks(project_id, status)
    if q:
        ql = q.lower()
        tasks = [t for t in tasks if ql in t["title"].lower() or ql in t["description"].lower()]
    return tasks


@router.post("/tasks")
def create_task(body: TaskIn, request: Request):
    try:
        t = svc(request).records.create_task(body)
    except ValueError as e:
        raise HTTPException(400, str(e)) from None
    audit(svc(request).db, actor="user", action="task.create", target=str(t["id"]),
          decision="allowed")
    return t


@router.patch("/tasks/{task_id}")
def update_task(task_id: int, body: TaskPatch, request: Request):
    try:
        return svc(request).records.update_task(task_id, body)
    except KeyError:
        raise HTTPException(404, "task not found") from None
    except ValueError as e:
        raise HTTPException(400, str(e)) from None


@router.delete("/tasks/{task_id}")
def delete_task(task_id: int, request: Request):
    s = svc(request)
    if not s.db.one("SELECT 1 FROM tasks WHERE id = ?", (task_id,)):
        raise HTTPException(404, "task not found")
    s.db.execute("DELETE FROM tasks WHERE id = ?", (task_id,))
    audit(s.db, actor="user", action="task.delete", target=str(task_id), decision="allowed")
    return {"ok": True}


@router.get("/tasks/next")
def next_tasks(request: Request, project_id: str | None = None, limit: int = 10):
    """Dependency-aware ordering: only tasks whose dependencies are done, ranked by priority,
    how many other open tasks they unblock, then due date. Deterministic, explainable."""
    tasks = [t for t in svc(request).records.list_tasks(project_id) if t["status"] != "done"]
    unblocks: dict[int, int] = {}
    for t in tasks:
        for d in t["depends_on"]:
            unblocks[d] = unblocks.get(d, 0) + 1
    ready = [t for t in tasks if not t["blocked_by"] and t["status"] != "blocked"]
    ready.sort(key=lambda t: (t["priority"], -unblocks.get(t["id"], 0),
                              t["due_date"] or "9999-12-31", t["id"]))
    return [{**t, "unblocks": unblocks.get(t["id"], 0)} for t in ready[:limit]]


# ------------------------------------------------------------------ recommendations

class GenerateIn(BaseModel):
    project_id: str


@router.get("/recommendations")
def recommendations(request: Request, project_id: str | None = None,
                    status: str = "open"):
    s = svc(request)
    sql, args = "SELECT * FROM recommendations WHERE status = ?", [status]
    if project_id:
        sql += " AND project_id = ?"
        args.append(project_id)
    rows = s.db.all(sql + " ORDER BY priority, id DESC", tuple(args))
    for r in rows:
        r["evidence"] = json.loads(r["evidence"])
    return rows


@router.post("/recommendations/generate")
def generate(body: GenerateIn, request: Request):
    s = svc(request)
    try:
        s.registry.get(body.project_id)
    except KeyError:
        raise HTTPException(404, "unknown project") from None
    return s.assistant.generate_recommendations(body.project_id)


@router.post("/recommendations/{rec_id}/accept")
def accept(rec_id: int, request: Request):
    s = svc(request)
    r = s.db.one("SELECT * FROM recommendations WHERE id = ?", (rec_id,))
    if not r:
        raise HTTPException(404, "recommendation not found")
    if r["status"] == "accepted":
        raise HTTPException(409, "already accepted")
    desc = (f"{r['action']}\n\nWhy: {r['reasoning']}\n\nDependencies: {r['dependencies']}\n\n"
            "Evidence:\n" + "\n".join(f"- `{e['path']}`: \"{e['quote']}\""
                                       for e in json.loads(r["evidence"])))
    t = s.records.create_task(TaskIn(
        title=r["title"][:200], description=desc, project_id=r["project_id"],
        priority=r["priority"], effort=r["complexity"], category=r["kind"],
        source="claude", source_ref=f"recommendation:{rec_id}"))
    s.db.update("recommendations", rec_id, {"status": "accepted", "task_id": t["id"]})
    audit(s.db, actor="user", action="recommendation.accept", target=str(rec_id),
          decision="allowed", result=f"task {t['id']}")
    return t


@router.post("/recommendations/{rec_id}/dismiss")
def dismiss(rec_id: int, request: Request):
    s = svc(request)
    if not s.db.one("SELECT 1 FROM recommendations WHERE id = ?", (rec_id,)):
        raise HTTPException(404, "recommendation not found")
    s.db.update("recommendations", rec_id, {"status": "dismissed"})
    return {"ok": True}


# ------------------------------------------------------------------ assistant

class ChatIn(BaseModel):
    message: str = Field(min_length=1, max_length=20_000)
    mode: str = "project_analyst"
    project_id: str | None = None
    conversation_id: int | None = None
    # "claude" or "ollama:<model name>"; ignored when continuing a conversation
    engine: str = Field(default="claude", max_length=120, pattern=r"^(claude|ollama:[\w.:/-]+)$")


@router.get("/assistant/modes")
def modes():
    return [{"id": k, "label": v["label"], "web": v["web"]} for k, v in MODES.items()]


@router.get("/assistant/conversations")
def conversations(request: Request):
    return svc(request).db.all("SELECT * FROM conversations ORDER BY id DESC LIMIT 100")


@router.get("/assistant/conversations/{cid}")
def conversation(cid: int, request: Request):
    s = svc(request)
    conv = s.db.one("SELECT * FROM conversations WHERE id = ?", (cid,))
    if not conv:
        raise HTTPException(404, "conversation not found")
    msgs = s.db.all("SELECT id, role, display, meta, created_at FROM messages WHERE "
                    "conversation_id = ? AND display IS NOT NULL ORDER BY id", (cid,))
    for m in msgs:
        m["meta"] = json.loads(m["meta"])
    pending = s.db.all("SELECT * FROM pending_actions WHERE conversation_id = ? ORDER BY id",
                       (cid,))
    return {**conv, "messages": msgs, "actions": pending}


@router.post("/assistant/chat")
def chat(body: ChatIn, request: Request):
    s = svc(request)
    if body.mode not in MODES:
        raise HTTPException(400, "unknown mode")
    if body.project_id:
        try:
            s.registry.get(body.project_id)
        except KeyError:
            raise HTTPException(404, "unknown project") from None
    engine = body.engine
    if body.conversation_id is not None:
        conv = s.db.one("SELECT engine FROM conversations WHERE id = ?", (body.conversation_id,))
        if not conv:
            raise HTTPException(404, "conversation not found")
        engine = conv["engine"]
    audit(s.db, actor="user", action="assistant.chat", target=body.project_id,
          params={"mode": body.mode, "conversation_id": body.conversation_id, "engine": engine,
                  "chars": len(body.message)}, decision="allowed")
    try:
        if engine.startswith("ollama:"):
            try:
                return local_chat(assistant=s.assistant, ollama=s.ollama, db=s.db,
                                  model=engine.split(":", 1)[1], message=body.message,
                                  mode=body.mode, project_id=body.project_id,
                                  conversation_id=body.conversation_id)
            except OllamaError as e:
                raise HTTPException(503, str(e)) from None
        return s.assistant.chat(message=body.message, mode=body.mode, project_id=body.project_id,
                                conversation_id=body.conversation_id)
    except KeyError:
        raise HTTPException(404, "conversation not found") from None


# ------------------------------------------------------------------ pending actions

@router.get("/actions")
def actions(request: Request, status: str = "pending"):
    return svc(request).db.all("SELECT * FROM pending_actions WHERE status = ? ORDER BY id DESC",
                               (status,))


@router.post("/actions/{action_id}/confirm")
def confirm(action_id: int, request: Request):
    s = svc(request)
    a = s.db.one("SELECT * FROM pending_actions WHERE id = ?", (action_id,))
    if not a:
        raise HTTPException(404, "action not found")
    if a["status"] != "pending":
        raise HTTPException(409, f"action is already {a['status']}")
    params = json.loads(a["params"])
    audit(s.db, actor="user", action="action.confirm", target=str(action_id), params=params,
          decision="confirmed")
    try:
        # Re-validated from scratch by ProjectOps: confirmation does not bypass the registry.
        out = s.ops.run(project_id=params["project_id"], kind=params["kind"],
                        target_id=params["target_id"], action=params["action"],
                        actor="user")  # the user confirmed it, so the user is the actor
        s.db.update("pending_actions", action_id, {"status": "confirmed", "decided_at": now_iso(),
                                                   "result": json.dumps(out)[:2000]})
        return {"ok": True, "result": out}
    except OpError as e:
        s.db.update("pending_actions", action_id, {"status": "failed", "decided_at": now_iso(),
                                                   "result": str(e)[:2000]})
        raise


@router.post("/actions/{action_id}/reject")
def reject(action_id: int, request: Request):
    s = svc(request)
    a = s.db.one("SELECT * FROM pending_actions WHERE id = ?", (action_id,))
    if not a or a["status"] != "pending":
        raise HTTPException(404, "no pending action with that id")
    s.db.update("pending_actions", action_id, {"status": "rejected", "decided_at": now_iso()})
    audit(s.db, actor="user", action="action.reject", target=str(action_id), decision="rejected")
    log_activity(s.db, "system", f"Rejected Claude's request: {a['summary']}")
    return {"ok": True}
