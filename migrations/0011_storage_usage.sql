-- What each person's attachments take in R2, for MAX_STORAGE_MB_PER_USER. Counted by listing R2
-- (their own objects, plus the files they added to shared notebooks) at most once an hour, and
-- raised by each upload in between. A delete only marks the count for recounting.
CREATE TABLE IF NOT EXISTS storage_usage (
  user_id    TEXT PRIMARY KEY,
  bytes      INTEGER NOT NULL,
  counted_at INTEGER NOT NULL
);
