-- Protected notes: the same rows as `notes`, kept apart so that nothing which lists, searches,
-- exports or serves API tokens your notes ever reaches them. Their content is encrypted with
-- your data key under the additional data "protected:<id>"; the app fetches and decrypts them
-- only after you enter your passphrase or use a passkey again.
CREATE TABLE IF NOT EXISTS protected_notes (
  id          TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  ciphertext  TEXT NOT NULL,
  iv          TEXT NOT NULL,
  pinned      INTEGER NOT NULL DEFAULT 0,
  archived    INTEGER NOT NULL DEFAULT 0,
  trashed_at  INTEGER,
  position    REAL NOT NULL DEFAULT 0,
  version     INTEGER NOT NULL DEFAULT 1,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (user_id, id)
);

CREATE INDEX IF NOT EXISTS idx_protected_user_updated ON protected_notes (user_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_protected_trashed ON protected_notes (trashed_at) WHERE trashed_at IS NOT NULL;
