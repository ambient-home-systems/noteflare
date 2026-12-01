# Feature plan

Status: **everything planned in sections 0–7 is built** (2026-11-24); [push reminders](#8-push-reminders) are open (2026-11-25). Sections 9–19 were added on 2026-11-30: [version history](#9-version-history), [links between notes](#10-links-between-notes), [Outline](#11-outline), [find and replace](#12-find-and-replace), the [quick switcher](#13-quick-switcher), [sort and filter](#14-sort-and-filter), [diagrams and math](#15-diagrams-and-math), [templates](#16-templates), [merge notes](#17-merge-notes), [print and export](#18-print-pdf-and-single-note-export) and the [share link additions](#19-share-link-additions) are built (2026-11-30): everything in the next batch is built; see [The next batch](#the-next-batch). Written 2026-11-23 against version 0.10.0 as a plan; each section now starts with what was built, how it differs from the plan, and what's still left. The rest of each section is the plan as written, kept for the reasoning behind it.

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
| 9 | [Version history](#9-version-history) | M | Done |
| 10 | [Links between notes, and backlinks](#10-links-between-notes) | S–M | Done |
| 11 | [Outline](#11-outline) | S | Done |
| 12 | [Find and replace in a note](#12-find-and-replace) | S | Done |
| 13 | [Quick switcher](#13-quick-switcher) | S | Done |
| 14 | [Sort and filter](#14-sort-and-filter) | S | Done |
| 15 | [Diagrams and math](#15-diagrams-and-math) | S–M | Done |
| 16 | [Templates](#16-templates) | S–M | Done |
| 17 | [Merge notes](#17-merge-notes) | S | Done |
| 18 | [Print, PDF and single-note export](#18-print-pdf-and-single-note-export) | S–M | Done |
| 19 | [Share link additions](#19-share-link-additions) | S each, pictures M | Done |

Signing in without Cloudflare Access (a passkey or the passphrase signs in and unlocks in one step) is planned in its own file: [LOGIN-PLAN.md](LOGIN-PLAN.md) (2026-12-01, not started).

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

**Open (2026-11-25); not decided (2026-11-30).** Reminders only ring while NoteFlare is open in a tab or window (`src/lib/reminders.ts` checks the notes on the device every so often). The reminder menu and the empty Reminders view say so.

Whether NoteFlare should do this at all hasn't been decided. Code for the first way below came in with the UX review fixes (`worker/push.ts`, migration `0016_push.sql`, a cron every minute). It does nothing until the `VAPID_*` secrets are set, and they haven't been, so it isn't in use. If the answer is no, that code and its table can come out.

**Why it isn't simple.** A reminder's time is inside the note's ciphertext, so the server can't see when one is due, and so can't send a push at the right moment. That's the same promise as everything else: the server doesn't learn what you're doing with your notes.

Ways it could be done, with what each costs:

- **Tell the server only the time.** The app registers a Web Push subscription and sends the server each reminder's time (not the note, not its title) with a random id. A scheduled Worker sends an empty push when one is due; the service worker wakes, decrypts the notes it keeps and shows the title. The server learns when your reminders are and how many there are. This is new metadata, so SECURITY.md's table would need a row, and it should be something you turn on.
- **Coarse times.** As above, but rounded to the hour, with the service worker checking the notes when it wakes. Less precise, less to learn from.
- **Wait for the platform.** Notification Triggers (show a notification at a time, offline, with no server) never shipped beyond an origin trial. If a browser ships something like it, it would need no server at all.

What's needed whichever way: a service worker that can decrypt without the app open (the data key is only in memory today, so the push would have to show a generic "You have a reminder" until you unlock), the Web Push keys (VAPID) as a secret, a table of subscriptions, and a migration.

---

## The next batch

**Open (2026-11-30).** Sections 9–19 came out of a review of [EdgeEver](https://github.com/tianma-if/edgeever) (commit `b3d0daf`), a notes app whose server reads every note. Each section says what EdgeEver does, then how the same thing works here with the server still seeing only ciphertext. EdgeEver is AGPL-3.0 and NoteFlare is MIT: these are ideas rebuilt from scratch, and none of its code is used.

Left out on purpose (2026-11-30): shrinking pictures before upload, and more importers (Notion, Joplin, flomo, SiYuan).

What the eleven have in common:

- **Notes stay Markdown.** Links, diagrams and formulas are written in the body in forms other Markdown apps read, so an export stays useful without NoteFlare.
- **Nothing readable outside the vault.** A choice kept on the device (`noteflare:*` in `localStorage`) may hold ids and settings, never titles, headings or text.
- **New libraries load when first used**, in files of their own. The lock screen loads nothing more than today.
- **Shared links have their own renderer** (`src/share/renderMarkdown.ts`), so each feature says what a public page shows.
- **Only two need the server to change:** version history (9) and three of the share link additions (19). The rest are in the app alone, with no migration.

Suggested order: 9 first, because it is the only one that protects data. Then 10. Then 11, 12 and 13 together, since they share the heading and find code. Then 14, and 15–19 in any order.

---

## 9. Version history

**Done (2026-11-30).** Size M.

**What was built.** As planned below: **Version history…** in the editor's More menu (your notes, Protected, shared notebooks, viewers too, and the demo) lists versions by day and time, shows one as it was or as **Changes** against the note now (lines removed since in red with `−`, added since with `+`, long unchanged runs folded), and offers **Restore this version** (with Undo), **Copy to a new note**, **Delete this version** and **Delete all earlier versions**. Server: `migrations/0018_revisions.sql`, `worker/revisions.ts` (the copy on save, the routes, deletes, the daily thinning and recount), with thin call sites in `worker/index.ts` and `worker/spaces.ts`. App: `keep` in `src/lib/sync/engine.ts`, `src/lib/revisions.ts`, `src/lib/textDiff.ts`, `src/components/VersionHistoryDialog.tsx` (its own chunk). Storage → "Earlier versions of notes". Tests: `tests/revisions.test.ts` (in `test:critical`), and additions to the sync, shared-notebook sync, demo and note-actions tests.

**How it differs from the plan** (decided while building it):

1. **A version is identified by the note version it holds** (the copy of a row at version 7 has id 7), not a random id. Keeping one is idempotent: a primary-key conflict means it is already kept.
2. **A "keep now" route**, `POST …/revisions { version }`, copies the current row whatever the 5-minute spacing. Restore calls it first, so the text a restore replaces is always kept; the restore itself is still an ordinary save.
3. **Thinning keeps the first version kept on each UTC day, not the last.** A version holds the note as it was *before* a save, so the first one kept on a day is the note as the previous day's editing left it; keeping the last would drop up to the final five minutes of each day. What you see is what was decided: one version a day, the note's last state that day. The cron thins the three whole days that ended at least a day ago, so a missed run heals itself.
4. **Two timestamps per version.** `saved_at` is when that content was last saved (the dialog shows it); `created_at` is when it was kept, by the server's clock (spacing, thinning and expiry use it).
5. **Two people per shared version.** `saved_by` (who saved that content, shown in the list) and `kept_by` (whose save kept it, whose storage it counts toward).
6. **`keep` is decided in the engine without decrypting anything**, from the title and text before the edits not yet queued, rather than from the outbox's `base`. Notes only, never bookmarks or folders; typing something and deleting it before the save sends none.
7. **Moving into or out of Protected asks first, only when the note has versions.** That move had no confirmation (a toast with Undo), so "the confirmation says so" became a confirm dialog shown only when there is history to lose. Moving several notes asks once.
8. **Storage for versions is its own column**, `storage_usage.revision_bytes`, beside the attachment count, because that count is rebuilt from an R2 listing and would overwrite it. `GET /storage` reports it as `versions`; `used` stays attachments.
9. **In a shared notebook the "who" shows once a version is decrypted** (the newest 50 open in the background), because a save by a live session's writer shows no name, and whether a save was live is inside the ciphertext.

**Left for later:** versions in backups, `keep` from the SDK and the CLI (their saves keep nothing yet), and the menu entry on cards.

The plan as written:

**What EdgeEver does.** On a save, its server keeps the note as it was before, at most once every 5 minutes, and shows a timeline with a line-by-line comparison against the note today. Restoring keeps the replaced state too.

**What.** **Version history…** in a note's More menu:

- A list of earlier versions by day and time, and in a shared notebook who saved each.
- Read a version as it was, or see **Changes**: the lines added and removed between it and the note now.
- **Restore this version** puts its title and text back as an ordinary edit. Labels, color, folder and reminder stay as they are now. The text it replaces becomes a version itself, so a restore can be undone.
- **Copy to a new note**, **Delete this version** and **Delete all earlier versions**, for the day a version holds something that shouldn't be kept.

**How, without the server reading anything.** The server already holds the previous ciphertext at every save, so nothing new is uploaded:

- The save request gets one optional field, `keep: true`. The app sets it when the title or text differs from the copy the edit started from (the outbox's `base`). Edits queued together keep it once set.
- With `keep`, the Worker copies the row it is about to overwrite into a revisions table, in the same D1 batch as the update. Both statements require the same base version, so a save that loses a conflict keeps nothing.
- Spacing is the server's: it skips the copy when the note's newest kept version is under 5 minutes old, by its own clock, as trash times already are. The first change after a quiet spell is always kept, so the state before an editing session survives.
- A kept version is the old ciphertext as it was, under the additional data it already had (`note:<id>`), so the data key opens it with no new format.

**Data.**

- `note_revisions`: user, scope (`notes` or `protected`), note id, revision id, ciphertext, iv, created time. Indexed by note and by time.
- `space_item_revisions`: the same, plus the key version and who saved it. After a key rotation, remaining members read older versions through the key chain they already have.
- Routes, web session only at first: list a note's versions (id, time, size, and who in a shared notebook), fetch one, delete one or all. The same under `/protected` and `/spaces/<id>/items/<item>`. Restoring is a normal save from the app, with no route of its own.
- **Kept for** (decided 2026-11-30): every version for a day, then the last of each day for 90 days. Versions go when their note is deleted for good. The daily cron does the thinning by time range, looking only at the day that just turned 24 hours old, so it never scans the whole table (D1 bills rows read).
- **Protected.** Moving a note into or out of Protected deletes its versions: the two sides use different additional data, and history left outside would defeat the move. The confirmation says so.
- **Move to another notebook** makes a copy there, so the history stays with the original in the trash.
- **Live editing.** A note edited live is saved back to its item by the writer, with `keep` like any save. Those versions are shown without a name, since the writer isn't always who typed.
- **Storage** (decided 2026-11-30): versions count toward a person's storage, beside their attachments.
  - Each row records its size. The person's total (`storage_usage`) goes up when a version is kept and is counted again once a day by the cron, after thinning, so nothing is summed on every request.
  - In a shared notebook a version counts for whoever's save kept it, as a file there counts for whoever added it.
  - A save is never refused over the limit, and neither is keeping a version: the history is the safety net. Being over the limit refuses new uploads, as today.
  - Settings → Your data → Storage shows "Earlier versions" as a line of its own.
- **Not in backups** at first: the daily and downloaded backups stay the size they are. The history is a safety net beside the backup, not part of it.
- **Offline.** Versions aren't kept on the device. The dialog needs a connection and says so.
- **Older apps, the SDK and the CLI** don't send `keep`, so their saves keep nothing until the SDK sets it.

**What the server learns.** Which saves changed a note's text, and how many versions of a note exist, how large and when. Never what changed. `SECURITY.md` gets a row.

**Files.** New: `migrations/0018_revisions.sql`, `worker/revisions.ts`, `src/components/VersionHistoryDialog.tsx`, `src/lib/textDiff.ts` (a line diff). Changed: `worker/index.ts` (the save route, Protected moves, deletes, the daily cron), `worker/spaces.ts`, `worker/files.ts` (storage counts versions), `packages/client/src/protocol.ts` (`keep`), `src/lib/sync/engine.ts`, `src/lib/sync/spaces.ts`, `src/lib/noteActions.ts`, `src/components/StorageDialog.tsx`, `src/lib/demo/server.ts`, i18n, `SECURITY.md`. Tests: kept on a text change and not on a pin; the 5-minute spacing; a conflict keeps nothing; deleted with the note; a Protected move deletes them; a viewer reads but can't restore; versions under an older notebook key still open; versions add to the storage total, and going over it refuses an upload but never a save.

---

## 10. Links between notes

**Done (2026-11-30).** Size S–M.

**What was built.** As planned below: `[[` in a note's text opens a picker at the caret (recently edited notes first, narrowed by title with search's accent folding, archived ones tagged, **Create a note titled …** when no note has that title); the format bar's Link button is a menu with **Web address** (Ctrl/⌘+K, as before) and **Link to note…**; pasting a note's address makes a titled link; **Copy link to note** in the editor's More menu and on cards; a click opens the note in the app (Back returns), Ctrl/⌘-click a new tab; links to a note in the trash or gone are muted and say so; **Linked from** under an open note; Markdown export writes relative paths and import turns relative `.md` links and wikilinks back into links; notes moved together keep the links among them. New: `src/lib/noteLinks.ts`, `src/components/NoteLinkPicker.tsx`. Changed: `NoteMarkdown.tsx`, `NoteEditor.tsx`, `Notebook.tsx`, `NoteActions.tsx`, `ShortcutsDialog.tsx`, `src/lib/editing.ts`, `noteActions.ts`, `exportNotes.ts`, `importMarkdown.ts`, `sync/engine.ts` (and where each engine is built: `notes.ts`, `protected.tsx`, `sync/spaces.ts`), `index.css`, i18n. No server change. Tests: `tests/noteLinks.test.ts`, and additions to the editing, router, export, import, sync, note-actions and share-page tests.

**How it differs from the plan** (decided while building it):

1. **Links are stored without the app's base and in one form**, `noteHref(ref)`, whatever was pasted or parsed (`/archive/note/<id>?q=x`, `/notes/<id>`, `/protected/notes/note/<id>`, an absolute address of this deployment). A link into Protected is `/nb/protected/notes/note/<id>`, the router's own form. The rendered link adds the base, so a new tab works in the demo too.
2. **The picker lists the open notebook's notes only** (notes, not bookmarks or folders; not trashed; not the note being edited). That keeps Protected titles out of everything outside Protected by construction. Links to other notebooks are made by pasting an address.
3. **The picker is driven from the textarea.** Focus never leaves the text; the query is what sits between `[[` and the caret, so typing, the format bar and phones share one mechanism, and picking is one native edit (Ctrl+Z undoes it, live co-editing sees ordinary typing). Esc closes the list as the top layer and leaves `[[text` in the note; the note stays open.
4. **`[[` doesn't open the picker inside code or right after `!`**: `[[ -f x ]]` is common shell in notes, and `![[` would make an image.
5. **A muted link says its state in words**, "(in the trash)" or "(no longer here)", since a tooltip doesn't work on touch or for screen readers. A link whose target can't be judged yet (loading, or Protected closed) looks like any link.
6. **A link to a note in the trash opens it** (read-only, with Restore, as the editor already shows one); a link to one that's gone says "That note isn't here any more" and goes nowhere.
7. **"Create a note titled …" is offered when no note has exactly that title** (accent-folded), not only when nothing matches, and saves the new note at once in the same folder as the note being edited, linking it without opening it. A viewer isn't offered it.
8. **Copy link to note copies the whole address** (origin, base and path), so it can be pasted anywhere; pasted into a note it becomes a titled link again. Offered for saved notes, viewers and Protected included, never in the trash. A pasted address becomes a link only when the note can be read now (never one in a closed Protected or a notebook you're not in); typed inside `](` it goes in as the canonical address.
9. **Import relinking lives in `NoteSync.importMany`**, after duplicates are dropped, where the final ids are known: every fresh note gets its id first, and a link to a note dropped as a duplicate points at the note already there. The same pass keeps a **restored backup's** links (its notes get new ids, and its `sourcePath` is the old id), which the plan didn't mention.
10. **Duplicate detection ignores where links point** (`linkFree`): otherwise importing the same folder twice, or restoring the same backup twice, would duplicate every note with a link, since the ids inside the bodies differ each time.
11. **Moving into or out of Protected** keeps ids, so for notes moved together only the notebook part of the links among them changes; Undo restores the original text.
12. **Wikilinks** match a file by name without the extension, case-insensitively; a target with `/` must match the end of the path; several matches prefer the file beside the linking note, then the shortest path. Embeds (`![[…]]`) and unresolved links stay as written.
13. **Linked from** shows five, then "Show all (n)", at the end of the scrolling text in reading and editing mode, and not for a note never saved.
14. **Back and Forward between two notes** switch the editor (sending what was typed first), and Back to a note in another notebook opens it once that notebook's notes are in. Closing a note reached through a link goes to the board, and Back from there reopens the note you came from: the existing history behaviour.

**Left for later:** backlinks across notebooks; offering to update link text after a rename; rewriting links in notes left behind when a note moves (to a shared notebook they point at the original in the trash; into Protected they show "no longer here"); cross-notebook links after restoring a backup; the CLI's own Markdown export (it still writes NoteFlare addresses).

The plan as written:

**What EdgeEver does.** Typing `@` opens a note picker and inserts a link to the chosen note. It has no backlinks.

**What.**

- **Link to a note.** Typing `[[` in a note's text opens a picker at the caret: recent notes first, narrowed by title as you type, with the accent-forgiving matching search uses. Enter inserts the link, Esc leaves `[[` as typed. When nothing matches, **Create a note titled …** makes one and links it. Link in the format bar gets **Link to note…** as well.
- **Paste** a NoteFlare note's address into the text and it becomes a link with the note's title.
- **Copy link to note** in a note's menu.
- **Open.** A click opens the note in the app with no reload, and Back returns. Ctrl/⌘-click opens it in a new tab.
- **Linked from.** Under an open note, the notes in this notebook that link to it.

**Data.** A link is an ordinary Markdown link to the note's own address:

```
[Trip plan](/notes/note/3f2c…)            a note in My notes
[Trip plan](/nb/8a41…/notes/note/3f2c…)   a note in a shared notebook
```

- Every note already has this address (`src/lib/router.ts`), so nothing new is stored and the link is a real one. A link from one of your notes to a note in a shared notebook works, and so does a link into Protected, which asks who you are first.
- The link's text is the title when it was inserted. It doesn't change when the note is renamed.
- A link to a note that's gone or in the trash is shown muted and says which.
- **Backlinks** are worked out in the app from the notes already decrypted: the ids each note links to (fenced code skipped), kept per version of a note as `search.ts` keeps its folded text. Only the open notebook is looked in at first.
- **Protected.** A protected note never appears under "Linked from" outside Protected: that would show its title on the board's side.
- **Public links.** The shared-link page shows a link to a note as plain text. Its renderer only makes `http`, `https` and `mailto` links, and a test pins that.
- **Markdown export** rewrites links between exported notes to relative paths (`../Work/Trip plan.md`). **Import** does the reverse in a second pass, for relative `.md` links and for Obsidian's `[[wikilinks]]` between files imported together.
- **Moving notes to another notebook** gives the copies new ids. Links among notes moved together are pointed at the copies. Links from notes left behind then point at the originals in the trash.

**What the server learns.** Nothing. Links are inside the ciphertext.

**Files.** New: `src/lib/noteLinks.ts` (find links, backlinks), `src/components/NoteLinkPicker.tsx`. Changed: `src/components/NoteMarkdown.tsx` (links to notes open in the app), `src/components/NoteEditor.tsx` (the picker, placed with `caretPosition` from `LiveCarets.tsx`; "Linked from"), `src/lib/router.ts` (a note's address as a link), `src/lib/editing.ts`, `src/lib/exportNotes.ts`, `src/lib/importMarkdown.ts`, i18n. Tests: links found and code skipped, the backlink index, addresses round-trip through the router, the share page makes no note links, export and import round trip.

**Leftovers to expect.** Backlinks across notebooks; offering to update link text after a rename.

---

## 11. Outline

**Done (2026-11-30).** Size S.

**What was built.** As planned below: a note with three or more headings gets a **Contents** button in the row above its text (icon and word on every screen; at first the word was left out on phones, but the icon alone was easy to miss). From 1024px it opens a column on the left of the text, and the dialog grows by the column's width (`lg:max-w-[56rem]`); below that it is a dialog of its own, a sheet from the bottom on phones. Choosing a heading scrolls to it while reading, and puts the caret at the end of its line while editing. While reading, the section in view is marked (the last heading at or above the top of the text, the last one at the end), and a heading picked keeps its mark until you scroll yourself. Branches fold. A shared note with three or more headings starts with a folded **Contents** list whose buttons scroll the page without touching the address. New: `src/lib/outline.ts` (the parser, rows, folding, matching), `src/components/NoteOutline.tsx` (the list, the section in view, finding a drawn heading). Changed: `NoteEditor.tsx`, `index.css`, `src/share/renderMarkdown.ts`, `worker/shares.ts` (the page's script, styles and the word in six languages), i18n. No server change. Tests: `tests/outline.test.ts` (including 5,000 generated notes checked against the renderer's own parser), and additions to the share renderer and share page tests.

**How it differs from the plan** (decided while building it):

1. **Top-level headings only.** Headings inside quotes and list items are drawn nested, so they are left out. The drawn headings are `.md > h1…h6`, matched to the parsed ones by order (by level and words should the counts ever differ).
2. **`NoteMarkdown.tsx` is unchanged.** The editor finds the drawn headings with a DOM query, so the memoized renderer stays as it was.
3. **The parser mirrors the renderer exactly.** A bare `#` is an empty heading: counted for matching, not listed, and not one of the three. (At first that included the renderer's front matter: a note whose first line is `---` was drawn without everything up to the next `---`, and Contents left those headings out too. `NoteMarkdown` now passes `frontmatter={false}`, a leading `---` is a rule, and the skip is gone from `parseOutline`.)
4. **Wide means 1024px and up.** Between phones and that, Contents is an ordinary small dialog, since a column would squeeze the text.
5. **The button sits between the "Edited…" line and the Edit/Preview switch**, with a 44px-tall target on phones.
6. **The column stays open from note to note** once opened, until NoteFlare locks. The sheet always starts closed.
7. **What is folded is kept as short hashes of level and words, per note id, in the editor's state**, never the words themselves, so nothing of a Protected note's text outlives Protected there. Indentation is by nesting: `#` then `###` is one step in.
8. **Editing, the caret goes to the end of the heading's line** and the line is scrolled to the top, with offsets read from the text as it is at the click.
9. **The shared page's list is made only when the page asks for it** (it passes a `contents` label), so an old cached page never meets a list its script can't drive. Its entries are buttons with a number (`data-h`), never links, for heading levels 1–3, the only ones that page draws.
10. **`#####` and `######` headings now look like headings** in notes (only 1–4 were styled), since Contents lists them.

**Left for later:** marking the section while editing (by the caret), arrow-key navigation in the list, a keyboard shortcut, `####` and deeper headings on the shared page, a demo note with headings.

The plan as written:

**What EdgeEver does.** A side panel lists a note's headings as a tree. The current section follows your scrolling, branches fold, and the folded state is kept per note. Shared pages have the same panel.

**What.**

- A note with three or more headings gets a **Contents** button in the editor. It opens the headings as an indented list: a column beside the text on wide screens, a sheet on phones.
- Choosing a heading goes there. Reading, it scrolls to the heading. Editing, it puts the caret on that line and scrolls to it.
- While reading, the section in view is marked.
- Branches fold. What's folded is remembered for the note until NoteFlare locks, in memory only: heading text never goes into `localStorage`.

**How.** Headings come from the body (`#` to `######`, fenced code skipped) in one small parser. The rendered headings are matched to it by order, as checkboxes already are.

**On a shared link.** A shared note with three or more headings starts with a folded **Contents** list. Its entries scroll with the page's own script and never change the address: the part after `#` is the note's key, and replacing it would break a reload.

**What the server learns.** Nothing.

**Files.** New: `src/lib/outline.ts`, `src/components/NoteOutline.tsx`. Changed: `src/components/NoteEditor.tsx`, `src/components/NoteMarkdown.tsx`, `src/share/renderMarkdown.ts`, `worker/shares.ts` (the page's script and its strings in six languages), i18n. Tests: headings parsed (code fences, closing `#`s, emphasis in a heading), the caret offset of a heading, the share page's list.

---

## 12. Find and replace

**Done (2026-11-30).** Size S.

**What was built.** **Ctrl/⌘+F** with a note open shows a find bar above the note's text (it spans the dialog and never scrolls with the text): the field with "3 of 12" inside its right edge, **Aa**, previous and next, from 640px up a **Replace** button, and close. Enter is next, Shift+Enter previous, Esc closes the bar and leaves the note open; a second Ctrl/⌘+F with focus in the bar is the browser's own find. **Find in note** is first in the editor's More menu on every screen (with its shortcut beside it from 640px up); a note in the trash, which has no More menu, gets a Find button on its toolbar. Matching forgives case and accents exactly as search does, and **Aa** matches both exactly. Every match is marked and the current one more strongly, and it is scrolled into view: while reading with the CSS Custom Highlight API over the drawn text, while editing with marks drawn under the textarea's text. **Replace** and **Replace all** while editing (Ctrl+H, ⌘⌥F on a Mac), never for a viewer or in the trash; Replace all is one edit, so one Ctrl/⌘+Z takes it back, and a live session sees it as one paste. A note opened from the board while a search is typed (or from "Search all notebooks") opens with that search in the bar, its first match in view and nothing focused. Shared links are unchanged: the public page is an ordinary page, and the browser's own find works on it. New: `src/lib/find.ts` (matches, the drawn text joined), `src/components/FindBar.tsx` (the bar, the marks, `useFind`), `src/lib/platform.ts` (`isMac`, moved out of `ShortcutsDialog.tsx`). Changed: `src/lib/search.ts` (`foldMap`, and `ς`), `src/lib/editing.ts` (`replaceMatch`, `replaceAllMatches`), `src/lib/noteActions.ts`, `NoteEditor.tsx`, `NoteActions.tsx`, `LiveCarets.tsx` (`rangesRects`: many ranges measured from one copy of the text), `Notebook.tsx`, `ShortcutsDialog.tsx`, `index.css` (five tokens and the two `::highlight` rules), `scripts/contrast.mjs` (four rows), i18n. No server change. Tests: `tests/find.test.ts`; in `tests/search.test.ts` `foldMap` checked against `searchText` for every code point and for 3,000 generated strings; replace in `tests/editing.test.ts`; `tests/noteActions.test.ts`.

**How it differs from the plan** (decided while building it):

1. **Reading looks in the text as drawn; editing looks in the Markdown.** While reading, `**bold**` markers and a link's address aren't on screen, so they aren't matched; while editing they are. The counts can differ between the two, and that is right.
2. **As written first, then each word.** A find bar that marks "fish" and "sauce" apart when `fish sauce` was typed is wrong for find and useless for replace. What's typed is looked for as one run of text (any run of white space matches any other in the forgiving mode). Only when the note doesn't have it that way does the bar fall back to search's rule: each word on its own, `"quoted phrases"` as phrases. That is what makes a board search like `onion ginger` show its matches in the note. With two or more words found apart, the count says "each word" and Replace is off, with a line saying why.
3. **The current match is drawn, not selected, while the bar has focus.** A textarea doesn't show its selection while another field has focus, Safari can move focus to a field whose selection is set from script, and in a live session every selection change is sent to the others. Closing the bar with Esc while editing gives the text focus with the current match selected.
4. **Esc belongs to the bar only when focus is in it.** A note opened from a search shows the bar without focusing it, and Esc there closes the note, as it always has: "search, open, Esc" stays one key.
5. **A search carried in never takes focus and never shows an empty bar.** If the note matched by its title, a label or its folder and its text has none of it, the bar doesn't appear.
6. **The title isn't searched.** The bar is about the note's text.
7. **`ς` folds to `σ` in search.** A one-entry addition to the fold, slightly more forgiving in Greek, and what lets `foldMap` fold one code point at a time and still equal `searchText` exactly.
8. **The replace row.** From 640px up a **Replace** button (or the shortcut) opens it; on phones there's no room for that button, so the row shows whenever the bar is open and the note is being edited. Its two buttons are named from 640px up and icons on phones. The format bar is hidden on phones while the find bar is open.
9. **Marks while editing are drawn under the text**, from one hidden copy of it measured with DOM `Range`s (`rangesRects`), not one copy per match. They are measured again when the text wraps differently (the Contents column, a resized window).
10. **The current match is a place in the text, not a number.** A longer query continues from where you are, and edits keep the current match near where it was. It starts at the caret while editing and at the text at the top of the view while reading.
11. **The drawn note is no longer rebuilt each time the editor renders.** Its checkbox handler was a new function every render, so links and checkboxes became new nodes and the highlights pointed at nothing; it is now one function for the note's life. The marks are made again when the drawn text really changes (a box ticked, code highlighted, an edit from elsewhere).
12. **Ctrl+H works with focus in the find field too**, to open the replace row from there; only Ctrl/⌘+F is left to the browser.
13. **While reading, at most 500 matches around the current one are marked** (500 ranges); the count is always the whole. While editing, at most 1,000 are drawn.

**Left for later:** F3 and Ctrl/⌘+G; whole words and patterns; keeping the case of what's replaced; finding in the title; finding inside Version history; a search's matches marked on cards.

The plan as written:

**What EdgeEver does.** Find inside a note with a count and previous/next, replace all as one undo step, and a search term carried from the list into the note you open.

**What.**

- **Ctrl/⌘+F** with a note open shows a find bar: the field, "3 of 12", previous and next (Shift+Enter and Enter), and Esc to close. Pressing Ctrl/⌘+F again while the bar has focus lets the browser's own find through. On phones it's **Find in note** in the More menu.
- It matches as search does: any case, accents forgiven, plain text with no patterns. An **Aa** switch matches case and accents exactly.
- **Replace** and **Replace all** while editing (Ctrl+H, or ⌘⌥F on a Mac, since ⌘H hides the app). Neither is offered to a viewer or in the trash. Replace all is one edit, so one Undo takes it back.
- **From a search.** A note opened from a search opens with that search in the bar and its first match in view.

**How.**

- Folding text for search changes its length ("ß" becomes "ss", accents drop), so `search.ts` gets a fold that also returns where each folded character came from. Matches are found in the folded text and mapped back.
- **Reading:** matches are marked with the CSS Custom Highlight API, which draws over the rendered text without touching it, so React's output stays as it is. Where a browser lacks it, the current match is selected instead.
- **Editing:** the current match is selected in the textarea and scrolled into view. The others are drawn on the hidden copy of the text that `LiveCarets.tsx` already uses for other people's selections.
- Replacing goes through the same `Edit` path as the format bar (`src/lib/editing.ts`), so it reaches a live editing session as ordinary typing.

**What the server learns.** Nothing.

**Files.** New: `src/components/FindBar.tsx`. Changed: `src/lib/search.ts` (fold with offsets, find all), `src/components/NoteEditor.tsx`, `src/components/LiveCarets.tsx` (share the copy of the text), `src/components/Notebook.tsx` (hand the search to the note it opens), `src/components/ShortcutsDialog.tsx`, `src/index.css`, i18n. Tests: offsets with accents, "ß" and combining marks; several words and a quoted phrase; replace all as one edit.

---

## 13. Quick switcher

**Done (2026-11-30).** Size S.

**What was built.** **Ctrl/⌘+K** opens a box near the top of the page (at the top on phones). Empty, it lists the notes opened last on this device. As you type: notes and bookmarks (name, a line of text, notebook and folder, Archived when it is), then folders, labels, notebooks, places (Notes, Bookmarks, Images and files, Reminders, Archive, Trash, and each Settings tab) and commands (New note, New checklist, New bookmark, Sync now, Lock now, Light or Dark theme, Keyboard shortcuts). ↑ ↓ move, Enter goes, Ctrl/⌘+Enter (or Ctrl/⌘-click) opens in a new tab, Esc or a second Ctrl/⌘+K closes it. The search box shows `Ctrl K` (`⌘K`) beside `/` from 768px up, and `?` lists it. New: `src/lib/switcher.ts` (ranking, recent notes, commands by role), `src/components/QuickSwitcher.tsx` (loaded when first opened, about 6 KB). Changed: `Notebook.tsx` (the key, recording opened notes, the notebooks to look in, carrying out a pick), `ShortcutsDialog.tsx`, i18n. No server change. Tests: `tests/switcher.test.ts`.

**How it differs from the plan** (decided while building it):

1. **Notebooks first, then rank.** Within each notebook, titles that start with what's typed, then titles that hold every word, then notes whose text, labels or folder do (search's haystack), the most recently edited first in each. The open notebook's come before the others', as planned, even when another notebook has a better title match.
2. **A note's name is what its card shows**: its title, else its first line, else a bookmark's site. An untitled note is found by its first line.
3. **The line of text** is the first that holds a word typed when the note was found by its text, else its first line that isn't its name. A note found by its text opens with what was typed in its find bar (section 12), as from a board search; only in the open notebook.
4. **The recent list keeps the notebook too** (`{ notebook, id }`, both random): opening a recent note in another notebook needs it. At most 20 are kept, 10 shown, under `noteflare:recent`, read only when well formed. **Protected's are kept in memory only** and forgotten when it locks, so nothing on the device says a Protected note was opened. Before any note was opened here, an empty box lists the open notebook's newest edits, under **Edited recently** rather than **Opened recently**.
5. **Commands follow your role** as planned: a viewer is offered no New note, New checklist or New bookmark. A new note starts where you are (folder, label, Archive), as **Take a note…** does; from a place that lists no notes it opens in Notes.
6. **Choosing anything closes an open note first**, keeping what was typed; a note or bookmark in another notebook opens once that notebook's notes are in, as a link does. A folder or label in another notebook is shown once that notebook is.
7. **Ctrl/⌘+K inside a note**: in its text it stays Link; in the title, on the find bar or anywhere else in the open note it opens the switcher. Other dialogs and menus keep the key.
8. **Ctrl/⌘+Enter on a bookmark** opens its link, since a bookmark has no address in the app of its own.
9. **At most 50 notes and bookmarks**, and 8 each of folders, labels, notebooks, places and commands.

**Left for later:** a way in without a keyboard (phones), commands to move or label the open note, and the switcher's own ranking of recent picks.

The plan as written:

**What EdgeEver does.** One shortcut opens a box that lists recently updated notes when empty and up to 50 results as you type.

**What.** **Ctrl/⌘+K** opens a box over the page:

- Empty, it lists the notes you opened last on this device.
- As you type: notes and bookmarks (title, folder and a line of text), then folders, labels, notebooks, places (Archive, Trash, each Settings tab) and commands (New note, New checklist, New bookmark, Sync now, Lock now, Switch theme, Keyboard shortcuts).
- ↑ and ↓ move, Enter opens, Ctrl/⌘+Enter opens in a new tab, Esc closes.

**How.**

- It searches what the app has decrypted, with the same folded text and matcher as search. Order: titles that start with the words typed, then titles that contain them, then text, the most recently edited first within each.
- The open notebook's matches come first, then the other notebooks'. **Protected is never looked in from outside**; inside Protected, it looks only there.
- The recent list is note ids (random, as in the addresses), kept in `localStorage` and cleared at sign-out.
- Commands follow your role: a viewer of a shared notebook is offered no New note there.
- No new library: a list with one moving highlight, loaded when first opened.

**The shortcut** (decided 2026-11-30). Ctrl/⌘+K is already **Link** while typing in a note's text, and stays that there. Everywhere else it opens the switcher. There is no second key for it inside a note's text: Esc leaves the text first. The search box shows the hint, and `?` lists it.

**What the server learns.** Nothing.

**Files.** New: `src/components/QuickSwitcher.tsx`, `src/lib/switcher.ts` (what to list, in what order). Changed: `src/components/Notebook.tsx` (the key, beside `/`, `C` and `?`), `src/components/ShortcutsDialog.tsx`, i18n. Tests: the order of results, Protected left out, commands by role.

---

## 14. Sort and filter

**Done (2026-11-30).** Size S.

**What was built.** A **Sort** menu beside the layout switch on Notes (and its labels) and the Archive, and in Bookmarks' toolbar: **Your order** (the default), **Last edited**, **Date created**, **Title**, pinned notes first in each. The choice is kept on the device per place (`noteflare:sort`: Notes, Archive, Bookmarks; Your order isn't stored). Trash and Reminders keep their order. A **Filter** menu beside it on Notes, a label, Reminders, the Archive and the Trash: a color (or no color) in a submenu, **No label** (not offered on a label), **Has unticked checkboxes**, **Has attachments**. Filters on show as chips with × under the header, with **Clear filters** when there are two or more; they go in the address (`?color=sage&has=tasks,files&nolabel=1`) and combine with the folder, label and search. When only the filters hide notes, the board says "No notes match these filters", names them, and offers **Clear filters**. In a sort other than Your order, a drop onto a card or Alt+↑/↓ shows a toast saying the notes are sorted, with **Use Your order**; dragging onto a folder still works. New: `src/lib/sortNotes.ts` (the comparator, the times it uses, the choice per place), `src/lib/noteFilters.ts` (the tests and their address), `src/components/SortFilterMenus.tsx` (the two menus and the chips). Changed: `packages/client/src/crypto.ts` (`editedAt`, `textEdited`), `packages/client/src/merge.ts` (the later `editedAt`), `packages/client/src/client.ts` (the SDK sets it on `update` and `save`), `src/lib/sync/engine.ts` (sets it in `upsert`; `firstScreenOrder` takes Notes' sort), `src/lib/router.ts` (filters), `src/lib/switcher.ts` (recent by `editedAt`), `src/components/ui/dropdown-menu.tsx` (radio and checkbox items), `Notebook.tsx`, `Bookmarks.tsx`, i18n. No server change. Tests: `tests/sortNotes.test.ts`, `tests/noteFilters.test.ts`, and additions to the merge, sync and SDK tests.

**How it differs from the plan** (decided while building it):

1. **`editedAt` moves with the title, text or labels**, as planned; a checkbox is text. The engine sets it in `upsert` against its own copy, so an editor's older copy, a pin or a drag never moves it back. A new note has none until its first edit, and is sorted by its server time until then.
2. **Fallback times.** Last edited uses `editedAt`, else an imported note's original edit date, else the server's `updatedAt`. Date created uses an imported note's original date too.
3. **Filters apply wherever cards are listed**: Notes, a label, Reminders, Archive and Trash, not only the places with a Sort menu. Bookmarks keep their own filters (All, Unread, Archived, a tag, a site) and get Sort only.
4. **Filters stay when you change place**, as a folder does, and show as chips wherever they apply. Inside Protected they aren't written to the address, like its search, label and folder.
5. **Dragging in another sort** still starts, for dropping onto a folder; dropping onto a card shows the hint instead of a drop target that does nothing.
6. **Title** sorts by the title, a bookmark without one by its link, untitled notes last by their first line without its Markdown marks (`#`, `-`, `- [ ]`). The collator follows the app's language.
7. **The first screen.** Last edited uses the server's `updatedAt` before decrypting (the closest it has), Date created its `createdAt`; with Title the board shows the skeleton until every note is decrypted, as planned.
8. **The quick switcher's** "most recently edited first" uses the same time, without pinned first.

**Left for later:** filters for "has a reminder" and for folders inside the menu, and sort and filter on Images and files.

The plan as written:

**What EdgeEver does.** Its list sorts by updated, created or title, pinned notes first, with the choice kept per device, and has All, Pinned, Tagged and Untagged chips. One of its bugs is worth avoiding: the list and its cache sorted by different rules, so a note jumped after a save.

**What.**

- A **Sort** menu beside the layout switch: **Your order** (today's, and the default), **Last edited**, **Date created**, **Title**. Pinned notes stay first in every one. The choice is kept on the device for each place (Notes, Archive, Bookmarks). Trash and Reminders keep the order they have today.
- Dragging to rearrange, and Alt+↑/↓, work in Your order only. In another sort a hint says to switch back. Dragging a card onto a folder works in any sort.
- A **Filter** menu: a color, **No label**, **Has unticked checkboxes**, **Has attachments**. Chosen filters show as chips with ×, go in the address (`?color=sage&has=tasks`), and combine with the folder, label and search. An empty result says which filters hide notes, with **Clear filters**.

**Data.**

- **A time that means "edited".** The server's `updated_at` moves when you pin a note or drag it, so sorting by it would shuffle the board. Notes get `editedAt` inside the encrypted payload, set by the app when the title, text, labels or a checkbox change. Without it (older notes) the sort uses the times it has. In a merge the later one wins. Older apps keep the field as they keep any they don't know.
- **One comparator** (`src/lib/sortNotes.ts`) for the board, the list view, Bookmarks, search results and the quick switcher. Ties fall back to position, then id, so the order is always the same.
- **Title** sorts with the language's collation and numbers in order ("Note 2" before "Note 10"). Untitled notes go last, by their first line.
- **The first screen after unlock** is chosen before decrypting. For Your order and the two date sorts the stored times and position are enough. For Title nothing is known until notes are decrypted, so the board waits for all of them.

**What the server learns.** Nothing new: position and timestamps are as today, and the sort and filters are on the device.

**Files.** New: `src/lib/sortNotes.ts`. Changed: `packages/client/src/crypto.ts` (`editedAt`), `packages/client/src/merge.ts`, `src/lib/noteModel.ts`, `src/components/Notebook.tsx`, `src/components/Bookmarks.tsx`, `src/lib/router.ts` (filters), `src/lib/sync/engine.ts` (`firstScreenOrder` takes the sort), i18n. Tests: the comparator never contradicts itself; `editedAt` in merges and kept by an older SDK; filter addresses round-trip.

---

## 15. Diagrams and math

**Done (2026-11-30).** Size S–M.

**What was built.** A fenced block marked `mermaid` is drawn as a diagram when a note is open to read, in the app's light or dark, and a click opens it large in a dialog with its source under **Source**. `$…$` in a line, `$$…$$` alone in its paragraph (on one line or several) and a block marked `math` are drawn as formulas with KaTeX. A diagram or formula that can't be drawn shows the reason and its source (a formula in a line: as written, with a wavy underline and the reason in its tooltip). Cards show a small **Diagram** tile and never load Mermaid; they do draw formulas. Editing, search, find, export and shared links see the source. Mermaid (about 3 MB over 95 files, most of them per diagram type and fetched only for that type) and KaTeX (260 KB, with its styles and the fonts a formula uses) load the first time a note needs them and are left out of the service worker's install list. The demo has a note showing both. New: `src/lib/math.ts` (the syntax: an extension to the renderer), `src/lib/mathRender.ts` (KaTeX and its settings), `src/components/MathFormula.tsx`, `src/lib/mermaid.ts` (load, queue, time limit, cache, the picture), `src/lib/mermaidRender.ts` (Mermaid and its settings), `src/components/MermaidBlock.tsx` (the drawing, the large view, the card's tile), `src/hooks/useDarkMode.ts`. Changed: `NoteMarkdown.tsx`, `NoteEditor.tsx` and `FindBar.tsx` (a drawn formula or diagram is left out of click-to-edit and of find while reading, like a picture), `vite.config.ts` (`onFirstUse`), `index.css`, `package.json`, the demo's notes, i18n. No server change and no change to the app's content policy. Tests: `tests/math.test.ts` (delimiters, prices, code, escapes, blocks, headings unchanged, KaTeX's settings), `tests/mermaid.test.ts` (one drawing at a time, the size limit, the reasons, the time limit, a card never reaching Mermaid).

**How it differs from the plan** (decided while building it):

1. **The renderer takes new syntax** (the plan's open question): `@tanstack/markdown` has extensions, so formulas are read by an inline parser on `$` and fences by a document transform, with no pass before it. Code spans and escapes come first in the renderer, so code is never looked in and `\$` is a dollar.
2. **No new block syntax.** `$$…$$` is read inside a paragraph and drawn as a block when it is the paragraph's only content, so a formula can't hide a heading the renderer would draw, and `src/lib/outline.ts` is unchanged. The cost: a blank line inside `$$…$$` ends it (a `math` block has no such limit).
3. **A formula in a line holds no other `$`.** With the plan's rule alone, "a $5 bill and $x$" read `5 bill and $x` as a formula; now the first `$` after the opening one closes it or there is no formula there. `\$` inside one is a dollar sign, as in TeX.
4. **`$$…$$` with text around it** is drawn in the line, at text size.
5. **Mermaid runs under the app's content policy as it is**, checked in a browser with the production header (no `unsafe-eval`): it ships.
6. **Labels are SVG text, not HTML** (`htmlLabels: false`), and the font is the system's: a picture can't show `<foreignObject>` everywhere or load the app's fonts. The picture's size comes from the SVG's `viewBox`, since Mermaid sets `width="100%"`.
7. **The time limit (10 s) gives up waiting**; Mermaid can't be stopped midway, so a slow diagram keeps the next one waiting until it ends. Drawings are cached (40, by source and theme), so a note opened again shows its diagrams at once.
8. **Formulas are drawn on cards**, as the plan allowed by naming only diagrams: KaTeX loads with the first card that has one.
9. **Text from outside the vault** (release notes from GitHub) draws neither, as it shows no pictures.
10. **Find while reading skips drawn formulas and diagrams**: their drawn text isn't the source. Find while editing, and search, look in the source. A click on a formula starts editing at its source; a click on a diagram opens it large; a click on the empty space below a note starts editing at the end (fixed after release: a note that was mostly drawn couldn't be edited on a phone).
11. **The large view is a dialog of its own** with the source under a disclosure, not the Images and files viewer, which steps through attachments.
12. **Limits.** A diagram's source of at most 20 KB (also Mermaid's own `maxTextSize`); a formula of at most 4,000 characters; KaTeX's `maxExpand` 500 and `maxSize` 40em.

**Left for later:** chemistry (`\ce{}`), copying a diagram as a picture, diagrams and formulas on shared links, printing them (section 18), a formula button in the format bar, Mermaid's own accessible title (`accTitle`) as the picture's description.

The plan as written:

**What EdgeEver does.** A `mermaid` code block shows as a diagram, with the source one click away. Formulas are written `$…$` and `$$…$$` and drawn with KaTeX, and `$5` stays a price.

**What.**

- A fenced code block marked `mermaid` is drawn as a diagram when a note is open to read. Editing shows the source, as for any code.
- `$…$` in a line and `$$…$$` or a `math` block on lines of their own are drawn as formulas.
- A block that can't be drawn shows the reason and its source.
- A click on a diagram opens it large, in the viewer pictures already use.

**How.**

- **Loaded when needed.** Mermaid and KaTeX each ship in a file of their own, fetched the first time a note with a diagram or a formula is opened, as the syntax highlighter is today. They stay out of the service worker's install list and are cached on first use. Before that, offline, the block shows its source.
- **Cards don't draw diagrams.** A card shows a small "Diagram" tile and never loads the library, so the board stays fast.
- **Nothing in a diagram can run.** Mermaid is set to its strict level, and the result is shown as an image (an SVG in `<img>`), which can't run scripts or load anything. Diagrams follow light and dark. Drawing goes through a queue, because Mermaid's settings are shared between calls.
- **The app's content policy stays as it is.** If Mermaid can't run under it (no `unsafe-eval`), it doesn't ship, and diagrams stay as code.
- **Math.** KaTeX with trust off and its expansion limit on, its fonts served from the app. `$` starts a formula only when the character after it isn't a space and the closing `$` isn't followed by a digit, so "$5 and $10" stays text. Code is never looked in.
- **Limits.** A diagram's source of at most 20 KB, and a time limit on drawing.

**Elsewhere.**

- **Shared links** show the source as a code block: the public page has no libraries, by design.
- **Print** (18) prints them drawn.
- **Export** is unchanged Markdown, which GitHub and Obsidian draw as well.
- **Search and find** look in the source.

**What the server learns.** Nothing.

**Not checked yet.** Whether the Markdown renderer (`@tanstack/markdown`) takes new inline syntax. If it doesn't, a pass before it swaps formulas for marked code spans that the `code` component draws.

**Files.** New: `src/lib/mermaid.ts` (load, queue, cache), `src/components/MermaidBlock.tsx`, `src/lib/math.ts`. Changed: `src/components/NoteMarkdown.tsx`, `src/components/NoteCard.tsx` (the tile), `vite.config.ts` (out of the install list), `src/index.css`, `package.json`, i18n. Tests: formula delimiters (prices, code, an escaped `\$`); a card with a diagram loads no library; a bad diagram shows its source.

**Leftovers to expect.** Chemistry (`\ce{}`), copying a diagram as a picture, diagrams on shared links.

---

## 16. Templates

**Done (2026-11-30).** Size S–M.

**What was built.** **Save as template** in a note's More menu (after Copy) saves its title, text, color and labels as a template in the notebook it's in. A new, empty note offers the notebook's templates as chips under its text (four at most) and **All templates…**; choosing one fills in the title, text, color and labels (added to any the note already has, as from a label's board), keeps the note's folder and place, and puts the caret where `{{cursor}}` was. The chips go once anything is typed. **Templates** (a dialog, from **All templates…**, an icon on the "Take a note…" bar, or **Templates** in the quick switcher) lists the notebook's templates by name with **Use**, and Edit, Rename and Delete under ⋯, then **Starters** (meeting notes, weekly review, shopping list, packing list, recipe, journal, in six languages) with **Add**. **Use** there makes the note and saves it at once, where you are (in Notes from places that list no notes). A template opens in the editor like a note, with a banner saying what it is and what the placeholders do; it has only its color, labels and Move to trash (no pin, archive, reminder, folder, move, share, link or history). In the trash it's a card marked **Template**, restored or deleted like a note. `{{date}}`, `{{time}}` and `{{weekday}}` are filled in by the device's clock in the app's language, in the title too. The demo has a template. New: `src/lib/templates.ts` (placeholders, a note from a template and back, the list and names, starters), `src/components/TemplatesDialog.tsx` (loaded when first opened). Changed: `src/lib/kinds.ts` (`template`), `src/lib/noteActions.ts` (a template's actions, Save as template), `NoteActions.tsx`, `NoteEditor.tsx` (the chips, the banner, the caret), `NoteCard.tsx` (the mark in the trash), `Notebook.tsx` (the list, the dialog, Use, the trash), `src/lib/switcher.ts`, `QuickSwitcher.tsx`, `src/lib/exportNotes.ts`, `BackupDialog.tsx`, `src/lib/importMarkdown.ts`, `src/lib/sync/engine.ts` (import keeps templates apart from notes), the demo's notes, i18n. No server change. Tests: `tests/templates.test.ts` (placeholders, a note from a template, the kind left out, starters in every language, actions, export and import), and additions to the sync and switcher tests.

**How it differs from the plan** (decided while building it):

1. **Choosing a chip fills the note that's open**; **Use** in the dialog makes a new one and saves it straight away (an untouched note made from a template is kept, as a copy would be). An empty note open when **Use** is chosen is dropped, as on any switch.
2. **A template's labels are added to the note's**, not put in their place, so a note started on a label's board keeps that label. Its color replaces the note's only when it has one.
3. **The note keeps its title when it has one** (from a search); otherwise it takes the template's, placeholders filled in.
4. **A second `{{cursor}}` is dropped**; placeholders may have spaces inside the braces (`{{ date }}`), and anything else in braces is left as written. `{{date}}` is the long date (`November 30, 2026`), `{{time}}` the short time.
5. **Names leave placeholders out**: "Journal — {{date}}" is listed as "Journal". A starter already among your templates by name shows a tick instead of **Add**.
6. **A viewer** gets no chips and no Save as template; the dialog offers them **Copy to my templates** only (into their own notes' templates). The Templates command isn't offered to them in the quick switcher.
7. **Import keeps templates apart from notes**: a template with a note's text is not a duplicate of it, and a second import of the same export adds neither. Links between imported notes never point at a template.
8. **Markdown export** puts templates in `Templates/` and never writes a folder for them; their front matter has `kind: template` and no pin, place or reminder. Import reads `kind: template` and leaves the `Templates` folder out of the labels.
9. **Phones** reach templates from a new note's chips and **All templates…** (the "Take a note…" bar is for wide screens).

**Left for later:** a template per folder (new notes there start from it), placeholders for the notebook or a counter, templates in the share sheet and the SDK, sorting templates by use.

The plan as written:

**What EdgeEver does.** "Save as template" on a note, a few seeded templates (meeting, weekly review, reading, OKR) and a gallery of more. Using one makes a new note. There are no placeholders.

**What.**

- **Save as template** in a note's More menu.
- **Start from a template.** A new, empty note offers your templates as chips under the text, and **All templates…**. Choosing one fills in the title, text, color and labels. The chips go once you type.
- **Templates** (a dialog): use, edit, rename and delete yours, and **Starters**, a short built-in set to add from (meeting notes, weekly review, shopping list, packing list, recipe, daily journal). Starters are offered, not put in your notes unasked.
- **Placeholders**, filled in when a note is made: `{{date}}`, `{{time}}` and `{{weekday}}`, by the device's clock and language. The caret goes to `{{cursor}}`. Nothing else is replaced, and nothing runs.

**Data.**

- A template is an encrypted item, `{ kind: 'template', title, body, color, labels }`, like folders and bookmarks. It gets encryption, offline use, sync with merging, the trash and backups for free, and the server can't tell it from a note.
- It isn't on the board, in search, in Reminders or in label counts. In the trash it's marked "Template".
- A template belongs to the notebook it was made in. In a shared notebook, editors make and change them and everyone there can use them. A viewer can copy one to their own. Protected has its own.
- Pictures and files in a template are kept alive like any item's.
- **Older apps** hide kinds they don't know and keep them. The SDK's `list()` and the CLI already show notes only.
- **Markdown export** writes templates to `Templates/`, with `kind: template` in the front matter. Import reads that back.

**What the server learns.** One more opaque item for each template.

**Files.** New: `src/lib/templates.ts` (placeholders, starters), `src/components/TemplatesDialog.tsx`. Changed: `src/lib/kinds.ts`, `src/components/NoteEditor.tsx` (the chips, and a banner while editing a template), `src/lib/noteActions.ts`, `src/components/Notebook.tsx`, `src/lib/exportNotes.ts`, `src/lib/importMarkdown.ts`, i18n (the starters in six languages), the demo's notes. Tests: placeholders; the kind hidden from the board, search and the SDK's list; export and import round trip.

---

## 17. Merge notes

**Done (2026-11-30).** Size S.

**What was built.** As planned: with two or more notes selected, **Merge** in the selection bar (an icon; disabled, with a tooltip saying why, until two notes are picked; never for bookmarks or a viewer) opens a dialog: what will happen, the title (the first note's, to change), the notes in the order the board shows them, and, when they apply, a line about reminders, a line about public links, and the refusal when the result would be over the note size limit (with both sizes). **Merge** saves one new note and moves the originals to the trash; one toast, **Merged 3 notes · Undo**. New: `src/lib/mergeNotes.ts` (`mergeNotes`, `canMerge`, `undoMerge`; no UI), `src/components/MergeNotesDialog.tsx` (loaded when first opened). Changed: `Notebook.tsx` (the button, the dialog, Undo), i18n. No server change. Tests: `tests/mergeNotes.test.ts` (order, headings, labels, folder, color, pin and archive, reminders, the size limit, what can be merged, and that the merged note keeps the originals' files when they're deleted for good), and in `tests/sync.test.ts` merging and Undo through the sync engine, online and offline.

**How it differs from the plan** (decided while building it):

1. **Undo moves the merged note to the trash, then deletes it** once the server has that. The server deletes for good only a note in its trash, and the engine takes a refused delete for "restored on another device" and brings the note back, so deleting it straight away would have left it on the board. A merged note that never reached the server is just dropped; an Undo made offline after it had reached the server leaves it in the trash, where it goes after 30 days like any note.
2. **The first heading is left out when it would repeat the title**: merging "Plan" with others under the title "Plan" starts with Plan's text, not a second "Plan".
3. **Archived only if all were**, and then not pinned; otherwise pinned if any was.
4. **The reminder kept gets a new token**, so the originals' (in the trash) and the merged note's never ring as one, and a shared notebook's merged reminder is scheduled like any other.
5. **Public links are looked up when the dialog opens** (the server's list of your links, those not expired); offline, or in Protected and the demo, nothing is said. The line gives how many of the notes have one.
6. **Merge has the focus** when the dialog opens, not the title: the title is optional, and on a phone the keyboard would cover the list.
7. **On phones** the button sits in the selection bar's top row, beside Select all; the row below has no room for an eighth button.
8. **The merged note isn't opened**; it appears on the board where the first note's folder puts it.

**Left for later:** pointing links to the originals (10) at the merged note, choosing the order in the dialog, merging bookmarks' notes.

The plan as written:

**What EdgeEver does.** Select several notes and merge them into a new one, with a divider between the parts and the tags combined. The originals go to the trash, each pointing at the note they became.

**What.** With two or more notes selected, **Merge** in the selection bar. A dialog lists them in the order the board shows them, with a title to change (the first note's). Then:

- One new note holds each note's text in that order, under a `##` heading with its title when it has one, with a line (`---`) between them.
- Labels are combined. The folder and color are the first note's. It's pinned if any of them was.
- The originals go to the trash, for 30 days as usual.
- One toast, **Merged 3 notes · Undo**, puts the originals back and removes the merged note.

**Details.**

- **Too large.** If the result would pass the note size limit, nothing happens and the dialog says so.
- **Reminders.** The earliest one still to come is kept and the rest are dropped. The dialog says so when there are any.
- **Public links.** A note in the trash stops being shared, so merging ends the originals' links. The dialog says so when any has one.
- **Pictures and files** stay where they are: the merged note's text points at the same files, and a file is only deleted once no note uses it.
- **Notes only**, in one notebook, not from the trash. In a shared notebook, editors and the owner. Inside Protected it works as anywhere.
- It is ordinary edits through the sync engine (one new note, and the originals trashed), so it works offline and the server doesn't change.
- Version history (9) stays with the originals while they're in the trash.

**What the server learns.** Nothing beyond one note created and some trashed.

**Files.** New: `src/lib/mergeNotes.ts` (build the merged note; no UI in it). Changed: `src/components/Notebook.tsx` (the selection bar, the dialog, Undo), i18n. Tests: order, combined labels, refusal over the size limit, Undo, reminders, and that deleting the originals for good keeps the files the merged note uses.

**Leftovers to expect.** Pointing links to the originals (10) at the merged note.

---

## 18. Print, PDF and single-note export

**Done (2026-11-30).** Size S–M.

**What was built.** **Print and export** in a note's More menu (after Copy; viewers and Protected too, never a template) opens a panel: **Print…** (Ctrl/⌘+P with a note open, listed under `?`), **Download Markdown**, **Download web page**, **Copy as Markdown**, **Copy with formatting**. With notes selected, **Download** in the selection bar gives one .zip (on phones in its top row, beside Merge). Printing draws the note into `#nf-print` at the end of the page with its pictures decoded first; the print styles hide everything else, undo a dialog's scroll lock so long notes run over several pages, print links with their address, and keep paper white with light code colors and the light diagram whatever the theme or note color. The page title isn't touched. A web page is one HTML file with its styles, its pictures as `data:` addresses and a policy that lets it load nothing (`default-src 'none'; style-src 'unsafe-inline'; img-src data:`); pictures over 20 MB are left out and listed at its end. Markdown is the full export's format: one .md file, or a .zip with the note in its folder and its files in `attachments/` when it has any. New: `src/lib/exportNote.ts` (the HTML, the web page, loading pictures, formulas, diagrams and the highlighter, Markdown files and the .zip writer, now also used by the full export), `src/lib/printNote.ts`. Changed: `src/lib/noteActions.ts`, `NoteActions.tsx` (the panel), `NoteEditor.tsx` (the actions, Ctrl/⌘+P), `Notebook.tsx` (Download in the selection bar), `BackupDialog.tsx` (the shared .zip writer), `src/lib/exportNotes.ts` (`safeName`, `firstLine` exported), `src/lib/mathRender.ts` (MathML only), `ShortcutsDialog.tsx`, `index.css` (print styles), i18n. No server change. Tests: `tests/exportNote.test.ts` (the web page loads nothing from outside, whatever the note holds; the Markdown reads back through the importer, alone and in a .zip; the title is untouched while printing and the copy goes after; the menu).

**How it differs from the plan** (decided while building it):

1. **One HTML builder for print, the web page and the clipboard**, made from the Markdown renderer's HTML output with hooks for pictures, files, note links, formulas and diagrams. It's pure, so what a page can load is decided in one place and tested without a browser. Raw HTML in a note stays text, as in the app.
2. **Formulas in a downloaded page are MathML**, which browsers draw without KaTeX's styles or fonts; printing uses KaTeX's full output, already loaded in the app.
3. **A picture from another site becomes a link**, in print too: printing never makes the browser contact a site the note mentions. A file is named (`📎 ticket.pdf (2 MB)`), never linked; a link to another note keeps its words.
4. **Videos** print and export as their still frame; one without a still is named.
5. **Copy with formatting** puts the HTML (formulas and diagrams as written) and the Markdown as plain text on the clipboard; the toast says how many pictures were left out. **Copy as Markdown** is the title as a `#` heading, then the text.
6. **The export code is in the notebook's file**, not loaded on demand: a clipboard write has to start within the click that asked for it. Formulas, diagrams and the highlighter are still fetched only when a note needs them.
7. **The page title stays the app's own** ("Notes · NoteFlare"), not "NoteFlare" exactly: what matters is that the note's title never goes in it.
8. **On iPhone, iPad and Safari, printing is drawn ahead** (fixed after release: there Print did nothing). WebKit ignores `print()` unless it's called during the tap that asked for it, and drawing the note (pictures decrypted, formulas and diagrams loaded) takes a moment. So opening **Print and export** draws the note for printing, and the tap on **Print…** prints it at once; when it isn't ready (Ctrl/⌘+P straight away, or the text changed since), the note is drawn and a small **Ready to print** dialog's **Print** button prints it (a dialog, not a toast: on a phone the editor covers the toasts). The drawn copy goes when the note closes. Chromium and Firefox print after the drawing, as before. In a web app added to the Home Screen on iPhone or iPad, iOS offers no printing at all (print() does nothing), so **Print…** there says so and offers **Share as web page** (Download web page's file, through the share sheet, prepared while the message shows so the share starts from the tap).
9. **Download for several notes** writes their links to each other as links between their files, as the full export does, and leaves files over 100 MB (500 MB in all) out, as it does.

**Left for later:** headers and footers on paper (date, page numbers), a choice of paper size, PDF without the print dialog, exporting a whole folder, and Ctrl/⌘+P from the board for the selected notes.

The plan as written:

**What EdgeEver does.** A note prints through a page of its own, and exports as Markdown, as one self-contained HTML file, or as a PDF it builds from pictures of each page (so the text in it can't be selected).

**What.**

- **Print…** in a note's More menu, and Ctrl/⌘+P with a note open. The browser's print dialog does the rest, **Save as PDF** included, which gives a PDF with real, selectable text and needs no PDF library.
- **Download** in the More menu: **Markdown** (with front matter, as the full export writes it; a .zip when the note has pictures or files), or **Web page**, one HTML file with the pictures inside it.
- **Copy as Markdown**, and **Copy with formatting** for pasting into mail or a document.
- With several notes selected, **Download** gives one .zip.

**How.**

- **Printing.** The note is drawn again into a container of its own at the end of the page, as it reads: title, text, checkboxes, highlighted code, diagrams and formulas drawn (15), pictures decrypted and loaded before the dialog opens. Print styles hide everything else, and the container goes when printing ends. Printing the editor where it stands would cut pages, because it's a dialog with its own scrolling.
- Paper is white whatever the note's color. Links print with their address after them. A video prints its still frame, a file its name and size.
- **The page title stays "NoteFlare"** while printing, so a note's title never reaches the browser's history. The PDF's suggested name is therefore not the note's.
- **Web page export** carries its own styles and its pictures as `data:` addresses, and loads nothing. Files over 20 MB are left out and listed.
- **Copy with formatting** puts HTML and plain text on the clipboard. Pictures are left out, and it says how many.
- A viewer of a shared notebook can print and download: they can already read. Protected notes too, while Protected is open.

**What the server learns.** Nothing. Everything is made in the browser from what's already decrypted.

**Files.** New: `src/lib/printNote.ts`, `src/lib/exportNote.ts` (Markdown, web page, clipboard). Changed: `src/lib/noteActions.ts`, `src/components/NoteEditor.tsx`, `src/components/Notebook.tsx` (the selection bar), `src/lib/exportNotes.ts` (share the file writer), `src/index.css` (print styles), `src/components/ShortcutsDialog.tsx`, i18n. Tests: the web page loads nothing from outside; the Markdown reads back through the importer; the title is untouched while printing.

---

## 19. Share link additions

**Done (2026-11-30).** All six, a–g (e came with section 11). Size S each, pictures M.

**What was built.**

- **a. QR code.** A QR icon beside every link the owner can see (the new link in both share dialogs, each existing link there, and each row of Shared links) opens the code with **Download PNG**. It's drawn in the browser by a small MIT library (`uqr`, loaded with the dialog), always black on white with the four-module border, at error correction M. A keyed link's dialog says "Anyone who scans this can open the note: the code holds the link's key"; a password link's says the password is still needed.
- **b. Copy link and password.** File and note links with a password keep it for their owner, sealed under the data key (`ownerPassword`, AAD `sharepass:<id>`); one button copies the address and `Password: …` on two lines, from the share dialogs and Shared links.
- **c. A password on note links.** An optional password in the share dialog: the key is made from it with PBKDF2-SHA256 (600,000 rounds, as file links), the link carries no key, and the page asks for it, says when it's wrong, and lets you try again. The server refuses weak settings and a password link that also sends a key copy.
- **d. Expired is not revoked.** The public route answers 410 with the date for a link past its date and 404 for a revoked one (or a trashed or deleted note); the page says "This link expired on 24 November 2025" in the reader's language. Expired rows are kept 30 days, don't count against the 200-link limit, and aren't listed for their owner.
- **f. Shared on, and Update link.** The snapshot carries `sharedAt` inside the ciphertext and the page shows "Shared on …" under the title. **Update link** (in the share dialog and Shared links) seals the note as it is now under the same id and key, from the owner's copy of the key, or of the password for a password link; its pictures again when it had some. The row then says "Updated …".
- **g. Pictures in shared notes.** **Include pictures (n)**, on by default, in the share dialog. Each picture's file key goes inside the snapshot (so under the link key); the server keeps which files the link lists (`share_files`) and serves a picture's ciphertext, with its encrypted header, only for a live link that lists it. The page fetches each one, decrypts header and chunks in the browser, checks it's a PNG, JPEG, GIF, WebP or AVIF of at most 25 MB, and shows it from a `blob:` address; its policy allows `img-src blob:` and nothing else. At most 30 a link; videos and files stay "not shared". Pictures in the one-piece format are saved again first and the note points at the new files, as for file links.

New: `migrations/0019_share_additions.sql`, `src/lib/qr.ts`, `src/lib/sharePictures.ts`, `src/components/LinkTools.tsx` (copy link and password, the QR dialog). Changed: `src/lib/share.ts` (password links, the snapshot's date and pictures, the owner's secret, Update link), `src/lib/fileShare.ts` (the kept password), `src/share/renderMarkdown.ts` (a shared picture's placeholder), `worker/shares.ts` (410, the 30 days, the owner's columns, pictures, the page: its password form, date, pictures and strings in six languages), `worker/index.ts` (`PUT /api/shares/:id`, `GET /api/share/:id/files/:fileId`, the share host's paths), `worker/fileShares.ts`, `packages/client/src/protocol.ts`, `ShareDialog.tsx`, `FileShareDialog.tsx`, `SharedLinksDialog.tsx`, `NoteActions.tsx`, i18n, `docs/API.md`. Tests: in `tests/shares.test.ts` (critical) a password link without the password yields nothing, an expired link answers 410 and a revoked one 404, an updated link opens with the old address, a picture is served only for a live link that lists it (not another file, not after revoking, expiry or trashing), and the page's policy; in `tests/fileShares.test.ts` the kept password; `tests/shareMarkdown.test.ts` (placeholders, attributes); `tests/sharePictures.test.ts` (which pictures, the limits, saving older ones again; QR codes).

**How it differs from the plan** (decided while building it):

1. **Copy link and password works for note links too**, now that they can have a password.
2. **The picture keys are the file keys themselves, inside the snapshot**: the snapshot is already sealed under the link key, so each key is under it without a second wrapping, and Update link replaces them with the text.
3. **A password link's owner keeps the password, not the derived key**: it's what Copy link and password needs, and Update link derives the key from it again. An older link with neither copy can't be updated: the dialog says to make a new one.
4. **Update link from Shared links never saves pictures again** (it can't change the note from there); a one-piece picture stays "not shared" until the note's own share dialog is used.
5. **The QR code is a small library**, not written here: a QR encoder is easy to get subtly wrong, and this one is MIT and tiny. A code downloaded from the app was checked to decode to the exact link, key included.
6. **"This link was revoked, or its note was deleted"** replaces "has expired or was revoked" for a 404.
7. **The page asks for the password before anything is decrypted**, and checks the server's PBKDF2 settings (100,000 to 10,000,000 rounds), so a changed row can't make it hang.

**Left for later:** pictures in links to a shared notebook's notes (only your own notes can be shared by link), a QR code on the file page itself, and showing which pictures a link shows in Shared links.

The plan as written:

**What EdgeEver does.** Its share dialog has a QR code, "copy link and password", an expiry, a view count, a contents list on the page, and a page that tells an expired link from a revoked one. Its shared notes show their pictures. Its links are live views of the note, since its server reads notes.

**a. QR code.** **Show QR code** beside a link, in the share dialogs and on Shared links, with **Download** (PNG, with the quiet border scanners need).

- Drawn in the browser. The link is never sent anywhere to make it.
- Always black on white, in dark theme too: phones read it badly otherwise.
- A link with its key in it: the code is the key, and the dialog says "Anyone who scans this can open it". A password link carries no key, so its code is safe to print.
- This differs from EdgeEver, which hides the code on password links. There the code would stand in for the password. Here it can't.

**b. Copy link and password.** On a file link with a password, one button copies both, on two lines. For that to work later from Shared links, the owner keeps the password sealed under the data key, as the link key is kept today (`ownerKey`). The server stores one more sealed value and learns nothing.

**c. A password on note links.** File links have one; note links don't. The same way: the key is made from the password with PBKDF2-SHA256, the link carries no key, and the page asks. The same caution applies: someone holding the link can guess passwords on their own machine, so it should be long. Needs a column for the salt and rounds (a migration) and the page's password form.

**d. Expired is not revoked.** An expired note link currently reads "expired or was revoked". The public route answers 410 for a link past its date, as file links do, and the page says "This link expired on …". Expired rows are kept 30 days for that, then purged.

**e. Contents on a shared note.** **Done (2026-11-30)** with [Outline](#11-outline): a folded list at the top of the page, scrolling without touching the address.

**f. "Shared on", and Update link.** A note link is a snapshot, which EdgeEver's live links are not. Two small things make that easier to live with:

- The page says when the snapshot was taken. The date is inside the ciphertext.
- **Update link** seals the note's text as it is now under the same link and key, so the address you sent keeps working. It needs the owner's copy of the key, which links made since section 4 have.

**g. Pictures in shared notes (M).** A shared note shows "Image not shared" today.

- **Include pictures (n)** in the share dialog, on by default.
- Each picture's file key is wrapped under the link key and put in the snapshot, the way a file link wraps one. The page fetches the ciphertext and decrypts it in the browser, as the file page does.
- The server serves a picture only while the link is live, and only pictures the link lists (`share_files`, a new table). Revoking the link, its expiry, or trashing the note ends that at once.
- Pictures only (PNG, JPEG, GIF, WebP, AVIF), up to 25 MB each and 30 a link. Videos and files stay "not shared": share those with a file link. Pictures in the older one-piece format are saved again first, as for file links.
- The page's policy gains `img-src blob:`, as the file page has.
- **What the server learns:** which files a note link exposes. `SECURITY.md` gets a row.

**Not planned from EdgeEver's sharing.**

- **Addresses you choose** (`/s/my-notes`): the key is still needed, so they add little, and short names collide.
- **Previews for search engines and chat apps, and a raw `.md` address:** the server would have to read the note.
- **Whole notebooks as public sites:** large, and not what a family vault is for.

**Files.** New: `src/lib/qr.ts` (or a small library, loaded with the dialogs), a migration for c and g. Changed: `src/components/ShareDialog.tsx`, `src/components/FileShareDialog.tsx`, `src/components/SharedLinksDialog.tsx`, `src/lib/share.ts`, `src/lib/fileShare.ts`, `worker/shares.ts` (the page, its policy, its strings in six languages), `worker/index.ts` (the public routes, the purge), `SECURITY.md`. Tests (`shares` is a critical test file): a password link without the password yields nothing; an expired link answers 410 and a revoked one 404; an updated link opens with the old address; a picture is served only for a live link that lists it.

---

## Decisions (2026-11-23)

1. **Name:** keep NoteFlare. **Logo:** C, the card stack, now applied; see [branding/](../branding/).
2. **Bookmark titles and icons:** fetched automatically by the Worker on every save, like linkding. The Worker sees the URL at that moment and doesn't store it.
3. **Capturing links:** a bookmarklet on desktop, the share sheet on Android, an iOS Shortcut. No linkding extension or linkding-compatible API.
4. **Public links:** served from `share.mallownetwork.com`, with one more route in `wrangler.jsonc` and no Access application on it.
5. **Upload cap:** 250 MB per file, with a storage meter in Account that warns as the free 10 GB fills.
6. **Shared notes:** merge on save first, real-time co-editing later. Storage and the live path are designed so real-time needs no migration (see section 5).
7. **No import from linkding.** Bookmarks start fresh.

## Decisions (2026-11-30)

1. **The next batch** is sections 9–19. Shrinking pictures before upload and more importers were left out.
2. **Version history** keeps every version for a day, then the last of each day for 90 days.
3. **Versions count toward a person's storage limit.** Going over it refuses uploads, never a save.
4. **The quick switcher** has one shortcut, Ctrl/⌘+K, and none of its own inside a note's text.
5. **Push reminders** aren't decided. The code is in and off (see [section 8](#8-push-reminders)).

## UX review fixes (review of v0.10.0)

The UX/UI and functionality review of `620d5a5` listed 33 issues. Most were fixed by the pull requests that followed it (#20, #23, #25, #26); this round closed the rest. Per-issue status is in [UX-FIXES.md](UX-FIXES.md).

- **Reminders that ring with the app closed**: content-free Web Push (`worker/push.ts`, migration `0016_push.sql`, a minute cron), opaque per-reminder tokens inside the encrypted note, an "Overdue reminders" panel after unlocking, and honest copy when notifications are off or push isn't set up.
- **Family sharing that finishes**: pending invites that survive reloads and turn into "Add now" (migration `0017_space_invites.sql`), key verification made optional ("Not verified" / Verify now with a four-word phrase), a one-time "shared with you" notice, and a picker to move notes into a new notebook.
- **Safer and easier editing**: Delete forever with an 8-second Undo, a Markdown format bar, a six-button phone toolbar with Reminder and Take a photo.
- **Finding things**: every-word and phrase search with better accent folding, scope shown with "Search everywhere", and "Search all notebooks".
- **Layout**: Take a note bar instead of a desktop FAB, a compact list view, a calmer header with a sync details menu, a three-action card row on desktop and long-press select on touch.
- **Speed**: the lock screen loads about half the JavaScript (languages, the highlighter, import readers and rare dialogs load on demand); the unlock animation is lighter and skipped on low-end devices, with `scripts/unlock-smoke.mjs` to catch crashes.

Still open: the 250 KB lock-screen budget from the review isn't reachable while the app uses React DOM (about 207 KB minified on its own); the lock screen needs about 456 KB (≈145 KB gzip) today.

