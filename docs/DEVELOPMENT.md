# Development

## Set up

You need [Bun](https://bun.sh) and Node.js 20 or newer. A Cloudflare account is only needed to deploy.

```bash
git clone https://github.com/ambient-home-systems/noteflare
cd noteflare
bun install
cp dev.vars.sample .dev.vars       # sets DEV_USER_EMAIL and AUTH_MODE=access for the quick local login
bun run db:migrate:local
bun run dev:api                    # terminal 1: Worker + local D1 on :8787
bun run dev                        # terminal 2: Vite on :5173
```

Open http://localhost:5173. Locally you're signed in as `DEV_USER_EMAIL`: Access dev mode, which needs `AUTH_MODE=access` (or `AUTH_MODE` unset), no Access values, and a request to `localhost`, so use `localhost` rather than a LAN IP when testing from another device. `dev.vars.sample` sets all that, because `wrangler.jsonc` may say `AUTH_MODE` `"builtin"`, which ignores `DEV_USER_EMAIL`.

To work on built-in sign-in itself, set `AUTH_MODE=builtin` in `.dev.vars` and keep `ALLOWED_EMAILS` naming you. The app then opens on **Set up NoteFlare**; read the setup code from the local database with `bunx wrangler d1 execute DB --local --command "SELECT value FROM settings WHERE key = 'setup_code'"`. Passkeys work on `localhost` (Chromium's DevTools has a virtual authenticator under **WebAuthn**). Built-in mode's cookies need `localhost` too: over plain http browsers refuse the `__Host-` cookies a real host gets.

To try offline mode, run `bun run build && bun run dev:api` and open http://localhost:8787. The service worker exists only in production builds.

The demo runs with no server: the API is answered from the browser's IndexedDB (see `src/lib/demo/`). Start it with `bun run dev:demo` and open http://localhost:5173/demo/. It's the quickest way to work on UI. Demo code sits behind `import.meta.env.VITE_DEMO === '1'` checks, so the normal build leaves it out.

[ARCHITECTURE.md](ARCHITECTURE.md) explains how the pieces fit together.

### Running the built app with Wrangler (gotchas)

```bash
printf 'DEV_USER_EMAIL=tester@example.com\nAUTH_MODE=access\nACCESS_TEAM_DOMAIN=todo\nACCESS_AUD=todo\nALLOWED_EMAILS=todo\n' > .dev.vars
bun run build
bunx wrangler d1 migrations apply DB --local
bunx wrangler dev --port 8787 --local-upstream localhost:8787
```

- Wrangler ignores empty values in `.dev.vars`, so use `todo`: the Worker treats it as unset (`worker/setup.ts` `isUnset`).
- `--local-upstream localhost:8787` is needed because `wrangler.jsonc` has custom-domain routes; without it Wrangler rewrites the host to the production one and the local login is refused.
- Restart `wrangler dev` after each `bun run build`: the new asset names aren't picked up otherwise.
- A second person, for shared notebooks: another instance with `--port 8788 --inspector-port 9230 --local-upstream localhost:8788 --var DEV_USER_EMAIL:family@example.com` and the same `--persist-to` directory.
- Reminder pushes: `node scripts/vapid.mjs mailto:you@example.com` prints keys; put them in `.dev.vars` as `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT`, then run the minute cron with `curl "http://localhost:8787/cdn-cgi/local/scheduled?cron=*+*+*+*+*"`.
- The bookmark preview fetch may fail with 422 in a sandbox without outbound network; that's the environment, not the app.

### Unlock smoke test

`node scripts/unlock-smoke.mjs [--url http://localhost:8787] [--runs 20] [--seed]` unlocks NoteFlare in fresh Chromium contexts at 1280×800 and 390×844 (touch), with motion on, and counts renderer crashes (Chromium's tab used to crash about half a second after Unlock). It presents an 8-core, 8 GB device so the unlock animation runs even on a small CI machine, sets the passphrase on first use, and exits 1 on any crash. Run it after changing the unlock animation, `cardProps`, `motion.ts` or the board's first render.

`node scripts/signin-smoke.mjs --persist-to <dir>` brings up a fresh deployment with built-in sign-in, in Chromium with its virtual authenticator: the first administrator with the setup code, a passkey, a second person joining with a link, then signing in with one passkey touch and with the passphrase alone. It needs a Worker in built-in mode on an empty local database (the script's header has the commands) and reads the setup code from that database. `--local-upstream localhost:8787` matters here too: without it the Worker sees the production host and wants `__Host-` cookies, which browsers refuse over plain http. Run it after changing sign-in.

## Before you deploy

```bash
bun run typecheck
bun run test
bun run build
bun run build:client
```

The Deploy workflow runs the same checks on every pull request and before every deploy. `bun run test:critical` runs only the tests whose failure would lose notes or lock you out:

| Critical test file | A failure means |
| --- | --- |
| `crypto`, `passkeys` | Notes can't be decrypted, or are readable by the server |
| `recoveryCode` | A new recovery code locks you out, or the old one keeps working |
| `sync`, `merge` | Edits are lost or overwritten between devices or offline |
| `auth`, `setup`, `tokens` | Someone else gets in, or the owner is locked out; API clients break |
| `shares` | A shared link leaks more than its note, or outlives its expiry |
| `backups`, `export` | A backup or export can't be restored |
| `attachments` | Images and files are lost, or served to someone else |
| `sdkUnknownFields` | An SDK edit deletes note fields added by a newer version |
| `revisions` | A save or a delete fails, or earlier versions of notes leak to another person, outlive their note, or are lost |
| `sessions`, `authThrottle` | Built-in sign-in lets someone in without a valid session, keeps a session past its end, or turns on in Access mode; a stranger's failed attempts lock the owner out |
| `login`, `totp`, `signInKeys` | A passphrase, code or recovery code signs in when it shouldn't (or not when it should); an answer tells a known address from an unknown one or serves a wrapped key before sign-in; a session can overwrite the vault without the current key; a vault made before sign-in keys stops unlocking |
| `passkeySignIn` | A passkey signs in without a verified registration, with a wrong or reused challenge, the wrong origin or RP ID, no user verification, or as someone else; an older passkey signs in |
| `accounts` | A link works twice, after it expires, for another address or after its person is removed; the setup code works for someone not named in `ALLOWED_EMAILS` or keeps working after use |

A new test file joins `test:critical` in `package.json` only when it guards one of these.

## Rules that keep data safe

- **Change the database only through a new migration** in `migrations/`, numbered after the last one. Never edit a migration that has been applied.
- **Keep `/api/v1` compatible.** The CLI, the SDK and any scripts use it. Add fields rather than renaming or removing them, and update `worker/openapi.ts` and `docs/API.md` with the change.
- **Keep unknown note fields.** A note's ciphertext is JSON. Fields this version doesn't know are kept on edit (`extra` on `NotePayload`), so an older device never deletes what a newer one added. New per-note fields (categories, for example) rely on this.
- **Add every UI string to `src/i18n/en.ts`** and to the other language files. Put the English text there if you don't translate it: the `i18n` test fails when a key is missing.
- **Update `CHANGELOG.md`** under "Unreleased" for anything you'd notice in the app. The app shows it under **About → What's new**.

Changes to `packages/client/src/crypto.ts`, `worker/auth.ts`, `worker/tokens.ts`, `worker/shares.ts` or the note wire format need extra care:

- Never send plaintext note content, the passphrase or the data key to the server, logs or analytics.
- Don't lower the KDF floor or change AAD strings without a migration path for existing vaults.
- Prefer WebCrypto over new dependencies.
- Re-read [SECURITY.md](../SECURITY.md) and update its tables when what the server can see changes.

## Style

- TypeScript, strict. Match the surrounding code: two-space indent, single quotes, no semicolons.
- UI components follow shadcn/ui conventions and the Tailwind tokens in `src/index.css`. Use the existing color tokens rather than hard-coded colors.
- Motion goes through `src/lib/motion.ts`, which respects `prefers-reduced-motion`.
- The board must stay fast with hundreds of notes. A card's props come from `cardProps` (`src/lib/cardProps.ts`) and stay identical while its note doesn't change. `transition()` names only the cards on or near the screen, and off-screen cards skip rendering (`src/lib/offscreen.ts`).
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/) (`fix: …`, `feat: …`, `docs: …`).

## Releases

Write what changed under **Unreleased** in `CHANGELOG.md` as you go (Added, Changed, Fixed, Breaking). Then:

```bash
bun run release -- patch          # or minor, major, or an exact version; add --dry-run to preview
git commit -am "chore: release vX.Y.Z" && git tag vX.Y.Z && git push && git push origin vX.Y.Z
```

`bun run release` moves the Unreleased notes under a dated heading and bumps the version in every package. Pushing to `main` deploys it: the Deploy workflow (`.github/workflows/deploy.yml`) checks, applies migrations and deploys the Worker. After a deploy, the app compares the version with the one each browser last ran and offers the new notes.
