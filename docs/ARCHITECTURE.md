# Architecture

NoteFlare is one Cloudflare Worker that serves a React app and a small JSON API, with a D1 database behind it. All the interesting work happens in the browser: encryption, decryption, offline storage, sync and merging. The server stores and returns opaque blobs.

```mermaid
flowchart LR
  subgraph Browser
    UI[React UI] --> Sync[NoteSync engine]
    Sync --> IDB[(IndexedDB<br/>ciphertext + outbox)]
    Sync --> Crypto[crypto.ts<br/>Argon2id · AES-GCM]
    SW[Service worker] -.caches app shell.-> UI
  end
  subgraph Cloudflare
    Worker[Worker · Hono]
    Worker --> D1[(D1 SQLite)]
    Worker -- "id + version" --> Live[LiveSync<br/>Durable Object]
    Cron[Cron trigger] --> Worker
  end
  Sync -- "/api (session cookie)" --> Worker
  Sync <-. "WebSocket /api/live" .-> Live
  CLI[CLI / SDK / other apps] -- "/api/v1 (Bearer token)" --> Worker
```

## Repository map

| Path | What it is |
| --- | --- |
| `worker/index.ts` | The Worker: API routes, auth middleware, static assets, daily trash purge |
| `worker/auth.ts` | `isAllowed`: whether someone may use NoteFlare. In Access mode, verifies the Cloudflare Access JWT (signature, issuer, audience) |
| `worker/sessions.ts` | Built-in sign-in's sessions: hashed tokens in an `HttpOnly` cookie, 30 days idle, 180 at most |
| `worker/signIn.ts` | Sign-in keys and their verifiers, the fake salt for unknown addresses, trusted browsers |
| `worker/totp.ts` | Authenticator-app codes (RFC 6238) |
| `worker/webauthn.ts` | What passkey sign-in expects (RP ID, origins, single-use challenges); `@simplewebauthn/server` checks the answers |
| `worker/invites.ts` | Invites, sign-in links and the setup code |
| `worker/authThrottle.ts` | Failed sign-in attempts counted per account or trusted browser |
| `worker/people.ts` | Settings → People: the administrators (`ALLOWED_EMAILS`) and the people they let in (`/api/people`, administrators only) |
| `worker/setup.ts` | Which way people sign in (`AUTH_MODE` and its default), the Access values, settings kept in D1 |
| `worker/tokens.ts` | Personal access tokens: generate, hash, verify |
| `worker/openapi.ts` | OpenAPI 3.1 description served at `/api/v1/openapi.json` |
| `worker/live.ts`, `worker/liveObject.ts` | Live sync: `notifyLive` builds the message, `LiveSync` is the Durable Object that holds a user's WebSockets |
| `worker/updates.ts` | Checks GitHub for a newer release (cached, can be turned off) |
| `worker/unfurl.ts` | Reads a web page's title, description, site name and icon for a bookmark being saved (`POST /api/unfurl`, session only). The guard rails are listed at the top of the file |
| `shared/release.ts` | Version comparison and changelog parsing, shared by the Worker, the app and the release scripts |
| `scripts/` | `release.mjs` cuts a version; `release-notes.mjs` prints one version's notes |
| `migrations/` | D1 schema, applied in order by Wrangler |
| `packages/client/` | `@noteflare/client`: wire types, crypto, three-way merge and the SDK. The web app imports the same code |
| `packages/cli/` | `noteflare` command-line tool built on the SDK |
| `shared/types.ts` | Re-exports the wire types for the app and the Worker |
| `src/lib/vault.tsx` | Vault state: set up, unlock, lock, recovery, change passphrase |
| `src/lib/sync/` | Offline-first sync: `engine.ts` (NoteSync), `localStore.ts` (IndexedDB), `merge.ts`, `live.ts` (WebSocket to `/api/live`) |
| `src/lib/notes.ts` | React hook that connects the UI to NoteSync |
| `src/lib/kinds.ts`, `categories.ts`, `bookmarks.ts` | Item kinds; category rules; bookmark links (normalizing, duplicates), search and filters |
| `src/lib/bookmarkSave.ts` | Asks the Worker about a page and stores the site's icon as an encrypted 64 px PNG, its preview image (800 px) and a saved copy of the page |
| `worker/spaceLive.ts`, `worker/roomObject.ts` | Live editing on the server: a note's encrypted live document (shared or your own), and the room (per notebook, or per person) that runs sessions and relays edits and cursors |
| `src/lib/live/` | Live editing in the app: the note's Yjs document (`liveDoc.ts`), the room connection (`room.ts`), encryption (`liveCrypto.ts`), text helpers and the editor hook (`useLiveNote.ts`) |
| `src/lib/pageCopy.ts` | Rebuilds a fetched page into a plain, script-free document for a bookmark's saved copy |
| `src/lib/unfinishedUploads.ts`, `src/lib/swDownload.ts` | Uploads to finish after a reload; large saves streamed through the service worker |
| `src/lib/importMarkdown.ts`, `importKeep.ts`, `importEvernote.ts`, `importSimplenote.ts`, `importStandardNotes.ts` | Turn dropped folders and files (Markdown, Google Keep, Evernote, Simplenote, Standard Notes exports) into notes |
| `src/lib/exportNotes.ts`, `zip.ts` | Markdown export, encrypted backup and restore |
| `src/lib/attachments.tsx` | Encrypted attachments (images, animated images, videos and files): links, upload, decrypt, render, download. Links may end with `#w=<width>&h=<height>&t=<id>` and `anim=1` or `video=1`: the size reserves the box, `t` names the thumbnail or still frame, and the marks say it moves. A failed load says why (offline, deleted, storage off, can't decrypt, network) |
| `src/lib/files.ts`, `packages/client/src/fileCrypto.ts` | Attachment format v2: chunked encryption under a key per file, upload in parts with retries, decryption as it downloads |
| `packages/client/src/keys.ts`, `worker/spaces.ts`, `src/lib/identity.ts` | Shared notebooks: identity keys, space keys wrapped per member, the key chain; the Worker's spaces, members and shared notes; setting up your key at unlock |
| `src/lib/spaces.tsx`, `src/components/SpaceNav.tsx`, `SpaceDialogs.tsx` | Shared notebooks in the app: the manager while unlocked, the board's store for the one that's open (refusing a viewer's changes), the Notebooks list, and the new-notebook and People dialogs |
| `src/lib/protected.tsx`, `src/components/ProtectedDialogs.tsx` | Protected notes: their cipher (`protected:<id>`), sync API and engine, opened after `vault.verify` and locked on leaving, idle or a minute in the background; moving notes in and out; backups |
| `src/components/Sidebar.tsx` | The sidebar's places (Notes, Bookmarks, Reminders, Images and files; Archive and Trash), and the drawer that holds the same list on phones |
| `worker/fileShares.ts`, `worker/fileSharePage.ts` | Public file links: the owner routes, counted downloads with tickets, and the self-contained page that decrypts the file |
| `worker/shares.ts`, `src/share/` | Note links: the Worker's routes and the public page (`/s/<id>`), and the Markdown renderer for that page (`renderMarkdown.ts`, built on its own into `dist/share/markdown.js` and served as `/s/markdown.js`). A small parser of its own (no Markdown library) for the subset notes use: headings 1–3 (and a folded Contents list of them), lists, ☐/☑ checklists, emphasis, code, quotes, rules, pipe tables and http(s)/mailto links. It builds the page with a fixed set of elements and textContent, never parses the note as HTML, and shows each picture as "Image not shared" |
| `src/lib/fileShare.ts`, `src/components/FileShareDialog.tsx`, `SharedLinksDialog.tsx` | Making file links in the browser (the link key wraps the file key), and the screens to share and manage links |
| `worker/files.ts` | The files API: uploads in parts (R2 multipart past one part), downloads with Range, the storage meter, clearing abandoned uploads |
| `worker/revisions.ts`, `src/lib/revisions.ts`, `src/lib/textDiff.ts`, `src/components/VersionHistoryDialog.tsx` | Version history: keeping a note's earlier ciphertext on save, the revision routes and the daily thinning; the app's source per notebook, the line diff and the dialog |
| `src/lib/noteLinks.ts`, `src/components/NoteLinkPicker.tsx` | Links between notes: finding, writing and rewriting them, backlinks and the picker's ranking; the `[[` picker in the editor. The import's second pass is `linkImported` in `src/lib/importMarkdown.ts` |
| `src/lib/outline.ts`, `src/components/NoteOutline.tsx` | Contents: a note's top-level headings parsed as the renderer draws them, the rows with nesting and folding, the list, and the section in view. The shared page's list is built in `src/share/renderMarkdown.ts` |
| `src/lib/find.ts`, `src/components/FindBar.tsx` (and `foldMap` in `src/lib/search.ts`) | Find and replace in a note: the search fold with a map back to the source, matches as written then word by word, the drawn text joined into one; the bar, the marks drawn under the textarea's text, and the hook that keeps the current match and brings it into view (the Custom Highlight API while reading). Replacing goes through `replaceMatch` and `replaceAllMatches` in `src/lib/editing.ts` |
| `src/lib/switcher.ts`, `src/components/QuickSwitcher.tsx` | The quick switcher (Ctrl/⌘+K): what it lists and in what order (titles, then text, the open notebook first; folders, labels, notebooks, places, commands by role), the notes opened last (`noteflare:recent`, ids only; Protected's in memory), and the box, loaded when first opened. `Notebook.tsx` hands it the decrypted notebooks (Protected alone inside Protected, never outside) and carries out a pick |
| `src/lib/share.ts`, `src/lib/sharePictures.ts`, `src/lib/qr.ts`, `src/components/LinkTools.tsx`, `worker/shares.ts` | Note links: the snapshot (title, text, `sharedAt`, picture keys) sealed under a random link key or one made from a password, the owner's copies of the key and password, Update link; which pictures a link shows; QR codes; the public page (`worker/shares.ts`: its password form, the expired message, decrypting pictures) and its renderer (`src/share/renderMarkdown.ts`). `share_files` lists what `GET /api/share/:id/files/:fileId` may serve |
| `src/lib/exportNote.ts`, `src/lib/printNote.ts` | One note out of NoteFlare: the HTML (the Markdown renderer's output with hooks that decide what it may point at: pictures as `data:`, files named, formulas and diagrams drawn), the self-contained web page and its styles, loading the pictures, formulas, diagrams and highlighter a note needs, Markdown as a .md or .zip (the .zip writer is shared with the full export), and printing through `#nf-print` and the print styles in `index.css`. The editor's More menu and Ctrl/⌘+P use it; the selection bar's Download writes a .zip |
| `src/lib/mergeNotes.ts`, `src/components/MergeNotesDialog.tsx` | Merge notes: the merged note built from the picked notes (text under headings, labels, folder, color, pin, the earliest reminder still to come, the size limit), and Undo (the originals restored; the merged note trashed, then deleted once the server has that). The dialog, loaded when first opened; `Notebook.tsx` saves the note and trashes the originals |
| `src/lib/templates.ts`, `src/components/TemplatesDialog.tsx` | Templates: items of kind `template` (`src/lib/kinds.ts`), hidden wherever notes are listed. Placeholders, a note made from a template and a template made from a note, the list by name, the built-in starters (their text in i18n); the dialog, loaded when first opened. The editor offers them as chips on an empty new note (`NoteEditor.tsx`); `Notebook.tsx` saves, uses, edits and trashes them. Export writes them to `Templates/`, import reads `kind: template` back |
| `src/lib/math.ts`, `src/lib/mathRender.ts`, `src/components/MathFormula.tsx`, `src/lib/mermaid.ts`, `src/lib/mermaidRender.ts`, `src/components/MermaidBlock.tsx` | Formulas and diagrams: the renderer extension that reads `$…$`, `$$…$$` and `math` / `mermaid` fences into components (no new block syntax, so Contents is unchanged); KaTeX and Mermaid each in files of their own, fetched on first use and kept out of the service worker's install list (`onFirstUse` in `vite.config.ts`); one diagram drawn at a time, with a time limit and a cache, shown as an SVG in `<img>`. Cards show a tile and never load Mermaid |
| `src/lib/sortNotes.ts`, `src/lib/noteFilters.ts`, `src/components/SortFilterMenus.tsx` | Sort and filter: one comparator for the board, the list view, Bookmarks, search results and the quick switcher (pinned first, then the sort, then position and id), the times it uses (`editedAt` inside the encrypted note, set by the sync engine's `upsert` and the SDK when the title, text or labels change), the choice per place (`noteflare:sort`); the filters, their tests and their address (`?color=…&has=…&nolabel=1`); the two menus and the chips |
| `src/lib/blobCache.ts` | Attachment ciphertext kept on the device (IndexedDB): thumbnails always, full images up to 200 MB, least recently used out first. Files over 20 MB are never kept |
| `src/components/ImagePlaceholder.tsx` | The box shown for an image that is loading, uploading or failed |
| `src/lib/highlight.ts` | Languages bundled for code highlighting |
| `src/lib/reorder.ts` | Positions for drag-and-drop ordering |
| `src/sw/sw.js` | Service worker; the Vite plugin in `vite.config.ts` fills in its precache list |
| `src/components/` | UI, built on shadcn/ui and Tailwind |
| `src/i18n/` | English (source of truth), Vietnamese, Spanish, French, German and Portuguese (Brazil) messages |
| `tests/` | Vitest suites for crypto, auth and sign-in, sync, merge, import and tokens |

## Data model

D1 holds the data in these tables (plus `settings`: the setup code, the secret behind fake salts, and Access values an older in-app setup saved).

- **`vaults`**, one row per user: Argon2id salt and parameters, the data key wrapped by the passphrase key, and the data key wrapped by the recovery key.
- **`notes`**, keyed by user and note id: `ciphertext` and `iv`, plus the plaintext fields the server needs to sort and filter (`pinned`, `archived`, `trashed_at`, `position`), a `version` counter and timestamps.
- **`passkeys`**: per user, the credential id, a name, the PRF salt and one more wrapped copy of the data key; for a passkey that signs in, also its public key, counter, transports and backup flag.
- **Sign-in** (migration `0020`): the verifiers on `vaults` (SHA-256 of the sign-in keys) and its WebAuthn user handle; `sessions`, `trusted_devices`, `auth_challenges`, `auth_throttle`, `totp` and `invites`.
- **`shares`**: read-only links to one note. Per link: a random id, the note id, the snapshot's `ciphertext` and `iv`, an expiry and a timestamp. The snapshot is `{ title, body }` encrypted with AES-GCM under a fresh random 128-bit key per link (additional data `share:<id>`); the key exists only in the link's `#fragment`. A link is `/s/<11-character id>#<22-character key>`; links made before v0.9 (22-character id, 256-bit key in 43 characters) keep working.
- **`api_tokens`**: token name, scope, prefix, SHA-256 hash, expiry and last use. The token itself is never stored.
- **`file_shares`**: public links to one file: the file key wrapped under the link key, the owner's copy of the link key (under the data key), an optional encrypted message, the password's PBKDF2 salt and rounds, expiry, download limit, and counts. **`file_share_tickets`** holds downloads in progress (6 hours each). **`share_events`** logs each view and download of a note or file link with its country and browser family; no IP address.
- **Shared notebooks** (`0008_spaces.sql`):
  - `user_keys` holds each person's public identity key and their private key wrapped by their data key.
  - `spaces` holds the encrypted name and the current key version; `space_members` holds roles and the current space key wrapped for each member; `space_keys` is the key chain.
  - `space_items` holds shared notes, encrypted under the space key, with `updated_by` and `key_version`. `space_item_flags` holds each person's own pin, archive and order.
  - Every route checks membership. Every write checks the role and the current key version in the statement that writes.
  - `space_invites` (`0017_space_invites.sql`) holds the owner's pending invites: email, role, who invited and when; never a key. The owner lists them (`GET /api/spaces/:id/invites`, or `GET /api/space-invites` for all their notebooks) with `ready` once the person has an identity key; adding them as a member, or deleting the notebook, removes the row. Inviting someone the deployment won't let sign in answers `403 not_allowed`.
- **`protected_notes`** (`0009_protected.sql`): protected notes, the same columns as `notes`. Their content is encrypted with the data key under the additional data `protected:<id>`. Served only to the web app (`/api/protected`), never to API tokens.
- **`allowed_people`** (`0015_allowed_people.sql`): the emails (or `@domain`s) an administrator let in from Settings → People, who added each and when.
- **`note_revisions`** and **`space_item_revisions`** (`0018_revisions.sql`): earlier versions of notes, each a copy of a note's row as a save replaced it (see [Version history](#version-history)). `storage_usage.revision_bytes` is what each person's versions take.
- **`files`**: one row per attachment in format v2: its encrypted size, the file key wrapped by the data key, the encrypted header, and whether its upload finished (with the R2 multipart upload id while it runs). The bytes are in R2.

Inside a note's ciphertext is JSON: `{ title, body, color, labels, reminder?, category? }`, plus `importedCreatedAt` / `importedUpdatedAt` for imported notes (their original dates; the row's `updated_at` stays the server's clock, because it is the sync cursor). Any other top-level key is kept as it is when a note is edited, copied, merged or backed up (`extra` on `NotePayload`, never shown), so a field added by a newer version survives edits from this one. See [SECURITY.md](../SECURITY.md) for exactly what is and isn't visible to the server.

Not every row is a note. An encrypted `kind` says what an item is: absent for a note, `category` for a category, which the app calls a folder (it's `category` in the data, the API and the code; only the words on screen changed) (`title` is its name; `color`, `icon`, `parentId` and `order` optional: a level is sorted by name until it's put in order by hand, which numbers all of it), `bookmark` for a bookmark. A note or bookmark names its category by id in `category`. The server can't tell the kinds apart. The SDK lists notes only; the app shows bookmarks in their own view. Both keep items of kinds they don't know, so a newer version can add kinds.

A bookmark uses the note fields for what it shares with a note (`title`, `body` for your notes about it, `labels`, `category`, archived and trashed) and adds a `bookmark` object: `url`, and optional `description`, `unread`, `siteName`, `favicon` (the id of the site's icon, an encrypted blob), `image` (its preview image, likewise), and `copy` with `copiedAt` (a saved copy of the page, an encrypted HTML blob). Any other key in that object is kept as it is, like top-level ones. Two devices editing one bookmark merge key by key: one marks it read, the other retitles it, and both changes stay. `src/lib/bookmarks.ts` decides when two links are the same page (scheme, `www.`, a trailing slash, the fragment and `utm_*`-style parameters don't count) for the duplicate warning and for restoring backups.

**Bookmark details.** The browser can't read other sites, so `POST /api/unfurl { url }` has the Worker fetch the page and return its title, description, site name and icon (as base64). The app draws the icon into a 64 px PNG, encrypts it and stores it as a blob, so the bookmark list never loads anything from other sites. Bookmarks of the same site share one icon; it is deleted with the last bookmark that uses it. With `image: true` it also fetches the page's `og:image`, which the app shrinks to 800 px and stores the same way, for the card view. With `page: true` it sends the page's HTML back: `src/lib/pageCopy.ts` rebuilds it, with the browser's parser, into a new document from a short list of plain tags (no scripts, styles, forms, frames or pictures), and the app encrypts that as the saved copy, shown later in a sandboxed frame. Its pictures come from `POST /api/unfurl/images` (up to 12, fetched by the Worker under the same guard rails), are drawn again in the browser and go inside the copy as `data:` URLs, so reading it loads nothing from the site. A bookmark can move to another notebook like a note; its icon, preview and copy are copied under that notebook's key (`copyBookmarkFiles`). The bookmarks list can export a Netscape bookmarks file (`src/lib/bookmarkExport.ts`). The Worker stores nothing from the request. See [SECURITY.md](../SECURITY.md) for what it can see. `src/lib/categories.ts` has the rules: one level of subcategories, a category as a scope over Notes, labels, reminders and Archive, what deleting one changes (its notes move to the parent or out of any category; nothing is deleted), and matching categories by name when a backup is restored.

Reminders: set from the bell on any card or editor (presets: later today, tomorrow, next week, or pick a date). The Reminders place in the sidebar lists upcoming and due notes, overdue on top. When a reminder becomes due while NoteFlare is open or running, the app shows an in-app toast and a desktop notification (asking permission only on the first reminder set). Older clients that do not support reminders simply ignore the field.

## Keys

1. On first visit the browser creates a random 256-bit data key (DEK) and a recovery code.
2. The passphrase goes through Argon2id to make a key-encryption key; the recovery code goes through HKDF. Each wraps the DEK with AES-GCM.
3. Only the wrapped DEKs, the salt and the parameters are uploaded.
4. Unlocking reverses step 2 and imports the DEK as a non-extractable `CryptoKey`. Locking drops it.

Changing the passphrase re-wraps the DEK; notes aren't touched.

A passkey adds one more wrap (`src/lib/passkeys.ts`): after the passphrase unlocks an extractable DEK, the browser creates a passkey with the WebAuthn PRF extension, derives a key from its PRF output with HKDF, wraps the DEK and saves it with `POST /api/passkeys`. `GET /api/vault` returns the passkeys with the vault, so the device copy unlocks offline too. `DELETE /api/passkeys/:id` removes one. Both are session-only and not part of `/api/v1`'s public contract.

## Requests and auth

The same API is mounted twice:

- **`/api`** is for the web app. The caller must be signed in (below). It can do everything, including changing the vault and managing tokens.
- **`/api/v1`** is for everything else. It accepts only `Authorization: Bearer nf_…` tokens, never cookies, and allows any origin (CORS `*`). Tokens can't change the vault or manage tokens.

How someone is signed in depends on `AUTH_MODE` (resolved once per request in `modeFor`):

- **`builtin`** (the default when Access isn't set up): NoteFlare's own session cookie, made by signing in with a passkey (`/api/auth/passkey/*`, verified with `@simplewebauthn/server`), the passphrase (`/api/auth/prelogin` and `/login`: the browser sends a key derived from it, never the passphrase; a browser the account hasn't used also needs an authenticator code), the recovery code (`/api/auth/recover`), a link from an administrator (`/api/auth/invite/*`), or the setup code (`/api/auth/bootstrap`). These public routes pass a per-IP limit first and answer `404` in Access mode. Every `/api` request other than `GET` must come from the app's own origin. The full design is in [LOGIN-PLAN.md](LOGIN-PLAN.md).
- **`access`** (the default when its two variables are set, or values an older in-app setup saved): `getAccessUser` verifies the Cloudflare Access JWT (or, in local development, `DEV_USER_EMAIL` on localhost) and returns the email.

Whether that person may come in is a second step. `isAllowed` checks it, for sessions, tokens and dev mode alike: the administrators (`ALLOWED_EMAILS`) are always allowed, and so are the people they added in Settings → People (`allowed_people`, read through a per-isolate cache of 30 seconds that a write in the same isolate clears). With neither, built-in mode lets nobody in, and Access mode lets in everyone Access does. A session that isn't allowed gets `403 { error: 'not_allowed', email }` with only its own address, and the app shows "This NoteFlare is private"; a token gets `401 invalid_token`. `GET/POST /api/people` and `DELETE /api/people/:email` are for administrators only (session only; others get `403`), and can't add or remove an administrator. Removing someone stops their sign-in and tokens, and ends their sessions; their data stays.

POST requests must be `application/json`, which blocks simple cross-site form posts. Every API response is `Cache-Control: no-store`.

Shared links are the only public routes besides signing in. They are served on their own hostname, `SHARE_HOST` (`share.mallownetwork.com`), where signing in is never served. That host answers only the link routes below; anything else, the app included, is a 404. The Worker runs first for every request (`run_worker_first: true`) so it can refuse there; on the main host it hands everything outside `/api` to the static assets. Without `SHARE_HOST`, links are served on the main host as before.

- **Note links:** `GET /s/<id>` serves a self-contained page (inline script and style under a nonce CSP, no app code). It fetches `GET /api/share/<id>` and decrypts it with the key from the fragment. Each fetch counts a view.
- **File links:** `GET /f/<id>` is the same kind of page. `GET /f/<id>/info` returns the wrapped file key, the file's encrypted header and the limits, and counts a view. `POST /f/<id>/start` counts a download in one statement that also checks the limit and expiry, and returns a ticket. `GET /f/<id>/data?t=<ticket>` streams the encrypted file, with Range. The page decrypts as the file arrives. It shows images and videos only, and saves everything else.

The web app manages links through `/api/shares`, `/api/file-shares` and `/api/share-events` (session only). A note link stops working when revoked, expired, or when its note is trashed or deleted. A file link stops when revoked, expired, used up, or when its file is deleted. A per-IP rate limit (`SHARE_LIMITER`) covers the public routes, and the daily cron removes expired links and tickets.

With built-in sign-in nothing sits in front of the Worker, so `/api/v1` needs only its token. A deployment in Access mode has Access in front of the whole Worker; for `/api/v1` it either adds a Bypass policy (the token is then the only gate) or uses Access service tokens. The [API guide](API.md) covers both.

## Sync

The web app is offline-first. The UI reads and writes IndexedDB; NoteSync moves changes between IndexedDB and the server in the background.

**Saving.** Edits are encrypted and written to IndexedDB at once, then debounced for 700 ms and put in an outbox. The outbox is pushed with optimistic concurrency: each `PUT` carries the `baseVersion` it was edited from. The server answers `409` with the current note if someone else got there first.

**Conflicts.** On a 409 the engine runs a three-way merge between the version it started from, its own version and the server's:

- Text is merged line by line. If both sides changed the same lines, the server's version wins and the local version is saved as a separate "conflict copy" note.
- Labels are merged as sets. For pin, archive and color, the local change wins.

**The open note.** While a note is open, the editor follows it (`src/lib/followNote.ts`): when the store's copy changes from elsewhere (a pull, or a merge after a conflict), the change is merged into the editor's draft the same way, against the copy the editor last saw, with the cursor kept in place. So the next keystroke builds on it instead of saving over it. During a live session the text is left to live editing and only the other fields are followed.

**Pulling.** The engine asks for notes changed since the last pull (with a 2-second overlap for clock skew), 500 at a time, so a first sync of a large notebook isn't one huge response: `GET /notes?since=…&limit=500`, then the next page from the last row, `since=<its updatedAt>&after=<its id>`, until a page comes back short. On start, when the app comes back to the foreground or online, it also reconciles against `/notes/index`, which lists every note's id and version. Notes missing from the index were deleted elsewhere and go. Notes the index has at a newer version, or that this device has never seen, are fetched (`GET /notes/:id`, or one full pull when there are more than 40). That catches a write whose server timestamp fell before the last pull. Notes with unsent local edits are left alone until their push merges.

**Refused changes.** A change the server refuses (a 4xx other than 401, 404, 409 and 429), or one larger than it accepts, stays in the outbox, marked failed. It isn't retried by itself, pulls don't overwrite it, and the app lists it in a banner with Try again, Copy text and Undo my change. Editing the note sends it again.

**Live updates.** The app opens a WebSocket to `/api/live` (session only, same origin only). It is served by `LiveSync`, a Durable Object with one instance per user, so a socket only hears about its owner's notes. After each successful write the Worker sends `{ id, version }` pairs (version 0 = deleted), never content or titles; the app then runs a normal pull. If the socket is down or the `LIVE` binding is missing, polling and the visibility check still sync.

**Retrying.** Failed pushes retry every 5 seconds and when the tab becomes visible again. Nothing is lost while offline: the outbox lives in IndexedDB.

The SDK's `save()` uses the same merge, so a script and the web app can edit one note safely.

**Shared notebooks** (`src/lib/sync/spaces.ts`) reuse the engine: one `NoteSync` per space. Each one has three pieces swapped in:

- a `SpaceCipher`: the space key, plus older keys from the chain;
- an adapter for `/api/spaces/:id/items`: a change to only pin, archive or order goes to the personal flags route;
- its own IndexedDB database, `noteflare-space-<id>`.

`SpacesManager` opens your spaces with your identity key. It creates spaces, adds members by wrapping the key for their public key, and moves a space to a new key to remove someone. After each write to a shared note, the Worker tells every member's Durable Object, `{ type: 'changed', space, notes: [{ id, version }] }`, and the app pulls that space. A change to the space itself (members, roles, keys) sends `{ type: 'spaces' }`, and the app fetches the list again.

**Protected notes** (`src/lib/protected.tsx`) run one more `NoteSync`: a cipher with the additional data `protected:<id>`, an adapter for `/api/protected`, and their own database, `noteflare-protected`. `useProtected` creates the engine only after `vault.verify` (the passphrase is checked by unwrapping the data key from the vault record, a passkey by unwrapping its copy) and drops it on leaving, after 5 minutes idle or a minute in the background, so nothing in it is fetched or decrypted before. Moving a note between your notes and Protected is one server transaction (`POST /api/protected/move`), after which both engines pull. Live updates for protected notes carry `protected: true`.

On screen (`src/lib/spaces.tsx`), `useSpaces` runs the manager while you're unlocked and your key is ready. `useSpaceStore` gives the board a store with the same shape as `useNotes`, so the board, search, labels, categories, bookmarks, the editor and the trash work on a shared notebook unchanged; the board swaps one store for the other. For a viewer, that store refuses everything but pin, archive and order, before the server would. `SpaceBoardContext` tells cards and the editor which notebook they're in (for "Edited by" and read-only), and `NoteMoveContext` lists where a note can move. Your own notes keep syncing and ringing reminders while a shared notebook is open; imports go to the notebook that's open, when you can edit it. A backup (`GET /api/backup/spaces`, and the daily one) adds the notebooks you're in as the server holds them, with the notebook key wrapped for you, its key chain and your wrapped identity key; `src/lib/spaceBackup.ts` opens them with the backup's data key alone.

A shared notebook's files are uploaded with `?space=<id>`: the Worker checks you're an owner or editor, stores the object at `space:<id>/<file id>` and records it in `space_objects`. The file key is wrapped by the notebook's key. Members read it through `GET /files/:id` and `/blobs/:id`, which fall back to the notebook's copy when the file isn't yours; the app's keyring (`src/lib/keyring.ts`) tries your data key, then the notebook keys you hold. Moving a note between notebooks copies its files under the other key.

### Live editing

A note open in two or more apps at once (other people in a shared notebook, or your own devices) is also a Yjs document (`src/lib/live/`), with `title` and `body` texts:

- **Server.** Each note's document is a list of encrypted entries: a seed, updates and snapshots (`worker/spaceLive.ts`), in `space_updates` for a shared notebook and `note_updates` for your own notes. `SpaceRoom` (`worker/roomObject.ts`) is one Durable Object per notebook (`/api/spaces/:id/live`) and one per person for their own notes (`/api/live/notes`). Each socket says which notes it has open. The room runs a *session* for a note while two or more sockets have it open (at least one able to edit): it starts with an empty log and ends, clearing the log, when one socket is left. In a session the room stores an owner's or editor's update (under the current key, for that session) and relays it to the others with the note open, relays cursors without storing them, takes snapshots, and names the note's *writer*, the first editor to open it.
- **App.** `LiveDoc` joins the note's room for as long as it's open and does nothing more until the room says there's a session. Then it loads the entries (`GET …/live`), applies relayed ones, sends local edits in batches about 120 ms apart (again after a reconnect into the same session, until the room confirms them), and has the writer send a snapshot every 200 entries. The writer seeds each session from the text in its editor: the seed is built in a separate Yjs document and applied only once the server accepted it, since the server takes one seed per session. When the session ends the document goes, and the app carries on with its text. `RoomClient` keeps one socket per room. `useLiveNote` ties it to the editor: typing goes into the document, others' edits come out with your cursor kept in place (`shiftIndex`), and others' cursors and selections are drawn with a mirror of the textarea (`LiveCarets`).
- **The note's text.** The writer saves the document's text back to the item as `format: 'yjs'` with `yhash`, a fingerprint of that text, so the board, search, backups and older apps read it as before; other editors save everything but the text. An item whose text doesn't match its fingerprint was edited elsewhere (offline, without the room, or by an older app): the writer merges that edit into the document against the previous text, or keeps it as a conflict copy when both changed the same lines. When both sides of a sync clash are live saves (the fingerprint fits the text), `mergeNotes` takes this side's text, since the live document already merged both; otherwise it merges line by line. When a session ends, its writer saves the final text, and an app with edits the server never got saves them the ordinary way.

## Version history

A note's earlier versions are kept by the server without it reading them (`worker/revisions.ts`, docs/PLAN.md section 9):

- **Kept on save.** When a save changes a note's title or text, the app adds `keep: true` (`src/lib/sync/engine.ts` remembers the title and text before the edits not yet queued, so this is decided without decrypting anything; never for a pin, a color or a bookmark). In the same D1 batch as the update, the Worker copies the row it is about to overwrite into `note_revisions` (or `space_item_revisions`), at most once every 5 minutes per note by its own clock. Both statements require the same base version, so a save that loses a conflict keeps nothing. The copy is the old ciphertext as it was, under the additional data it already had, so the notebook's key opens it; a version's id is the note version it holds.
- **Read and restored in the app.** `GET/POST/DELETE {note}/revisions[/{version}]` (web session only) list, fetch, keep now and delete them, where `{note}` is `/notes/:id`, `/protected/:id` or `/spaces/:id/items/:item`. The dialog (`src/components/VersionHistoryDialog.tsx`, loaded on first use) decrypts a version in the browser and diffs it line by line against the note (`src/lib/textDiff.ts`). Restoring first keeps the note as the server has it (`POST …/revisions`), then is an ordinary edit.
- **Thinned daily.** The daily cron (`dailyRevisions`) deletes versions older than 90 days, keeps only the first one kept on each UTC day once that day is a day old (the note as the previous day's editing left it), and counts each person's total again. Only that recount reads the whole tables; everything else goes through a primary key or the `created_at` index.
- **Deleted with the note**: delete forever, the trash purge, deleting a shared notebook, and moving a note into or out of Protected (the two sides use different additional data). In a shared notebook a version counts toward the storage of whoever's save kept it.
- Every write that adds a revisions statement falls back to the plain statement when the tables aren't there yet, so a save never fails over this feature.

## Attachments: two formats

Every new upload uses **format v2**, linked as `/api/files/<id>` (`src/lib/files.ts`, `packages/client/src/fileCrypto.ts`). The browser makes a random key for the file and wraps it with the data key. It reads the file 4 MiB at a time and encrypts each chunk with AES-256-GCM under that key, with the chunk number as nonce and `file:<id>:<n>:<last>` as additional data. That stops chunks being changed, reordered, moved between files, cut short or extended. The name, type and sizes go in a small header, encrypted under the same key. The ciphertext goes up in parts of about 8 MB:

1. `POST /files` declares the size, wrapped key and header, and opens an R2 multipart upload when there is more than one part.
2. `PUT /files/:id/parts/:n` streams each part to R2 with its exact length. A part that fails on the network is sent again.
3. `POST /files/:id/complete` joins the parts and checks the total.

No request comes near Cloudflare's 100 MB body limit, and neither the Worker nor the browser holds more than about a part at a time. An `UploadGate` pauses an upload between parts. After each part the app records where it got to (`src/lib/unfinishedUploads.ts`: the id, wrapped key, encrypted header and part etags, no name); after a reload the note offers to finish it from the same file, since the same key and chunk numbers give the same ciphertext for the parts still to send.

With `MAX_STORAGE_MB_PER_USER` set, `POST /files` and `PUT /blobs` check the uploader's usage first (`storage_usage`: their R2 prefix plus their files in shared notebooks, recounted at most hourly and raised by each upload) and answer `507 quota_exceeded` when the new file won't fit. The R2 object keeps the wrapped key and header in its custom metadata, and `GET /files/:id` returns them in `X-File-Key` and `X-File-Header`. A file is read whole into memory to show it (images and videos up to 50 MB), or decrypted chunk by chunk to save it: to the file `showSaveFilePicker` opened (Chrome, Edge), else, for 32 MB and more, to a stream the service worker serves as a download from `/__download/<id>` (`src/lib/swDownload.ts`), else into a Blob. The `files` table tracks unfinished uploads, and the daily cron removes those older than a day.

Older attachments, and the small things the app makes itself (thumbnails, still frames, bookmark icons), are **format v1**: one piece under the data key, `/api/blobs/<id>`, up to 10 MB. Both live in R2 at `<user>/<id>`, and `DELETE /api/blobs/:id` removes either, so deleting doesn't need to know which.

Animated GIF, APNG, WebP and AVIF are recognized from their first bytes. They, and MP4 and WebM videos, get a still frame made in the browser (a 400 px thumbnail, or a 960 px frame from half a second into a video), stored as a v1 blob and named by `t=`, and the link is marked `anim=1` or `video=1`. A card or the image library shows the still frame with a badge and plays the real thing while the pointer is over it. A note plays it, unless the system asks for reduced motion; then it waits for a click. Videos play muted and looping, from a blob URL: the CSP allows `media-src blob:`.

## Images: thumbnails and the device cache

Uploading an image larger than 400 px also makes a small version in the browser (longest side 400 px, WebP, or JPEG where the browser can't write WebP; not for animated GIFs). It is encrypted like any attachment, under an id of its own, and uploaded as a second blob. The image's link names it in its fragment: `![photo](/api/blobs/<id>#w=800&h=600&t=<thumbnail id>)`. The fragment never reaches the server, so the server holds one more opaque blob and nothing that ties it to an image or a note. `gridSource()` and `loadGridImage()` give a grid the thumbnail, or the full image when a link has none (images uploaded before thumbnails existed, or by the SDK) or the thumbnail is gone. A thumbnail that can't be made or stored never fails the upload: the link is written without `t`.

A thumbnail lives and dies with its image. Deleting a note forever, or emptying the trash, queues the delete with the note's blob ids, thumbnails included. Only when the server confirms the delete does the app delete those blobs, skipping any a note on this device still refers to by then (a copy, say). If the server answers 404 because another device took the note out of the trash, the note comes back and its blobs stay. The server can't see which note uses a blob, so on the server a deleted attachment is only retired: kept, still readable, for 30 days (`retired_objects`). After loading, each device asks for its retired attachments and keeps the ones its notes (the trash included) still use (`src/lib/keepAttachments.ts`); the daily cron removes the rest. That covers a note that refers to the same blob and existed only on another device. Exports and backups carry the full image only.

Sharing an older one-piece attachment by link first saves it again as a v2 file (`upgradeAttachment`), points your notes at the copy and retires the original: only a v2 file has a key of its own for a link to wrap.

Every blob the app downloads or uploads is also kept on the device (files in format v2 only up to 20 MB, with their wrapped key and header), as the same ciphertext the server holds, in the `noteflare-blobs` IndexedDB database (`src/lib/blobCache.ts`); nothing decrypted is written. A blob is cached only after it decrypted. An image seen once therefore shows offline and is not downloaded again, and "Offline, not on this device" means exactly that. Thumbnails are always kept; full images share a 200 MB cap and the least recently used go first. Deleting an attachment removes it from the cache, and signing out deletes the cache. Locking leaves it: it is ciphertext. The service worker has no part in this and never touches `/api`; it only relays the large saves described above.

## Addresses

`src/lib/router.ts` maps the board to an address and back, on the History API: `/notes`, `/bookmarks`, `/media`, `/reminders`, `/archive`, `/trash`; `/nb/<id>/<place>` for a shared notebook and `/nb/protected/<place>` for Protected; `…/note/<id>` for an open note; `/settings/<tab>`; and `?c=` (folder), `?l=` (label), `?q=` (search), `?tab=files`, `?f=` (bookmarks filter). Places, notebooks, folders, labels, an open note and Settings add a history entry; typing a search replaces the current one. Each entry remembers the address below it, so closing what it opened (the editor, Settings, the phone drawer, which is an entry of its own) goes back instead of adding one, and Back closes them in turn before it leaves a place. The key stays in memory only, so a reload locks; unlocking shows the address you loaded. An address naming something that's gone (a deleted note, a folder, a notebook you left) shows the nearest place with a toast. One in Protected asks for your passphrase before anything shows. The Worker answers every non-API path with the app (`not_found_handling: single-page-application`), and the service worker answers navigations to any of them from the saved shell when offline. Launch parameters (`src/lib/launch.ts`) are read once and removed; the app's own stay.

## Links between notes

A link to a note (docs/PLAN.md section 10) is an ordinary Markdown link to the note's address: `[Trip plan](/notes/note/<id>)`, `/nb/<notebook>/notes/note/<id>` in a shared notebook, `/nb/protected/notes/note/<id>` in Protected. It's stored without the app's base and in that one form, whatever was pasted (`parseNoteHref` reads `/archive/note/<id>?q=…`, `/notes/<id>` and absolute addresses of this deployment as the same note), and the rendered `<a>` adds the base. Its text is the title when it was made and never changes. Everything lives inside the encrypted body: no table, route or field is added, and the server learns nothing.

- **Found** by `src/lib/noteLinks.ts`, outside fenced and inline code and not in images, once per note object (a `WeakMap`, as search keeps its folded text). Backlinks ("Linked from" in the editor) are worked out from the open notebook's notes only: a note links here when its link names this notebook and this id. A link written with another notebook's address never counts, so a Protected note can't show up under a note outside Protected.
- **State.** `NoteMarkdown` turns a note link into `NoteLink`, which reads `NoteLinksContext` (built in `Notebook.tsx`) itself, so the memoized cards don't redraw when a target changes. The context answers from what's already decrypted: your notes, a shared notebook's snapshot, and Protected's notes only while Protected is open. A target it can't judge (still loading, Protected closed) shows as a plain link; one in the trash or gone is muted and says so in words.
- **Opening** a link switches the editor to the note, or goes to its notebook first (`pendingNote`, the same path an address takes); one in Protected asks who you are first. Back returns through the address history.
- **The picker** is driven from the textarea: `[[` outside code (`noteLinkTrigger`), the query is what's between it and the caret, and the list (a Radix popover with a virtual anchor at the caret, drawn inside the editor's dialog) never takes focus. Picking is one native edit, so Ctrl+Z undoes it and live co-editing sees ordinary typing.
- **Export** rewrites links between exported notes to relative paths between their files, percent-encoded (`markdownEntries`). **Import** runs a second pass in `NoteSync.importMany` once the new ids are known (`linkImported`): relative `.md` links, Obsidian wikilinks and NoteFlare links whose id is an imported note's old id (a restored backup) point at the notes they became; a link to a note dropped as a duplicate points at the one already there. Duplicate detection reads every such link as `[text]()`, so importing the same linked files, or restoring the same backup, twice finds nothing new though the ids inside the links differ.
- **Moving** several notes to or from a shared notebook gives the copies ids chosen up front, and the links among them are pointed at the copies; into or out of Protected the ids stay and only the notebook part of those links changes.
- The share page's renderer makes only `http`, `https` and `mailto` links, so a link to a note shows there as plain text.

## Offline app shell

The service worker precaches the built app, including the code-split notebook chunk and the Argon2id library, which the lock screen preloads while you type. Page navigations go network-first (with navigation preload) so an expired Access session can still redirect to login; when the network is down, slow, or the server answers with an error, the cached shell loads and unlocks against the vault stored in IndexedDB.

A new deploy changes the precache hash. The new worker installs in the background and **waits**: the app shows "A new version is ready", and only when the user taps Reload does it send `SKIP_WAITING` and reload. A page therefore never runs against another version's assets.

The manifest declares a `share_target` (GET, so a share is an ordinary page load, through Access too where a deployment uses it), `file_handlers` for `.md` files and `launch_handler: focus-existing`. `src/lib/launch.ts` turns URL parameters and `launchQueue` launches into actions that wait until the notebook is unlocked. A shared link, the bookmarklet (`/?bookmark=<url>&title=…&popup=1`, which closes its window once the bookmark is saved) and the New bookmark shortcut (`/?bookmark`) open the bookmark form; other shared text becomes a note.

## Scheduled work

A daily cron trigger deletes notes that have been in the trash for more than 30 days. With the `ATTACHMENTS` R2 binding, it then writes each user's encrypted backup (`worker/backups.ts`, the same file the app exports) to `backups/<email>/<date>.json` and keeps the newest 14. It also deletes expired shared links and links whose note no longer exists, and reminder schedule rows sent more than 30 days ago, and thins and expires earlier versions of notes (see [Version history](#version-history)).

A second cron trigger runs every minute and sends reminder notifications (`worker/push.ts`), when the `VAPID_*` secrets are set. A reminder is a random `reminderToken` inside the encrypted note; the app (`src/lib/push.ts`, `usePushReminders`) tells the server only "token T fires at time X" or "forget T", through a small retry queue in `localStorage`, and never cancels the token of a note that isn't loaded (Protected while locked, a notebook still loading). The cron marks each due row sent and sends an empty, VAPID-signed push to every browser the person subscribed (`push_subscriptions`); a `404`/`410` from the push service removes the subscription. The service worker shows a generic notification, or, when the app is in front, posts `reminder-push` so the app alerts with the note itself. A token someone else scheduled gets `409`, so in a shared notebook only whoever set the reminder is notified.

## Versions and updates

- The version lives in `package.json`; `shared/version.ts` imports it into both the Worker and the app.
- `GET /api/version` returns this version and, when `UPDATE_CHECK_REPO` names a public repository, its latest GitHub release (unset or `"off"`: no check, and the Worker never contacts GitHub). Only the Worker contacts GitHub, with no user data, cached for 6 hours in memory and Cloudflare's cache. `?refresh=1` skips the cache at most once a minute.
- `CHANGELOG.md` is bundled into the app (`src/lib/updates.ts`) and parsed by `shared/release.ts`, which the release scripts share. After an update, the app compares the version with the one this browser last ran and offers the new release notes.
- `bun run release` cuts a version from the changelog; tagging and pushing stay manual.

## Design choices

- **Cloudflare-only on purpose.** Workers and D1 give a free, zero-maintenance deployment, and the app signs people in itself (or behind Cloudflare Access, if a deployment prefers). The cost is portability; the API, SDK and Markdown export are there so data never gets stuck.
- **No server-side search.** The server can't read notes, so search runs in the browser over decrypted notes.
- **One codebase for crypto.** The web app, SDK and CLI share `packages/client`, so there is one implementation to review.
- **No telemetry.** Nothing about you or your notes ever leaves your deployment. The only outbound request is the Worker's optional release check, which is off unless `UPDATE_CHECK_REPO` is set.
