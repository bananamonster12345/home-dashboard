# Architecture

```
 Desktop shortcut ──> pythonw -m homedash app
                        │ 1. start Docker Desktop / Ollama if they are not answering
                        │ 2. snapshot DB to HOMEDASH_BACKUP_DIR (optional)
                        │ 3. run the backend (uvicorn, in-process, 127.0.0.1:8400)
                        │ 4. open Edge/Chrome --app window (private profile); wait for it to close
                        ▼
 ┌──────────── React UI (Vite build, served by the backend) ────────────┐
 │ Overview · Projects · Idea Bank · Research · Assistant · Tasks ·    │
 │ Knowledge · Experiments · Infrastructure · Settings                  │
 └───────────────────────────────┬──────────────────────────────────────┘
                                 │ same-origin JSON /api/*, session cookie
 ┌───────────────────────────────▼──────────────────────────────────────┐
 │ FastAPI backend (host process, not in a container)                   │
 │  GuardMiddleware: Host allowlist, Origin check, rate limits, CSP     │
 │  routers: core · work · knowledge · ideas                            │
 │  services:                                                           │
 │   registry (projects.yaml allowlist) ─ ops (validated start/stop)    │
 │   docker_svc ─ process_svc ─ git_svc ─ runner (argv, no shell)       │
 │   context (file index + search, untrusted wrapping) ─ experiments    │
 │   claude_svc (Messages API, manual tool loop) ─ records ─ vault      │
 │   workspace (new projects, open Claude Code / VS Code) ─ ideas       │
 │  SQLite (WAL) + numbered migrations; hash-chained audit log          │
 └──────┬───────────────┬───────────────┬───────────────┬──────────────┘
        │ docker CLI    │ git CLI       │ project files │ HTTPS
   Docker Desktop   project repos   (read-only)     Anthropic API, Ollama (localhost)
```

## Why the backend runs on the host

It has to run `docker compose` for the projects' services, read their folders and start their
processes. Running it in a container would mean mounting the Docker socket (root on the host) and
the whole projects folder, which is worse than a host process that binds only to 127.0.0.1 and can
only do what `projects.yaml` allows.

## Data sources (no fabricated metrics)

| Shown | Source |
|---|---|
| Version | `version_file` in the project (pyproject.toml) |
| Roadmap progress | rows marked ✅/done or checked boxes in the declared roadmap file; "no roadmap evidence" otherwise |
| Git state | `git status/log/rev-list`; line-ending-only changes are counted separately (`--ignore-cr-at-eol`) |
| Runtime | `docker compose ps`, process table kept by the dashboard, port and health-URL probes; processes started elsewhere show as "running (external)" |
| Results | `sqlite_trials`: `results/results.sqlite` (opened read-only, immutable); `run_folders`: `results/<run>/manifest.json + trials.jsonl + summary.md` |
| Containers | `docker ps` and `docker stats --no-stream` |

## Claude integration

- Model `claude-opus-5-5`, adaptive thinking, `output_config.effort` (default `medium`,
  recommendations `high`), streaming with `get_final_message()`, top-level prompt caching.
- Server-side refusal fallback is on (`server-side-fallback-2026-07-01`, `fallbacks: "default"`).
- A manual tool loop on the Messages API rather than an Anthropic-hosted agent, because tools touch
  this PC (files, Docker, tasks) and some calls need human approval in the middle of the loop.
- Tools are tiered: read tools run automatically; write tools (tasks, notes, research projects) run
  automatically but are tagged `origin=claude`; control tools (start/stop/restart) become pending
  actions that you approve or reject in the UI, and are re-validated by the backend when approved.
- Recommendations use structured outputs; each must quote evidence that the backend then finds in
  the cited file or platform data. Recommendations whose quotes are not found are dropped.
- Web search (`web_search_20260318`) is available in research and learning modes only.

## Idea Bank

Rooms are stored in SQLite. Asking a participant sends the room transcript (with speaker labels) to
that model: an Ollama model through `HOMEDASH_OLLAMA_URL` (must be localhost), or Claude. `<think>`
blocks from reasoning models are stripped. Promoting an idea creates a project folder (through the
workspace service) or a research project.

## Database

`data/homedash.sqlite`, migrations in `backend/src/homedash/migrations/*.sql` applied in order at start.
Tables: sessions, audit_log, activity, tasks, task_deps, recommendations, conversations, messages,
pending_actions, research_projects, papers, notes, experiments, links, file_index, sync_state,
ideas, idea_messages, workspace_projects.
