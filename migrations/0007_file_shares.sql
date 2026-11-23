-- Public links to one file (attachment format v2). The browser wraps the file's key under a
-- random link key, which stays in the link's #fragment (or comes from a password); this table
-- holds only the wrapped key, the limits and the counts.
CREATE TABLE IF NOT EXISTS file_shares (
  id                TEXT PRIMARY KEY,          -- 11 characters of base64url, made by the browser
  user_id           TEXT NOT NULL,
  file_id           TEXT NOT NULL,
  wrapped_key       TEXT NOT NULL,             -- base64: the file key under the link key, AAD "fileshare:<id>"
  owner_key         TEXT,                      -- base64: the link key under the data key, so the owner can copy the link
  message           TEXT,                      -- base64: a note to the recipient, under the link key
  kdf               TEXT,                      -- JSON {name, salt, iterations} when a password makes the link key
  expires_at        INTEGER,                   -- epoch ms, NULL = never
  max_downloads     INTEGER,                   -- NULL = unlimited
  downloads         INTEGER NOT NULL DEFAULT 0,
  views             INTEGER NOT NULL DEFAULT 0,
  last_download_at  INTEGER,
  last_view_at      INTEGER,
  created_at        INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_file_shares_user ON file_shares (user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_file_shares_file ON file_shares (user_id, file_id);

-- A download in progress: counted once when it starts, then the byte requests show this ticket.
CREATE TABLE IF NOT EXISTS file_share_tickets (
  token       TEXT PRIMARY KEY,                -- 32 characters of base64url
  share_id    TEXT NOT NULL,
  expires_at  INTEGER NOT NULL
);

-- Visits to note and file links: when, which kind, and the country and browser family. No IP.
CREATE TABLE IF NOT EXISTS share_events (
  share_id  TEXT NOT NULL,
  kind      TEXT NOT NULL,                     -- 'view' | 'download'
  at        INTEGER NOT NULL,
  country   TEXT,
  browser   TEXT
);

CREATE INDEX IF NOT EXISTS idx_share_events ON share_events (share_id, at);

-- Note links count their views too, and can keep their key for their owner.
ALTER TABLE shares ADD COLUMN views INTEGER NOT NULL DEFAULT 0;
ALTER TABLE shares ADD COLUMN last_view_at INTEGER;
ALTER TABLE shares ADD COLUMN owner_key TEXT;
