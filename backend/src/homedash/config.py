"""Settings, read once from environment variables (see .env.example)."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[2]
REPO_ROOT = BACKEND_ROOT.parent


def _load_dotenv(path: Path) -> None:
    """Minimal .env loader: KEY=VALUE lines, no interpolation. Real env vars win."""
    if not path.is_file():
        return
    for raw in path.read_text(encoding="utf-8-sig").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key, value = key.strip(), value.strip().strip('"').strip("'")
        if value:  # an empty KEY= line means "use the default"
            os.environ.setdefault(key, value)


def _bool(name: str, default: bool) -> bool:
    v = os.environ.get(name)
    return default if v is None else v.strip().lower() in {"1", "true", "yes", "on"}


@dataclass
class Settings:
    data_dir: Path
    registry_path: Path
    host: str = "127.0.0.1"
    port: int = 8400
    password_hash: str = ""
    session_hours: int = 12
    allowed_hosts: list[str] = field(default_factory=lambda: ["127.0.0.1", "localhost"])
    model: str = "claude-opus-5-5"
    effort: str = "medium"
    web_research: bool = True
    anthropic_configured: bool = False
    docker_bin: str = "docker"
    git_bin: str = "git"
    frontend_dist: Path | None = None
    context_char_budget: int = 60_000
    rate_limit_per_min: int = 120
    ai_rate_limit_per_min: int = 10
    projects_root: Path | None = None
    ollama_url: str = "http://127.0.0.1:11434"
    obsidian_vault: Path | None = None
    vault_inbox: str = "Inbox"
    backup_dir: Path | None = None

    @property
    def db_path(self) -> Path:
        return self.data_dir / "homedash.sqlite"

    @property
    def logs_dir(self) -> Path:
        return self.data_dir / "logs"


def load_settings(env_file: Path | None = None) -> Settings:
    _load_dotenv(env_file or REPO_ROOT / ".env")
    data_dir = Path(os.environ.get("HOMEDASH_DATA_DIR", REPO_ROOT / "data")).resolve()
    registry = Path(os.environ.get("HOMEDASH_REGISTRY", REPO_ROOT / "projects.yaml")).resolve()
    dist = Path(os.environ.get("HOMEDASH_FRONTEND_DIST", REPO_ROOT / "frontend" / "dist"))
    hosts = os.environ.get("HOMEDASH_ALLOWED_HOSTS", "127.0.0.1,localhost")
    s = Settings(
        data_dir=data_dir,
        registry_path=registry,
        host=os.environ.get("HOMEDASH_HOST", "127.0.0.1"),
        port=int(os.environ.get("HOMEDASH_PORT", "8400")),
        password_hash=os.environ.get("HOMEDASH_PASSWORD_HASH", ""),
        session_hours=int(os.environ.get("HOMEDASH_SESSION_HOURS", "12")),
        allowed_hosts=[h.strip() for h in hosts.split(",") if h.strip()],
        model=os.environ.get("HOMEDASH_MODEL", "claude-opus-5-5"),
        effort=os.environ.get("HOMEDASH_EFFORT", "medium"),
        web_research=_bool("HOMEDASH_WEB_RESEARCH", True),
        anthropic_configured=bool(
            os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_AUTH_TOKEN")
            or os.environ.get("ANTHROPIC_PROFILE")
        ),
        docker_bin=os.environ.get("HOMEDASH_DOCKER_BIN", "docker"),
        git_bin=os.environ.get("HOMEDASH_GIT_BIN", "git"),
        frontend_dist=dist if dist.is_dir() else None,
        context_char_budget=int(os.environ.get("HOMEDASH_CONTEXT_CHARS", "60000")),
        rate_limit_per_min=int(os.environ.get("HOMEDASH_RATE_LIMIT", "120")),
        ai_rate_limit_per_min=int(os.environ.get("HOMEDASH_AI_RATE_LIMIT", "10")),
        projects_root=Path(os.environ["HOMEDASH_PROJECTS_ROOT"])
        if os.environ.get("HOMEDASH_PROJECTS_ROOT") else None,
        ollama_url=os.environ.get("HOMEDASH_OLLAMA_URL", "http://127.0.0.1:11434").rstrip("/"),
        obsidian_vault=Path(os.environ["HOMEDASH_OBSIDIAN_VAULT"])
        if os.environ.get("HOMEDASH_OBSIDIAN_VAULT") else None,
        vault_inbox=os.environ.get("HOMEDASH_VAULT_INBOX", "Inbox"),
        backup_dir=Path(os.environ["HOMEDASH_BACKUP_DIR"])
        if os.environ.get("HOMEDASH_BACKUP_DIR") else None,
    )
    s.data_dir.mkdir(parents=True, exist_ok=True)
    s.logs_dir.mkdir(parents=True, exist_ok=True)
    return s
