"""A fingerprint of the backend code on disk, so the launcher can tell when the backend that is
already running was started from older files (after an update) and needs replacing."""

from __future__ import annotations

import hashlib
from pathlib import Path

PKG = Path(__file__).resolve().parent


def code_stamp() -> str:
    h = hashlib.sha1()
    for f in sorted(PKG.rglob("*")):
        if f.suffix in (".py", ".sql") and "__pycache__" not in f.parts:
            st = f.stat()
            h.update(f"{f.relative_to(PKG).as_posix()}:{st.st_size}:{st.st_mtime_ns};".encode())
    return h.hexdigest()[:12]


# What this process loaded when it started.
STAMP = code_stamp()
