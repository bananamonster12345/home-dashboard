# Home Dashboard

A local, dark, Wazuh-style operations dashboard for your own software projects, with Claude as a
grounded project analyst and your local Ollama models in an Idea Bank. It runs on your PC as a
desktop app: one shortcut starts Docker, Ollama and the dashboard, and opens it in its own window.

> **Status:** a cleaned-up public release of a personal tool. It is complete and runs on its own
> (the desktop launcher and installer are for Windows; on other systems run `uv run homedash serve`).
> Provided as-is, with no support promised.

| Page | What it does |
|---|---|
| Overview | Live status of every registered project (version, roadmap progress, git state, running services, tasks), Claude recommendations with evidence, activity feed |
| Projects | Per-project workspace: start/stop/restart containers and processes, logs, compose config, commits, files, API endpoints, results, AI analysis. **New project** creates a folder in `C:\Users\<you>\projects` and opens Claude Code or VS Code there |
| Idea Bank | Brainstorm rooms where your local Ollama models (and optionally Claude) reply in turn; promote an idea to a project or a research project; import idea notes from the vault |
| Research Lab | Research projects through 10 stages (idea to publication), literature library, Claude research discovery that separates established work, hypotheses and ideas |
| AI Assistant | Six modes (Project Analyst, Technical Research, Architecture Review, Development Planner, Experiment Analyst, Learning). Reads files and data through tools; anything that changes a running system waits for your approval |
| Task Centre | Kanban, list and timeline views, dependencies, milestones, dependency-aware "up next" |
| Knowledge Base | Markdown notes with `[[wikilinks]]`, import/export, relationship graph, read-only browser for the Obsidian vault, "send to vault" |
| Experiments | Results read live from each project's own result files (a `results.sqlite` or `results/<run>/` folders) (rates with 95% Wilson intervals), plus an experiment log and comparisons |
| System & Infrastructure | Docker engine, containers with CPU/memory, repositories, platform health, Claude connectivity test |
| Settings | Configuration, project registry, hash-chained audit log with verification |

Nothing is invented: every number comes from a file, git, Docker or the database, or is shown as
unavailable.

## Install (Windows)

Before installing, edit `projects.yaml`: it ships with two example projects. Replace them with
your own (or delete them and create projects from the dashboard).


```powershell
git clone https://github.com/<you>/home-dashboard.git C:\Users\<you>\projects\home-dashboard
cd C:\Users\<you>\projects\home-dashboard
powershell -ExecutionPolicy Bypass -File .\install.ps1          # add -Startup to launch at sign-in
```

The installer offers to install anything missing (Git, Node.js, uv, Docker Desktop, Ollama, Claude
Code) with winget, installs the backend (`uv sync`, Python 3.12 included), builds the UI, asks for a
dashboard password and (optionally) your Anthropic API key, checks `projects.yaml`, and creates
**Home Dashboard** shortcuts on the desktop and in the Start menu.

Then double-click **Home Dashboard**. Closing the window stops the dashboard; Docker, Ollama and
any project you started keep running.

## Restore after wiping the PC

What lives where:

| Thing | Where | Comes back from |
|---|---|---|
| Dashboard code | this repo | GitHub (`git clone`) |
| Project registry | `projects.yaml` | GitHub |
| Password hash, API key, folder paths | `.env` | **not on GitHub**: re-enter during `install.ps1` |
| Tasks, notes, ideas, research, audit log, projects created from the dashboard | `data\homedash.sqlite` | **your backups** (below) |
| Your projects | their own GitHub repos | `git clone` each into `C:\Users\<you>\projects\` |
| Obsidian vault | wherever your vault lives | however you back up the vault |

Steps:

1. Install Windows updates, then `winget install Git.Git` (or let `install.ps1` do it after cloning
   with a browser download of the repo zip).
2. Clone your projects into `C:\Users\<you>\projects\` (at the paths `projects.yaml` points to).
3. Clone this repo and run `install.ps1` as above.
4. Restore the database if you have a snapshot:
   ```powershell
   cd C:\Users\<you>\projects\home-dashboard\backend
   uv run homedash restore "D:\path\to\homedash-20261216T101500-000000Z.sqlite"
   ```
5. Open the shortcut.

**Set up backups now** so step 4 is possible: put `HOMEDASH_BACKUP_DIR=C:\Users\<you>\OneDrive\Home Dashboard backups`
(or a USB/NAS folder) in `.env`. The launcher then snapshots the database there every time it starts
and keeps the newest 14. Manual snapshot: `uv run homedash backup` (in `backend\`).

## Everyday commands (in `backend\`)

```powershell
uv run homedash app            # what the shortcut runs (add --no-deps to skip Docker/Ollama)
uv run homedash serve          # backend only, then open http://127.0.0.1:8400
uv run homedash check          # validate projects.yaml, Docker, credentials
uv run homedash hash-password --write-env
uv run homedash backup [folder]
uv run pytest                # 33 tests
```

Front-end development: `cd frontend; npm run dev` (http://127.0.0.1:5173, proxies `/api` to 8400).

## Adding a project

Projects created from the dashboard are registered automatically. To bring in an existing folder
with start/stop controls, add an entry to `projects.yaml` (see the two example entries: compose
services, processes as fixed argument lists, health and web URLs on localhost, which files Claude
may read, where results live) and restart.

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how the platform is built
- [docs/ROADMAP.md](docs/ROADMAP.md): prioritised roadmap for the dashboard
- [docs/SECURITY.md](docs/SECURITY.md): threat model, trust boundaries, prompt-injection defences
- [docs/API.md](docs/API.md): API overview (interactive docs at `/api/docs` when signed in)
