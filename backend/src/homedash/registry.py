"""Project registry: the allowlist of everything the dashboard may touch.

The frontend (and Claude) only ever refer to a project, compose service or process by its
id. Paths, compose files, argv and ports come from projects.yaml on the server, which is
validated here. Nothing from a request is ever turned into a command line.
"""

from __future__ import annotations

import re
from pathlib import Path, PureWindowsPath
from typing import Literal

import yaml
from pydantic import BaseModel, Field, field_validator, model_validator

ID_RE = r"^[a-z][a-z0-9_-]{0,39}$"

# Executables a registered process may start with. A process entry cannot run a shell.
ALLOWED_EXECUTABLES = {"uv", "uv.exe", "py", "py.exe", "python", "python.exe", "python3",
                       "npm", "npm.cmd", "node", "node.exe", "just", "just.exe"}
SHELLS = {"sh", "bash", "cmd", "cmd.exe", "powershell", "powershell.exe", "pwsh", "pwsh.exe"}

# Never indexed or sent to the model, whatever the include globs say.
ALWAYS_EXCLUDED = [
    ".git/**", "**/.env", "**/.env.*", "**/*.pem", "**/*.key", "**/id_rsa*", "**/*secret*",
    "**/node_modules/**", "**/.venv/**", "**/venv/**", "**/__pycache__/**", "**/*.sqlite*",
    "**/dist/**", "**/.mypy_cache/**", "**/.ruff_cache/**", "**/.pytest_cache/**",
]


class ComposeConfig(BaseModel):
    file: str = "docker-compose.yml"
    services: list[str] = Field(default_factory=list)

    @field_validator("services")
    @classmethod
    def _svc(cls, v: list[str]) -> list[str]:
        for s in v:
            if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}", s):
                raise ValueError(f"invalid compose service name {s!r}")
        return v


class ProcessConfig(BaseModel):
    id: str
    label: str
    argv: list[str]
    port: int | None = None
    health_url: str | None = None
    web_url: str | None = None
    env: dict[str, str] = Field(default_factory=dict)
    requires: list[str] = Field(default_factory=list)  # compose services it depends on

    @field_validator("id")
    @classmethod
    def _id(cls, v: str) -> str:
        if not re.fullmatch(ID_RE, v):
            raise ValueError(f"invalid process id {v!r}")
        return v

    @field_validator("argv")
    @classmethod
    def _argv(cls, v: list[str]) -> list[str]:
        if not v:
            raise ValueError("argv must not be empty")
        exe = PureWindowsPath(v[0]).name.lower() if "\\" in v[0] else Path(v[0]).name.lower()
        if exe in SHELLS:
            raise ValueError("processes may not start a shell")
        if exe not in ALLOWED_EXECUTABLES:
            raise ValueError(f"executable {v[0]!r} is not in the allowlist {sorted(ALLOWED_EXECUTABLES)}")
        for a in v:
            if any(c in a for c in "\n\r\0"):
                raise ValueError("argv items may not contain control characters")
        return v

    @field_validator("health_url", "web_url")
    @classmethod
    def _local(cls, v: str | None) -> str | None:
        if v and not re.match(r"^http://(127\.0\.0\.1|localhost)(:\d+)?(/|$)", v):
            raise ValueError("health_url and web_url must point at 127.0.0.1 or localhost")
        return v


class ExperimentSource(BaseModel):
    adapter: Literal["sqlite_trials", "run_folders"]
    path: str


class ContextConfig(BaseModel):
    include: list[str] = Field(default_factory=lambda: ["README.md", "docs/**/*.md"])
    exclude: list[str] = Field(default_factory=list)
    pinned: list[str] = Field(default_factory=lambda: ["README.md"])
    roadmap: str | None = None
    max_file_kb: int = 200


class Link(BaseModel):
    label: str
    url: str


class ProjectConfig(BaseModel):
    id: str
    name: str
    description: str = ""
    path: str
    repo_url: str | None = None
    version_file: str | None = "pyproject.toml"
    stack: list[str] = Field(default_factory=list)
    compose: ComposeConfig | None = None
    processes: list[ProcessConfig] = Field(default_factory=list)
    links: list[Link] = Field(default_factory=list)
    experiments: list[ExperimentSource] = Field(default_factory=list)
    context: ContextConfig = Field(default_factory=ContextConfig)
    related: list[str] = Field(default_factory=list)

    @field_validator("id")
    @classmethod
    def _id(cls, v: str) -> str:
        if not re.fullmatch(ID_RE, v):
            raise ValueError(f"invalid project id {v!r}")
        return v

    @field_validator("path")
    @classmethod
    def _abs(cls, v: str) -> str:
        if not (Path(v).is_absolute() or PureWindowsPath(v).is_absolute()):
            raise ValueError("project path must be absolute")
        return v

    @model_validator(mode="after")
    def _unique(self) -> ProjectConfig:
        ids = [p.id for p in self.processes]
        if len(ids) != len(set(ids)):
            raise ValueError("process ids must be unique within a project")
        return self

    @property
    def root(self) -> Path:
        return Path(self.path)

    def process(self, pid: str) -> ProcessConfig:
        for p in self.processes:
            if p.id == pid:
                return p
        raise KeyError(pid)

    def resolve_inside(self, rel: str) -> Path:
        """Resolve a relative path and refuse anything that escapes the project root."""
        root = self.root.resolve()
        target = (root / rel).resolve()
        if target != root and root not in target.parents:
            raise PermissionError("path escapes the project directory")
        return target


class Registry(BaseModel):
    projects: list[ProjectConfig]

    @model_validator(mode="after")
    def _unique(self) -> Registry:
        ids = [p.id for p in self.projects]
        if len(ids) != len(set(ids)):
            raise ValueError("project ids must be unique")
        ports = [pr.port for p in self.projects for pr in p.processes if pr.port]
        dupes = {x for x in ports if ports.count(x) > 1}
        if dupes:
            raise ValueError(f"two registered processes use the same port: {sorted(dupes)}")
        return self

    def get(self, project_id: str) -> ProjectConfig:
        for p in self.projects:
            if p.id == project_id:
                return p
        raise KeyError(project_id)

    @property
    def ids(self) -> list[str]:
        return [p.id for p in self.projects]


def load_registry(path: Path) -> Registry:
    if not path.is_file():
        return Registry(projects=[])
    data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    return Registry.model_validate(data)
