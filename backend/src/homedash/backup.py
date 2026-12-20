"""Snapshot the dashboard database (tasks, notes, ideas, research, audit log, created projects).

The database is private, so it is not pushed to GitHub. Point HOMEDASH_BACKUP_DIR at a folder that
survives a PC wipe (OneDrive, a USB drive, a NAS) and the desktop launcher copies a snapshot there
on every start, keeping the newest `keep`.
"""

from __future__ import annotations

import shutil
import sqlite3
from datetime import UTC, datetime
from pathlib import Path


def backup(db_path: Path, dest_dir: Path, keep: int = 14) -> Path | None:
    if not db_path.is_file():
        return None
    dest_dir.mkdir(parents=True, exist_ok=True)
    out = dest_dir / f"homedash-{datetime.now(UTC).strftime('%Y%m%dT%H%M%S-%fZ')}.sqlite"
    src = sqlite3.connect(f"file:{db_path.as_posix()}?mode=ro", uri=True)
    dst = sqlite3.connect(out)
    try:
        src.backup(dst)  # consistent even while the app is writing (WAL)
    finally:
        dst.close()
        src.close()
    snaps = sorted(dest_dir.glob("homedash-*.sqlite"))
    for old in snaps[:-keep] if keep > 0 else []:
        old.unlink(missing_ok=True)
    return out


def restore(snapshot: Path, db_path: Path) -> Path | None:
    """Replace the live database with a snapshot. The app must not be running."""
    if not snapshot.is_file():
        raise FileNotFoundError(snapshot)
    con = sqlite3.connect(f"file:{snapshot.as_posix()}?mode=ro", uri=True)
    try:
        if con.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise ValueError(f"{snapshot} failed SQLite integrity_check")
    finally:
        con.close()
    previous = None
    if db_path.is_file():
        previous = db_path.with_name(db_path.name + ".before-restore")
        shutil.copy2(db_path, previous)
    for suffix in ("-wal", "-shm"):
        db_path.with_name(db_path.name + suffix).unlink(missing_ok=True)
    shutil.copy2(snapshot, db_path)
    return previous
