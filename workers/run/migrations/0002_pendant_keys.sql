-- One validated public set per RUN_AUTH database. A generation fences late binding replies.
CREATE TABLE pendant_keys (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  generation INTEGER NOT NULL DEFAULT 0,
  requested_at INTEGER,
  keys_json TEXT
) STRICT;
INSERT INTO pendant_keys(id) VALUES (1);
