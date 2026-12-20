"""The only place the backend starts a subprocess for a short command.

argv lists only (never shell=True), fixed timeouts, output size caps.
"""

from __future__ import annotations

import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

MAX_OUTPUT = 512_000
# On Windows the desktop app runs under pythonw (no console). Without this flag every console
# program we call (git, docker, taskkill) would open its own visible terminal window.
_NO_WINDOW = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0


@dataclass
class Result:
    ok: bool
    code: int | None
    stdout: str
    stderr: str
    error: str | None = None


def run(argv: list[str], *, cwd: Path | None = None, timeout: float = 30.0) -> Result:
    try:
        cp = subprocess.run(
            argv, cwd=cwd, capture_output=True, timeout=timeout, check=False,
            text=True, encoding="utf-8", errors="replace", stdin=subprocess.DEVNULL,
            creationflags=_NO_WINDOW,
        )
    except FileNotFoundError:
        return Result(False, None, "", "", f"{argv[0]} not found on PATH")
    except subprocess.TimeoutExpired:
        return Result(False, None, "", "", f"timed out after {timeout:.0f}s")
    except OSError as e:
        return Result(False, None, "", "", str(e))
    return Result(cp.returncode == 0, cp.returncode, cp.stdout[-MAX_OUTPUT:], cp.stderr[-MAX_OUTPUT:])
