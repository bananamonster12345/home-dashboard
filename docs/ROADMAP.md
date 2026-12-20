# Roadmap

Priorities: P0 do now, P1 next, P2 later, P3 when there is time. Effort: S (hours), M (a day or
two), L (a week or more).

## Dashboard

| P | Item | Effort | Notes |
|---|---|---|---|
| — | **v0.1 (this release)**: all ten pages, project control, Claude assistant with approvals, recommendations with verified evidence, Idea Bank with Ollama, new projects, vault link, desktop launcher, backups | done | 33 backend tests; UI checked in a headless browser |
| P0 | First run against your own projects; fix anything the live data shows | S | Not possible from the build environment |
| P0 | Set `HOMEDASH_BACKUP_DIR` to a folder that survives a wipe | S | Without it, tasks/notes/ideas are only on this disk |
| P1 | Live-API check of the assistant and recommendations with your key; tune effort per mode | S | Tool loop is tested with scripted responses only |
| P1 | Background worker for long jobs (recommendation generation, re-indexing) with progress | M | Today they run inside the request |
| P1 | Scheduled daily digest: what changed, what is blocked, suggested next task | M | |
| P2 | Unified results schema adapter (see shared components) so new projects get charts for free | M | |
| P2 | Cross-project experiment comparison (same model across projects) | M | Depends on the unified schema |
| P2 | Code-split the UI bundle (about 980 kB now) | S | Loads from localhost, so low impact |
| P3 | System tray icon with start/stop for project services | M | |
