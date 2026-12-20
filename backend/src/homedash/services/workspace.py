"""Create new project folders and open them in Claude Code, VS Code or the file manager.

Safety rules:
- New folders are created only directly inside HOMEDASH_PROJECTS_ROOT, named by a validated
  slug ([a-z0-9-]), and never over an existing folder.
- Launchers are fixed argv templates. The only variable is a registered project directory.
  On Windows, .cmd launchers (VS Code) run through cmd.exe, so the path must also pass a
  strict character check before it is handed to them.
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any, Literal

from ..db import Database, now_iso
from ..registry import ContextConfig, ProjectConfig, Registry
from ..security import audit, log_activity
from .runner import run

IS_WINDOWS = sys.platform.startswith("win")
SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$")
SAFE_PATH_RE = re.compile(r"^[A-Za-z0-9 _\-.:\\/()]+$")
Launcher = Literal["claude_code", "vscode", "folder"]


def slugify(name: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return s[:40].strip("-")


class WorkspaceError(Exception):
    pass


class Workspace:
    def __init__(self, db: Database, registry: Registry, root: Path | None):
        self.db, self.registry, self.root = db, registry, root

    # ------------------------------------------------------------ registry merge
    def load_created(self) -> None:
        for row in self.db.all("SELECT config FROM workspace_projects ORDER BY created_at"):
            cfg = ProjectConfig.model_validate(json.loads(row["config"]))
            if cfg.id not in self.registry.ids:
                self.registry.projects.append(cfg)

    # ------------------------------------------------------------ create
    def create(self, *, name: str, description: str, git_init: bool, idea: str = "",
               actor: str = "user") -> ProjectConfig:
        if self.root is None:
            raise WorkspaceError("HOMEDASH_PROJECTS_ROOT is not set, so the dashboard does not "
                                 "know where to create projects")
        if not self.root.is_dir():
            raise WorkspaceError(f"projects folder not found: {self.root}")
        slug = slugify(name)
        if not SLUG_RE.fullmatch(slug):
            raise WorkspaceError("name must give a folder name of 3-40 letters, digits or dashes")
        if slug in self.registry.ids:
            raise WorkspaceError(f"a project with id {slug!r} is already registered")
        path = (self.root / slug).resolve()
        if path.parent != self.root.resolve():
            raise WorkspaceError("refusing to create a folder outside the projects folder")
        if path.exists():
            raise WorkspaceError(f"{path} already exists")
        path.mkdir()
        readme = [f"# {name.strip()}", "", description.strip() or "_No description yet._", ""]
        if idea.strip():
            readme += ["## Origin", "", "Started from the Home Dashboard idea bank:", "",
                       idea.strip(), ""]
        readme += ["## Status", "", f"Created {now_iso()[:10]} from Home Dashboard.", ""]
        (path / "README.md").write_text("\n".join(readme), encoding="utf-8")
        (path / ".gitignore").write_text(".env\n.venv/\nnode_modules/\n__pycache__/\n",
                                         encoding="utf-8")
        if git_init:
            run(["git", "init", "-q", "-b", "main"], cwd=path, timeout=20)
        cfg = ProjectConfig(
            id=slug, name=name.strip()[:80], description=description.strip()[:2000],
            path=str(path), version_file=None,
            context=ContextConfig(include=["README.md", "docs/**/*.md", "**/*.py", "**/*.ts",
                                           "**/*.tsx", "pyproject.toml", "package.json",
                                           "docker-compose.yml"],
                                  pinned=["README.md"]),
        )
        self.db.execute("INSERT INTO workspace_projects VALUES (?, ?, ?)",
                        (slug, cfg.model_dump_json(), now_iso()))
        self.registry.projects.append(cfg)
        audit(self.db, actor=actor, action="workspace.create_project", target=slug,
              params={"path": str(path), "git_init": git_init}, decision="allowed")
        log_activity(self.db, "system", f"New project created: {cfg.name}", slug,
                     {"path": str(path)})
        return cfg

    # ------------------------------------------------------------ launchers
    def open(self, project: ProjectConfig, launcher: Launcher) -> dict[str, Any]:
        path = project.root
        if not path.is_dir():
            raise WorkspaceError(f"project directory not found: {path}")
        hint = {"claude_code": f'cd "{path}" && claude', "vscode": f'code "{path}"',
                "folder": str(path)}[launcher]
        argv = self._argv(launcher, path)
        if argv is None:
            return {"launched": False, "command": hint,
                    "detail": "no launcher available on this machine; run the command yourself"}
        kwargs: dict[str, Any] = {"cwd": path, "stdin": subprocess.DEVNULL,
                                  "stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL}
        if IS_WINDOWS:
            kwargs["creationflags"] = subprocess.CREATE_NEW_PROCESS_GROUP
        else:
            kwargs["start_new_session"] = True
        try:
            subprocess.Popen(argv, **kwargs)
        except OSError as e:
            return {"launched": False, "command": hint, "detail": str(e)}
        audit(self.db, actor="user", action=f"workspace.open.{launcher}", target=project.id,
              decision="allowed")
        return {"launched": True, "command": hint}

    def _argv(self, launcher: Launcher, path: Path) -> list[str] | None:
        p = str(path)
        if launcher == "folder":
            if IS_WINDOWS:
                return ["explorer", p]
            opener = "open" if sys.platform == "darwin" else shutil.which("xdg-open")
            return [opener, p] if opener else None
        if launcher == "vscode":
            code = shutil.which("code")
            if not code:
                return None
            if IS_WINDOWS and not SAFE_PATH_RE.match(p):
                raise WorkspaceError("path has characters that are unsafe for code.cmd")
            return [code, p]
        # claude_code: a new terminal window running `claude` in the project folder
        if not shutil.which("claude"):
            return None
        if IS_WINDOWS:
            wt = shutil.which("wt")
            if wt:
                return [wt, "-d", p, "claude"]
            if not SAFE_PATH_RE.match(p):
                raise WorkspaceError("path has characters that are unsafe for cmd.exe")
            return ["cmd.exe", "/c", "start", "Claude Code", "/D", p, "cmd", "/k", "claude"]
        if sys.platform == "darwin":
            return ["open", "-a", "Terminal", p]  # opens a shell there; user types `claude`
        term = shutil.which("x-terminal-emulator") or shutil.which("gnome-terminal")
        return [term, "--working-directory", p, "--", "claude"] if term else None
