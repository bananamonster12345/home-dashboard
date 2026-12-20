-- 001: initial schema for Home Dashboard

CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
);

-- Tamper-evident audit log: every row stores the hash of the previous row.
CREATE TABLE audit_log (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    ts         TEXT NOT NULL,
    actor      TEXT NOT NULL CHECK (actor IN ('user', 'claude', 'system')),
    action     TEXT NOT NULL,
    target     TEXT,
    params     TEXT NOT NULL DEFAULT '{}',
    decision   TEXT NOT NULL,          -- allowed | denied | pending | confirmed | rejected | error
    result     TEXT,
    prev_hash  TEXT NOT NULL,
    hash       TEXT NOT NULL
);

CREATE TABLE activity (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    ts         TEXT NOT NULL,
    kind       TEXT NOT NULL,          -- launch | shutdown | task | research | experiment | recommendation | system
    project_id TEXT,
    title      TEXT NOT NULL,
    detail     TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX activity_ts ON activity(ts DESC);

CREATE TABLE tasks (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    title        TEXT NOT NULL,
    description  TEXT NOT NULL DEFAULT '',
    project_id   TEXT,
    priority     TEXT NOT NULL DEFAULT 'P2' CHECK (priority IN ('P0','P1','P2','P3')),
    status       TEXT NOT NULL DEFAULT 'backlog'
                 CHECK (status IN ('backlog','in_progress','blocked','done')),
    category     TEXT NOT NULL DEFAULT 'feature',
    effort       TEXT NOT NULL DEFAULT 'M' CHECK (effort IN ('XS','S','M','L','XL')),
    due_date     TEXT,
    milestone    TEXT,
    source       TEXT NOT NULL DEFAULT 'user'
                 CHECK (source IN ('user','claude','research','review','tech_debt','experiment','milestone')),
    source_ref   TEXT,
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL,
    completed_at TEXT
);

CREATE TABLE task_deps (
    task_id    INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    depends_on INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    PRIMARY KEY (task_id, depends_on),
    CHECK (task_id <> depends_on)
);

CREATE TABLE recommendations (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id   TEXT,
    title        TEXT NOT NULL,
    priority     TEXT NOT NULL,
    reasoning    TEXT NOT NULL,
    evidence     TEXT NOT NULL DEFAULT '[]',   -- [{path, quote, verified}]
    action       TEXT NOT NULL,
    complexity   TEXT NOT NULL,
    dependencies TEXT NOT NULL DEFAULT '',
    kind         TEXT NOT NULL DEFAULT 'next_step',
    status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','accepted','dismissed')),
    task_id      INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
    model        TEXT NOT NULL,
    created_at   TEXT NOT NULL
);

CREATE TABLE conversations (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    mode       TEXT NOT NULL,
    project_id TEXT,
    title      TEXT NOT NULL,
    created_at TEXT NOT NULL
);

-- content is the raw API content-block list (JSON), replayed unchanged on the next turn.
CREATE TABLE messages (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role            TEXT NOT NULL,
    content         TEXT NOT NULL,
    display         TEXT,              -- text shown in the UI for this turn
    meta            TEXT NOT NULL DEFAULT '{}',
    created_at      TEXT NOT NULL
);

CREATE TABLE pending_actions (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id INTEGER REFERENCES conversations(id) ON DELETE SET NULL,
    tool            TEXT NOT NULL,
    params          TEXT NOT NULL,
    summary         TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending','confirmed','rejected','failed')),
    result          TEXT,
    created_at      TEXT NOT NULL,
    decided_at      TEXT
);

CREATE TABLE research_projects (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    title         TEXT NOT NULL,
    question      TEXT NOT NULL DEFAULT '',
    abstract      TEXT NOT NULL DEFAULT '',
    objectives    TEXT NOT NULL DEFAULT '',
    hypotheses    TEXT NOT NULL DEFAULT '',
    methodology   TEXT NOT NULL DEFAULT '',
    literature    TEXT NOT NULL DEFAULT '',
    requirements  TEXT NOT NULL DEFAULT '',
    findings      TEXT NOT NULL DEFAULT '',
    limitations   TEXT NOT NULL DEFAULT '',
    conclusion    TEXT NOT NULL DEFAULT '',
    future_work   TEXT NOT NULL DEFAULT '',
    area          TEXT NOT NULL DEFAULT '',
    stage         INTEGER NOT NULL DEFAULT 1 CHECK (stage BETWEEN 1 AND 10),
    project_id    TEXT,
    origin        TEXT NOT NULL DEFAULT 'user',   -- user | claude
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL
);

CREATE TABLE papers (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    title        TEXT NOT NULL,
    authors      TEXT NOT NULL DEFAULT '',
    published    TEXT,
    url          TEXT,
    abstract     TEXT NOT NULL DEFAULT '',
    area         TEXT NOT NULL DEFAULT '',
    key_findings TEXT NOT NULL DEFAULT '',
    methodology  TEXT NOT NULL DEFAULT '',
    limitations  TEXT NOT NULL DEFAULT '',
    notes        TEXT NOT NULL DEFAULT '',
    created_at   TEXT NOT NULL
);

CREATE TABLE notes (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    title      TEXT NOT NULL,
    body       TEXT NOT NULL DEFAULT '',
    kind       TEXT NOT NULL DEFAULT 'note',  -- note | decision | finding | concept | learning
    project_id TEXT,
    origin     TEXT NOT NULL DEFAULT 'user',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE experiments (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    title           TEXT NOT NULL,
    project_id      TEXT,
    research_id     INTEGER REFERENCES research_projects(id) ON DELETE SET NULL,
    objective       TEXT NOT NULL DEFAULT '',
    hypothesis      TEXT NOT NULL DEFAULT '',
    methodology     TEXT NOT NULL DEFAULT '',
    environment     TEXT NOT NULL DEFAULT '',
    variables       TEXT NOT NULL DEFAULT '',
    conditions      TEXT NOT NULL DEFAULT '',
    results         TEXT NOT NULL DEFAULT '',
    observations    TEXT NOT NULL DEFAULT '',
    conclusion      TEXT NOT NULL DEFAULT '',
    reproducibility TEXT NOT NULL DEFAULT '',
    metrics         TEXT NOT NULL DEFAULT '{}',   -- {"name": number}
    status          TEXT NOT NULL DEFAULT 'planned',
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
);

-- Generic relationship edges for the knowledge graph.
-- Node types: project | task | note | paper | research | experiment | concept
CREATE TABLE links (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    src_type  TEXT NOT NULL,
    src_id    TEXT NOT NULL,
    dst_type  TEXT NOT NULL,
    dst_id    TEXT NOT NULL,
    relation  TEXT NOT NULL DEFAULT 'related',
    created_at TEXT NOT NULL,
    UNIQUE (src_type, src_id, dst_type, dst_id, relation)
);

-- Per-project file index used for controlled context retrieval.
CREATE TABLE file_index (
    project_id TEXT NOT NULL,
    path       TEXT NOT NULL,
    size       INTEGER NOT NULL,
    mtime      REAL NOT NULL,
    sha1       TEXT NOT NULL,
    title      TEXT NOT NULL DEFAULT '',
    kind       TEXT NOT NULL,      -- doc | code | config
    PRIMARY KEY (project_id, path)
);

CREATE TABLE sync_state (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    ts    TEXT NOT NULL
);
