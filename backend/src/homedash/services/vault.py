"""Obsidian vault link.

Reading: the vault is indexed with the same ContextService as projects (Markdown only, never
.obsidian/ or attachments), so the Knowledge Base and Claude can search it. Vault text is
treated as untrusted data like any repository file.
Writing: the dashboard only ever creates NEW notes, inside one inbox folder of the vault
(default "Inbox"). It never edits or deletes an
existing vault note.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

import yaml

from ..db import Database, now_iso
from ..registry import ContextConfig, ProjectConfig
from ..security import audit
from .context import ContextService

VAULT_ID = "vault"
SAFE_TITLE = re.compile(r'[<>:"/\\|?*\x00-\x1f]')


class VaultError(Exception):
    pass


def parse_frontmatter(text: str) -> tuple[dict[str, Any], str]:
    if text.startswith("---"):
        end = text.find("\n---", 3)
        if end != -1:
            try:
                meta = yaml.safe_load(text[3:end]) or {}
                if isinstance(meta, dict):
                    return meta, text[end + 4:].lstrip("\n")
            except yaml.YAMLError:
                pass
    return {}, text


class Vault:
    def __init__(self, db: Database, context: ContextService, path: Path | None,
                 inbox: str = "Inbox"):
        self.db, self.context, self.inbox = db, context, inbox
        self.path = path
        self.pseudo = ProjectConfig(
            id=VAULT_ID, name="Obsidian vault", path=str(path or Path("/nonexistent").resolve()),
            version_file=None,
            context=ContextConfig(include=["**/*.md", "*.md"],
                                  exclude=["**/.obsidian/**", ".obsidian/**", "**/.trash/**",
                                           "Templates/**", "*Templates/**", "**/_vault-backup*/**"],
                                  pinned=[], max_file_kb=400))

    @property
    def enabled(self) -> bool:
        return bool(self.path and self.path.is_dir())

    def _require(self) -> None:
        if not self.enabled:
            raise VaultError("HOMEDASH_OBSIDIAN_VAULT is not set or the folder does not exist")

    def reindex(self) -> dict[str, int]:
        self._require()
        return self.context.reindex(self.pseudo)

    def notes(self) -> list[dict[str, Any]]:
        self._require()
        if not self.context.files(VAULT_ID):
            self.reindex()
        out = []
        for f in self.context.files(VAULT_ID):
            folder, _, name = f["path"].rpartition("/")
            out.append({"path": f["path"], "folder": folder, "name": name[:-3],
                        "title": f["title"], "size": f["size"], "mtime": f["mtime"]})
        return out

    def read(self, rel: str) -> dict[str, Any]:
        self._require()
        text = self.context.read(self.pseudo, rel, max_chars=400_000)
        meta, body = parse_frontmatter(text)
        return {"path": rel, "meta": meta, "body": body}

    def search(self, query: str, limit: int = 12) -> list[dict[str, Any]]:
        self._require()
        self.reindex()
        return [{k: h[k] for k in ("path", "title", "snippet", "score")}
                for h in self.context.search(self.pseudo, query, limit)]

    def ideas(self) -> list[dict[str, Any]]:
        """Project hub notes marked status: idea, for the Idea Bank import."""
        out = []
        for n in self.notes():
            folders = n["path"].split("/")[:-1]
            if not any(f.lower().endswith("projects") for f in folders):
                continue
            meta, body = parse_frontmatter(
                self.context.read(self.pseudo, n["path"], max_chars=60_000))
            if meta.get("type") == "project" and str(meta.get("status")) == "idea":
                summary = re.sub(r"^#.*$", "", body, count=1, flags=re.MULTILINE).strip()
                out.append({"path": n["path"], "title": n["name"], "summary": summary[:4000]})
        return out

    def write_note(self, *, title: str, body: str, kind: str, project: str | None,
                   source: str) -> str:
        """Create a new note in the inbox folder. Never overwrites."""
        self._require()
        assert self.path is not None
        clean = SAFE_TITLE.sub("", title).strip().strip(".")[:120] or "Untitled"
        folder = (self.path / self.inbox).resolve()
        if self.path.resolve() not in folder.parents:
            raise VaultError("inbox folder must be inside the vault")
        folder.mkdir(exist_ok=True)
        target = folder / f"{clean}.md"
        n = 2
        while target.exists():
            target = folder / f"{clean} {n}.md"
            n += 1
        meta = {"type": {"decision": "research", "finding": "finding", "concept": "concept",
                         "learning": "learning-note"}.get(kind, "resource"),
                "status": "seed", "source": source,
                "created": now_iso()[:10], "updated": now_iso()[:10]}
        if project:
            meta["related_projects"] = [f"[[{project}]]"]
        content = "---\n" + yaml.safe_dump(meta, sort_keys=False, allow_unicode=True) + "---\n"
        content += body if body.lstrip().startswith("#") else f"# {title}\n\n{body}"
        target.write_text(content, encoding="utf-8")
        rel = target.relative_to(self.path).as_posix()
        audit(self.db, actor="user", action="vault.write_note", target=rel, decision="allowed")
        return rel
