# API

Interactive OpenAPI docs: `http://127.0.0.1:8400/api/docs` (sign in first). All routes are under
`/api`, return JSON, and need the session cookie except `GET /api/health` and `/api/auth/*`.
State-changing requests need an `Origin` header matching an allowed host (browsers send it).

| Area | Routes |
|---|---|
| Auth | `POST /auth/login {password}`, `POST /auth/logout`, `GET /auth/status` |
| Overview | `GET /overview`, `GET /activity` |
| Projects | `GET /projects`, `GET /projects/{id}`, `POST /projects/{id}/control {target, action}`, `GET /projects/{id}/logs`, `/compose`, `/commits`, `/files`, `/file?path=`, `/search?q=`, `/endpoints`, `/experiments`, `/open-directory`, `POST /projects/{id}/reindex`, `POST /projects/{id}/open {launcher}` |
| Workspace | `GET /workspace`, `POST /workspace/projects {name, description, git_init}` |
| Tasks | `GET/POST /tasks`, `PATCH/DELETE /tasks/{id}`, `GET /tasks/next` |
| Recommendations | `GET /recommendations`, `POST /recommendations/generate {project_id}`, `POST /recommendations/{id}/accept`, `/dismiss` |
| Assistant | `GET /assistant/modes`, `GET /assistant/conversations`, `GET /assistant/conversations/{id}`, `POST /assistant/chat {mode, project_id, conversation_id, message}` |
| Pending actions | `GET /actions`, `POST /actions/{id}/confirm`, `POST /actions/{id}/reject` |
| Research | `GET /research/stages`, CRUD `/research`, `GET/PATCH/DELETE /research/{id}`, `POST /research/{id}/stage`, CRUD `/papers` |
| Knowledge | CRUD `/notes`, `POST /notes/import`, `GET /notes/{id}/export`, `POST /notes/{id}/to-vault`, `POST/DELETE /links`, `GET /knowledge/search`, `GET /knowledge/graph` |
| Vault | `GET /vault`, `POST /vault/reindex`, `GET /vault/notes`, `GET /vault/note?path=`, `GET /vault/search?q=`, `POST /vault/import`, `GET /vault/ideas` |
| Ideas | CRUD `/ideas`, `GET /ideas/models`, `POST /ideas/import-vault`, `GET/PATCH/DELETE /ideas/{id}` (room with messages), `POST /ideas/{id}/messages`, `POST /ideas/{id}/ask {participant}`, `POST /ideas/{id}/promote {to}` |
| Experiments | CRUD `/experiments`, `GET /experiments/imported` |
| Infrastructure | `GET /infra`, `GET /infra/claude` |
| Audit & settings | `GET /audit`, `GET /audit/verify`, `GET /settings` |

Errors: `{"detail": "..."}` with 400 (validation or refused operation), 401 (not signed in), 403
(origin or permission), 404, 421 (host not allowed), 429 (rate limit), 503 with
`"ai_unavailable": true` when no Anthropic credentials are configured.
