-- Web Push reminders (worker/push.ts). Content-free: the server learns that a reminder exists and
-- when it fires, never which note it belongs to.
-- push_subscriptions: each browser's push endpoint (at its vendor's push service) and its keys.
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id         TEXT PRIMARY KEY,
  user       TEXT NOT NULL,
  endpoint   TEXT NOT NULL UNIQUE,
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_ok_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions (user);

-- reminder_schedule: one row per reminder, keyed by a random token kept inside the encrypted note.
CREATE TABLE IF NOT EXISTS reminder_schedule (
  token   TEXT PRIMARY KEY,
  user    TEXT NOT NULL,
  fire_at INTEGER NOT NULL,
  sent_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_reminder_schedule_due ON reminder_schedule (fire_at, sent_at);
CREATE INDEX IF NOT EXISTS idx_reminder_schedule_user ON reminder_schedule (user);
