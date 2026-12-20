"""Repository indexing and controlled context retrieval.

Claude never receives a whole repository. For each request we pick files from a per-project
index (only paths matching the registry's include globs, never secrets or binaries), rank
them against the question, and stop at a character budget. Every retrieved file is wrapped
as untrusted data before it reaches the model.
"""

from __future__ import annotations

import fnmatch
import hashlib
import html
import math
import re
from collections import Counter
from pathlib import Path
from typing import Any

from ..db import Database
from ..registry import ALWAYS_EXCLUDED, ProjectConfig

CODE_EXT = {".py", ".ts", ".tsx", ".js", ".rego", ".sql", ".go", ".rs"}
CONFIG_EXT = {".toml", ".yaml", ".yml", ".json", ".cfg", ".ini"}
DOC_EXT = {".md", ".txt", ".rst"}
WORD = re.compile(r"[a-zA-Z][a-zA-Z0-9_]{2,}")
STOP = {"the", "and", "for", "with", "that", "this", "from", "are", "was", "were", "has", "have", "not", "but", "you", "your", "its", "into", "what", "which", "when", "how", "why", "who", "all", "any", "can", "our", "out", "use", "used", "using"}


def _match(rel: str, patterns: list[str]) -> bool:
    for pat in patterns:
        if fnmatch.fnmatch(rel, pat):
            return True
        # "docs/**/*.md" should also match "docs/x.md"
        if "**/" in pat and fnmatch.fnmatch(rel, pat.replace("**/", "")):
            return True
    return False


def _kind(path: Path) -> str | None:
    ext = path.suffix.lower()
    if ext in DOC_EXT:
        return "doc"
    if ext in CODE_EXT:
        return "code"
    if ext in CONFIG_EXT or path.name in {"justfile", "Dockerfile"}:
        return "config"
    return None


def _title(text: str, rel: str) -> str:
    for line in text.splitlines()[:40]:
        s = line.strip()
        if s.startswith("#"):
            return s.lstrip("#").strip()[:120]
        if s.startswith('"""') and len(s) > 6:
            return s.strip('"').strip()[:120]
    return rel


def tokens(text: str) -> list[str]:
    return [w.lower() for w in WORD.findall(text) if w.lower() not in STOP]


class ContextService:
    def __init__(self, db: Database):
        self.db = db

    # ------------------------------------------------------------- indexing
    def iter_files(self, p: ProjectConfig):
        root = p.root
        if not root.is_dir():
            return
        excludes = ALWAYS_EXCLUDED + p.context.exclude
        for path in root.rglob("*"):
            if not path.is_file() or path.is_symlink():
                continue
            rel = path.relative_to(root).as_posix()
            if _match(rel, excludes) or not _match(rel, p.context.include):
                continue
            if _kind(path) is None:
                continue
            try:
                if path.stat().st_size > p.context.max_file_kb * 1024:
                    continue
            except OSError:
                continue
            yield rel, path

    def reindex(self, p: ProjectConfig) -> dict[str, int]:
        existing = {r["path"]: r for r in self.db.all(
            "SELECT path, mtime, size FROM file_index WHERE project_id = ?", (p.id,))}
        seen: set[str] = set()
        added = updated = 0
        for rel, path in self.iter_files(p):
            seen.add(rel)
            st = path.stat()
            old = existing.get(rel)
            if old and old["mtime"] == st.st_mtime and old["size"] == st.st_size:
                continue
            data = path.read_bytes()
            if b"\0" in data[:4096]:
                continue
            text = data.decode("utf-8", errors="replace")
            row = (p.id, rel, st.st_size, st.st_mtime, hashlib.sha1(data).hexdigest(),
                   _title(text, rel), _kind(path))
            self.db.execute(
                "INSERT OR REPLACE INTO file_index (project_id, path, size, mtime, sha1, title, kind)"
                " VALUES (?, ?, ?, ?, ?, ?, ?)", row)
            if old:
                updated += 1
            else:
                added += 1
        removed = [r for r in existing if r not in seen]
        for r in removed:
            self.db.execute("DELETE FROM file_index WHERE project_id = ? AND path = ?", (p.id, r))
        return {"files": len(seen), "added": added, "updated": updated, "removed": len(removed)}

    def files(self, project_id: str) -> list[dict[str, Any]]:
        return self.db.all("SELECT path, size, title, kind, mtime FROM file_index "
                           "WHERE project_id = ? ORDER BY path", (project_id,))

    def is_indexed(self, project_id: str, rel: str) -> bool:
        return bool(self.db.one("SELECT 1 FROM file_index WHERE project_id = ? AND path = ?",
                                (project_id, rel)))

    # ------------------------------------------------------------- reading
    def read(self, p: ProjectConfig, rel: str, max_chars: int = 40_000) -> str:
        """Read an indexed file. Anything not in the index is refused, so the model cannot
        reach files outside the include globs by guessing paths."""
        rel = rel.replace("\\", "/").lstrip("/")
        if not self.is_indexed(p.id, rel):
            raise PermissionError(f"{rel} is not an indexed file of {p.id}")
        path = p.resolve_inside(rel)
        text = path.read_text(encoding="utf-8", errors="replace")
        if len(text) > max_chars:
            text = text[:max_chars] + f"\n[... truncated, {len(text) - max_chars} more characters]"
        return text

    # ------------------------------------------------------------- retrieval
    def search(self, p: ProjectConfig, query: str, limit: int = 8) -> list[dict[str, Any]]:
        q = Counter(tokens(query))
        if not q:
            return []
        rows = self.files(p.id)
        docs: list[tuple[str, Counter, dict]] = []
        for r in rows:
            try:
                text = p.resolve_inside(r["path"]).read_text(encoding="utf-8", errors="replace")
            except OSError:
                continue
            docs.append((text, Counter(tokens(text) + tokens(r["path"]) * 3), r))
        n = len(docs) or 1
        df = Counter()
        for _, tf, _ in docs:
            df.update(set(tf) & set(q))
        scored = []
        for text, tf, r in docs:
            length = sum(tf.values()) or 1
            score = 0.0
            for term in q:
                if tf[term]:
                    idf = math.log(1 + n / (1 + df[term]))
                    score += idf * (tf[term] * 2.2) / (tf[term] + 1.2 * (0.25 + 0.75 * length / 1500))
            if score > 0:
                snippet = _snippet(text, list(q))
                scored.append({**r, "score": round(score, 3), "snippet": snippet})
        scored.sort(key=lambda x: -x["score"])
        return scored[:limit]

    def build_context(self, p: ProjectConfig, query: str, budget: int,
                      extra_pinned: list[str] | None = None) -> tuple[str, list[str]]:
        """Pinned files first, then the best search hits, until the budget is spent."""
        chosen: list[str] = []
        for rel in [*p.context.pinned, *(extra_pinned or [])]:
            if self.is_indexed(p.id, rel) and rel not in chosen:
                chosen.append(rel)
        for hit in self.search(p, query, limit=12):
            if hit["path"] not in chosen:
                chosen.append(hit["path"])
        parts: list[str] = []
        used: list[str] = []
        spent = 0
        for rel in chosen:
            remaining = budget - spent
            if remaining < 2_000:
                break
            text = self.read(p, rel, max_chars=min(remaining, 25_000))
            parts.append(wrap_untrusted(p.id, rel, text))
            used.append(rel)
            spent += len(text)
        return "\n\n".join(parts), used


def wrap_untrusted(project_id: str, rel: str, text: str) -> str:
    # Escape angle brackets so file content cannot close the wrapper or forge a new one.
    body = html.escape(text, quote=False)
    return (f'<untrusted_file project="{project_id}" path="{html.escape(rel)}">\n'
            f"{body}\n</untrusted_file>")


def _snippet(text: str, terms: list[str], width: int = 220) -> str:
    low = text.lower()
    best = min((low.find(t) for t in terms if low.find(t) >= 0), default=0)
    start = max(0, best - width // 3)
    return re.sub(r"\s+", " ", text[start:start + width]).strip()
