-- Notes shared between people on this deployment ("spaces": shared notebooks). See
-- packages/client/src/keys.ts. Everything here is ciphertext, wrapped keys or who-is-where.

-- Each person's identity key: the public half, and the private half under their data key.
CREATE TABLE IF NOT EXISTS user_keys (
  user_id          TEXT PRIMARY KEY,
  public_key       TEXT NOT NULL,          -- base64, raw P-256 point
  wrapped_private  TEXT NOT NULL,          -- base64(iv || AES-GCM(data key, PKCS #8)), AAD "identity:v1"
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS spaces (
  id             TEXT PRIMARY KEY,         -- UUID, chosen by the browser
  owner_id       TEXT NOT NULL,
  meta           TEXT NOT NULL,            -- name, color, icon under the space key
  key_version    INTEGER NOT NULL DEFAULT 1,
  rotate_needed  INTEGER NOT NULL DEFAULT 0,  -- a member left: the owner's app moves it to a new key
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL
);

-- Who is in a space, as what, with the current space key wrapped for them.
CREATE TABLE IF NOT EXISTS space_members (
  space_id     TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  role         TEXT NOT NULL,              -- 'owner' | 'editor' | 'viewer'
  wrapped_key  TEXT NOT NULL,
  key_version  INTEGER NOT NULL,
  added_by     TEXT NOT NULL,
  added_at     INTEGER NOT NULL,
  PRIMARY KEY (space_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_space_members_user ON space_members (user_id);

-- The key chain: version N's key sealed under version N+1's.
CREATE TABLE IF NOT EXISTS space_keys (
  space_id  TEXT NOT NULL,
  version   INTEGER NOT NULL,
  sealed    TEXT NOT NULL,
  PRIMARY KEY (space_id, version)
);

-- Shared notes: like `notes`, plus who last changed one and under which key version.
CREATE TABLE IF NOT EXISTS space_items (
  space_id     TEXT NOT NULL,
  id           TEXT NOT NULL,
  ciphertext   TEXT NOT NULL,
  iv           TEXT NOT NULL,
  trashed_at   INTEGER,
  version      INTEGER NOT NULL DEFAULT 1,
  key_version  INTEGER NOT NULL,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  updated_by   TEXT NOT NULL,
  PRIMARY KEY (space_id, id)
);

CREATE INDEX IF NOT EXISTS idx_space_items_updated ON space_items (space_id, updated_at, id);
CREATE INDEX IF NOT EXISTS idx_space_items_trashed ON space_items (trashed_at) WHERE trashed_at IS NOT NULL;

-- Pin, archive and order are each person's own.
CREATE TABLE IF NOT EXISTS space_item_flags (
  space_id  TEXT NOT NULL,
  item_id   TEXT NOT NULL,
  user_id   TEXT NOT NULL,
  pinned    INTEGER NOT NULL DEFAULT 0,
  archived  INTEGER NOT NULL DEFAULT 0,
  position  REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (space_id, item_id, user_id)
);
