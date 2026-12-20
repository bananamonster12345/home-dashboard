"""Research Lab, literature, knowledge base, experiments and the relationship graph."""

from __future__ import annotations

import json
import re
from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, Field

from ..db import now_iso
from ..security import log_activity
from ..services.claude_svc import search_knowledge
from ..services.experiments import project_experiments
from ..services.records import (
    RESEARCH_STAGES,
    ExperimentIn,
    LinkIn,
    NoteIn,
    PaperIn,
    ResearchIn,
)

router = APIRouter(prefix="/api")

TEXT_FIELDS = {
    "research_projects": ["title", "question", "abstract", "objectives", "hypotheses",
                          "methodology", "literature", "requirements", "findings", "limitations",
                          "conclusion", "future_work", "area", "project_id"],
    "papers": ["title", "authors", "published", "url", "abstract", "area", "key_findings",
               "methodology", "limitations", "notes"],
    "notes": ["title", "body", "kind", "project_id"],
    "experiments": ["title", "project_id", "objective", "hypothesis", "methodology",
                    "environment", "variables", "conditions", "results", "observations",
                    "conclusion", "reproducibility", "status"],
}


def svc(request: Request):
    return request.app.state.svc


def _get(request: Request, table: str, row_id: int) -> dict[str, Any]:
    row = svc(request).db.one(f"SELECT * FROM {table} WHERE id = ?", (row_id,))
    if not row:
        raise HTTPException(404, "not found")
    return row


def _patch(request: Request, table: str, row_id: int, body: dict[str, Any]) -> dict[str, Any]:
    _get(request, table, row_id)
    allowed = {k: v for k, v in body.items() if k in TEXT_FIELDS[table]}
    if "project_id" in allowed and allowed["project_id"] not in (None, *svc(request).registry.ids):
        raise HTTPException(400, "unknown project")
    for v in allowed.values():
        if v is not None and not isinstance(v, str):
            raise HTTPException(400, "fields must be strings")
        if isinstance(v, str) and len(v) > 200_000:
            raise HTTPException(400, "field too long")
    if table != "papers":
        allowed["updated_at"] = now_iso()
    svc(request).db.update(table, row_id, allowed)
    return _get(request, table, row_id)


def _links_for(request: Request, node_type: str, node_id: str) -> list[dict[str, Any]]:
    return svc(request).db.all(
        "SELECT * FROM links WHERE (src_type = ? AND src_id = ?) OR (dst_type = ? AND dst_id = ?)",
        (node_type, node_id, node_type, node_id))


# ------------------------------------------------------------------ research

@router.get("/research/stages")
def stages():
    return [{"stage": i + 1, "name": n} for i, n in enumerate(RESEARCH_STAGES)]


@router.get("/research")
def list_research(request: Request):
    return svc(request).db.all("SELECT * FROM research_projects ORDER BY updated_at DESC")


@router.post("/research")
def create_research(body: ResearchIn, request: Request):
    try:
        return svc(request).records.create_research(body)
    except ValueError as e:
        raise HTTPException(400, str(e)) from None


@router.get("/research/{rid}")
def get_research(rid: int, request: Request):
    r = _get(request, "research_projects", rid)
    r["links"] = _links_for(request, "research", str(rid))
    r["experiments"] = svc(request).db.all("SELECT * FROM experiments WHERE research_id = ?",
                                           (rid,))
    return r


@router.patch("/research/{rid}")
def patch_research(rid: int, body: dict[str, Any], request: Request):
    return _patch(request, "research_projects", rid, body)


class StageIn(BaseModel):
    stage: int = Field(ge=1, le=10)


@router.post("/research/{rid}/stage")
def move_stage(rid: int, body: StageIn, request: Request):
    r = _get(request, "research_projects", rid)
    svc(request).db.update("research_projects", rid, {"stage": body.stage,
                                                      "updated_at": now_iso()})
    log_activity(svc(request).db, "research",
                 f"{r['title']}: moved to {RESEARCH_STAGES[body.stage - 1]}", r["project_id"],
                 {"research_id": rid, "from": r["stage"], "to": body.stage})
    return _get(request, "research_projects", rid)


@router.delete("/research/{rid}")
def delete_research(rid: int, request: Request):
    _get(request, "research_projects", rid)
    s = svc(request)
    s.db.execute("DELETE FROM research_projects WHERE id = ?", (rid,))
    s.db.execute("DELETE FROM links WHERE (src_type='research' AND src_id=?) OR "
                 "(dst_type='research' AND dst_id=?)", (str(rid), str(rid)))
    return {"ok": True}


# ------------------------------------------------------------------ papers

@router.get("/papers")
def list_papers(request: Request):
    return svc(request).db.all("SELECT * FROM papers ORDER BY id DESC")


@router.post("/papers")
def create_paper(body: PaperIn, request: Request):
    return svc(request).records.create_paper(body)


@router.patch("/papers/{pid}")
def patch_paper(pid: int, body: dict[str, Any], request: Request):
    return _patch(request, "papers", pid, body)


@router.delete("/papers/{pid}")
def delete_paper(pid: int, request: Request):
    _get(request, "papers", pid)
    svc(request).db.execute("DELETE FROM papers WHERE id = ?", (pid,))
    return {"ok": True}


# ------------------------------------------------------------------ notes

@router.get("/notes")
def list_notes(request: Request, q: str | None = Query(None, max_length=100)):
    s = svc(request)
    if q:
        like = f"%{q}%"
        return s.db.all("SELECT * FROM notes WHERE title LIKE ? OR body LIKE ? ORDER BY "
                        "updated_at DESC", (like, like))
    return s.db.all("SELECT * FROM notes ORDER BY updated_at DESC")


@router.post("/notes")
def create_note(body: NoteIn, request: Request):
    try:
        n = svc(request).records.create_note(body)
    except ValueError as e:
        raise HTTPException(400, str(e)) from None
    _sync_wikilinks(request, n["id"], n["body"])
    return n


@router.get("/notes/{nid}")
def get_note(nid: int, request: Request):
    n = _get(request, "notes", nid)
    n["links"] = _links_for(request, "note", str(nid))
    return n


@router.patch("/notes/{nid}")
def patch_note(nid: int, body: dict[str, Any], request: Request):
    n = _patch(request, "notes", nid, body)
    _sync_wikilinks(request, nid, n["body"])
    return n


@router.delete("/notes/{nid}")
def delete_note(nid: int, request: Request):
    _get(request, "notes", nid)
    s = svc(request)
    s.db.execute("DELETE FROM notes WHERE id = ?", (nid,))
    s.db.execute("DELETE FROM links WHERE (src_type='note' AND src_id=?) OR "
                 "(dst_type='note' AND dst_id=?)", (str(nid), str(nid)))
    return {"ok": True}


def _sync_wikilinks(request: Request, nid: int, body: str) -> None:
    """[[Note title]] links to another note; [[project:id]] to a project; [[#12]] to a task."""
    s = svc(request)
    s.db.execute("DELETE FROM links WHERE src_type = 'note' AND src_id = ? AND relation = "
                 "'wikilink'", (str(nid),))
    for target in set(re.findall(r"\[\[([^\]]{1,120})\]\]", body or "")):
        t = target.strip()
        if t.startswith("project:") and t[8:] in s.registry.ids:
            dst = ("project", t[8:])
        elif re.fullmatch(r"#\d+", t):
            dst = ("task", t[1:])
        else:
            other = s.db.one("SELECT id FROM notes WHERE title = ? AND id != ?", (t, nid))
            dst = ("note", str(other["id"])) if other else ("concept", t.lower())
        s.records.link(LinkIn(src_type="note", src_id=str(nid), dst_type=dst[0],
                              dst_id=dst[1], relation="wikilink"))


class ImportIn(BaseModel):
    filename: str = Field(max_length=200)
    content: str = Field(max_length=500_000)
    project_id: str | None = None


@router.post("/notes/import")
def import_markdown(body: ImportIn, request: Request):
    m = re.search(r"^#\s+(.+)$", body.content, re.MULTILINE)
    title = (m.group(1) if m else re.sub(r"\.md$", "", body.filename))[:200]
    return create_note(NoteIn(title=title, body=body.content, project_id=body.project_id),
                       request)


@router.get("/notes/{nid}/export", response_class=PlainTextResponse)
def export_markdown(nid: int, request: Request):
    n = _get(request, "notes", nid)
    front = (f"---\ntitle: {json.dumps(n['title'])}\nkind: {n['kind']}\nproject: "
             f"{n['project_id'] or ''}\ncreated: {n['created_at']}\n---\n\n")
    body = n["body"] if n["body"].lstrip().startswith("#") else f"# {n['title']}\n\n{n['body']}"
    return PlainTextResponse(front + body, headers={
        "Content-Disposition": f'attachment; filename="note-{nid}.md"'})


# ------------------------------------------------------------------ experiments

@router.get("/experiments")
def list_experiments(request: Request, project_id: str | None = None):
    s = svc(request)
    if project_id:
        rows = s.db.all("SELECT * FROM experiments WHERE project_id = ? ORDER BY id DESC",
                        (project_id,))
    else:
        rows = s.db.all("SELECT * FROM experiments ORDER BY id DESC")
    for r in rows:
        r["metrics"] = json.loads(r["metrics"])
    return rows


@router.post("/experiments")
def create_experiment(body: ExperimentIn, request: Request):
    try:
        return svc(request).records.create_experiment(body)
    except ValueError as e:
        raise HTTPException(400, str(e)) from None


@router.patch("/experiments/{eid}")
def patch_experiment(eid: int, body: dict[str, Any], request: Request):
    metrics = body.pop("metrics", None)
    if metrics is not None:
        if not isinstance(metrics, dict) or not all(
                isinstance(v, (int, float)) for v in metrics.values()):
            raise HTTPException(400, "metrics must be an object of numbers")
        svc(request).db.update("experiments", eid, {"metrics": metrics})
    out = _patch(request, "experiments", eid, body)
    out["metrics"] = json.loads(out["metrics"])
    return out


@router.delete("/experiments/{eid}")
def delete_experiment(eid: int, request: Request):
    _get(request, "experiments", eid)
    svc(request).db.execute("DELETE FROM experiments WHERE id = ?", (eid,))
    return {"ok": True}


@router.get("/experiments/imported")
def imported(request: Request):
    """Results read live from each project's own result stores."""
    out = []
    for p in svc(request).registry.projects:
        out += project_experiments(p)
    return out


# ------------------------------------------------------------------ links & graph

@router.post("/links")
def add_link(body: LinkIn, request: Request):
    svc(request).records.link(body)
    return {"ok": True}


@router.delete("/links/{lid}")
def delete_link(lid: int, request: Request):
    svc(request).db.execute("DELETE FROM links WHERE id = ?", (lid,))
    return {"ok": True}


@router.get("/knowledge/search")
def ksearch(request: Request, q: str = Query(min_length=2, max_length=100)):
    return search_knowledge(svc(request).db, q)


@router.get("/knowledge/graph")
def graph(request: Request):
    s = svc(request)
    nodes: dict[str, dict[str, Any]] = {}

    def add(t: str, i: str, label: str) -> None:
        nodes.setdefault(f"{t}:{i}", {"id": f"{t}:{i}", "type": t, "label": label[:60]})

    for p in s.registry.projects:
        add("project", p.id, p.name)
    for r in s.db.all("SELECT id, title FROM notes"):
        add("note", str(r["id"]), r["title"])
    for r in s.db.all("SELECT id, title FROM research_projects"):
        add("research", str(r["id"]), r["title"])
    for r in s.db.all("SELECT id, title FROM papers"):
        add("paper", str(r["id"]), r["title"])
    for r in s.db.all("SELECT id, title FROM experiments"):
        add("experiment", str(r["id"]), r["title"])
    for r in s.db.all("SELECT id, title, project_id FROM tasks WHERE status != 'done'"):
        add("task", str(r["id"]), r["title"])
    edges = []
    for lk in s.db.all("SELECT * FROM links"):
        a, b = f"{lk['src_type']}:{lk['src_id']}", f"{lk['dst_type']}:{lk['dst_id']}"
        for key, (t, i) in ((a, (lk["src_type"], lk["src_id"])),
                            (b, (lk["dst_type"], lk["dst_id"]))):
            if key not in nodes and t == "concept":
                add("concept", i, i)
        if a in nodes and b in nodes:
            edges.append({"id": lk["id"], "source": a, "target": b, "relation": lk["relation"]})
    for r in s.db.all("SELECT id, project_id FROM tasks WHERE status != 'done' AND "
                      "project_id IS NOT NULL"):
        edges.append({"id": f"t{r['id']}", "source": f"task:{r['id']}",
                      "target": f"project:{r['project_id']}", "relation": "belongs_to"})
    for p in s.registry.projects:
        for other in p.related:
            if f"project:{other}" in nodes:
                edges.append({"id": f"rel-{p.id}-{other}", "source": f"project:{p.id}",
                              "target": f"project:{other}", "relation": "related"})
    return {"nodes": list(nodes.values()), "edges": edges}


# ------------------------------------------------------------------ Obsidian vault

def _vault(request: Request):
    v = svc(request).vault
    if not v.enabled:
        raise HTTPException(400, "No Obsidian vault configured (HOMEDASH_OBSIDIAN_VAULT)")
    return v


@router.get("/vault")
def vault_info(request: Request):
    v = svc(request).vault
    return {"enabled": v.enabled, "path": str(v.path) if v.path else None, "inbox": v.inbox}


@router.post("/vault/reindex")
def vault_reindex(request: Request):
    return _vault(request).reindex()


@router.get("/vault/notes")
def vault_notes(request: Request):
    return _vault(request).notes()


@router.get("/vault/note")
def vault_note(request: Request, path: str = Query(max_length=400)):
    return _vault(request).read(path)


@router.get("/vault/search")
def vault_search(request: Request, q: str = Query(min_length=2, max_length=200)):
    return _vault(request).search(q)


class VaultImportIn(BaseModel):
    path: str = Field(max_length=400)
    project_id: str | None = None


@router.post("/vault/import")
def vault_import(body: VaultImportIn, request: Request):
    """Copy a vault note into the dashboard's Knowledge Base (the vault file is untouched)."""
    v = _vault(request)
    note = v.read(body.path)
    title = body.path.rsplit("/", 1)[-1].removesuffix(".md")
    kind = {"finding": "finding", "concept": "concept", "research": "decision",
            "learning-note": "learning"}.get(str(note["meta"].get("type")), "note")
    n = create_note(NoteIn(title=title[:200], kind=kind, project_id=body.project_id,
                           body=note["body"] + f"\n\n---\nImported from vault: `{body.path}`"),
                    request)
    return n


@router.post("/notes/{nid}/to-vault")
def note_to_vault(nid: int, request: Request):
    v = _vault(request)
    n = _get(request, "notes", nid)
    project_name = None
    if n["project_id"]:
        try:
            project_name = svc(request).registry.get(n["project_id"]).name
        except KeyError:
            project_name = None
    rel = v.write_note(title=n["title"], body=n["body"], kind=n["kind"], project=project_name,
                       source=f"Home Dashboard note #{nid}")
    return {"ok": True, "path": rel}


@router.get("/vault/ideas")
def vault_ideas(request: Request):
    return _vault(request).ideas()
