"""Validated create/update helpers for tasks, notes, research projects, papers, experiments.

Used by the REST routers and by Claude's tools, so both go through the same validation.
"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

from ..db import Database, now_iso
from ..security import log_activity

Priority = Literal["P0", "P1", "P2", "P3"]
Status = Literal["backlog", "in_progress", "blocked", "done"]
Effort = Literal["XS", "S", "M", "L", "XL"]
Source = Literal["user", "claude", "research", "review", "tech_debt", "experiment", "milestone"]

RESEARCH_STAGES = [
    "Idea discovery", "Preliminary research", "Literature review", "Research planning",
    "Experimental design", "Implementation", "Testing and data collection", "Analysis",
    "Documentation", "Publication / portfolio",
]


class TaskIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=10_000)
    project_id: str | None = None
    priority: Priority = "P2"
    status: Status = "backlog"
    category: str = Field(default="feature", max_length=40)
    effort: Effort = "M"
    due_date: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    milestone: str | None = Field(default=None, max_length=100)
    source: Source = "user"
    source_ref: str | None = Field(default=None, max_length=200)
    depends_on: list[int] = Field(default_factory=list)


class TaskPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=10_000)
    project_id: str | None = None
    priority: Priority | None = None
    status: Status | None = None
    category: str | None = Field(default=None, max_length=40)
    effort: Effort | None = None
    due_date: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    milestone: str | None = Field(default=None, max_length=100)
    depends_on: list[int] | None = None


class NoteIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    body: str = Field(default="", max_length=200_000)
    kind: Literal["note", "decision", "finding", "concept", "learning"] = "note"
    project_id: str | None = None
    origin: Literal["user", "claude"] = "user"


class ResearchIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    question: str = ""
    abstract: str = ""
    objectives: str = ""
    hypotheses: str = ""
    methodology: str = ""
    literature: str = ""
    requirements: str = ""
    findings: str = ""
    limitations: str = ""
    conclusion: str = ""
    future_work: str = ""
    area: str = ""
    stage: int = Field(default=1, ge=1, le=10)
    project_id: str | None = None
    origin: Literal["user", "claude"] = "user"


class PaperIn(BaseModel):
    title: str = Field(min_length=1, max_length=400)
    authors: str = ""
    published: str | None = None
    url: str | None = Field(default=None, max_length=500)
    abstract: str = ""
    area: str = ""
    key_findings: str = ""
    methodology: str = ""
    limitations: str = ""
    notes: str = ""

    @field_validator("url")
    @classmethod
    def _url(cls, v: str | None) -> str | None:
        if v and not v.startswith(("https://", "http://", "doi:", "10.")):
            raise ValueError("url must be http(s), doi: or a DOI")
        return v


class ExperimentIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    project_id: str | None = None
    research_id: int | None = None
    objective: str = ""
    hypothesis: str = ""
    methodology: str = ""
    environment: str = ""
    variables: str = ""
    conditions: str = ""
    results: str = ""
    observations: str = ""
    conclusion: str = ""
    reproducibility: str = ""
    metrics: dict[str, float] = Field(default_factory=dict)
    status: Literal["planned", "running", "complete", "abandoned"] = "planned"


class LinkIn(BaseModel):
    src_type: Literal["project", "task", "note", "paper", "research", "experiment", "concept"]
    src_id: str = Field(min_length=1, max_length=100)
    dst_type: Literal["project", "task", "note", "paper", "research", "experiment", "concept"]
    dst_id: str = Field(min_length=1, max_length=100)
    relation: str = Field(default="related", max_length=40)


class Records:
    def __init__(self, db: Database, registry):
        self.db = db
        self.registry = registry  # read live: projects can be added at runtime

    @property
    def project_ids(self) -> list[str]:
        return self.registry.ids

    def _check_project(self, pid: str | None) -> None:
        if pid is not None and pid not in self.project_ids:
            raise ValueError(f"unknown project {pid!r}")

    # ------------------------------------------------------------ tasks
    def create_task(self, t: TaskIn) -> dict[str, Any]:
        self._check_project(t.project_id)
        ts = now_iso()
        vals = t.model_dump(exclude={"depends_on"})
        tid = self.db.insert("tasks", {**vals, "created_at": ts, "updated_at": ts,
                                       "completed_at": ts if t.status == "done" else None})
        self._set_deps(tid, t.depends_on)
        log_activity(self.db, "task", f"Task created: {t.title}", t.project_id,
                     {"task_id": tid, "source": t.source})
        return self.get_task(tid)

    def _set_deps(self, tid: int, deps: list[int]) -> None:
        self.db.execute("DELETE FROM task_deps WHERE task_id = ?", (tid,))
        for d in deps:
            if d == tid:
                raise ValueError("a task cannot depend on itself")
            if not self.db.one("SELECT 1 FROM tasks WHERE id = ?", (d,)):
                raise ValueError(f"dependency {d} does not exist")
            if self._reaches(d, tid):
                raise ValueError(f"dependency on {d} would create a cycle")
            self.db.execute("INSERT OR IGNORE INTO task_deps VALUES (?, ?)", (tid, d))

    def _reaches(self, start: int, target: int) -> bool:
        stack, seen = [start], set()
        while stack:
            cur = stack.pop()
            if cur == target:
                return True
            if cur in seen:
                continue
            seen.add(cur)
            stack += [r["depends_on"] for r in
                      self.db.all("SELECT depends_on FROM task_deps WHERE task_id = ?", (cur,))]
        return False

    def get_task(self, tid: int) -> dict[str, Any]:
        row = self.db.one("SELECT * FROM tasks WHERE id = ?", (tid,))
        if not row:
            raise KeyError(tid)
        row["depends_on"] = [r["depends_on"] for r in self.db.all(
            "SELECT depends_on FROM task_deps WHERE task_id = ?", (tid,))]
        row["blocked_by"] = [r["id"] for r in self.db.all(
            "SELECT t.id FROM task_deps d JOIN tasks t ON t.id = d.depends_on "
            "WHERE d.task_id = ? AND t.status != 'done'", (tid,))]
        return row

    def update_task(self, tid: int, patch: TaskPatch) -> dict[str, Any]:
        cur = self.get_task(tid)
        vals = patch.model_dump(exclude_unset=True, exclude={"depends_on"})
        if "project_id" in vals:
            self._check_project(vals["project_id"])
        if vals.get("status") == "done" and cur["status"] != "done":
            vals["completed_at"] = now_iso()
            log_activity(self.db, "task", f"Task completed: {cur['title']}", cur["project_id"],
                         {"task_id": tid})
        elif "status" in vals and vals["status"] != "done":
            vals["completed_at"] = None
        if vals:
            vals["updated_at"] = now_iso()
            self.db.update("tasks", tid, vals)
        if patch.depends_on is not None:
            self._set_deps(tid, patch.depends_on)
        return self.get_task(tid)

    def list_tasks(self, project_id: str | None = None, status: str | None = None
                   ) -> list[dict[str, Any]]:
        sql, args = "SELECT id FROM tasks WHERE 1=1", []
        if project_id:
            sql += " AND project_id = ?"
            args.append(project_id)
        if status:
            sql += " AND status = ?"
            args.append(status)
        sql += (" ORDER BY CASE status WHEN 'done' THEN 1 ELSE 0 END, priority, "
                "COALESCE(due_date, '9999'), id")
        return [self.get_task(r["id"]) for r in self.db.all(sql, tuple(args))]

    # ------------------------------------------------------------ others
    def create_note(self, n: NoteIn) -> dict[str, Any]:
        self._check_project(n.project_id)
        ts = now_iso()
        nid = self.db.insert("notes", {**n.model_dump(), "created_at": ts, "updated_at": ts})
        if n.project_id:
            self.link(LinkIn(src_type="note", src_id=str(nid), dst_type="project",
                             dst_id=n.project_id, relation="about"))
        return self.db.one("SELECT * FROM notes WHERE id = ?", (nid,)) or {}

    def create_research(self, r: ResearchIn) -> dict[str, Any]:
        self._check_project(r.project_id)
        ts = now_iso()
        rid = self.db.insert("research_projects",
                             {**r.model_dump(), "created_at": ts, "updated_at": ts})
        if r.project_id:
            self.link(LinkIn(src_type="research", src_id=str(rid), dst_type="project",
                             dst_id=r.project_id, relation="extends"))
        log_activity(self.db, "research", f"Research project created: {r.title}", r.project_id,
                     {"research_id": rid, "origin": r.origin})
        return self.db.one("SELECT * FROM research_projects WHERE id = ?", (rid,)) or {}

    def create_paper(self, p: PaperIn) -> dict[str, Any]:
        pid = self.db.insert("papers", {**p.model_dump(), "created_at": now_iso()})
        return self.db.one("SELECT * FROM papers WHERE id = ?", (pid,)) or {}

    def create_experiment(self, e: ExperimentIn) -> dict[str, Any]:
        self._check_project(e.project_id)
        ts = now_iso()
        eid = self.db.insert("experiments", {**e.model_dump(), "created_at": ts, "updated_at": ts})
        if e.project_id:
            self.link(LinkIn(src_type="experiment", src_id=str(eid), dst_type="project",
                             dst_id=e.project_id, relation="tests"))
        if e.research_id:
            self.link(LinkIn(src_type="experiment", src_id=str(eid), dst_type="research",
                             dst_id=str(e.research_id), relation="part_of"))
        log_activity(self.db, "experiment", f"Experiment recorded: {e.title}", e.project_id,
                     {"experiment_id": eid})
        return self.db.one("SELECT * FROM experiments WHERE id = ?", (eid,)) or {}

    def link(self, link: LinkIn) -> None:
        self.db.execute(
            "INSERT OR IGNORE INTO links (src_type, src_id, dst_type, dst_id, relation, created_at)"
            " VALUES (?, ?, ?, ?, ?, ?)",
            (link.src_type, link.src_id, link.dst_type, link.dst_id, link.relation, now_iso()))
