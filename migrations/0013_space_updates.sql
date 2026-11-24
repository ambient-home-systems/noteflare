-- Live editing in shared notebooks: each note's live document (Yjs) as encrypted entries, under the
-- notebook's key. `seed` starts the document from the note's text (one per note), `update` is a
-- batch of edits, `snapshot` replaces every entry up to it. The server stores and relays them and
-- can read none of them. See worker/spaceLive.ts.
CREATE TABLE IF NOT EXISTS space_updates (
  seq         INTEGER PRIMARY KEY AUTOINCREMENT,
  space_id    TEXT NOT NULL,
  item_id     TEXT NOT NULL,
  kind        TEXT NOT NULL,      -- 'seed' | 'update' | 'snapshot'
  key_version INTEGER NOT NULL,
  iv          TEXT NOT NULL,
  ciphertext  TEXT NOT NULL,
  created_by  TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_space_updates_item ON space_updates (space_id, item_id, seq);
