"""Read-only git information for registered projects."""

from __future__ import annotations

import re
from typing import Any

from ..registry import ProjectConfig
from .runner import run

SEP = "\x1f"


class GitService:
    def __init__(self, git_bin: str = "git"):
        self.bin = git_bin

    def _git(self, p: ProjectConfig, *args: str, timeout: float = 20):
        # -c safe.directory: the dashboard reads repos it did not create; read-only commands only
        return run([self.bin, "-c", f"safe.directory={p.root.as_posix()}", "-C", str(p.root),
                    *args], timeout=timeout)

    def summary(self, p: ProjectConfig) -> dict[str, Any]:
        if not (p.root / ".git").exists():
            return {"available": False, "error": "not a git repository"}
        head = self._git(p, "rev-parse", "--abbrev-ref", "HEAD")
        if not head.ok:
            return {"available": False, "error": head.error or head.stderr.strip()[:300]}
        branch = head.stdout.strip()
        last = self.log(p, 1)
        status = self._git(p, "status", "--porcelain=v1")
        changed = [line for line in status.stdout.splitlines() if line.strip()]
        # Files whose content differs once line endings are ignored: CRLF-only churn on a
        # Windows checkout is real git state but not real work.
        numstat = self._git(p, "diff", "--ignore-cr-at-eol", "--numstat")
        content_changed = [line.split("\t")[-1] for line in numstat.stdout.splitlines()
                           if line and not line.startswith("0\t0\t")]
        untracked = [line[3:] for line in changed if line.startswith("??")]
        upstream = self._git(p, "rev-list", "--left-right", "--count", "@{upstream}...HEAD")
        ahead = behind = None
        if upstream.ok and upstream.stdout.strip():
            behind, ahead = (int(x) for x in upstream.stdout.split())
        branches = self._git(p, "branch", "--format=%(refname:short)")
        tags = self._git(p, "tag", "--sort=-creatordate")
        count = self._git(p, "rev-list", "--count", "HEAD")
        remote = self._git(p, "remote", "get-url", "origin")
        return {
            "available": True,
            "branch": branch,
            "last_commit": last[0] if last else None,
            "commit_count": int(count.stdout.strip()) if count.ok else None,
            "changed_files": len(changed),
            "content_changed_files": content_changed,
            "untracked_files": untracked[:50],
            "line_ending_only": max(0, len(changed) - len(untracked) - len(content_changed)),
            "ahead": ahead, "behind": behind,
            "branches": branches.stdout.split() if branches.ok else [],
            "latest_tag": (tags.stdout.split() or [None])[0] if tags.ok else None,
            "remote": _strip_credentials(remote.stdout.strip()) if remote.ok else None,
        }

    def log(self, p: ProjectConfig, n: int = 30) -> list[dict[str, Any]]:
        n = max(1, min(int(n), 200))
        fmt = SEP.join(["%H", "%h", "%an", "%cI", "%s"])
        r = self._git(p, "log", f"-n{n}", f"--format={fmt}", "--shortstat")
        if not r.ok:
            return []
        commits: list[dict[str, Any]] = []
        for line in r.stdout.splitlines():
            if SEP in line:
                full, short, author, date, subject = line.split(SEP, 4)
                commits.append({"sha": full, "short": short, "author": author, "date": date,
                                "subject": subject, "files": 0, "insertions": 0, "deletions": 0})
            elif line.strip() and commits:
                m = re.findall(r"(\d+) (file|insertion|deletion)", line)
                for num, kind in m:
                    key = {"file": "files", "insertion": "insertions", "deletion": "deletions"}[kind]
                    commits[-1][key] = int(num)
        return commits


def _strip_credentials(url: str) -> str:
    return re.sub(r"//[^@/]+@", "//", url)
