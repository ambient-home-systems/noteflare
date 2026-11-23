-- Encrypted files (attachment format v2, see packages/client/src/fileCrypto.ts). The bytes are in
-- R2 at "<user>/<id>", next to the older one-piece attachments, with the file's wrapped key and
-- encrypted header in the object's own metadata. This table tracks uploads, so an abandoned one
-- can be cleaned up, and keeps the same key and header as a second copy.
CREATE TABLE IF NOT EXISTS files (
  user_id      TEXT NOT NULL,
  id           TEXT NOT NULL,              -- UUID, chosen by the browser
  size         INTEGER NOT NULL,           -- bytes of ciphertext
  wrapped_key  TEXT NOT NULL,              -- base64: the file key, AES-GCM under the data key
  header       TEXT NOT NULL,              -- base64: name, type and sizes, AES-GCM under the file key
  state        TEXT NOT NULL,              -- 'uploading' | 'complete'
  upload_id    TEXT,                       -- R2 multipart upload, while a file of several parts uploads
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (user_id, id)
);

CREATE INDEX IF NOT EXISTS idx_files_uploading ON files (created_at) WHERE state = 'uploading';
