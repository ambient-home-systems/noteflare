-- Images and files in shared notebooks. They're stored like anyone's attachments, but the owner
-- is the notebook ("space:<id>" in `files` and in the R2 key), so they stay when the person who
-- added them leaves. This table says which notebook each stored object belongs to, so a member
-- can fetch it by id; its key is wrapped by the notebook's key, which only members hold.
CREATE TABLE IF NOT EXISTS space_objects (
  id          TEXT PRIMARY KEY,          -- the attachment's id (a file, or a small thumbnail)
  space_id    TEXT NOT NULL,
  created_by  TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_space_objects_space ON space_objects (space_id);
