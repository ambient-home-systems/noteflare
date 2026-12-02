-- Built-in sign-in (docs/LOGIN-PLAN.md): NoteFlare's own sessions instead of Cloudflare Access.
-- Only additions. A deployment in Access mode (AUTH_MODE unset) reads none of this; the code that
-- touches it tolerates the migration not being applied yet (`bun run deploy` applies it after the
-- new Worker is live).

-- Sign-in verifiers: hex SHA-256 of keys the browser derives (from the passphrase's Argon2id
-- output, and from the recovery code). Never the keys themselves. NULL until saved.
ALTER TABLE vaults ADD COLUMN auth_verifier TEXT;
ALTER TABLE vaults ADD COLUMN recovery_verifier TEXT;
-- One random WebAuthn user handle per account (base64url, 32 bytes), for passkeys that sign in.
ALTER TABLE vaults ADD COLUMN webauthn_user_id TEXT;

-- Passkeys that sign in, verified by the server when they were added. NULL public_key: an older
-- passkey that only unlocks (its PRF output unwraps the data key) and can never sign in.
ALTER TABLE passkeys ADD COLUMN public_key TEXT;   -- base64url COSE public key
ALTER TABLE passkeys ADD COLUMN counter INTEGER;   -- signature counter
ALTER TABLE passkeys ADD COLUMN transports TEXT;   -- JSON array, as the browser reported them
ALTER TABLE passkeys ADD COLUMN backed_up INTEGER; -- 1 when synced (the authenticator's backup flag)
-- Passkey sign-in finds the passkey by credential id alone. Unique among passkeys that sign in, so a
-- credential id can never point at two accounts; unlock-only rows keep the ids clients sent, unchecked.
CREATE UNIQUE INDEX IF NOT EXISTS idx_passkeys_signin_id ON passkeys (id) WHERE public_key IS NOT NULL;

-- Signed-in browsers. The cookie holds a random 256-bit token; only its SHA-256 is stored.
-- Ends 30 days after last use, 180 days after creation (worker/sessions.ts).
CREATE TABLE IF NOT EXISTS sessions (
  id            TEXT PRIMARY KEY,        -- UUID, to list and end one
  user_id       TEXT NOT NULL,
  hash          TEXT NOT NULL UNIQUE,    -- hex SHA-256 of the cookie's token
  browser       TEXT,                    -- browser family (Chrome, Safari…), for the list; no IP, no user agent
  created_at    INTEGER NOT NULL,
  last_seen_at  INTEGER NOT NULL         -- written at most every 10 minutes
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_last_seen ON sessions (last_seen_at);

-- Browsers that completed a full sign-in for an account, so a passphrase alone signs in there.
-- One cookie per browser (random 256 bits, hashed); one row per account it is trusted for.
CREATE TABLE IF NOT EXISTS trusted_devices (
  id            TEXT PRIMARY KEY,        -- UUID, to list and forget one
  user_id       TEXT NOT NULL,
  hash          TEXT NOT NULL,           -- hex SHA-256 of the device cookie
  browser       TEXT,
  created_at    INTEGER NOT NULL,
  last_used_at  INTEGER,
  expires_at    INTEGER NOT NULL,
  UNIQUE (hash, user_id)
);
CREATE INDEX IF NOT EXISTS idx_trusted_devices_user ON trusted_devices (user_id);
CREATE INDEX IF NOT EXISTS idx_trusted_devices_expires ON trusted_devices (expires_at);

-- WebAuthn challenges: single use (deleted when used), 5 minutes.
CREATE TABLE IF NOT EXISTS auth_challenges (
  challenge     TEXT PRIMARY KEY,        -- base64url, 32 random bytes
  purpose       TEXT NOT NULL CHECK (purpose IN ('register', 'signin')),
  user_id       TEXT,                    -- who is adding a passkey; NULL for sign-in
  expires_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auth_challenges_expires ON auth_challenges (expires_at);

-- Failed passphrase, code and recovery attempts, per account or per trusted device
-- (worker/authThrottle.ts). The key is a SHA-256, so addresses typed by strangers aren't kept.
CREATE TABLE IF NOT EXISTS auth_throttle (
  key            TEXT PRIMARY KEY,       -- hex SHA-256 of "account:<email>" or "device:<id>"
  failures       INTEGER NOT NULL,
  blocked_until  INTEGER NOT NULL DEFAULT 0,
  updated_at     INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auth_throttle_updated ON auth_throttle (updated_at);

-- Authenticator apps (RFC 6238). The secret is stored as it is: the server must compute codes.
CREATE TABLE IF NOT EXISTS totp (
  user_id         TEXT PRIMARY KEY,
  secret          TEXT,                  -- base32; NULL until a code confirmed it
  pending_secret  TEXT,                  -- being set up, not yet confirmed
  pending_at      INTEGER,
  last_step       INTEGER,               -- last accepted time step: never accepted twice
  updated_at      INTEGER NOT NULL
);

-- Invites and sign-in links. The token is in the link's #fragment; only its SHA-256 is stored.
CREATE TABLE IF NOT EXISTS invites (
  id            TEXT PRIMARY KEY,        -- UUID, to list and replace one
  hash          TEXT NOT NULL UNIQUE,    -- hex SHA-256 of the token
  email         TEXT NOT NULL,           -- the one address it may be used for
  created_by    TEXT NOT NULL,
  created_at    INTEGER NOT NULL,
  expires_at    INTEGER NOT NULL,
  used_at       INTEGER                  -- single use
);
CREATE INDEX IF NOT EXISTS idx_invites_email ON invites (email);
CREATE INDEX IF NOT EXISTS idx_invites_expires ON invites (expires_at);
