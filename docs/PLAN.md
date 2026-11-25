# Feature plan

Status: **everything planned in sections 0–7 is built** (2026-11-24); [push reminders](#8-push-reminders) are open (2026-11-25). Written 2026-11-23 against version 0.10.0 as a plan; each section now starts with what was built, how it differs from the plan, and what's still left. The rest of each section is the plan as written, kept for the reasoning behind it.

| # | Feature | Size | Status |
| --- | --- | --- | --- |
| 0 | [Fix first](#0-fix-first) (from the code review) | S–M | Done |
| 1 | [Categories](#1-categories) | M | Done, leftovers too |
| 2 | [Bookmarks, managed like linkding](#2-bookmarks-managed-like-linkding) | L | Done, leftovers too |
| 3 | [Bigger uploads (250 MB) and animated media](#3-bigger-uploads-and-animated-media) | L | Done, leftovers too |
| 4 | [File share links with download counts and expiry](#4-file-share-links) | M | Done, leftovers too |
| 5 | [Notes shared with other people, editable by all](#5-shared-notes-for-several-people) | XL | Done, real-time co-editing too |
| 6 | [Protected notes](#6-protected-notes) | M | Done |
| 7 | [Navigation](#7-navigation) | S | Done |
| 8 | [Reminders that ring when NoteFlare is closed](#8-push-reminders) | M–L | **Open** |

Sizes are rough: S is a day or two, M about a week, L two to three weeks, XL a month or more of evenings.

**Open:** [push reminders](#8-push-reminders) (added 2026-11-25). Everything else is built (2026-11-24). The last items were sharing older attachments and streamed saves on the public page (section 4), importing into a shared notebook and real-time co-editing (section 5), and the attachment clean-up gap (section 0). Live editing of your own notes between your devices, and others' selections shown in the text, followed as extras (section 5).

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

Put every public page on its own hostname, `share.mallownetwork.com`:

- It's the same Worker, chosen by `Host`.
- It has no Access application, so there's no path-based Bypass rule on the main hostname.
- It has no cookies and no service worker.
- Its CSP is strict.

Then a bug in a file preview can't reach the vault. Existing `/s/…` links on the main host keep working.

---

## 0. Fix first

**Done (2026-11-23).** All seven are fixed, each with tests (see the changelog). (The 10 MB cap noted here at the time went with section 3's chunked uploads.)

The part that remained, attachment clean-up not seeing a note that uses the same image and exists only on another device, is done too (2026-11-24): a deleted attachment is kept, still encrypted, for 30 days (`retired_objects`). After loading, each device asks which of its deleted attachments are still kept and keeps the ones its notes (the trash included) still use, without saying which notes; the daily cron removes the rest. Kept-for-deletion files don't count against the storage limit.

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

**Done (2026-11-23).** As planned, with these differences and leftovers:

- A category works as a scope rather than a separate view. Choosing one narrows Notes, labels, reminders and Archive to it and its subcategories; Trash stays global. A new note starts in the current category.
- Categories sorted by name at first; a manual order came with the leftovers below.
- Leftovers done (2026-11-24):
  - Drag a card (or a bookmark) onto a category in the sidebar, or onto Uncategorized; Undo puts it back.
  - Front matter carries `category: Work/Clients` (or a list, when a name has a slash in it). The export writes it; the import makes category items from it, which a restore already knew how to match by name. A file with a category in its front matter doesn't also get its folder as a label.
  - Import → "Import a Markdown folder, folders as categories": the first folder level becomes categories, the second subcategories, anything deeper a label. Dropping a folder still makes labels.
  - **Your own order** (done 2026-11-24): drag a category onto another at the same level, or Move up / Move down in its ⋯ menu. The order is an encrypted field, `order`, on the category, merged like the other small fields. A level stays by name until its first move, which numbers all of it; a category made later goes at the end.
- Already in: Markdown export writes one folder per category, and restoring an encrypted backup matches categories by name.
- The "item kinds" groundwork is in. Paged initial sync shipped with bookmarks.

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

## 2. Bookmarks, managed like linkding

**Done (2026-11-23).** As planned, with these differences and leftovers:

- Bookmarks have their own view, a chip next to Archive and Trash, and share the trash with notes. A category scopes them as it does notes, and the sidebar counts what the view lists.
- The Worker reads the page's `<head>` with a small parser instead of `HTMLRewriter`. Only the head matters, and the parser can be tested without the Workers runtime.
- The page is read while you type the link, not on save, so you see the title before you save. It never overwrites a field you typed. When it fails (offline, a blocked or slow site, the demo), you fill in the title yourself.
- The browser redraws the site's icon as a 64 px PNG before encrypting it. Any format a browser shows (ICO, SVG) is stored as a plain image, and nothing from the site ever runs. Bookmarks of one site share one stored icon.
- A second home-screen shortcut, New bookmark, opens a blank one.
- Encrypted backups include bookmarks. A restore matches them by link, so two pages with the same title both come back and a second restore adds nothing. The Markdown export leaves them out.
- At 10 000 bookmarks: about 0.5 s to decrypt them all (measured in Node; a phone is slower), 5 ms per search and 12 ms per duplicate check. Unlock still decrypts everything up front. Revisit if that gets slow on a phone.
- Leftovers done (2026-11-24):
  - **Cards** with the page's preview image. `/api/unfurl` takes `image: true` and then also fetches `og:image` (or `twitter:image`): PNG, JPEG, GIF, WebP or AVIF only, at most 2 MB, with the same guard rails as the page. The browser draws it at most 800 px on its longest side as WebP (JPEG where it can't), encrypts it and stores its id in `bookmark.image`. List or cards is remembered on the device.
  - **Filter by site**: the site under a title narrows the list to it.
  - **Saved copies of pages.** `/api/unfurl` with `page: true` sends the page's HTML back (the 1 MB it already reads). The browser rebuilds it into a new document from a short list of plain tags (text, headings, lists, quotes, code, tables, links made absolute) and drops the rest: scripts, styles, forms, frames and pictures, which would load from the site. It's encrypted like an attachment (`bookmark.copy`, `copiedAt`) and shown in a sandboxed frame with no scripts. Saving again replaces it. A **Wayback Machine** link is in the same menu.
  - The preview and the copy are deleted with the bookmark, and replacing either deletes the old one.
- More leftovers done (2026-11-24):
  - **Select several** on the bookmarks list: tags, category, read or read later, archive, trash, each with Undo. It picks among the bookmarks the list shows after its filters.
  - **Move to another notebook** from a bookmark's ⋯ menu. It stays a bookmark, and its icon, preview and saved copy are copied under that notebook's key.
  - **Export for a browser**: Export and backup → Download bookmarks (.html), the Netscape format, with categories as folders and tags, dates, read-later and notes in the attributes linkding reads.
  - **Pictures in saved copies.** The app lists the copy's pictures (not tracking pixels or inline data), `POST /api/unfurl/images` fetches up to 12 with the usual guard rails (pictures only, 1.5 MB each, 8 MB in all), and the browser draws each again (at most 1200 px) into the copy as a `data:` URL. Reading the copy still loads nothing from the site.

**Goal.** Add, store and manage links the way linkding does, inside the same encrypted vault. Nothing is imported from linkding: bookmarks start fresh here. It covers:

- save a link with a title, description, notes and tags
- read-later (unread)
- archive
- fast search
- bulk edit
- capture from the desktop browser and the phone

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
- It runs automatically on every save, and you can edit what it fills in. Trade-off: the Worker sees the URL at the moment you save. It doesn't store it.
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
- **Not planned:** the linkding browser extension or a linkding-compatible API. They expect the server to read and search bookmarks, which an end-to-end encrypted vault can't do.

**Later, optional: archived copies.** Save a copy of the page as an encrypted file: the Worker's fetched HTML, without scripts. Or offer an opt-in link to the Internet Archive, as linkding does.

**Scale.** Bookmarks pile up over the years, and all of them are decrypted at unlock along with the notes. Test with 10 000 generated items. If unlock gets slow, decrypt bookmarks in the background after the notes. Paged initial sync (foundations) is a must here.

**Files.** New: `src/components/Bookmarks.tsx`, `BookmarkEditor.tsx`, `src/lib/bookmarks.ts` (normalize, dedupe, search), `worker/unfurl.ts`. Changed: `src/lib/launch.ts`, `public/manifest.webmanifest`, `Notebook.tsx` (the tab), i18n, `SECURITY.md` (the unfurl trade-off). Tests: URL normalization and duplicates, search, unfurl guard rails.

---

## 3. Bigger uploads and animated media

**Done (2026-11-23).** As planned, with these differences and leftovers:

- The file's wrapped key and encrypted header are kept in the R2 object's own metadata as well as in the `files` table. The object alone is enough to read the file back. The table tracks uploads and keeps a second copy; deleting is immediate, as before, once the server has confirmed the note is gone.
- Saving a file decrypts it as it downloads: straight to disk with `showSaveFilePicker` (Chrome, Edge), elsewhere into a Blob built chunk by chunk, which browsers move to disk when it is large. Streaming through the service worker isn't built.
- A part that fails on the network is sent again three times (after 1, 3 and 8 s). Closing the tab abandons the upload; the daily cron removes what it stored.
- Images and videos up to 50 MB show in the note; larger ones are file chips. Video means MP4 and WebM.
- Thumbnails, still frames and bookmark icons stay small v1 blobs.
- Account → Storage shows the meter. It counts by listing R2 (up to 20 000 objects; past that it says the total is low).
- The upload tile shows a percentage, with cipher text that thins out over the blurred preview as parts arrive. There is no separate tray with pause and resume.
- The Markdown export is built in memory, so it leaves out files over 100 MB (and anything past 500 MB in all) and says so.
- Found on the way: Chromium's renderer crashed laying out a skipped (`content-visibility: auto`) card holding tall media next to another card. Cards with images or video now always render.
- Leftovers done (2026-11-24):
  - **Pause and resume.** The tile's pause button holds the upload between parts.
  - **Finishing after a reload.** After each part the app keeps, in `localStorage`, the file id, its wrapped key, the encrypted header, the part size and the parts sent (no name: that's inside the header). Opening the note offers to finish: pick the same file (same name and size) and only the rest is encrypted and sent. The same key and chunk numbers give the same ciphertext, so the new parts fit the old ones. Offered for 20 hours; the cron drops unfinished uploads after 24.
  - **Streaming saves without a save picker** (Firefox, Safari), from 32 MB: the page decrypts and posts each chunk to the service worker, which answers a one-time `/__download/<id>` request from a hidden frame with the stream, asking for one chunk at a time. If no worker is in control (first visit, private mode, an old worker), the file is built in memory as before. Checked in Chromium with the picker removed; not yet tried in Firefox or Safari themselves.
  - **Animated AVIF**: an `ftyp` box with the `avis` brand.
  - **A limit for each person**: `MAX_STORAGE_MB_PER_USER`, unset by default. Usage is your R2 prefix plus the files you added to shared notebooks, counted by listing at most once an hour (`storage_usage`) and raised by each upload in between; a delete marks it for recounting. A new file counts in full when it starts. Over the limit, the Worker answers 507 `quota_exceeded`. Account → Storage shows the allowance.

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
- **Limits.** `MAX_UPLOAD_MB` (250) in `wrangler.jsonc`, reported by `/me`. Account → Storage shows the total used against R2's free 10 GB, and warns from 8 GB.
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

**Done (2026-11-23).** As planned, with these differences and leftovers:

- A password makes the link key with **PBKDF2-SHA256** (600 000 rounds), not Argon2id. The public page is a single self-contained HTML file, and WebCrypto does PBKDF2 without extra code. Anyone holding the link can still guess passwords offline at that speed, so a password should be long.
- The owner keeps a copy of each link key, sealed under the data key, so **Copy** works later on the Shared links screen. Note links made from now on keep one too; older note links can't be copied again.
- Expiry and limit are presets: 1 hour to never, and 1, 5, 10 or no limit. **Shared links** can add 7 days to any link.
- Download tickets live in D1 (`file_share_tickets`, 6 hours each). Visits go to `share_events` (country and browser family, no IP), and the screen shows the latest 200 per link.
- The Worker now runs first for every request, so the share host can refuse the app. The main host hands everything that isn't the API to the static assets. Each page load now counts as Worker requests.
- New note links point at the share host too. Old `/s/…` links on the main host keep working.
- Leftovers done (2026-11-24): **Date…** (the end of a day up to a year ahead) and **Other…** (1 to 10,000 downloads) beside the presets; the Worker already checked both ranges. Images in an open note have a share button on their corner.
- Last leftovers done (2026-11-24):
  - **Older one-piece attachments** can be shared: the app saves the file again in the chunked format, points your notes at the copy (keeping the link's size and small-version details) and deletes the original, then shares the copy.
  - **Streaming saves on the public page** in Firefox and Safari, from 32 MB: the page registers a download-only service worker, `/f/sw.js` (scope `/f/`, the share host's only one), and hands it the decrypted chunks, which it serves to a hidden frame as `/f/__download/<id>`. The page's policy adds `worker-src 'self'` and `frame-src 'self'`.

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

**Done (2026-11-24)**, in three parts:

1. **Keys and storage: done (2026-11-23).**
   - Identity keys are made on the first unlock and shown under Account → Your key.
   - Spaces, members, roles and the key rotation that removes members are in place on the Worker, with every write checked against role and key version.
   - Rotation keeps a key chain: each new key seals the previous one, so remaining members read old notes before they're re-encrypted, without wrapping every old key for every member.
   - Removing someone happens only through a rotation. Leaving marks the space for the owner's app to rotate.
2. **Sync: done (2026-11-23).**
   - Each space runs the same engine as your own notes: outbox, offline queue, three-way merges and conflict copies. It gets the space's key (reading older keys from the chain) and its own on-device database. Sign-out deletes those databases too.
   - A pin, archive or order change goes to the personal flags route and doesn't count as an edit for the others.
   - An app still on an old key re-encrypts and sends again when the server says the key moved on. After a move, an editor's app saves old notes again under the new key.
   - The owner's app moves a space to a new key on its own after someone leaves.
   - **Live updates** reach each member through their own Durable Object, tagged with the space, instead of a new Durable Object per space. A per-space Durable Object can come with real-time editing, which needs one anyway.
3. **Screens: done (2026-11-24).**
   - A **Notebooks** list sits above the categories: My notes, then each shared notebook (an eye marks the ones you can only view). On phones it's in the drawer (see 7. Navigation).
   - Opening one switches the whole board to it. Its categories, labels, bookmarks, archive and trash are its own; a banner names it, who it's shared with and your role, with **People**.
   - **People**: everyone can check any member's key fingerprint. The owner adds someone by address, is shown that person's fingerprint to compare before adding them as editor or viewer, changes roles, and removes people (which moves the notebook to a new key). Others can leave. The owner can rename it or delete it for everyone.
   - **Move to notebook** on a note's actions moves it into a shared notebook, or back to My notes: a copy there, the original to the trash, with Undo.
   - Cards and the editor say **Edited by** whoever changed a note last, when that isn't you.
   - Viewers get a read-only editor, no New note, Select or category changes. Their pin, archive and order still work (they're personal), and Copy puts a note in their own notes.
   - You get a notice when someone adds you, and when you've been removed; the board goes back to your notes.

**Changed from the plan.**

- Shared notebooks are a list of their own, not categories with a people icon: each one has its own categories, so they sit a level above.
- There's no "Share with people" on a single note. You move it into a shared notebook, which can hold one note.
- Cards say "Edited by alex" (the part of the address before the @), without avatars.

**Leftovers done (2026-11-24).**

- **Attachments.** Uploads take `?space=<id>`: owners and editors only. The file key is wrapped by the notebook's key and the object lives under `space:<id>/` in R2, recorded in `space_objects` (who added it, when). Members read it through their membership; the app tries the notebook keys it holds when your own doesn't open a file. Moving a note in or out copies its files under the other key. Deleting the notebook deletes its files.
- **Reminders.** Owners and editors can set them; they ring for whoever has the app open, like any reminder.
- **Backups.** Your backup (downloaded and daily) carries the notebooks you're in, still encrypted: the items, the notebook's key wrapped for you, its key chain, and your wrapped identity key, so the backup's data key alone opens them. Restoring one you can still edit puts its notes back into it; otherwise they go into your own notes, in a category named after it. Files aren't in backups, so a restored copy of a deleted notebook has no images.

- **Import** (done 2026-11-24) goes to the notebook that's open: a shared one you can edit (its images stored as the notebook's) or Protected while it's open. From one you can only read, it goes to your own notes.

**Real-time co-editing: done (2026-11-24)**, as planned below, with these details:

- **The document.** A note's title and body are a Yjs document. On the server it's a list of encrypted entries in `space_updates` (0013): one `seed` (the note's text, accepted once per session in a single conditional insert), `update`s (batches of edits, sent about 120 ms after typing stops), and `snapshot`s that replace every entry up to a point (the writer stores one every 200 entries). Each entry is AES-GCM under the notebook's key with additional data `space:<id>:item:<id>:live:<session>:doc`; cursors use `…:aware` and aren't stored.
- **Sessions** (added with the follow-ups below). A note is live only while two or more apps have it open, at least one able to edit. The room starts a session when the second app opens the note and ends it when one is left; each session starts with an empty document, seeded from the text the first app has then, and what it stored goes when it ends. Writes name their session, and the room refuses one for a session that's over, so nothing from an earlier session gets into the next. Alone, the editor saves as it always did.
- **The room.** One Durable Object per shared notebook (`SpaceRoom`, hibernating WebSockets), not per note. The Worker checks membership and passes the role and key version with the connection. The room stores an edit before relaying it, refuses writes from viewers and under an old key, and closes everyone's socket when a role, the key or the members change, so each reconnects with the access it has now.
- **The writer.** The first editor to open a note saves its text back to the item (`format: 'yjs'`, with `yhash`, a fingerprint of that text), so cards, search, backups and older apps keep working; the next editor takes over when it leaves. The others save everything but the text. The seed is built in a separate document and applied only once the server took it, so two apps never both seed a note.
- **Edits made elsewhere** (offline, in an app that couldn't reach the room, or by an older app) reach the item the ordinary way. The writer tells them from its own saves by the fingerprint and merges them in, line by line, against the text they started from; where both changed the same lines it makes a conflict copy, as before. Text typed before the document loaded is merged in the same way. When both sides of a sync clash are live, the merge takes this side's text: the live document already merged them.
- **In the editor:** "Live", who else is here, who is typing, and their cursors in the text with their names. When the room can't be reached the editor works as before.
- **Follow-ups, done (2026-11-24):**
  - **Your own notes between your devices.** The same room and document, for notes in your own notebook: one room per person (`/api/live/notes`), the entries in `note_updates` (0014) under your data key with additional data `note:<id>:live:<session>:doc`. They go when the note is deleted for good or moved to Protected (Protected notes aren't edited live), and a daily clean-up takes any left over. Snapshots go through the room now, inside the session, instead of a separate request.
  - **Others' selections** show as a box tinted in their color, under their cursor. Your other devices are labelled "Your other device", and the editor says "Also open on another of your devices".
  - **Merging.** A clash is merged line by line unless both sides are saves of a live document (`format: 'yjs'` with a fingerprint that fits the text). An old stamp on an edit made elsewhere no longer counts as live, and saves made outside a session drop it.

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
- Each space gets its own Durable Object from the start. For now it only tells members' open apps which notes changed. Later it becomes the relay for real-time editing, so the live path doesn't have to be rebuilt.

**What you'd see.**

- **Share with people** in the note menu.
- Avatars (initials) on shared cards, and "Edited by Alex · 2 min ago".
- Shared notebooks appear as categories with a people icon.
- **Leave** and **Remove member**.

**What the server learns.** Who shares with whom, and who edited what and when. Never content. `SECURITY.md` gets a section on this.

**Real-time co-editing (the plan; done, see above).** Merge on save ships first. Real-time comes after, without migrating any notes:

- **Built in from the start:**
  - Each shared note's payload carries `format: 'text'`.
  - `space_items` keeps the note's full encrypted text as the source of truth.
  - The space's Durable Object already exists.
- **Added later:**
  - A note switches to `format: 'yjs'` the first time someone opens it for live editing. Its Yjs document starts from the current text.
  - From then on, encrypted Yjs updates go through the space's Durable Object and into a `space_updates` table. Clients compact them into an encrypted snapshot in `space_items`.
  - Live cursors and "Alex is typing" come with it.
  - Older clients still read the last snapshot's text.

**Files.** New: `worker/spaces.ts`, `migrations/0008_spaces.sql`, `packages/client/src/keys.ts` (identity keys, wrapping), `src/lib/sync/spaces.ts`, `src/components/ShareWithPeopleDialog.tsx`, `src/components/Members.tsx`. Changed: `src/lib/sync/engine.ts`, `src/lib/vault.tsx`, `worker/live.ts`, `worker/backups.ts`, `src/lib/attachments.tsx` (a deleted note must not delete files other members still use), `SECURITY.md`. Tests: wrap/unwrap between two users, removal and rotation, viewer write refused, membership checks, merges between users.

## 6. Protected notes

**Done (2026-11-24).**

**What.** Mark notes as private: they move into **Protected**, which isn't on the board, in search, labels, reminders or the image library. It opens only after you enter your passphrase or use a passkey again, and locks again when you leave it, after 5 minutes without activity, after a minute in the background, and with the app.

**Decision: re-check, same key.** Protected notes are encrypted with your data key, under their own additional data (`protected:<id>`). The other option was a second key that only your passphrase (and passkeys enabled for it) can open. It would also stop someone who can run code in your unlocked app. But each passkey would need a one-time passphrase step, and resetting your passphrase with the recovery code would lose protected notes unless that code was entered when Protected was set up. The re-check works with every passkey and the recovery code; it stops anyone using your unlocked app, not someone with dev tools in it. `SECURITY.md` says so.

**How.**

- **Server.** A table of its own, `protected_notes` (`0009_protected.sql`), with the same rows and routes as notes under `/api/protected`, for the web app only: API tokens get 403. Its trash empties after 30 days like the notes trash, and the daily backup includes it, still encrypted.
- **Moving.** `POST /api/protected/move` moves a note between your notes and Protected in one transaction, so it can't end up on both sides or neither. The note keeps its id, attachments, flags, position and creation time. Moving into Protected ends its public links. A note with unsaved changes, or one changed on another device, isn't moved. Moving in works while Protected is locked (the note was on the board already); Undo moves it back.
- **App.** Protected runs the same sync engine as your notes, with its own database on the device (`noteflare-protected`, deleted at sign-out). Nothing is fetched or decrypted before the re-check (`vault.verify`). Live updates tell an open Protected to pull.
- **Inside Protected** everything works as in your notes (categories, labels, bookmarks, attachments, archive and trash), except reminders and public links. Notes leave Protected only to your notes, never straight to a shared notebook.
- **Backups** include protected notes, still encrypted, whether Protected is open or not. Restoring puts them back into Protected when it's open, and says how many are waiting when it isn't.

## 7. Navigation

**Done (2026-11-24).** As notes gained bookmarks, images, shared notebooks and Protected, the top row held too much.

- **Sidebar.** At the top: Notes, Bookmarks, Reminders (when there are any) and Images. Then Notebooks (My notes, Protected, shared ones) and Categories. Archive and Trash are at the bottom. Places apply to the notebook that's open.
- **☰** shows or hides the sidebar on wide screens, and opens the same list as a drawer on phones.
- **The top row** has only labels, as filters on Notes, and only when there are labels.
- **A page title** says where you are ("Work / Notes", "Archive").
- **The account menu** is grouped under Your data, Security and App. New shared notebook lives in the sidebar.
- The category and notebook chips in the filter row are gone; the drawer replaces them on phones.

---

## 8. Push reminders

**Open (2026-11-25).** Reminders only ring while NoteFlare is open in a tab or window (`src/lib/reminders.ts` checks the notes on the device every so often). The reminder menu and the empty Reminders view say so. Nothing is built for this yet.

**Why it isn't simple.** A reminder's time is inside the note's ciphertext, so the server can't see when one is due, and so can't send a push at the right moment. That's the same promise as everything else: the server doesn't learn what you're doing with your notes.

Ways it could be done, with what each costs:

- **Tell the server only the time.** The app registers a Web Push subscription and sends the server each reminder's time (not the note, not its title) with a random id. A scheduled Worker sends an empty push when one is due; the service worker wakes, decrypts the notes it keeps and shows the title. The server learns when your reminders are and how many there are. This is new metadata, so SECURITY.md's table would need a row, and it should be something you turn on.
- **Coarse times.** As above, but rounded to the hour, with the service worker checking the notes when it wakes. Less precise, less to learn from.
- **Wait for the platform.** Notification Triggers (show a notification at a time, offline, with no server) never shipped beyond an origin trial. If a browser ships something like it, it would need no server at all.

What's needed whichever way: a service worker that can decrypt without the app open (the data key is only in memory today, so the push would have to show a generic "You have a reminder" until you unlock), the Web Push keys (VAPID) as a secret, a table of subscriptions, and a migration.

---

## Decisions (2026-11-23)

1. **Name:** keep NoteFlare. **Logo:** C, the card stack, now applied; see [branding/](../branding/).
2. **Bookmark titles and icons:** fetched automatically by the Worker on every save, like linkding. The Worker sees the URL at that moment and doesn't store it.
3. **Capturing links:** a bookmarklet on desktop, the share sheet on Android, an iOS Shortcut. No linkding extension or linkding-compatible API.
4. **Public links:** served from `share.mallownetwork.com`, with one more route in `wrangler.jsonc` and no Access application on it.
5. **Upload cap:** 250 MB per file, with a storage meter in Account that warns as the free 10 GB fills.
6. **Shared notes:** merge on save first, real-time co-editing later. Storage and the live path are designed so real-time needs no migration (see section 5).
7. **No import from linkding.** Bookmarks start fresh.

## UX review fixes (review of v0.10.0)

The UX/UI and functionality review of `620d5a5` listed 33 issues. Most were fixed by the pull requests that followed it (#20, #23, #25, #26); this round closed the rest. Per-issue status is in [UX-FIXES.md](UX-FIXES.md).

- **Reminders that ring with the app closed**: content-free Web Push (`worker/push.ts`, migration `0016_push.sql`, a minute cron), opaque per-reminder tokens inside the encrypted note, an "Overdue reminders" panel after unlocking, and honest copy when notifications are off or push isn't set up.
- **Family sharing that finishes**: pending invites that survive reloads and turn into "Add now" (migration `0017_space_invites.sql`), key verification made optional ("Not verified" / Verify now with a four-word phrase), a one-time "shared with you" notice, and a picker to move notes into a new notebook.
- **Safer and easier editing**: Delete forever with an 8-second Undo, a Markdown format bar, a six-button phone toolbar with Reminder and Take a photo.
- **Finding things**: every-word and phrase search with better accent folding, scope shown with "Search everywhere", and "Search all notebooks".
- **Layout**: Take a note bar instead of a desktop FAB, a compact list view, a calmer header with a sync details menu, a three-action card row on desktop and long-press select on touch.
- **Speed**: the lock screen loads about half the JavaScript (languages, the highlighter, import readers and rare dialogs load on demand); the unlock animation is lighter and skipped on low-end devices, with `scripts/unlock-smoke.mjs` to catch crashes.

Still open: the 250 KB lock-screen budget from the review isn't reachable while the app uses React DOM (about 207 KB minified on its own); the lock screen needs about 456 KB (≈145 KB gzip) today.

