> [!WARNING]
> LOSE **BOTH** YOUR PASSPHRASE AND YOUR RECOVERY CODE AND YOUR NOTES ARE UNRECOVERABLE. THAT'S WHAT REAL END-TO-END ENCRYPTION MEANS.

<div align="center">

<img src="public/favicon.svg" width="80" height="80" alt="NoteFlare logo" />

# NoteFlare

**Private notes on my own Cloudflare account, end-to-end encrypted.**

Served at `notes.mallownetwork.com` behind Cloudflare Access. One Worker, one D1 database, one R2 bucket.

<img src="public/screenshots/wide-notes.jpg" width="880" alt="The NoteFlare board: pinned and other notes as colored cards with checklists, code and quotes, labels across the top" />

</div>

## Features

- 🔐 **End-to-end encryption**: Argon2id + AES-256-GCM in the browser. The server only ever stores ciphertext.
- 📝 **Markdown notes**: headings, tables, quotes, syntax-highlighted code and `- [ ]` checklists you can tick on the card.
- 📌 **Organize**: pin, drag to reorder, 8 paper colors, labels, reminders, archive, and a trash that empties itself after 30 days. Bulk-select to label or trash; rename or delete a label everywhere; copy a note.
- 📥 **Import**: drop a folder of Markdown (an Obsidian vault works), a Google Keep export (with images), or an Evernote, Simplenote or Standard Notes export.
- 📤 **Export and backup**: Markdown export, an encrypted backup you can restore, and a daily encrypted backup to R2.
- 🖼️ **Encrypted images and files**: encrypted before upload and stored in R2, with an image gallery and a Files tab.
- 📱 **Installable and offline**: read, write and unlock without a connection; changes sync when you're back.
- 🔀 **Multi-device sync**: edits to the same note from two devices merge line by line. Only a true clash becomes a separate copy. Changes show up on other open devices right away.
- 🗝️ **Recovery code and passkeys**: unlock with Face ID, Touch ID, Windows Hello or a security key; change the passphrase without re-encrypting.
- 🔗 **Share a note by link**: a read-only snapshot encrypted with a key that lives only in the link, with optional expiry.
- 🔒 **Auto-lock** after 15 minutes idle, or with one click.
- 🌗 **Light and dark, grid or list**, keyboard shortcuts (`?`), reduced-motion support, six UI languages.
- 🔌 **API, SDK and CLI**: personal access tokens, a stable `/api/v1` with an OpenAPI spec, a TypeScript SDK that handles the encryption, and a CLI with an MCP server.

Planned features (categories, bookmarks, bigger uploads, file share links, shared notes) are in [docs/PLAN.md](docs/PLAN.md).

## How the encryption works

```
passphrase    ──Argon2id (64 MiB, t=3)──► KEK  ──AES-GCM wrap──► wrappedDek   ┐
recovery code ──HKDF-SHA256─────────────► RKEK ──AES-GCM wrap──► recoveryDek  ├─ stored in D1
passkey PRF   ──HKDF-SHA256─────────────► PKEK ──AES-GCM wrap──► passkey copy │  (one per passkey)
random 256-bit DEK ──AES-GCM, AAD = "note:<id>"──► note ciphertext            ┘
                   ──AES-GCM, AAD = "blob:<id>"──► attachment ciphertext (R2)
```

- The passphrase, the data key (DEK) and note content never leave the browser unencrypted. Titles, bodies, labels and colors are all inside the ciphertext.
- In a session the DEK is a non-extractable `CryptoKey` kept in memory only. Locking discards it.
- The Worker verifies the Cloudflare Access JWT itself instead of trusting headers, and the client refuses weak Argon2 parameters, so a malicious server can't downgrade the KDF.

Details: [SECURITY.md](SECURITY.md) and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Deploy

1. In Zero Trust, go to **Access → Applications** and create a self-hosted app for the hostname. Give it an Allow policy that lists only your email. For shared note links, add a second app (or a path rule) with a **Bypass** policy for `/s/*` and `/api/share/*`.
2. In `wrangler.jsonc`, set `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` and `ALLOWED_EMAILS`, and the custom domain under `routes` with `"workers_dev": false`. Because these are set by hand, the in-app setup screen never turns on.
3. Run `bun install`, then `bunx wrangler login`, then `bun run deploy` (build → deploy the Worker → apply D1 migrations). The first deploy writes the D1 `database_id` into `wrangler.jsonc`; commit it.

To update, use `scripts/deploy.sh` (below). Read the diff before every deploy: the app's JavaScript sees your passphrase, so whoever writes that code can read your notes.

## Deploy from a shell

`scripts/deploy.sh` does a whole deploy in one command, on the server or over SSH:

1. Fetches `main` and lists what's new since the last deploy from this clone. It points out changed files that see your passphrase or guard the server, and any new database migrations.
2. Asks before going on (`--yes` skips the question).
3. Installs dependencies, type-checks, runs the tests and builds. Any failure stops it before anything reaches Cloudflare.
4. Applies the D1 migrations, then deploys the Worker.
5. Remembers which commit it deployed, so next time it shows only what's new.

`scripts/deploy.sh --rollback` puts the previous Worker version back. Database migrations stay applied, which is safe because they only ever add.

### One-time setup on the server

1. **Clone with a read-only deploy key**, so the server can pull but never push:

   ```bash
   ssh-keygen -t ed25519 -f ~/.ssh/noteflare_deploy -N '' -C noteflare-deploy
   cat ~/.ssh/noteflare_deploy.pub
   ```

   Add that public key on GitHub under the repository's **Settings → Deploy keys** (leave "Allow write access" off). Then add this to `~/.ssh/config`:

   ```
   Host github-noteflare
     HostName github.com
     User git
     IdentityFile ~/.ssh/noteflare_deploy
     IdentitiesOnly yes
   ```

   and clone:

   ```bash
   git clone github-noteflare:ambient-home-systems/noteflare.git ~/noteflare
   ```

   An existing clone that can already `git pull` works too.

2. **Install [Bun](https://bun.sh)** if the server doesn't have it.

3. **Create a Cloudflare API token** so Wrangler doesn't need a browser login. In the dashboard, go to **My Profile → API Tokens → Create Token**, start from the **Edit Cloudflare Workers** template and add **Account → D1 → Edit**. Limit it to your account and the `mallownetwork.com` zone. If a deploy later fails with a permissions error on the custom domain, also add **Zone → DNS → Edit**.

4. **Save the token where only you can read it.** The account ID is the long hex string after `dash.cloudflare.com/` in the dashboard's address bar.

   ```bash
   mkdir -p ~/.config/noteflare
   install -m 600 /dev/null ~/.config/noteflare/deploy.env
   nano ~/.config/noteflare/deploy.env
   ```

   ```
   CLOUDFLARE_API_TOKEN=your-token
   CLOUDFLARE_ACCOUNT_ID=your-account-id
   ```

   The script refuses to run if this file is readable by other users.

### Deploying

On the server:

```bash
cd ~/noteflare && scripts/deploy.sh
```

From your own computer (`-t` lets the script ask before deploying; replace `server2` with your server's SSH name):

```bash
ssh -t server2 'cd ~/noteflare && scripts/deploy.sh'
```

To make that one word, add an alias to your shell profile:

```bash
alias nf-deploy="ssh -t server2 'cd ~/noteflare && scripts/deploy.sh'"
```

`--yes` deploys without asking, for scripts. Don't put it on a timer: deploying unread code is exactly the risk described above.

## Attachments and backups

Encrypted attachments and the daily encrypted backup need R2. `wrangler.jsonc` binds the bucket `noteflare-attachments` as `ATTACHMENTS`; the first deploy creates it. R2 must be enabled on the Cloudflare account first (free for the first 10 GB, but it asks for a payment method). Without the binding, uploads are off and existing images show "Image storage is off".

Backups are written by the daily cron to `backups/<email>/<date>.json` in the same bucket, newest 14 kept. Restore one from **Export and backup…** in the account menu.

## Changes in this copy

Add a line here for each feature or change, so it's clear what differs from the base version (0.10.0).

- The CI, release and auto-update GitHub workflows and Dependabot were removed.
- `wrangler.jsonc` serves the app only at `notes.mallownetwork.com`, with workers.dev and preview URLs off. Access values are set by hand from the Zero Trust application.
- Encrypted attachments and daily backups are on (R2 bucket `noteflare-attachments`).
- The release check is off (`UPDATE_CHECK_REPO` is `"off"`), so the Worker makes no outbound requests. The "Update now" button, the donation links and the links to the original project's website are gone. In-app links (source, problem reports, guides) live in `src/lib/links.ts` and point at this repository.
- `dev.vars.sample` empties the Access values, so local login works even though `wrangler.jsonc` sets them.
- A new logo (the card stack, see [branding/](branding/)) replaces the note-with-a-cloud, in every icon and screenshot.
- `scripts/deploy.sh` deploys in one command from a shell or over SSH, applying migrations before the new code goes live.

## Documentation

| Doc | For |
| --- | --- |
| [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) | Local setup, tests, rules for safe changes, releases |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | How the Worker, D1, encryption and offline sync fit together |
| [docs/API.md](docs/API.md) | Scripts and apps on `/api/v1`, the SDK and the CLI |
| [SECURITY.md](SECURITY.md) | Threat model, what the server can see, hardening checklist |
| [docs/PLAN.md](docs/PLAN.md) | Planned features |
| [branding/](branding/) | The logo and the concepts it was chosen from |
| [CHANGELOG.md](CHANGELOG.md) | What changed in each version |

## Tech stack

Cloudflare Workers (Static Assets, Cron Triggers, Durable Objects), D1, R2 and Access; [Hono](https://hono.dev/); [React 19](https://react.dev/), [Tailwind CSS 4](https://tailwindcss.com/), [shadcn/ui](https://ui.shadcn.com/) and [lucide](https://lucide.dev/); [TanStack Markdown](https://github.com/TanStack/markdown) and [TanStack Highlight](https://github.com/TanStack/highlight); WebCrypto and [hash-wasm](https://github.com/Daninet/hash-wasm) (Argon2id); [idb](https://github.com/jakearchibald/idb) and a service worker for offline use.

## License

[MIT](LICENSE). Keep the `LICENSE` file: the MIT terms require its copyright and permission notice to stay with the code.
