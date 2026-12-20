"""Command line: `homedash app`, `homedash serve`, `homedash hash-password`, `homedash check`."""

from __future__ import annotations

import argparse
import getpass
import sys


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="homedash", description="Home Dashboard")
    sub = ap.add_subparsers(dest="cmd", required=True)
    app = sub.add_parser("app", help="desktop app: start Docker/Ollama + backend, open a window")
    app.add_argument("--no-deps", action="store_true", help="do not start Docker or Ollama")
    sub.add_parser("serve", help="run the dashboard on HOMEDASH_HOST:HOMEDASH_PORT")
    hp = sub.add_parser("hash-password", help="set the dashboard password")
    hp.add_argument("--write-env", action="store_true",
                    help="store the hash in the repo's .env instead of printing it")
    sub.add_parser("check", help="validate projects.yaml and report what is reachable")
    bk = sub.add_parser("backup", help="snapshot the database (default: HOMEDASH_BACKUP_DIR)")
    bk.add_argument("dest", nargs="?", help="folder to write the snapshot to")
    rs = sub.add_parser("restore", help="replace the database with a snapshot (app stopped)")
    rs.add_argument("snapshot", help="path to an homedash-*.sqlite snapshot")
    args = ap.parse_args(argv)

    if args.cmd == "hash-password":
        from .security import hash_password
        pw = getpass.getpass("New dashboard password: ")
        if len(pw) < 10:
            print("Use at least 10 characters.", file=sys.stderr)
            return 1
        if pw != getpass.getpass("Repeat: "):
            print("Passwords differ.", file=sys.stderr)
            return 1
        line = f"HOMEDASH_PASSWORD_HASH={hash_password(pw)}"
        if not args.write_env:
            print(line)
            return 0
        from .config import REPO_ROOT
        env = REPO_ROOT / ".env"
        lines = env.read_text(encoding="utf-8-sig").splitlines() if env.is_file() else []
        lines = [x for x in lines if not x.startswith("HOMEDASH_PASSWORD_HASH=")] + [line]
        env.write_text("\n".join(lines) + "\n", encoding="utf-8")
        print(f"Password saved to {env}")
        return 0

    if args.cmd == "app":
        from .desktop import run_app
        return run_app(no_deps=args.no_deps)

    from .config import load_settings
    settings = load_settings()

    if args.cmd == "backup":
        from pathlib import Path

        from .backup import backup
        dest = args.dest or (str(settings.backup_dir) if settings.backup_dir else None)
        if not dest:
            print("Give a folder, or set HOMEDASH_BACKUP_DIR in .env", file=sys.stderr)
            return 1
        out = backup(settings.db_path, Path(dest))
        print(f"Snapshot written: {out}" if out else "No database yet: nothing to back up.")
        return 0

    if args.cmd == "restore":
        from pathlib import Path

        from .backup import restore
        prev = restore(Path(args.snapshot), settings.db_path)
        print(f"Restored {args.snapshot} -> {settings.db_path}"
              + (f" (previous copy: {prev})" if prev else ""))
        return 0

    if args.cmd == "check":
        from .registry import load_registry
        from .services.docker_svc import DockerService
        reg = load_registry(settings.registry_path)
        print(f"registry: {settings.registry_path} ({len(reg.projects)} projects)")
        for p in reg.projects:
            print(f"- {p.id}: {p.path} exists={p.root.is_dir()} processes="
                  f"{[pr.id for pr in p.processes]} compose="
                  f"{p.compose.services if p.compose else None}")
        print("docker:", DockerService(settings.docker_bin).engine())
        print("anthropic credentials in env:", settings.anthropic_configured)
        print("password configured:", bool(settings.password_hash))
        return 0

    if settings.host not in ("127.0.0.1", "localhost", "::1"):
        print("Refusing to bind to a non-loopback address: this API can start processes on "
              "your machine. Use a reverse proxy with TLS if you really need remote access.",
              file=sys.stderr)
        return 2
    import uvicorn

    from .main import create_app
    uvicorn.run(create_app(settings), host=settings.host, port=settings.port,
                proxy_headers=False)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
