> [!WARNING]
> LOSE **BOTH** YOUR PASSPHRASE AND YOUR RECOVERY CODE AND YOUR NOTES ARE UNRECOVERABLE. THAT'S WHAT REAL END-TO-END ENCRYPTION MEANS.

<div align="center">

<img src="public/favicon.svg" width="80" height="80" alt="NoteFlare logo" />

# NoteFlare

**Private notes on my own Cloudflare account, end-to-end encrypted.**

Served at `notes.mallownetwork.com`, which signs people in itself: a passkey, or the passphrase. One Worker, one D1 database, one R2 bucket.

<img src="public/screenshots/wide-notes.jpg" width="880" alt="The NoteFlare board: pinned and other notes as colored cards with checklists, code and quotes, labels across the top" />

</div>

## About this repository

This is one person's deployment of NoteFlare, built from version 0.10.0 of [the open-source NoteFlare project](https://github.com/homielab/noteflare) by its original authors (MIT, see [LICENSE](LICENSE)) and changed a good deal since: see [Changes in this copy](#changes-in-this-copy). Its `wrangler.jsonc` is set up for this deployment (its domains, its administrator, its D1 database). To run your own, fork it and change those values as [Deploy](#deploy) says; everything else works as it is.

Found a security problem? Please don't open a public issue: see [Reporting a vulnerability](SECURITY.md#reporting-a-vulnerability).

## Features

- 🔐 **End-to-end encryption**: Argon2id + AES-256-GCM in the browser. The server only ever stores ciphertext.
- 📝 **Markdown notes**: headings, tables, quotes, syntax-highlighted code and `- [ ]` checklists you can tick on the card.
- 📌 **Organize**: folders with subfolders in your own order, pin, drag to reorder, 8 paper colors, labels, reminders, archive, and a trash that empties itself after 30 days. Bulk-select to label or trash; rename or delete a label everywhere; copy a note.
- 🔖 **Bookmarks**: save links with their title, description, icon and preview image filled in, as a list or cards; label them, filter by label or site, read them later or archive them, many at once, keep a readable copy of the page with its pictures, and export them for a browser. Save from a bookmarklet, Android's share menu or an iOS Shortcut. Encrypted like notes.
- 👥 **Shared notebooks**: share a notebook with other people on your deployment as editors or viewers, and edit its notes together in real time, with each other's cursors and selections. Images, files and reminders too, and you check each other's key fingerprints. Everything in it is encrypted for its members only.
- 🛡️ **Protected notes**: a notebook of their own that asks for your passphrase or a passkey again, stays out of the board and search, and locks itself when you leave it.
- 📥 **Import**: drop a folder of Markdown (an Obsidian vault works, and can keep its folders), a Google Keep export (with images), or an Evernote, Simplenote or Standard Notes export.
- 📤 **Export and backup**: Markdown export, an encrypted backup you can restore, and a daily encrypted backup to R2.
- 🖼️ **Encrypted images, video and files**: up to 250 MB each, encrypted in chunks before upload and stored in R2; pause an upload, or finish one after a reload. Animated GIF, APNG, WebP and AVIF and short MP4/WebM loops play in notes. An image gallery, a Files tab, a storage meter and an optional limit for each person.
- 📱 **Installable and offline**: read, write and unlock without a connection; changes sync when you're back.
- 🔀 **Multi-device sync**: a note open on two of your devices is edited live on both. Edits made apart merge line by line, and only a true clash becomes a separate copy. Changes show up on other open devices right away.
- 🗝️ **Sign in and unlock in one go**: one Face ID, Touch ID, Windows Hello or security-key touch with a passkey, or the passphrase once (with a code from an authenticator app on a new browser). A recovery code for when both are lost; change the passphrase without re-encrypting.
- 🔗 **Share by link**: a read-only snapshot of a note, or a file (or an image in a note) with an expiry, a download limit, a password and a message. Links are encrypted with a key that lives only in the link (or comes from the password) and are served on their own hostname. A Shared links screen shows views and downloads.
- 🔒 **Auto-lock** after 15 minutes idle (1 to 60, in Settings), or with one click.
- 🌗 **Light and dark, grid or list**, keyboard shortcuts (`?`), reduced-motion support, six UI languages.
- 🔌 **API, SDK and CLI**: personal access tokens, a stable `/api/v1` with an OpenAPI spec, a TypeScript SDK that handles the encryption, and a CLI with an MCP server.

What's planned next, and what's still left of each feature, is in [docs/PLAN.md](docs/PLAN.md).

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
- Signing in sends the server only keys derived from the passphrase or recovery code (it keeps their SHA-256), or a passkey's signature. A passkey's PRF output, which unlocks, never leaves the browser.
- The client refuses weak Argon2 parameters, so a malicious server can't downgrade the KDF.

Details: [SECURITY.md](SECURITY.md) and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Deploy

1. In `wrangler.jsonc`, set both custom domains under `routes` (the app's and the share host's) with `"workers_dev": false`, and `SHARE_HOST`. In a fork of this repository, also delete the `database_id` line under `d1_databases`: it names this deployment's database, and your first deploy creates your own and writes its id. Leave `ALLOWED_EMAILS` unset: the setup screen names you the administrator and keeps your address in D1, out of your repository. (Or set it to your email in `wrangler.jsonc`; then only that address can use the setup code.)
2. Run `bun install`, then `bunx wrangler login`, then `bun run deploy` (build → deploy the Worker → apply D1 migrations). The first deploy writes the D1 `database_id` into `wrangler.jsonc`; commit it.
3. Open the app. It shows **Set up NoteFlare**: enter your email and the setup code, which only someone with your Cloudflare account can read:

   ```bash
   bunx wrangler d1 execute noteflare --remote --command "SELECT value FROM settings WHERE key = 'setup_code'"
   ```

   (or open the `noteflare` database in the dashboard under **Storage & databases → D1**, choose **Console** and run the same `SELECT`). With no administrator named yet, the address you enter becomes the administrator, saved in D1 (`settings`, key `allowed_emails`); the code is replaced once used, so only one person can do this. Then choose your passphrase and store your recovery code.
4. In **Settings → Security**, add a passkey (one touch signs you in and unlocks) and set up the authenticator app (asked when your passphrase signs in on a new browser).
5. To let family in, follow [Add a family member](#add-a-family-member).

Locked out? **Administrator? Setup code** on the sign-in screen takes the same code. It signs you in; your notes still need your passphrase, a passkey or your recovery code.

**Cloudflare Access instead.** A deployment can keep Cloudflare Access as its sign-in: create a self-hosted Access application for the hostname (not the share host), set `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` in `wrangler.jsonc`, and Access mode follows (or set `AUTH_MODE` to `"access"`). A deployment that had Access and wants to move to built-in sign-in should follow "Switching a deployment over" in [docs/LOGIN-PLAN.md](docs/LOGIN-PLAN.md), which keeps everyone able to get in throughout.

### Add a family member

1. **Add them.** Open **Settings → People** as the administrator and add their email address. NoteFlare shows a link, once: copy it and send it to them by a message you trust. It works once, for 7 days, and only for that address. (To make someone another administrator instead, add them to `ALLOWED_EMAILS` in `wrangler.jsonc` and deploy; send them a link the same way.)
2. **They join.** They open the link, choose their own passphrase and store their recovery code. Then, in Settings → Security, a passkey and the authenticator app.
3. **Share.** Make a shared notebook (notebook switcher → **New shared notebook**), add them under **People**, and move notes into it. You can invite them before step 2: the invite waits until they've joined, then the app offers **Add now**.

If someone loses every way in but still knows their passphrase or recovery code, **New link** beside their name makes a sign-in link (24 hours, once): it signs them in, and their notes still need their passphrase, a passkey or their recovery code. Each person's own notes stay their own; nobody, you included, can read anyone else's.

To update, merge into `main`: GitHub Actions deploys it (below). Read what you merge: the app's JavaScript sees your passphrase, so whoever writes that code can read your notes.

## Deploy with GitHub Actions

`.github/workflows/deploy.yml` runs on GitHub's machines, so nothing needs to run on your own server.

- **Every pull request** is type-checked, tested and built, so problems show up on the pull request before you merge.
- **Every change to `main`** (a merged pull request) is checked again, then deployed: D1 migrations first, then the Worker. If any check fails, nothing is deployed.
- **By hand:** on the **Actions** tab, open **Deploy → Run workflow** on `main` and choose **deploy** to redeploy, or **rollback** to put the previous Worker version back. Rollback leaves database migrations applied, which is safe because they only ever add.

Deploys run one at a time, in order. Each one is labelled in Cloudflare with its commit.

### One-time setup

1. **Create a Cloudflare API token.** In the dashboard, go to **My Profile → API Tokens → Create Token**, start from the **Edit Cloudflare Workers** template and add **Account → D1 → Edit**. Limit it to your account and your domain's zone. The deploy creates the DNS records for both hostnames; if it fails with a permissions error on a custom domain, also add **Zone → DNS → Edit**.
2. **Add two repository secrets** under **Settings → Secrets and variables → Actions → New repository secret**:
   - `CLOUDFLARE_API_TOKEN`: the token.
   - `CLOUDFLARE_ACCOUNT_ID`: the long hex string after `dash.cloudflare.com/` in the dashboard's address bar.
3. If workflows don't start, check that Actions is allowed under **Settings → Actions → General**.

Without the secrets, the checks still run, and the deploy job stops with a message saying which secret is missing.

Anyone who can push to `main` or start a workflow in this repository can deploy, so keep write access to yourself. A private repository on GitHub's free plan gets 2,000 Actions minutes a month; a check plus a deploy takes a few minutes.

## Attachments and backups

Encrypted attachments and the daily encrypted backup need R2. `wrangler.jsonc` binds the bucket `noteflare-attachments` as `ATTACHMENTS`; the first deploy creates it. R2 must be enabled on the Cloudflare account first (free for the first 10 GB, but it asks for a payment method). Without the binding, uploads are off and existing images show "Image storage is off".

Backups are written by the daily cron to `backups/<email>/<date>.json` in the same bucket, newest 14 kept. Restore one from **Settings → Your data → Export and backup**.

## Reminder notifications (optional)

Without setup, a reminder alerts only while NoteFlare is open in a tab or window. To be notified even when it's closed (Web Push, also on an installed phone app):

```bash
node scripts/vapid.mjs mailto:you@example.com   # prints a key pair; writes nothing to disk
bunx wrangler secret put VAPID_PUBLIC_KEY
bunx wrangler secret put VAPID_PRIVATE_KEY
bunx wrangler secret put VAPID_SUBJECT          # the mailto: or https: address you gave
bun run deploy
```

Then choose **Turn on notifications** in a reminder's menu on each device. Pushes carry no content: the notification says "NoteFlare reminder", and the app shows which note once you open it. A cron trigger runs every minute to send them; without the secrets it does nothing.

## iPhone Shortcut (optional)

Family members on iPhone save links with a Shortcut. Build it once and share it, so they don't each build it:

1. On your iPhone, open NoteFlare → Bookmarks → ⋯ → **Save links from anywhere** and follow **Build it yourself**.
2. In Shortcuts, long-press the shortcut → **Share** → **Copy iCloud Link** (Apple may ask to allow sharing). The link looks like `https://www.icloud.com/shortcuts/…`; the app's address is inside the shortcut, so anyone who adds it saves to this NoteFlare.
3. Set `IOS_SHORTCUT_URL` to that link under `vars` in `wrangler.jsonc` (or as a variable in the Cloudflare dashboard) and deploy.

The iPhone section then shows one **Get the Shortcut** button, with the steps folded under "Build it yourself".

## Changes in this copy

Add a line here for each feature or change, so it's clear what differs from the base version (0.10.0).

- The original CI, release and auto-update GitHub workflows and Dependabot were removed. The only workflow is this copy's own deploy workflow.
- `wrangler.jsonc` serves the app only at `notes.mallownetwork.com`, with workers.dev and preview URLs off. It signs people in itself (`AUTH_MODE` `"builtin"`); Cloudflare Access was removed by the plan's switch-over steps.
- Encrypted attachments and daily backups are on (R2 bucket `noteflare-attachments`).
- The release check is off (`UPDATE_CHECK_REPO` is `"off"`), so the Worker makes no outbound requests. The "Update now" button, the donation links and the links to the original project's website are gone. In-app links (source, problem reports, guides) live in `src/lib/links.ts` and point at this repository.
- `dev.vars.sample` sets `DEV_USER_EMAIL` for local development (Access dev mode on `localhost`).
- A new logo (the card stack, see [branding/](branding/)) replaces the note-with-a-cloud, in every icon and screenshot.
- `.github/workflows/deploy.yml` checks pull requests and deploys `main` with GitHub Actions, applying migrations before the new code goes live.
- Addresses and history (`src/lib/router.ts`, no router library): every place, notebook, folder, label, open note and Settings tab has a URL; Back closes the note, drawer and Settings first.
- Settings is a page of its own (`/settings/<tab>`: General, Security, People, Your data, Advanced), and the account menu has five entries.
- The sidebar has a notebook switcher, folders without an "All" row, and a Labels section; the page title is a breadcrumb.
- Search ignores accents, looks in folder names, and lists matches from Bookmarks and the Archive after the place's own.
- The note editor's toolbar is Checklist, Attach, Labels, Color and a named More menu; actions are defined once (`src/lib/noteActions.ts`) for the editor, cards and the touch menu.
- Shared note links use a small Markdown renderer of their own (`src/share/renderMarkdown.ts`), with no library and no pictures.
- Settings → General → Animations (Follow system, On, Off) is the kill switch for page transitions; no transition runs on unlock.
- Cards build their menus only when reached, and the first screen of notes is decrypted and shown first, so the board appears in a fraction of a second.
- `ALLOWED_EMAILS` names the administrators. They let other people in from **Settings → People** (D1 table `allowed_people`, migration `0015`), with a link each, without a redeploy.
- Built-in sign-in ([docs/LOGIN-PLAN.md](docs/LOGIN-PLAN.md)): passkeys that sign in, passphrase sign-in with an authenticator app on new browsers, invites and sign-in links, the setup code, and Settings → Security → Browsers. Cloudflare Access remains available as a mode.

## Documentation

| Doc | For |
| --- | --- |
| [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) | Local setup, tests, rules for safe changes, releases |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | How the Worker, D1, encryption and offline sync fit together |
| [docs/API.md](docs/API.md) | Scripts and apps on `/api/v1`, the SDK and the CLI |
| [SECURITY.md](SECURITY.md) | Threat model, what the server can see, hardening checklist, reporting a vulnerability |
| [docs/PLAN.md](docs/PLAN.md) | Planned features |
| [branding/](branding/) | The logo and the concepts it was chosen from |
| [CHANGELOG.md](CHANGELOG.md) | What changed in each version |

## Tech stack

Cloudflare Workers (Static Assets, Cron Triggers, Durable Objects, rate limiting), D1 and R2; [SimpleWebAuthn](https://simplewebauthn.dev/) for passkeys; [Hono](https://hono.dev/); [React 19](https://react.dev/), [Tailwind CSS 4](https://tailwindcss.com/), [shadcn/ui](https://ui.shadcn.com/) and [lucide](https://lucide.dev/); [TanStack Markdown](https://github.com/TanStack/markdown) and [TanStack Highlight](https://github.com/TanStack/highlight); WebCrypto and [hash-wasm](https://github.com/Daninet/hash-wasm) (Argon2id); [idb](https://github.com/jakearchibald/idb) and a service worker for offline use.

## License

[MIT](LICENSE). Keep the `LICENSE` file: the MIT terms require its copyright and permission notice to stay with the code.
