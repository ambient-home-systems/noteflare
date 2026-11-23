# Feature plan

Status: **plan only**, nothing here is built yet. Written 2026-11-23 against version 0.10.0.

| # | Feature | Size | Needs first |
| --- | --- | --- | --- |
| 0 | [Fix first](#0-fix-first) (from the code review) | S–M | — |
| 1 | [Categories](#1-categories) | M | item kinds |
| 2 | [Bookmarks, replacing linkding](#2-bookmarks-replacing-linkding) | L | item kinds; categories help |
| 3 | [Bigger uploads (250 MB) and animated media](#3-bigger-uploads-and-animated-media) | L | file format v2 |
| 4 | [File share links with download counts and expiry](#4-file-share-links) | M | 3, a share hostname |
| 5 | [Notes shared with other people, editable by all](#5-shared-notes-for-several-people) | XL | identity keys; 3 for attachments |

Sizes are rough: S is a day or two, M about a week, L two to three weeks, XL a month or more of evenings.

The order follows the dependencies and happens to match the order the features were asked for. Each feature below says what it is, how the data is stored without giving up end-to-end encryption, what the server would see, and which files change.

---

## Shared foundations

Three pieces of groundwork make the features smaller and safer. Each lands with the first feature that needs it.

### Item kinds

Today every row in `notes` is a note. Add an optional `kind` inside the encrypted payload: `note` (the default, so every existing note stays as it is), `bookmark` or `category`.

Bookmarks and categories then live in the same table and get everything notes already have, for free:

- encryption, offline use and multi-device sync with merging
- live updates, trash, backups and export
- client-side search

The server can't tell a bookmark from a note, because `kind` is inside the ciphertext.

- `packages/client/src/crypto.ts`: add `kind` to `NotePayload` and `notePayload()`. Unknown kinds are already kept by `extra`, but the board must filter on `kind`, so it becomes a real field.
- The SDK's `list()` and the CLI filter to `kind: note` unless asked otherwise, so scripts don't suddenly see bookmarks.
- **Initial sync gets pages.** `GET /notes?since=0` returns everything in one response, which is fine for hundreds of notes but not for several thousand bookmarks. Add `limit` and a cursor (`updated_at`, `id`) and have the engine loop.

### File format v2

Today an attachment is one AES-GCM message under the vault's data key, uploaded in one request and decrypted in one go. That blocks big files, sharing a single file, and sharing with other people. Format v2 fixes all three; see [section 3](#3-bigger-uploads-and-animated-media).

### A separate hostname for anything public

Shared links are served today from the vault's own origin. That origin holds the passphrase prompt, IndexedDB, the service worker and the Access cookie.

Put every public page on its own hostname, for example `share.mallownetwork.com`:

- It's the same Worker, chosen by `Host`.
- It has no Access application, so there's no path-based Bypass rule on the main hostname.
- It has no cookies and no service worker.
- Its CSP is strict.

Then a bug in a file preview can't reach the vault. Existing `/s/…` links on the main host keep working.

---

## 0. Fix first

From the code review (2026-11-23). Bugs 1–4 were checked against the code; the authorization model, CSRF defenses, Access verification, crypto and Markdown rendering all looked solid.

1. **Rejected saves are dropped silently.**
   - Any 4xx other than 401/404/409/429 deletes the queued edit (`src/lib/sync/engine.ts`, after the 5xx branch), but the toast says it will retry.
   - The editor has no size cap, while the server rejects ciphertext over 512 KB (about 384 KB of text).
   - A big paste therefore never saves, and the next pull overwrites it.
   - Fix: keep the entry and mark it failed, and show a persistent "not saved" banner with **Retry** and **Copy text**. Warn in the editor as a note nears the limit.
2. **A failed "delete forever" can lose a note's images.**
   - Attachments are deleted as soon as the delete is queued (`Notebook.tsx`), not when the server confirms it.
   - A 409 on an in-flight edit, or a restore on another device, brings the note back without its images.
   - Fix: delete blobs only after the server's 204. Better, use the `files` table from section 3 for soft deletes the cron purges after 30 days.
3. **The 30-day purge trusts the device's clock.** `trashedAt` comes from the client (`NoteActions.tsx`), and the cron deletes on it. A device whose clock is far behind gets notes purged early. Fix: the Worker stamps its own time when a note moves to the trash and ignores the client's value.
4. **Sharing a large note fails in Chrome, Edge and Android.** `src/lib/share.ts` builds base64 with `String.fromCharCode(...bytes)`, which throws above roughly 120 KB in V8. Fix: use `toB64` from `packages/client/src/crypto.ts`, which already encodes in chunks.
5. **Sync repair ignores versions.** The deletion check fetches `/notes/index` with versions but only uses the ids. Also re-fetch notes whose server version is newer than the local one, which closes the small window the 2-second cursor overlap leaves.
6. **Sign-out leaves attachment ciphertext in the HTTP cache.** It's marked immutable for a year. Send `Cache-Control: private, no-store` for blobs, since the app keeps its own encrypted copy in IndexedDB, or send `Clear-Site-Data: "cache"` on sign-out.
7. **Uploads are buffered whole in the Worker** (`c.req.arrayBuffer()`), and the size check runs after buffering when there's no `Content-Length`. Section 3 replaces this with streaming.

Already handled in the README: shared links need an Access **Bypass** for `/s/*` and `/api/share/*`, otherwise recipients hit the login page.

Worth knowing: changing the passphrase re-wraps the data key but doesn't rotate it. The daily backups keep the old wrapped key for 14 days.

---

## 1. Categories

**What.** Every note (and bookmark) can sit in one category, for example Work, Home or Recipes, with an optional color and icon. Categories nest one level (Work → Clients). Labels stay as they are: free-form tags across categories.

**Where you see it.**

- On desktop, a collapsible left sidebar lists categories with counts.
- On phones, a category picker opens from the navigation row.
- The note menu and editor get **Move to category**, and so does bulk select.
- You can drag a card onto a category in the sidebar.
- `Uncategorized` lists notes that aren't in any category.

**Data.**

- Each category is its own encrypted item: `{ kind: 'category', name, color, icon?, parentId?, order }`.
- A note stores the category's id (`category?: string`) inside its payload, so renaming a category touches one item, not every note.
- Deleting a category moves its notes to the parent, or to Uncategorized. A device that was offline and still has the old id just shows those notes as uncategorized.
- Merging: two devices moving the same note → the local change wins, as for color today.
- The server sees one more opaque item per category, nothing else.

**Import and export.** Markdown export writes one folder per category. Markdown import turns folders into labels today; add a choice to make them categories instead.

**Files.** `packages/client/src/crypto.ts` (payload), `packages/client/src/merge.ts`, `src/lib/noteModel.ts` (`copyNote`, `contentChanged`, `sameContent`), `src/components/Notebook.tsx` (a `category` view), new `CategorySidebar.tsx` and `CategoryMenu.tsx`, `src/lib/exportNotes.ts`, `src/lib/importMarkdown.ts`, i18n. Tests: merge, export/import round trip, unknown-field preservation.

---

## 2. Bookmarks, replacing linkding

**Goal.** Everything linkding is used for, inside the same encrypted vault:

- save a link with a title, description, notes and tags
- read-later (unread)
- archive
- fast search
- bulk edit
- capture from the desktop browser and the phone
- import the existing linkding bookmarks

**Data.** A bookmark is an encrypted item: `{ kind: 'bookmark', url, title, description, body (your notes, Markdown), labels, category, unread, siteName?, favicon?: fileId, preview?: fileId }`.

- Tags are the existing labels and work across notes and bookmarks.
- Duplicate detection runs in the app over decrypted URLs (normalized: lowercase host, no `utm_*` parameters, no trailing slash).
- The server sees only how many items there are and when they change.

**Views.** A **Bookmarks** tab with:

- a dense list (favicon, title, domain, tags, date) and an optional card view
- filters: unread, archived, tag, category, domain
- search over title, URL, description and notes

Clicking a bookmark opens the site in a new tab with `noopener noreferrer`. Select several to tag, move or delete them in one go.

**Titles, descriptions and icons.** The browser can't read other sites, because of cross-origin rules and the app's own CSP. So a small Worker endpoint, `POST /api/unfurl { url }`, does it:

- It fetches the page and reads `<title>`, the description and `og:` tags with `HTMLRewriter`.
- It returns the favicon and preview image bytes too. The app encrypts those and stores them as files, so the list never loads anything from other sites and doesn't leak your IP.
- Trade-off: the Worker sees the URL at the moment you save. It doesn't store it. One setting turns unfurling off; then you type titles yourself.
- Guard rails:
  - `http(s)` only, standard ports
  - no IP-literal hosts and not our own hostnames
  - 5 redirects at most
  - read at most 1 MB, with a 5-second timeout
  - no cookies
  - rate-limited

**Capturing links.**

- **Desktop:** a bookmarklet that opens `https://notes.mallownetwork.com/?bookmark=<url>&title=<title>` in a small window.
  - `src/lib/launch.ts` gets a `bookmark` action next to `share` and `new`.
  - If the vault is locked, it asks for the passkey or passphrase first, then shows a quick save form (tags, category, unread) and closes itself.
- **Android:** the manifest's `share_target` already receives `share_url`. When a URL is shared, open the bookmark form instead of a new note.
- **iOS:** Safari hasn't supported web app share targets, so plan on an iOS Shortcut in the share sheet that opens the same `?bookmark=` link. If iOS adds share targets, the Android path covers it with no extra work.
- **Later, optional:** a linkding-compatible endpoint for the linkding browser extension and mobile apps. Those clients send plaintext and expect the server to search and list it, which an end-to-end encrypted vault can't do. It would work as a write-only "sealed inbox":
  - The Worker encrypts each incoming bookmark to an inbox public key whose private key lives in the vault.
  - The app moves the items into the vault on the next unlock.
  - Saving would work; "already bookmarked?" checks and listing wouldn't. Only worth it if the extension matters more than the bookmarklet.
  - The extension's source shows the calls it makes: `GET /api/bookmarks/check/?url=`, `POST /api/bookmarks/`, `GET /api/tags/`, `GET /api/user/profile/`, plus get, delete and search on bookmarks. It authenticates with `Authorization: Token <token>`. The exact create fields should be checked against linkding's API docs before building.

**Importing from linkding.**

- In linkding, export bookmarks as HTML (Netscape format, the same file browsers export).
- Drop it onto the app. A new `src/lib/importBookmarks.ts` keeps URL, title, description, tags and the original date where the file has them, and uses the existing batch import (40 items per request).
- Look at your own export file first: linkding's docs don't say whether it includes notes and unread/archived state. If they're missing, a one-off CLI import through linkding's API (`noteflare import-linkding --url … --token …`) can bring them across. The CLI already unlocks the vault, so it can encrypt.
- Check the counts, run in parallel for a week, then switch linkding off.

**Later, optional: archived copies.** Save a copy of the page as an encrypted file: the Worker's fetched HTML, without scripts. Or offer an opt-in link to the Internet Archive, as linkding does.

**Scale.** Several thousand bookmarks are decrypted at unlock along with the notes. Measure with 10 000 items. If unlock gets slow, decrypt bookmarks in the background after the notes. Paged initial sync (foundations) is a must here.

**Files.** New: `src/components/Bookmarks.tsx`, `BookmarkEditor.tsx`, `src/lib/bookmarks.ts` (normalize, dedupe, search), `src/lib/importBookmarks.ts`, `worker/unfurl.ts`. Changed: `src/lib/launch.ts`, `public/manifest.webmanifest`, `Notebook.tsx` (the tab), i18n, `SECURITY.md` (the unfurl trade-off). Tests: import parser, URL normalization, unfurl guard rails.

---

## 3. Bigger uploads and animated media

### Limits that shape the design

- **Request size.** The Worker can't take a 250 MB request body. Cloudflare caps request bodies at 100 MB on the Free and Pro plans and 200 MB on Business; the cap follows the domain's plan.
- **Worker memory.** A Worker has 128 MB of memory, so it must never hold a whole file.
- **Streaming into R2.** R2's `put()` and `uploadPart()` accept a stream only when its length is known: a request body with `Content-Length`, or a `FixedLengthStream`.
- **Browser memory.** The browser currently encrypts the whole file in one call and holds about three copies, which is 750 MB for a 250 MB file. That breaks on phones.
- **Format detection.** The v1 attachment format has no version byte, so a new format must use a new URL rather than sniffing bytes.

### File format v2: chunked, one key per file

- Each file gets its own random 256-bit **file key**, wrapped by the vault's data key.
  - That wrapped key is what makes [sharing a file](#4-file-share-links) and [sharing with people](#5-shared-notes-for-several-people) possible without re-encrypting or re-uploading.
- The file is encrypted in 4 MiB chunks, each with AES-256-GCM.
  - Because the key is unique to the file, the nonce can safely be the chunk number.
  - The additional data is `file:<id>:<chunk>:<last?>`, so chunks can't be reordered, swapped between files or cut short.
- The name, type and size go in a small encrypted header.
- A new D1 table `files` holds: id, owner, ciphertext size, chunk size, wrapped key, encrypted header, state (uploading / complete / deleted), created and deleted times.
  - The server already knows sizes. The table adds quotas, soft delete, and clean-up the server can do on its own, which also fixes review items 2 and 3.
- **Upload.**
  - `POST /api/files` starts an R2 multipart upload.
  - `PUT /api/files/:id/parts/:n` streams each part to R2 without buffering; the browser sends each part with a `Content-Length`. Parts are equal-sized groups of chunks (for example two chunks, about 8 MiB), because R2 requires every part except the last to be the same size. R2 also allows 5 MiB–5 GiB per part and 10 000 parts.
  - `POST /api/files/:id/complete` finishes the upload.
  - A dropped connection resumes from the last finished part. No request comes near the 100 MB cap, so even files over 250 MB work on the Free plan.
- **Download.**
  - `GET /api/files/:id` supports `Range`.
  - The app decrypts chunk by chunk and saves through a streaming download: the service worker it already has, or `showSaveFilePicker` where available. Memory use stays flat.
  - Images and short videos are still decrypted in memory to show them.
- **Compatibility.** Existing attachments stay at `/api/blobs/<id>` in v1 and keep working; new uploads go to `/api/files/<id>`.
- **Limits.** `MAX_UPLOAD_MB` (default 250) in `wrangler.jsonc`, reported by `/me`. Account → Storage shows the total against R2's free 10 GB.
- **On-device cache.** Files over 20 MB are never cached on the device, so one upload doesn't flush the 200 MB image cache.

### Animated media

- **What works today:**
  - Animated GIFs play.
  - APNG and animated WebP get a still thumbnail, so the grid shows them frozen.
  - Video and SVG are download-only.
- **Animated images.** Detect animation in APNG (`acTL` chunk) and WebP (animation flag) as is already done for GIF.
  - The grid shows a still poster frame with a small **GIF** badge and plays on hover or tap. Opened, it plays.
  - With reduced motion turned on, nothing autoplays.
- **Short video loops** (MP4, WebM).
  - Shown inline as `<video muted loop playsinline>`, with a poster frame made in the browser at upload.
  - Needs `media-src 'self' blob:` in the CSP (`public/_headers`), which today falls back to `default-src 'self'` and would block them.
- **SVG** stays download-only, since it can carry scripts.

### The upload experience

The same visual language as unlocking:

- The file's preview dissolves into orange cipher blocks while it's encrypted. This reuses `cipherNoise` in `src/lib/motion.ts`.
- A progress ring fills in `--primary` as parts upload.
- When the upload finishes, the blocks resolve back into the image or file chip.
- Several files go into an upload tray with progress, pause/resume and cancel for each.
- With reduced motion, it's a plain progress bar.
- The animated decrypting-page logo ([branding/](../branding/)) fits the empty state.

**Files.** New: `packages/client/src/fileCrypto.ts` (chunked format), `worker/files.ts`, `migrations/0006_files.sql`, `src/lib/files.ts`, `src/components/UploadTray.tsx`. Changed: `src/lib/attachments.tsx`, `src/lib/blobCache.ts`, `src/sw/sw.js` (streaming download), `public/_headers`, `ImageLibrary.tsx`. Tests: chunk tamper/reorder/truncate, resume, v1 still readable, quota.

---

## 4. File share links

**What.** **Share** on any file (in a note, the image viewer or the Files tab) opens a dialog:

- **Expires:** 1 hour, 1 day, 7 days, 30 days, a date, or never.
- **Download limit:** unlimited, 1 ("burn after reading"), 5, 10, or a number.
- **Password (optional).**
- A short **message** to the recipient (optional, encrypted).

The result is a link like `https://share.mallownetwork.com/f/<id>#<key>`.

**Still end-to-end encrypted.**

- Each link gets a random key, and the file key is wrapped under it.
- The link key lives only after `#`, which browsers never send to a server.
- No re-upload is needed, thanks to the file key from format v2.
- With a password, the link carries no key. The page derives one from the password with Argon2id instead, so the link alone is useless.

**The public page.**

- It's served on the share hostname (see foundations), and shows name, size, type and expiry with a **Download** button.
- Images and videos preview inline. Nothing else is ever rendered on the page: no HTML, SVG or PDF.
- The download streams and decrypts in the browser.

**Counting downloads.**

- Clicking Download calls `POST /f/<id>/start`. One statement counts it and enforces the limits:
  `UPDATE file_shares SET downloads = downloads + 1 WHERE id = ? AND (max_downloads IS NULL OR downloads < max_downloads) AND (expires_at IS NULL OR expires_at > ?) RETURNING downloads`.
- It returns a short-lived download ticket. The ranged requests that fetch the data carry the ticket, so resuming doesn't count twice and can't get around the limit.
- Link-preview bots load the page but don't click Download, so they don't count. Page views are counted separately.
- A log table `file_share_events` records time, kind (view or download), country and browser family. It stores no IP addresses.

**Managing links.** A **Shared links** screen lists note links and file links together, with:

- downloads and views
- last download
- expiry
- **Extend**, **Copy** and **Revoke** for each link

Note links get view counts the same way.

**Abuse limits.**

- Public routes get their own rate-limit binding (today they have none).
- Expired links are purged by the existing daily cron.
- Downloads come from R2 through the Worker. That costs Worker requests, not egress, since R2 doesn't charge for egress.

**Files.** New: `worker/fileShares.ts`, `migrations/0007_file_shares.sql`, `src/components/FileShareDialog.tsx`, `src/components/SharedLinks.tsx`. Changed: `worker/index.ts` (host routing), `wrangler.jsonc` (share hostname route, rate limit), `SECURITY.md`. Tests: counting at the limit, expiry, tickets, revoked links, the password path.

---

## 5. Shared notes for several people

**What.** Share a note, or a whole category as a **shared notebook**, with other people on this deployment. Each person can view or edit. Edits merge like edits from two of your own devices do today, and show up live.

**Who.**

- Collaborators sign in through Cloudflare Access like you do, so their email must be in the Access policy and `ALLOWED_EMAILS`.
- Each of them has their own vault and passphrase.
- An invite to someone who hasn't set up a vault yet waits until they have.

**Keys.** Today everything sits under one data key per person, so another person can't be given access to one note. Instead:

- **Identity keys.** Each person gets an ECDH P-256 key pair. The private half is wrapped by their data key in their vault; the public half is published.
  - Account → **Your key** shows a short fingerprint. Comparing fingerprints in person, or over a call, rules out a server swapping keys.
- **Space keys.** A shared notebook has its own random space key, wrapped separately for each member's public key: an ephemeral ECDH exchange, then HKDF, then AES-GCM.
  - Notes in it are encrypted with the space key, with additional data `space:<spaceId>:item:<id>`, so ciphertext can't be moved between spaces.
  - Attachments use v2 file keys wrapped by the space key and live under `spaces/<spaceId>/` in R2.
- **Removing someone** rotates the space key.
  - New edits use the new key, and the next member to open each note re-encrypts it in the background.
  - The server refuses writes under the old key version.
  - The removed member already saw the old content, but sees nothing new.

**Data.** New tables:

- `user_keys`
- `spaces`
- `space_members`: role, wrapped space key, added by
- `space_items`: the same columns as `notes`, plus `updated_by` and `key_version`

Pin, archive and order stay personal, in `space_item_flags`. Trash is shared.

Every space request checks membership in the same query. Viewers can read but the Worker refuses their writes.

**Sync and live updates.**

- The sync engine learns to sync several collections (your notes plus each space), each with its own key, reusing the outbox, merge and conflict copies.
- After a write to a space, the Worker notifies each member's existing live-sync object, so no new Durable Object class is needed for a handful of people.

**What you'd see.**

- **Share with people** in the note menu.
- Avatars (initials) on shared cards, and "Edited by Alex · 2 min ago".
- Shared notebooks appear as categories with a people icon.
- **Leave** and **Remove member**.

**What the server learns.** Who shares with whom, and who edited what and when. Never content. `SECURITY.md` gets a section on this.

**Later, if merging on save isn't enough: real-time co-editing.**

- Use a Yjs document per note.
- A Durable Object per space relays and stores encrypted updates, which clients compact into encrypted snapshots.
- Add live cursors and "Alex is typing".
- This is a big step. Try the merge-based version with live updates first; most edits don't collide.

**Files.** New: `worker/spaces.ts`, `migrations/0008_spaces.sql`, `packages/client/src/keys.ts` (identity keys, wrapping), `src/lib/sync/spaces.ts`, `src/components/ShareWithPeopleDialog.tsx`, `src/components/Members.tsx`. Changed: `src/lib/sync/engine.ts`, `src/lib/vault.tsx`, `worker/live.ts`, `worker/backups.ts`, `src/lib/attachments.tsx` (a deleted note must not delete files other members still use), `SECURITY.md`. Tests: wrap/unwrap between two users, removal and rotation, viewer write refused, membership checks, merges between users.

---

## Questions to settle before building

1. **The name.** Keep "NoteFlare", or rename now that it holds bookmarks and files? A rename changes the logo pick (see [branding/](../branding/)). Storage keys such as `noteflare:…` and the `nf_` token prefix would stay, so nothing on your devices is lost.
2. **Bookmark titles.** Is it OK for the Worker to see a URL at the moment you save it, so it can fetch the title and icon? Otherwise titles are typed by hand.
3. **linkding browser extension.** Is it needed, or are a bookmarklet, the Android share sheet and an iOS Shortcut enough?
4. **Share hostname.** Is `share.mallownetwork.com` fine? It needs one more route in `wrangler.jsonc` and no Access application.
5. **Upload cap.** 250 MB per file is fine for R2, but the free 10 GB fills after about 40 such files. Is a storage total and warning in Account enough?
6. **Who shares notes**, and how many people? Is merge-on-save with live updates good enough, or is real-time typing together a must?
