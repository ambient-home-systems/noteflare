-- Share link additions (docs/PLAN.md section 19).

-- c. A password on note links: the link key is made from it (JSON {name, salt, iterations}); the
--    link then carries no key.
ALTER TABLE shares ADD COLUMN kdf TEXT;
-- b. The owner's copy of a link's password, sealed under their data key (AAD "sharepass:<id>"),
--    so "Copy link and password" works later from Shared links. The server can't read it.
ALTER TABLE shares ADD COLUMN owner_password TEXT;
ALTER TABLE file_shares ADD COLUMN owner_password TEXT;
-- f. When the snapshot was last replaced by "Update link" (same address and key, new ciphertext).
ALTER TABLE shares ADD COLUMN updated_at INTEGER;

-- g. The pictures a note link shows: their file keys are inside the snapshot, under the link key;
--    this says which stored files the public route may serve for that link, and nothing else.
CREATE TABLE IF NOT EXISTS share_files (
  share_id  TEXT NOT NULL,
  file_id   TEXT NOT NULL,
  PRIMARY KEY (share_id, file_id)
);
