-- Live editing of your own notes between your devices: like space_updates, for notes in your own
-- notebook, encrypted under your data key (worker/spaceLive.ts).
CREATE TABLE IF NOT EXISTS note_updates (
  seq         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     TEXT NOT NULL,
  item_id     TEXT NOT NULL,
  kind        TEXT NOT NULL,      -- 'seed' | 'update' | 'snapshot'
  key_version INTEGER NOT NULL,
  iv          TEXT NOT NULL,
  ciphertext  TEXT NOT NULL,
  created_by  TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_note_updates_item ON note_updates (user_id, item_id, seq);
