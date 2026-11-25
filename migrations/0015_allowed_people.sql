-- People an administrator lets in from Settings → People, on top of ALLOWED_EMAILS
-- (the administrators). Adds only; removing a row stops that person signing in but keeps their data.
CREATE TABLE IF NOT EXISTS allowed_people (
  email TEXT PRIMARY KEY,      -- lowercased address or "@domain"
  added_by TEXT NOT NULL,
  added_at INTEGER NOT NULL
);
