-- Earlier versions of notes. Each row is a copy of a note's row as it was before a save replaced
-- it: the same ciphertext under the same additional data, so the key that opened the note opens it.
-- `note_version` is the version of the note the copy holds; `saved_at` when that copy was last
-- saved; `created_at` when it was kept here (the server's clock).
CREATE TABLE IF NOT EXISTS note_revisions (
  user_id       TEXT NOT NULL,
  scope         TEXT NOT NULL,      -- 'notes' | 'protected'
  note_id       TEXT NOT NULL,
  note_version  INTEGER NOT NULL,
  ciphertext    TEXT NOT NULL,
  iv            TEXT NOT NULL,
  size          INTEGER NOT NULL,   -- LENGTH(ciphertext) + LENGTH(iv)
  saved_at      INTEGER NOT NULL,
  created_at    INTEGER NOT NULL,
  PRIMARY KEY (user_id, scope, note_id, note_version)
);
CREATE INDEX IF NOT EXISTS idx_note_revisions_created ON note_revisions (created_at);

-- The same for shared notes, with the key version the copy is under, who saved it and whose save kept it.
CREATE TABLE IF NOT EXISTS space_item_revisions (
  space_id      TEXT NOT NULL,
  item_id       TEXT NOT NULL,
  item_version  INTEGER NOT NULL,
  ciphertext    TEXT NOT NULL,
  iv            TEXT NOT NULL,
  key_version   INTEGER NOT NULL,
  size          INTEGER NOT NULL,
  saved_by      TEXT NOT NULL,
  kept_by       TEXT NOT NULL,
  saved_at      INTEGER NOT NULL,
  created_at    INTEGER NOT NULL,
  PRIMARY KEY (space_id, item_id, item_version)
);
CREATE INDEX IF NOT EXISTS idx_space_item_revisions_created ON space_item_revisions (created_at);

-- What a person's earlier versions take, beside their attachments (`bytes`).
ALTER TABLE storage_usage ADD COLUMN revision_bytes INTEGER NOT NULL DEFAULT 0;
