-- Pending invitations to a shared notebook: people the owner wants to add who haven't set up
-- NoteFlare yet (no identity key to wrap the notebook's key for). Only who, which notebook, the
-- role and who asked; the key is wrapped by the owner's app once they're ready, as for any member.
CREATE TABLE IF NOT EXISTS space_invites (
  space_id    TEXT NOT NULL,
  email       TEXT NOT NULL,           -- lowercased
  role        TEXT NOT NULL,           -- 'editor' | 'viewer'
  invited_by  TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (space_id, email)
);

CREATE INDEX IF NOT EXISTS idx_space_invites_email ON space_invites (email);
