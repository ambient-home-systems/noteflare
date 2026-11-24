-- Attachments deleted from the app, kept (still encrypted) for 30 days before they're removed. A
-- note on a device that hasn't synced yet may still use one; that device's app tells the server
-- to keep it. The daily cron removes the rest. `owner` is the R2 prefix: a user, or space:<id>.
CREATE TABLE IF NOT EXISTS retired_objects (
  owner      TEXT NOT NULL,
  id         TEXT NOT NULL,
  size       INTEGER NOT NULL,
  retired_at INTEGER NOT NULL,
  PRIMARY KEY (owner, id)
);

CREATE INDEX IF NOT EXISTS idx_retired_at ON retired_objects (retired_at);
