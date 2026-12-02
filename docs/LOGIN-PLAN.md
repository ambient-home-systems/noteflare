# Built-in sign-in: implementation plan

Status: **built**, in five pull requests (phases 1–4: ambient-home-systems/noteflare#56, #57, #58 and #59; phase 5 the one after). Written 2026-12-01 against version 0.10.0. Where the build departs from this brief, the pull request of that phase says so and why; the notable ones: unset `AUTH_MODE` also counts local development (`DEV_USER_EMAIL` on localhost) as Access, adding a passkey that signs in needs the passphrase's sign-in key, the setup code is for addresses written out in `ALLOWED_EMAILS` (not a `@domain` match), and with no administrator named anywhere the setup code names the first one, saved in D1 (instead of the first-run screen saying to set `ALLOWED_EMAILS`).

This is a brief for whoever implements it. It says what to build, the decisions already taken and why, and where the existing code is. It does not repeat what the code says: read the files it points to.

## Goal

Today a person gets into NoteFlare in two steps: Cloudflare Access (an emailed code) proves who they are, then a passphrase or passkey unlocks the vault. Replace the first step with sign-in that NoteFlare does itself, so that **one gesture both signs in and unlocks**:

- **A passkey**: one Face ID, Touch ID or security-key touch. The signature signs in; the PRF output of the same ceremony unwraps the data key.
- **The passphrase**: typed once. One Argon2id run gives the key that unwraps the data key and, derived from it, a key that signs in.

Cloudflare Access stays supported as a mode, unchanged. It is the outer gate during the rollout, and deployments that prefer it keep it.

## Read first

- `SECURITY.md`, all of it. It is the threat model and must be rewritten as part of this work.
- `worker/auth.ts` (identity today), `worker/index.ts:110-170` (the `/api` middleware), `worker/index.ts:217-340` (vault and passkey routes), `worker/tokens.ts` (the hashed-token pattern to copy for sessions).
- `packages/client/src/crypto.ts:126-245` and `:378-452` (vault keys), `src/lib/passkeys.ts`, `src/lib/vault.tsx` (boot, unlock, sign-out), `src/components/UnlockScreen.tsx`, `src/App.tsx` (`Gate`).
- `worker/people.ts` and `worker/setup.ts`.
- `docs/DEVELOPMENT.md` for running it locally and the checks that must pass.

## Constraints that shape everything

1. **The server must never receive** the passphrase, the Argon2id output, a passkey's PRF output, the recovery code or the data key. It receives only the two derived sign-in keys defined below.
2. **Nothing that helps offline guessing is served before sign-in.** Wrapped keys (`wrapped_dek`, `recovery_dek`, a passkey's `wrapped_dek`) go only to a signed-in session. The one thing served to strangers is KDF parameters and salt.
3. **Access mode must behave exactly as it does now** after every phase. Every merge to `main` deploys to production (`.github/workflows/deploy.yml`), and production stays in Access mode until its owner switches.
4. **Migrations are additive.** CI applies them before the new Worker goes live; `bun run deploy` applies them after. New code on paths that run in Access mode must tolerate a missing table or column, as `allowedPeople` and `listPasskeys` already do.
5. **No change to how notes, files or shared notebooks are encrypted**, and none to `/api/v1` or API tokens.
6. Do not hand-roll WebAuthn parsing or signature checks. Use a maintained library (`@simplewebauthn/server` is the first choice; confirm it runs under workerd with this repo's `nodejs_compat` flag before building on it). If none runs on Workers, stop and report.

## Design

### Modes

One variable, `AUTH_MODE`, with two values. Resolve it in one place, beside `resolveAccess`.

| Mode | Who you are comes from | Sign-in endpoints |
| --- | --- | --- |
| `access` | The Cloudflare Access JWT, as today (`getAccessUser`), or `DEV_USER_EMAIL` on localhost | Off (`404`) |
| `builtin` | NoteFlare's own session cookie only. An Access JWT, if present, is ignored. `DEV_USER_EMAIL` is ignored | On |

Unset means `access` through phase 4. Phase 5 changes unset to: `access` when the Access variables resolve, otherwise `builtin`.

Enrolment works in both modes for a signed-in person: saving the sign-in keys, adding a passkey that can sign in, setting up an authenticator app. That is how existing accounts get ready while still behind Access.

`/api/me` answering `401` adds `login: 'builtin'` to its body in built-in mode (and `firstRun: true` when no vault exists yet), so the client knows which screen to show without another request.

### Sessions

Copy the shape of `worker/tokens.ts`.

- Token: 32 random bytes, base64url. D1 stores only its SHA-256.
- Cookie: `__Host-nf_session`, `Path=/; Secure; HttpOnly; SameSite=Strict`. On `LOCAL_HOSTS` drop the `__Host-` prefix and `Secure` so local development works over http. Never accept a session from a header or query string. `/api/v1` keeps ignoring cookies.
- Lifetime: ends 30 days after last use, and 180 days after creation whatever the use. Write `last_seen_at` at most every 10 minutes (as `LAST_USED_RESOLUTION_MS` does). Keep both numbers as named constants.
- A session may be cached per isolate for up to 30 seconds, like the people list. Revocation is then "within 30 seconds"; say so in `SECURITY.md`.
- In built-in mode, every request that isn't `GET` must carry an `Origin` equal to the request's own (reuse `sameOrigin`). The JSON content-type rule stays.
- Sign out deletes the row and clears the cookie. Changing the passphrase deletes the person's other sessions and trusted devices. Removing someone in Settings → People deletes theirs.
- `via` stays `'session'`, so `sessionOnly` and the WebSocket routes work unchanged.

### Passphrase sign-in

The key that wraps the data key does not change, so existing vaults, backups and offline copies stay valid and nothing is re-wrapped.

```
master      = Argon2id(passphrase, salt, params)            32 bytes, as today
KEK         = master                                         unchanged: wraps the data key
authKey     = HKDF-SHA256(ikm = master, salt = "noteflare:auth:v1", info = "")   32 bytes
server keeps  SHA-256(authKey)   in vaults.auth_verifier
```

`deriveKek` (`crypto.ts:380`) currently imports the Argon2id output and discards it. Change it to return the wrapping key and `authKey` from one run, and overwrite the raw buffer before returning. `authKey` reveals nothing the server doesn't already hold: the wrapped data key is an equal test of a guessed passphrase.

Flow:

1. `POST /api/auth/prelogin { email }` → `{ kdf }`. For an address with no vault, or not allowed, answer with the default parameters and a fake salt that is stable for that address: the first 16 bytes of HMAC-SHA256 under a random secret kept in D1 `settings` (`auth_secret`, made on first use). Unknown and known addresses must be indistinguishable in shape.
2. The client runs `assertKdf` on what came back **before** deriving (a hostile server must not be able to weaken the KDF), then derives once. When the device already holds this address's vault record (`localStore.getVault`), skip the prelogin and use its `kdf`.
3. `POST /api/auth/login { email, authKey, totp? }`. Compare hashes in constant time, and do the comparison against a dummy even when the address is unknown.
   - Right key, no second proof needed → `200` with the vault record (what `GET /api/vault` returns), and the session cookie.
   - Right key, second proof needed → `401 second_factor_required` with `methods` (`['totp']` or `[]`). Only ever after the key was right.
   - Anything else → `401 invalid_credentials`, the same for an unknown address and a wrong key.
   - Right key but not on the people list → `403 not_allowed`, as today.
4. The client unwraps the data key with the wrapping key it already derived. No second Argon2id run.

Saving the keys is part of `PUT /api/vault`: the body gains `authKey` and `recoveryAuthKey` (below). Rules:

- Creating a vault (`version: 0`) requires both.
- Updating a vault that already has a verifier requires `currentAuthKey` or `currentRecoveryAuthKey` to match. This closes a hole that exists today: any session can overwrite the wrapped keys (`worker/index.ts:228`).
- A vault with no verifier yet (every vault that exists today) accepts the first one from any session.
- A vault with no recovery verifier yet accepts an update that comes with `recoveryAuthKey` alone, and stores it. Without this, someone on an existing account who forgets their passphrase could not set a new one with their recovery code. The gap closes for an account once it has a recovery verifier.

Existing accounts: the first time someone unlocks with their passphrase on new code, in either mode, the client sends `authKey` (`PUT /api/auth/verifier`, same rules) without asking anything.

### A second proof on a new device

With Access gone, the passphrase alone would open everything from anywhere. So passphrase sign-in on a browser the account hasn't used needs a second proof.

- **Trusted device**: a second cookie, `__Host-nf_device`, random 256 bits, hashed in D1, one year, same attributes as the session cookie. Set it after any full sign-in: passkey, passphrase with a code, recovery code, invite, setup code. Also set it when an existing account saves its first verifier in Access mode, so the devices in use at the switch are already trusted.
- A passphrase sign-in that presents a valid device cookie for that account needs nothing more.
- Otherwise it needs a **TOTP code** (RFC 6238: SHA-1, 6 digits, 30 seconds, one step of drift either way, a time step never accepted twice). Set up in Settings → Security: show the `otpauth://` address as a QR code (`src/lib/qr.ts`) and as text, and confirm with one code before it counts. The secret is stored in D1 as it is, since the server must compute codes; say so in `SECURITY.md`.
- No authenticator app set up, and no device cookie: the passphrase can't sign in on that browser. The screen offers a passkey or the recovery code instead, and explains that an authenticator app is set up from a device that's signed in.

### Passkey sign-in

Today a passkey only unlocks, and the server keeps no public key (`src/lib/passkeys.ts:4`, `migrations/0004_passkeys.sql`). A passkey that signs in needs a server challenge and a stored public key.

- **RP ID**: the app's hostname. Never the share host. Existing passkeys were made with the default RP ID, which is the same hostname.
- **User handle**: one random 32-byte value per account (`vaults.webauthn_user_id`), not a new one per passkey as `createPasskey` does now.
- **PRF salt**: one fixed value for every sign-in passkey, a constant in the client package (SHA-256 of `"noteflare:prf:signin:v1"`). Signing in uses discoverable credentials with an empty `allowCredentials`, and the per-credential `evalByCredential` form needs a credential list, so a per-passkey salt can't work there. The salt is not a secret. Store it in the row's `salt` too, so unlocking with a session keeps working through `getPasskeySecret` for old and new passkeys alike.

Adding a passkey (signed in, passphrase entered, as `addPasskey` does now):

1. `POST /api/auth/passkeys/options` → creation options with a stored, single-use challenge (5 minutes). `residentKey: 'required'`, `userVerification: 'required'`, `attestation: 'none'`, `excludeCredentials` listing the account's sign-in passkeys only.
2. The browser creates it with the PRF extension; the client wraps the data key under the PRF output as now and proves the copy unwraps.
3. `POST /api/passkeys` gains the attestation response. The server verifies it (challenge, origin, RP ID hash, user verified) and stores the public key, counter, transports and backup flags beside `salt` and `wrapped_dek`.

Signing in:

1. `POST /api/auth/passkey/options` → a challenge. No address is asked for.
2. `navigator.credentials.get` with `prf: { eval: { first: SIGNIN_SALT } }`.
3. `POST /api/auth/passkey/verify` with the assertion. The server finds the passkey by credential id, verifies the signature against the stored public key and the challenge, checks the person is still allowed, and answers with the vault record and the cookies. The PRF output never leaves the browser.
4. The client unwraps the data key with `unlockWithPasskey`. If the authenticator returned no PRF output, the person is signed in but still locked: show the unlock screen for the passphrase.

Old passkeys (no public key) keep unlocking and can't sign in. In `PasskeysDialog`, mark them "Unlocks only" and offer **Set up for sign-in**: add a new passkey, then remove the old row. Where the browser has `PublicKeyCredential.signalUnknownCredential`, call it for the old id so the stale entry leaves the person's password manager. Leave old ids out of `excludeCredentials`, or the authenticator will refuse to make the replacement.

### Recovery code

```
recoveryAuthKey = HKDF-SHA256(ikm = normalized code, salt = "noteflare:recovery-auth:v1", info = "")
server keeps      SHA-256(recoveryAuthKey)   in vaults.recovery_verifier
```

`POST /api/auth/recover { email, recoveryAuthKey }` signs in on its own (the code is 125 random bits) and trusts the device. The existing recover flow then sets a new passphrase. The client can only compute this key while it holds the code: at vault creation, **New recovery code**, and recovery. An existing account has none until it makes a new recovery code; Settings → Security says so.

### Accounts

An email address becomes an account name. Nothing mails it, so nothing proves it. What binds an address to a person is an invite.

- **Invites**: adding someone in Settings → People (built-in mode) returns a link, `https://<host>/join#<token>`, shown once with Copy. The token is 32 random bytes in the fragment, hashed in D1, single use, good for 7 days, bound to that address. `POST /api/auth/invite/check { token }` → `{ email, hasVault }`. `POST /api/auth/invite/redeem` with the token and, for a new person, the new vault record and both sign-in keys → creates the vault and signs in.
- **Sign-in link**: an invite for an address that already has a vault signs that person in once (24 hours). It is how an administrator helps someone who has lost every way to sign in but still knows their passphrase or recovery code. It gives no access to their notes.
- A `@domain` entry lets nobody in by itself in built-in mode: each person still needs a link.
- **The first administrator, and an administrator who is locked out**: `POST /api/auth/bootstrap { email, setupCode }`, for addresses in `ALLOWED_EMAILS` only. The setup code is the random value in D1 `settings.setup_code` (`worker/setup.ts:165` already makes one this way). Reading it takes control of the Cloudflare account, which is the proof wanted. The first-run screen shows the command (`bunx wrangler d1 execute <database> --remote --command "SELECT value FROM settings WHERE key = 'setup_code'"`) and names the dashboard's D1 console as the other way. Replace the code after each use.
- With no administrators in `ALLOWED_EMAILS`, built-in mode lets nobody in, and the first-run screen says to set it. The "everyone Access lets in" case has no built-in equivalent.

### Throttling

- Every unauthenticated `/api/auth/*` request first passes a per-IP Workers rate-limit binding (`AUTH_LIMITER`, 20 a minute, added to `wrangler.jsonc` like the others; `worker/rateLimit.ts`). It runs before any D1 work.
- That binding is per location and approximate, so wrong passphrase, TOTP and recovery attempts are also counted in D1, per account: five free failures, then blocked for a minute, doubling to an hour at most; a success clears it.
- A request with a valid trusted-device cookie for that account is counted under the device instead. A stranger hammering an address can then never lock its owner out of their own devices.
- Unknown addresses are counted the same way, so the answers don't differ.
- Passkey failures are not counted per account: there is nothing to guess.
- The daily cron (`worker/index.ts`, `scheduled`) deletes expired challenges, sessions, invites and stale counters.

### Endpoints

All under `/api/auth`, JSON, `Cache-Control: no-store`, never served on the share host (keep them out of `PUBLIC_PATH`).

| Route | Signed in? | Does |
| --- | --- | --- |
| `POST /prelogin` | no | KDF parameters for an address |
| `POST /login` | no | Passphrase sign-in |
| `POST /recover` | no | Recovery-code sign-in |
| `POST /passkey/options`, `POST /passkey/verify` | no | Passkey sign-in |
| `POST /invite/check`, `POST /invite/redeem` | no | Join, or a sign-in link |
| `POST /bootstrap` | no | An administrator with the setup code |
| `POST /signout` | yes | End this session |
| `PUT /verifier` | yes | Save sign-in keys for an existing vault |
| `POST /passkeys/options` | yes | Challenge for adding a passkey |
| `GET /sessions`, `DELETE /sessions/:id`, `DELETE /sessions` | yes | List, end one, end all others |
| `GET /devices`, `DELETE /devices/:id` | yes | Trusted devices |
| `POST /totp`, `POST /totp/confirm`, `DELETE /totp` | yes | Authenticator app; removing it needs `currentAuthKey` |

`GET /api/vault`, `PUT /api/vault`, `POST /api/passkeys` and Settings → People keep their paths.

### Schema

One new migration, `0020_builtin_login.sql`. New nullable columns on `vaults`: `auth_verifier`, `recovery_verifier`, `webauthn_user_id`. On `passkeys`: `public_key`, `counter`, `transports`, `backed_up`. New tables: `sessions`, `trusted_devices`, `auth_challenges`, `auth_throttle`, `totp`, `invites`. Passkey sign-in looks a passkey up by credential id alone, so it needs an index on `passkeys(id)`. Keep `worker/backups.ts` as it is: none of the new columns or tables belong in a backup.

### The app

- `src/lib/vault.tsx`: new statuses for signed out, first run and joining. Sign-out calls `/api/auth/signout` instead of going to `/cdn-cgi/access/logout` in built-in mode (three places: `vault.tsx:354` and `:364`, `App.tsx:30`). Unlocking offline from the copy on the device must keep working with no session at all.
- A sign-in screen in the style of `UnlockScreen.tsx` (reuse `Frame` and `Field`): **Sign in with a passkey**, the address (filled from `localStore.getMeta`) and passphrase, a code field when asked, and **Use recovery code**.
- When the device is signed in, opening the app is the same single unlock as now. When it isn't, the same gesture also signs in. The person shouldn't have to know which happened.
- A `401` while the app is open: keep the existing hint, but **Sign in again** locks and shows the sign-in screen instead of reloading (`Notebook.tsx:667`). Queued changes wait in the device cache as now.
- Settings → Security: which ways to sign in are set up, the authenticator app, signed-in devices with **Sign out**, trusted devices with **Forget**, **Sign out everywhere else**.
- Settings → People: the link for each person, **New link**, **Send a sign-in link**.
- Wording that names Cloudflare Access (`save.signInHint`, `gate.*`, `people.*`) needs a version for built-in mode. Every string goes in all six languages; `tests/i18n.test.ts` enforces it.
- The service worker and manifest need no change in behaviour. The demo build (`VITE_DEMO`) must still build and pass.

## Phases

Each phase is one pull request that passes `bun run typecheck`, `bun run test`, `bun run build` and `bun run build:client`, follows `.github/PULL_REQUEST_TEMPLATE.md`, updates `CHANGELOG.md` under Unreleased, and leaves a deployment in Access mode working exactly as before.

1. **Sessions and modes** (Worker only). The migration; `AUTH_MODE`; a session module; the `/api` middleware choosing identity by mode; the origin check; throttling; sign-out; the cron clean-up. Done when every existing test passes untouched, and with `AUTH_MODE=builtin` a request with no session gets `401` with `login: 'builtin'` while one with a session row gets through.
2. **Passphrase.** The two derived keys in `crypto.ts`; prelogin, login, recover; the verifier rules on `PUT /api/vault`; trusted devices; TOTP; the sign-in screen; existing accounts saving their verifier on unlock. Done when a new browser profile signs in and unlocks with one passphrase entry plus a code, and a second time with the passphrase alone.
3. **Passkeys.** Server-verified registration, discoverable sign-in with the fixed PRF salt, the upgrade path for old passkeys. Done when one touch in a fresh profile lands on the unlocked board.
4. **Accounts.** Invites, sign-in links, the setup code and first-run screen, Settings → People and the sessions and devices lists. Done when a fresh local deployment with only `ALLOWED_EMAILS` set can be brought up, and a second person joined, without Access.
5. **Default and documents.** Unset `AUTH_MODE` resolves as described under Modes. Remove the in-app Access setup (`worker/setup.ts`'s Access-application code, `AccessSetupScreen`, its strings and tests, the `SETUP_LIMITER` binding if nothing else uses it); keep `settings` and the setup code. Rewrite `SECURITY.md`; update `README.md` (Deploy, Add a family member), `docs/ARCHITECTURE.md`, `docs/API.md`, `docs/DEVELOPMENT.md`, `package.json`'s deploy-button descriptions and keywords. A **Breaking** entry in the changelog.

## Tests

Use the existing pattern: routes run against `tests/helpers/d1.ts`. Add the files whose failure would lock someone out or let someone in to `test:critical` and to the table in `docs/DEVELOPMENT.md`.

- `crypto`: `authKey` is stable for a passphrase and salt, differs from the wrapping key, has a fixed known-answer vector; a vault made before this change still unlocks.
- Sessions: cookie attributes; both expiries; sign-out; a session for someone removed from the people list stops working; the origin check; cookies ignored on `/api/v1`.
- The mode matrix: an Access JWT is ignored in built-in mode; a session cookie is ignored in Access mode; sign-in routes are `404` in Access mode and on the share host.
- Login: unknown and known addresses give the same prelogin shape and the same failure; `second_factor_required` only after a right key; wrapped keys absent from every response before sign-in.
- `PUT /api/vault`: refuses an update without the current key once a verifier exists; accepts the first verifier.
- TOTP against the RFC 6238 vectors, with drift and replay.
- Throttling: the back-off, the reset, and that a stranger's failures don't block a trusted device.
- Passkeys: a software authenticator in the test (a P-256 key, hand-built authenticator data) for registration and sign-in; a wrong challenge, a reused challenge, a wrong origin, a wrong RP ID and an unverified user are each refused; an old passkey can't sign in.
- Invites: single use, expiry, bound to the address; the setup code only for administrators, and replaced after use.
- A browser run in the manner of `scripts/unlock-smoke.mjs`, using Chromium's virtual authenticator with PRF (`WebAuthn.addVirtualAuthenticator`, `hasPrf: true`): passkey sign-in to an unlocked board, and passphrase sign-in.

## Easy to get wrong

- Returning the vault record, or any wrapped key, from an endpoint a stranger can call.
- An answer, status or timing that tells a known address from an unknown one.
- Logging a request body. Observability is on in `wrangler.jsonc`; none of these routes may log what they receive.
- Deriving with server-supplied KDF parameters before `assertKdf`.
- Putting old passkeys in `excludeCredentials`, or using the share host as RP ID.
- WebAuthn's expected origin on localhost: Vite proxies `/api` from port 5173 to 8787 (`vite.config.ts:148`), so the browser's origin and the Worker's host differ in development.
- Breaking offline unlock by making the unlock screen wait for a session.
- Changing anything a deployment in Access mode would notice.

## Not part of this

OPAQUE or SRP; sending email; sign-in with Google or another provider; passkey autofill; approving a new device from another one; any change to note, file or sharing encryption; API tokens.

## Switching a deployment over

For the deployment's owner, not the implementer. Do not change `AUTH_MODE` in `wrangler.jsonc`, and do not touch the Cloudflare Access application, as part of the phases above.

1. With phases 1–3 deployed and still in Access mode: unlock once with the passphrase on each device (this saves the sign-in key and trusts the device), add a passkey for sign-in on each, set up the authenticator app, and make a new recovery code.
2. Set `AUTH_MODE` to `builtin` and deploy, with the Access application still in place. For a while there are three steps to get in. Check every device, a private window, sign-out, and the recovery code.
3. Delete the Access application for the app's hostname and remove `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD`. To go back, recreate the application and set `AUTH_MODE` to `access`.

Other people on the deployment need phase 4 before step 2: afterwards each of them does step 1, or is sent a sign-in link.

## Choices the owner may want to change

The plan picks these; none is forced by the design.

| Choice | Picked | Alternative |
| --- | --- | --- |
| A new device needs a second proof for passphrase sign-in | Yes: TOTP, a passkey or the recovery code | Passphrase alone, which is weaker than today |
| Session length | 30 days idle, 180 days at most | Shorter costs nothing in gestures (unlocking signs in again), but ends sessions in apps left open |
| A fresh deployment's default | Built-in sign-in | Keep Access as the default and built-in as opt-in |
| The in-app Access setup | Removed in phase 5; Access is set up by hand | Keep it, at the cost of carrying both first-run paths |
| First administrator | The setup code read from D1 | A secret chosen at deploy time |
