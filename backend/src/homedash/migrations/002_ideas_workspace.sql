-- 002: idea bank and projects created from the dashboard

CREATE TABLE ideas (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    title       TEXT NOT NULL,
    summary     TEXT NOT NULL DEFAULT '',
    tags        TEXT NOT NULL DEFAULT '',
    status      TEXT NOT NULL DEFAULT 'new'
                CHECK (status IN ('new','exploring','parked','promoted')),
    promoted_to TEXT,                 -- project:<id> | research:<id>
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);

CREATE TABLE idea_messages (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    idea_id    INTEGER NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
    author     TEXT NOT NULL,         -- user | ollama:<model> | claude
    content    TEXT NOT NULL,
    meta       TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
);

-- Projects created from the dashboard. The config column holds a ProjectConfig as JSON;
-- these are merged with projects.yaml at startup and validated the same way.
CREATE TABLE workspace_projects (
    id         TEXT PRIMARY KEY,
    config     TEXT NOT NULL,
    created_at TEXT NOT NULL
);
