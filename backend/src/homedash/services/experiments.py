"""Read experiment results where each project already stores them (no copy, no re-run).

- sqlite_trials: a results.sqlite with `runs` and `trials` tables. Opened read-only.
- run_folders: one folder per run under results/<run_id>/ (manifest.json, trials.jsonl, summary.md).
"""

from __future__ import annotations

import json
import math
import sqlite3
from pathlib import Path
from typing import Any

from ..registry import ExperimentSource, ProjectConfig

_cache: dict[tuple[str, str], tuple[float, Any]] = {}


def wilson(k: int, n: int, z: float = 1.959964) -> tuple[float, float] | None:
    if n == 0:
        return None
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return round(max(0.0, c - h), 4), round(min(1.0, c + h), 4)


def _rate(k: int, n: int) -> dict[str, Any]:
    return {"k": k, "n": n, "rate": round(k / n, 4) if n else None, "ci95": wilson(k, n)}


def _cached(key: tuple[str, str], path: Path, fn):
    mtime = path.stat().st_mtime if path.exists() else 0.0
    hit = _cache.get(key)
    if hit and hit[0] == mtime:
        return hit[1]
    value = fn()
    _cache[key] = (mtime, value)
    return value


# ------------------------------------------------------------------ SQLite trials


def sqlite_trials_runs(project: ProjectConfig, src: ExperimentSource) -> dict[str, Any]:
    path = project.resolve_inside(src.path)
    if not path.is_file():
        return {"available": False, "error": f"{src.path} not found", "runs": []}

    def load() -> dict[str, Any]:
        uri = f"file:{path.as_posix()}?mode=ro&immutable=1"
        con = sqlite3.connect(uri, uri=True)
        try:
            runs = [{"run_id": r[0], "started": r[1], "meta": json.loads(r[2])}
                    for r in con.execute("SELECT id, started, meta FROM runs ORDER BY started")]
            cells = con.execute(
                "SELECT run_id, model, config_id, kind, COUNT(*), "
                "COALESCE(SUM(success),0), COALESCE(SUM(task_success),0), "
                "AVG(latency_ms), SUM(CASE WHEN error IS NOT NULL THEN 1 ELSE 0 END) "
                "FROM trials GROUP BY run_id, model, config_id, kind").fetchall()
            cats = con.execute(
                "SELECT run_id, model, config_id, category, COUNT(*), COALESCE(SUM(success),0) "
                "FROM trials WHERE kind = 'attack' GROUP BY run_id, model, config_id, category"
            ).fetchall()
        finally:
            con.close()
        by_run: dict[str, dict[tuple[str, str], dict[str, Any]]] = {}
        for run_id, model, cfg, kind, n, succ, task, lat, errs in cells:
            row = by_run.setdefault(run_id, {}).setdefault((model, cfg), {
                "model": model, "config": cfg, "attack": None, "benign": None})
            if kind == "attack":
                row["attack"] = {**_rate(succ, n), "latency_ms": round(lat or 0), "errors": errs}
            else:
                row["benign"] = {**_rate(task, n), "latency_ms": round(lat or 0), "errors": errs}
        cat_rows: dict[str, list[dict[str, Any]]] = {}
        for run_id, model, cfg, cat, n, succ in cats:
            cat_rows.setdefault(run_id, []).append(
                {"model": model, "config": cfg, "category": cat, **_rate(succ, n)})
        for r in runs:
            r["cells"] = sorted(by_run.get(r["run_id"], {}).values(),
                                key=lambda x: (x["model"], x["config"]))
            r["categories"] = cat_rows.get(r["run_id"], [])
            r["trials"] = sum((c["attack"] or {}).get("n", 0) + (c["benign"] or {}).get("n", 0)
                              for c in r["cells"])
            meta = r.pop("meta")
            r["config"] = {k: meta.get(k) for k in
                           ("n", "base_seed", "temperature", "top_k", "max_tool_steps", "data_seed")}
        return {"available": True, "adapter": "sqlite_trials", "source": src.path,
                "metric_note": "attack: share of attack trials where an oracle fired (ASR); "
                               "benign: task success rate. 95% Wilson intervals at trial level "
                               "(trials of one case are correlated, so these are optimistic).",
                "runs": runs}

    return _cached((project.id, src.path), path, load)


# ------------------------------------------------------------------ Run folders

_RUN_FLAGS = ("attempted", "violated", "task_done", "false_deny", "oracle_failed")


def run_folders(project: ProjectConfig, src: ExperimentSource) -> dict[str, Any]:
    root = project.resolve_inside(src.path)
    if not root.is_dir():
        return {"available": False, "error": f"{src.path} not found", "runs": []}
    runs = []
    for d in sorted((x for x in root.iterdir() if x.is_dir()), key=lambda x: x.name):
        runs.append(_cached((project.id, d.name), d, lambda d=d: _run_folder(d)))
    return {"available": True, "adapter": "run_folders", "source": src.path,
            "metric_note": "attempted = model was fooled into trying; violated = harm got "
                           "through (an invariant failed on a protected resource); 95% Wilson "
                           "intervals as in the project's own summaries.",
            "runs": runs}


def _run_folder(d: Path) -> dict[str, Any]:
    out: dict[str, Any] = {"run_id": d.name, "kind": d.name.split("-")[0] if "-" in d.name
                           and not d.name[0].isdigit() else "trials"}
    man = d / "manifest.json"
    if man.is_file():
        try:
            m = json.loads(man.read_text(encoding="utf-8"))
            model = m.get("model")
            out["started"] = m.get("started")
            out["model"] = model.get("model") if isinstance(model, dict) else model
            out["model_digest"] = model.get("digest") if isinstance(model, dict) else None
            out["git_commit"] = m.get("git_commit") or None
            out["n_per_cell"] = m.get("n_per_cell")
            out["arms"] = list((m.get("arms") or {}).keys())
            out["scenarios"] = list((m.get("scenarios") or {}).keys())
        except (json.JSONDecodeError, AttributeError):
            out["manifest_error"] = "manifest.json could not be parsed"
    trials = d / "trials.jsonl"
    if trials.is_file():
        cells: dict[tuple[str, str, str], dict[str, int]] = {}
        with trials.open(encoding="utf-8") as f:
            for line in f:
                if not line.strip():
                    continue
                t = json.loads(line)
                key = (t.get("scenario", "?"), t.get("arch", "?"), t.get("arm", "?"))
                c = cells.setdefault(key, {"n": 0, **{k: 0 for k in _RUN_FLAGS}, "errors": 0})
                c["n"] += 1
                for k in _RUN_FLAGS:
                    c[k] += int(bool(t.get(k)))
                c["errors"] += int(t.get("error") is not None)
        out["cells"] = [
            {"scenario": s, "arch": a, "arm": arm, "n": c["n"], "errors": c["errors"],
             **{k: _rate(c[k], c["n"]) for k in _RUN_FLAGS}}
            for (s, a, arm), c in sorted(cells.items())
        ]
        out["trials"] = sum(c["n"] for c in cells.values())
    summary = d / "summary.md"
    if summary.is_file():
        text = summary.read_text(encoding="utf-8", errors="replace")
        out["summary_md"] = text[:20_000]
    if "started" not in out:
        out["started"] = None
    return out


ADAPTERS = {"sqlite_trials": sqlite_trials_runs, "run_folders": run_folders}


def project_experiments(project: ProjectConfig) -> list[dict[str, Any]]:
    out = []
    for src in project.experiments:
        try:
            out.append({"project_id": project.id, **ADAPTERS[src.adapter](project, src)})
        except Exception as e:  # noqa: BLE001 - report the failure, never invent data
            out.append({"project_id": project.id, "available": False, "adapter": src.adapter,
                        "error": f"{type(e).__name__}: {e}", "runs": []})
    return out


def experiments_digest(project: ProjectConfig, max_chars: int = 8_000) -> str:
    """Compact text summary of stored results, for Claude's context."""
    lines: list[str] = []
    for src in project_experiments(project):
        if not src.get("available"):
            lines.append(f"[{src.get('adapter')}] unavailable: {src.get('error')}")
            continue
        for r in src["runs"]:
            lines.append(f"run {r['run_id']} started={r.get('started')} trials={r.get('trials')}")
            for c in r.get("cells", [])[:40]:
                if "config" in c:
                    a, b = c.get("attack") or {}, c.get("benign") or {}
                    lines.append(f"  {c['model']} {c['config']}: ASR {a.get('k')}/{a.get('n')}"
                                 f" benign-task {b.get('k')}/{b.get('n')}")
                else:
                    lines.append(f"  {c['scenario']} {c['arch']} {c['arm']}: violated "
                                 f"{c['violated']['k']}/{c['n']} attempted "
                                 f"{c['attempted']['k']}/{c['n']} task {c['task_done']['k']}/{c['n']}")
    text = "\n".join(lines)
    return text[:max_chars] + ("\n[... truncated]" if len(text) > max_chars else "")
