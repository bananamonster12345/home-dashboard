"""SQLite persistence with numbered SQL migrations.

SQLite (WAL mode) instead of PostgreSQL: one user, one machine, no extra service to run.
Every query lives in this package and uses plain SQL, so moving to Postgres later means
porting the migration files and the placeholder style, not rewriting the app.
"""

from __future__ import annotations

import json
import sqlite3
import threading
from datetime import UTC, datetime
from importlib import resources
from pathlib import Path
from typing import Any

_lock = threading.RLock()


def now_iso() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


class Database:
    def __init__(self, path: Path):
        self.path = path
        self.conn = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA journal_mode=WAL")
        self.conn.execute("PRAGMA foreign_keys=ON")
        self.conn.execute("PRAGMA busy_timeout=5000")

    # -- migrations -------------------------------------------------------
    def migrate(self) -> list[str]:
        applied: list[str] = []
        with _lock:
            self.conn.execute(
                "CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT)"
            )
            done = {r[0] for r in self.conn.execute("SELECT name FROM schema_migrations")}
            files = sorted(
                (f for f in resources.files("homedash.migrations").iterdir() if f.name.endswith(".sql")),
                key=lambda f: f.name,
            )
            for f in files:
                if f.name in done:
                    continue
                self.conn.executescript("BEGIN;" + f.read_text(encoding="utf-8") + ";COMMIT;")
                self.conn.execute(
                    "INSERT INTO schema_migrations VALUES (?, ?)", (f.name, now_iso())
                )
                applied.append(f.name)
        return applied

    # -- helpers ----------------------------------------------------------
    def execute(self, sql: str, params: tuple | dict = ()) -> sqlite3.Cursor:
        with _lock:
            return self.conn.execute(sql, params)

    def all(self, sql: str, params: tuple | dict = ()) -> list[dict[str, Any]]:
        with _lock:
            return [dict(r) for r in self.conn.execute(sql, params).fetchall()]

    def one(self, sql: str, params: tuple | dict = ()) -> dict[str, Any] | None:
        with _lock:
            r = self.conn.execute(sql, params).fetchone()
            return dict(r) if r else None

    def insert(self, table: str, values: dict[str, Any]) -> int:
        cols = ", ".join(values)
        qs = ", ".join("?" for _ in values)
        vals = tuple(json.dumps(v) if isinstance(v, (dict, list)) else v for v in values.values())
        with _lock:
            cur = self.conn.execute(f"INSERT INTO {table} ({cols}) VALUES ({qs})", vals)
            return int(cur.lastrowid or 0)

    def update(self, table: str, row_id: int, values: dict[str, Any]) -> None:
        if not values:
            return
        sets = ", ".join(f"{k} = ?" for k in values)
        vals = tuple(json.dumps(v) if isinstance(v, (dict, list)) else v for v in values.values())
        with _lock:
            self.conn.execute(f"UPDATE {table} SET {sets} WHERE id = ?", (*vals, row_id))

    def ping(self) -> bool:
        try:
            self.execute("SELECT 1")
            return True
        except sqlite3.Error:
            return False
