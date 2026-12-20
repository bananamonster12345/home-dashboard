-- Which model answers a conversation: 'claude' or 'ollama:<model>' (fixed per conversation).
ALTER TABLE conversations ADD COLUMN engine TEXT NOT NULL DEFAULT 'claude';
