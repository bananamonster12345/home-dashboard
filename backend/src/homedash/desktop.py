"""`homedash app`: the desktop launcher.

What it does, in order:
1. Starts Docker Desktop if the Docker engine is not answering (Windows), without waiting for it:
   the dashboard shows Docker as down until the engine is up.
2. Starts Ollama if its API is not answering (needed by the Idea Bank).
3. Starts the dashboard backend in this process, unless one is already running on the port.
4. Opens the dashboard in its own app window (Microsoft Edge or Chrome in --app mode with a
   private profile, so it looks and behaves like a desktop app), else the default browser.
5. Before starting, snapshots the database to HOMEDASH_BACKUP_DIR if that is set.
6. When that window closes, stops the backend it started. Docker, Ollama and any project
   processes you started from the dashboard keep running.

Everything is logged to data/logs/desktop.log, because the shortcut runs without a console.
"""

from __future__ import annotations

import json
import logging
import os
import shutil
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path

from .config import Settings, load_settings

log = logging.getLogger("homedash.desktop")
IS_WIN = sys.platform == "win32"
DETACHED = (0x00000008 | 0x00000200 | 0x08000000) if IS_WIN else 0  # DETACHED|NEW_GROUP|NO_WINDOW


def _get_ok(url: str, timeout: float = 2.0) -> bool:
    try:
        with urllib.request.urlopen(url, timeout=timeout) as r:
            return 200 <= r.status < 300
    except OSError:
        return False


def _spawn(argv: list[str]) -> bool:
    try:
        subprocess.Popen(argv, creationflags=DETACHED, stdin=subprocess.DEVNULL,
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                         close_fds=True, start_new_session=not IS_WIN)
        return True
    except OSError as e:
        log.warning("could not start %s: %s", argv[0], e)
        return False


def message_box(text: str) -> None:
    if IS_WIN:
        import ctypes
        ctypes.windll.user32.MessageBoxW(None, text, "Home Dashboard", 0x10)
    else:
        print(text, file=sys.stderr)


# ------------------------------------------------------------------ dependencies

def docker_up(s: Settings) -> bool:
    try:
        r = subprocess.run([s.docker_bin, "info", "--format", "{{.ServerVersion}}"],
                           check=False, capture_output=True, timeout=15,
                           creationflags=0x08000000 if IS_WIN else 0)
        return r.returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        return False


def ensure_docker(s: Settings) -> str:
    if os.environ.get("HOMEDASH_AUTOSTART_DOCKER", "1") == "0":
        return "skipped (HOMEDASH_AUTOSTART_DOCKER=0)"
    if docker_up(s):
        return "already running"
    exe = Path(os.environ.get("HOMEDASH_DOCKER_DESKTOP",
                              r"C:\Program Files\Docker\Docker\Docker Desktop.exe"))
    if IS_WIN and exe.is_file() and _spawn([str(exe)]):
        return "starting Docker Desktop (takes about a minute)"
    return "not running and Docker Desktop was not found"


def ensure_ollama(s: Settings) -> str:
    if os.environ.get("HOMEDASH_AUTOSTART_OLLAMA", "1") == "0":
        return "skipped (HOMEDASH_AUTOSTART_OLLAMA=0)"
    if _get_ok(f"{s.ollama_url}/api/tags"):
        return "already running"
    app = Path(os.environ.get("LOCALAPPDATA", "")) / "Programs" / "Ollama" / "ollama app.exe"
    if IS_WIN and app.is_file() and _spawn([str(app)]):
        return "starting Ollama (tray app)"
    cli = shutil.which("ollama")
    if cli and _spawn([cli, "serve"]):
        return "starting `ollama serve`"
    return "not running and Ollama was not found"


# ------------------------------------------------------------------ backend

class Backend:
    def __init__(self, s: Settings):
        import uvicorn

        from .main import create_app
        app = create_app(s)
        self.last_request = time.monotonic()

        async def tracked(scope, receive, send):  # notes when the UI last talked to us
            if scope["type"] == "http":
                self.last_request = time.monotonic()
            await app(scope, receive, send)

        self.server = uvicorn.Server(uvicorn.Config(
            tracked, host=s.host, port=s.port, proxy_headers=False, log_config=None,
            access_log=False))
        self.thread = threading.Thread(target=self.server.run, daemon=True, name="backend")

    def start(self) -> None:
        self.thread.start()

    def stop(self) -> None:
        self.server.should_exit = True
        self.thread.join(timeout=10)


def _health(base: str) -> dict:
    try:
        with urllib.request.urlopen(f"{base}/api/health", timeout=2) as r:
            return json.loads(r.read().decode())
    except (OSError, ValueError):
        return {}


def replace_stale_backend(base: str) -> bool:
    """If the backend already running was started from older code than is on disk (the app was
    updated while a window kept it alive), stop it so a fresh one starts. Returns True if it was
    stopped. The project apps it launched run in their own process groups and keep running."""
    from .buildstamp import code_stamp
    h = _health(base)
    pid = h.get("pid")
    if h.get("code") == code_stamp():
        return False
    if not isinstance(pid, int) or pid == os.getpid():
        # Too old to say which process it is: the window it serves keeps it alive.
        message_box("An older copy of the dashboard is still running.\n\n"
                    "Close every dashboard window, wait one minute, then open it again "
                    "to load the update.")
        return False
    log.info("backend on %s runs older code (pid %s); replacing it", base, pid)
    try:
        if IS_WIN:
            subprocess.run(["taskkill", "/PID", str(pid), "/F"], check=False,
                           capture_output=True, timeout=15, creationflags=0x08000000)
        else:
            os.kill(pid, 15)
    except (OSError, subprocess.TimeoutExpired):
        log.exception("could not stop the old backend")
        return False
    end = time.monotonic() + 15
    while time.monotonic() < end and _get_ok(f"{base}/api/health", timeout=0.5):
        time.sleep(0.3)
    return True


def wait_healthy(url: str, seconds: float) -> bool:
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if _get_ok(url, timeout=1):
            return True
        time.sleep(0.3)
    return False


# ------------------------------------------------------------------ window

def find_app_browser() -> str | None:
    env = os.environ.get("HOMEDASH_BROWSER")
    if env and Path(env).is_file():
        return env
    candidates = []
    if IS_WIN:
        for base in (os.environ.get("ProgramFiles(x86)"), os.environ.get("ProgramFiles"),
                     os.environ.get("LOCALAPPDATA")):
            if base:
                candidates += [Path(base) / "Microsoft" / "Edge" / "Application" / "msedge.exe",
                               Path(base) / "Google" / "Chrome" / "Application" / "chrome.exe"]
    for c in candidates:
        if c.is_file():
            return str(c)
    for name in ("msedge", "microsoft-edge", "google-chrome", "chromium", "chrome"):
        found = shutil.which(name)
        if found:
            return found
    return None


IDLE_SECONDS = 60  # the UI polls every 15 s, so a minute of silence means no window is open


def wait_until_idle(backend: Backend | None) -> None:
    if backend is None:
        return
    while time.monotonic() - backend.last_request < IDLE_SECONDS:
        time.sleep(2)


def open_window(url: str, profile_dir: Path) -> None:
    """Opens the app window. Returns when the browser process exits, which can be at once when
    Edge hands the window to an already-running Edge process; the caller then keeps the backend
    alive for as long as the window keeps polling it."""
    browser = find_app_browser()
    if not browser:
        import webbrowser
        log.info("no Edge/Chrome found; opening the default browser")
        webbrowser.open(url)
        return
    profile_dir.mkdir(parents=True, exist_ok=True)
    argv = [browser, f"--app={url}", f"--user-data-dir={profile_dir}", "--no-first-run",
            "--no-default-browser-check", "--disable-background-mode",
            "--disable-features=msEdgeStartupBoost", "--window-size=1500,950"]
    log.info("opening window with %s", browser)
    proc = subprocess.Popen(argv)
    proc.wait()


# ------------------------------------------------------------------ entry point

def run_app(no_deps: bool = False) -> int:
    s = load_settings()
    no_console = sys.stdout is None or sys.stderr is None  # pythonw
    handlers: list[logging.Handler] = [logging.FileHandler(s.logs_dir / "desktop.log",
                                                           encoding="utf-8")]
    if no_console:
        sys.stdout = sys.stderr = open(os.devnull, "w")  # noqa: SIM115
    else:
        handlers.append(logging.StreamHandler(sys.stderr))
    logging.basicConfig(level=logging.INFO,
                        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
                        handlers=handlers)
    if s.host not in ("127.0.0.1", "localhost", "::1"):
        message_box("HOMEDASH_HOST must be a loopback address (127.0.0.1).")
        return 2
    if not s.password_hash:
        message_box("No dashboard password is set yet. Run install.ps1 (or `homedash hash-password "
                    "--write-env`) first.")
        return 2

    base = f"http://127.0.0.1:{s.port}"
    if s.backup_dir:
        try:
            from .backup import backup
            log.info("backup: %s", backup(s.db_path, s.backup_dir))
        except Exception:  # a backup problem must not stop the app from opening
            log.exception("backup failed")
    if not no_deps:
        log.info("docker: %s", ensure_docker(s))
        log.info("ollama: %s", ensure_ollama(s))

    backend = None
    if _get_ok(f"{base}/api/health") and not replace_stale_backend(base):
        log.info("backend already running on %s; just opening a window", base)
    else:
        try:
            backend = Backend(s)
        except Exception as e:  # registry or config errors: show them instead of dying silently
            log.exception("backend failed to load")
            message_box(f"The dashboard could not start:\n\n{e}\n\nDetails: {s.logs_dir / 'desktop.log'}")
            return 1
        backend.start()
        if not wait_healthy(f"{base}/api/health", 30):
            message_box(f"The dashboard backend did not come up on {base}.\n"
                        f"Is another program using port {s.port}?\n\n"
                        f"Details: {s.logs_dir / 'desktop.log'}")
            backend.stop()
            return 1
    try:
        open_window(base + "/", s.data_dir / "window-profile")
        if backend:
            backend.last_request = max(backend.last_request, time.monotonic())
            wait_until_idle(backend)
    except KeyboardInterrupt:
        pass
    finally:
        if backend:
            log.info("window closed (no requests for %ss); stopping backend", IDLE_SECONDS)
            backend.stop()
    return 0
