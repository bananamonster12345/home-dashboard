"""Authentication, request guards, rate limiting and the hash-chained audit log."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import time
from collections import defaultdict, deque
from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi import HTTPException, Request
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import JSONResponse

from .db import Database, now_iso

SESSION_COOKIE = "homedash_session"

# ---------------------------------------------------------------- passwords


def hash_password(password: str, *, n: int = 2**15, r: int = 8, p: int = 1) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.scrypt(password.encode(), salt=salt, n=n, r=r, p=p, maxmem=2**26, dklen=32)
    return f"scrypt${n}${r}${p}${base64.b64encode(salt).decode()}${base64.b64encode(dk).decode()}"


def verify_password(password: str, encoded: str) -> bool:
    try:
        algo, n, r, p, salt_b64, dk_b64 = encoded.split("$")
        if algo != "scrypt":
            return False
        dk = hashlib.scrypt(
            password.encode(), salt=base64.b64decode(salt_b64), n=int(n), r=int(r), p=int(p),
            maxmem=2**26, dklen=32,
        )
        return hmac.compare_digest(dk, base64.b64decode(dk_b64))
    except (ValueError, TypeError):
        return False


# ---------------------------------------------------------------- sessions


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def create_session(db: Database, hours: int) -> str:
    token = secrets.token_urlsafe(32)
    expires = (datetime.now(UTC) + timedelta(hours=hours)).strftime("%Y-%m-%dT%H:%M:%SZ")
    db.execute("DELETE FROM sessions WHERE expires_at < ?", (now_iso(),))
    db.execute("INSERT INTO sessions VALUES (?, ?, ?)", (_token_hash(token), now_iso(), expires))
    return token


def session_valid(db: Database, token: str | None) -> bool:
    if not token:
        return False
    row = db.one("SELECT expires_at FROM sessions WHERE token_hash = ?", (_token_hash(token),))
    return bool(row and row["expires_at"] > now_iso())


def end_session(db: Database, token: str | None) -> None:
    if token:
        db.execute("DELETE FROM sessions WHERE token_hash = ?", (_token_hash(token),))


def require_session(request: Request) -> None:
    db: Database = request.app.state.db
    if not session_valid(db, request.cookies.get(SESSION_COOKIE)):
        raise HTTPException(status_code=401, detail="login required")


# ---------------------------------------------------------------- guards

PUBLIC_PATHS = {"/api/auth/login", "/api/auth/status", "/api/health"}
STATE_CHANGING = {"POST", "PUT", "PATCH", "DELETE"}


class GuardMiddleware(BaseHTTPMiddleware):
    """Host allowlist (DNS rebinding), Origin check (CSRF), rate limits, security headers."""

    def __init__(self, app, *, allowed_hosts: list[str], port: int, per_min: int, ai_per_min: int):
        super().__init__(app)
        self.allowed_hosts = {h.lower() for h in allowed_hosts}
        self.port = port
        self.per_min = per_min
        self.ai_per_min = ai_per_min
        self.hits: dict[str, deque[float]] = defaultdict(deque)

    def _host_ok(self, host_header: str) -> bool:
        host = host_header.rsplit(":", 1)[0] if host_header.count(":") == 1 else host_header
        return host.strip("[]").lower() in self.allowed_hosts

    def _origin_ok(self, request: Request) -> bool:
        origin = request.headers.get("origin")
        if origin is None:
            # Non-browser clients (curl, tests) send no Origin; the session cookie is
            # SameSite=Strict, so a cross-site browser request carries no session anyway.
            return True
        try:
            host = origin.split("://", 1)[1].split("/", 1)[0]
        except IndexError:
            return False
        return self._host_ok(host)

    def _limited(self, key: str, limit: int) -> bool:
        now = time.monotonic()
        q = self.hits[key]
        while q and now - q[0] > 60:
            q.popleft()
        if len(q) >= limit:
            return True
        q.append(now)
        return False

    async def dispatch(self, request: Request, call_next):
        if not self._host_ok(request.headers.get("host", "")):
            return JSONResponse({"detail": "host not allowed"}, status_code=421)
        if request.method in STATE_CHANGING and not self._origin_ok(request):
            return JSONResponse({"detail": "cross-origin request refused"}, status_code=403)
        client = request.client.host if request.client else "?"
        path = request.url.path
        if path.startswith("/api/"):
            if self._limited(f"all:{client}", self.per_min):
                return JSONResponse({"detail": "rate limit"}, status_code=429)
            if path.startswith(("/api/assistant", "/api/recommendations/generate")) and \
                    request.method == "POST" and self._limited(f"ai:{client}", self.ai_per_min):
                return JSONResponse({"detail": "AI rate limit (per minute)"}, status_code=429)
            if path == "/api/auth/login" and self._limited(f"login:{client}", 10):
                return JSONResponse({"detail": "too many login attempts"}, status_code=429)
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; "
            "script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'"
        )
        return response


# ---------------------------------------------------------------- audit log


def audit(db: Database, *, actor: str, action: str, target: str | None = None,
          params: dict[str, Any] | None = None, decision: str, result: str | None = None) -> int:
    prev = db.one("SELECT hash FROM audit_log ORDER BY id DESC LIMIT 1")
    prev_hash = prev["hash"] if prev else "0" * 64
    ts = now_iso()
    p = json.dumps(params or {}, sort_keys=True, default=str)
    body = json.dumps([ts, actor, action, target, p, decision, result, prev_hash])
    h = hashlib.sha256(body.encode()).hexdigest()
    return db.insert("audit_log", {
        "ts": ts, "actor": actor, "action": action, "target": target, "params": p,
        "decision": decision, "result": result, "prev_hash": prev_hash, "hash": h,
    })


def verify_audit_chain(db: Database) -> dict[str, Any]:
    prev_hash = "0" * 64
    rows = db.all("SELECT * FROM audit_log ORDER BY id")
    for r in rows:
        body = json.dumps([r["ts"], r["actor"], r["action"], r["target"], r["params"],
                           r["decision"], r["result"], prev_hash])
        if r["prev_hash"] != prev_hash or hashlib.sha256(body.encode()).hexdigest() != r["hash"]:
            return {"ok": False, "rows": len(rows), "broken_at": r["id"]}
        prev_hash = r["hash"]
    return {"ok": True, "rows": len(rows), "broken_at": None}


def log_activity(db: Database, kind: str, title: str, project_id: str | None = None,
                 detail: dict[str, Any] | None = None) -> None:
    db.insert("activity", {"ts": now_iso(), "kind": kind, "project_id": project_id,
                           "title": title, "detail": detail or {}})
