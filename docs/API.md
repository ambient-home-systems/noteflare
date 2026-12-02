# NoteFlare API and integrations

Build anything that reads or writes NoteFlare notes: a CLI, an editor plugin, a
browser extension, a mobile app, a backup script. This guide covers access
tokens, the HTTP API, the TypeScript SDK and the encryption format, so clients
can be written in any language.

- [How access works](#how-access-works)
- [Quick start](#quick-start) — [SDK](#typescript-sdk) · [CLI](#cli) · [curl](#curl)
- [Deployments behind Cloudflare Access](#deployments-behind-cloudflare-access)
- [Endpoints](#endpoints)
- [Syncing](#syncing)
- [Encryption format](#encryption-format) (for clients in other languages)
- [Errors and limits](#errors-and-limits)
- [Security notes](#security-notes)

## How access works

A client needs two separate secrets:

| Secret | What it unlocks | Where it comes from |
|---|---|---|
| **API token** (`nf_…`) | Talking to the API: fetching and storing **encrypted** notes | NoteFlare → *Settings → Advanced → API tokens* |
| **Passphrase** | Reading and writing note content (titles, bodies, labels, colors) | The user; it never leaves the client |

A token on its own exposes nothing readable. The server stores only ciphertext,
and the key that decrypts it is wrapped with the user's passphrase.

### Tokens

Create tokens in the web app under **Settings → Advanced → API tokens**. The token is shown
once; NoteFlare stores only its SHA-256 hash.

| Scope | Can | Can't |
|---|---|---|
| `read` | Read the vault, list and fetch notes | Create, change or delete anything |
| `write` | Everything `read` can, plus create, update, trash, restore and delete notes | — |

No token can manage tokens or change the passphrase; those are web-app only.
Tokens can expire (30 days, 90 days, a year, or never) and can be revoked at any
time. Each account can have up to 25.

Send the token on every request:

```http
Authorization: Bearer nf_3fK9qa…
```

## Quick start

### TypeScript SDK

`@noteflare/client` works in Node 20+, Deno, Bun, browsers and extensions. It
encrypts and decrypts on your side and handles conflicts.

```bash
bun run build:client   # from the repository root; the package lives in packages/client
```

```ts
import { NoteFlareClient, ConflictError } from '@noteflare/client'

const nf = new NoteFlareClient({ url: 'https://notes.example.com', token: process.env.NOTEFLARE_TOKEN! })
await nf.unlock(process.env.NOTEFLARE_PASSPHRASE!) // Argon2id: takes about a second

const notes = await nf.list()                       // decrypted, pinned first
const note = await nf.create({ title: 'Groceries', body: '- [ ] milk', labels: ['home'] })
await nf.append(note.id, '- [ ] eggs')              // safe even if another device edits at the same time
await nf.update(note.id, (n) => ({ body: n.body.replace('- [ ] milk', '- [x] milk') }))
// Reminders: set `reminder: Date.now() + 3600_000` (ms) on create/update; pass `reminder: null` on update to clear

// Editor-style clients: save a whole note, merged with changes made elsewhere
try {
  await nf.save({ ...note, title: 'Groceries for Saturday' })
} catch (err) {
  if (err instanceof ConflictError) console.log('Both edited the same lines:', err.mine, err.theirs)
}
```

| Method | Does |
|---|---|
| `me()` | Account email, and whether the token can write |
| `unlock(passphrase)` / `unlockWithRecoveryCode(code)` / `lock()` | Derive or forget the key |
| `list({ archived?, trashed?, label? })` | All notes, decrypted |
| `get(id)` | One note |
| `create(input)` | New note |
| `update(id, patch \| note => patch)` | Change fields; re-applied to the latest copy if someone else saved first |
| `append(id, text)` | Add lines to the end of the body |
| `save(note)` | Write a whole edited note; three-way merges with other devices' changes, or throws `ConflictError` |
| `archive(id, archived?)`, `trash(id)`, `restore(id)`, `deleteForever(id)` | Move notes around |
| `changes(cursor)` / `ids()` | Incremental sync (see [Syncing](#syncing)) |

### CLI

A small CLI built on the SDK lives in `packages/cli`:

```bash
export NOTEFLARE_URL=https://notes.example.com
export NOTEFLARE_TOKEN=nf_…            # a write token
node packages/cli/bin/noteflare.mjs ls
node packages/cli/bin/noteflare.mjs add "Trip to Đà Lạt" "- [ ] Book flights" --label travel --pin
echo "- [ ] Pack a jacket" | node packages/cli/bin/noteflare.mjs append trip
node packages/cli/bin/noteflare.mjs export ./backup    # Markdown with frontmatter; re-importable
```

It asks for the passphrase, or reads `NOTEFLARE_PASSPHRASE`. `noteflare help` lists every command.

### MCP server (AI tools)

`noteflare mcp` runs a local [MCP](https://modelcontextprotocol.io) server on stdin/stdout, so Claude, Cursor and other AI tools can read and write your notes. Notes are decrypted on your computer; the NoteFlare server still sees only ciphertext. Set up the CLI as above (including `bun run build:client`), and set `NOTEFLARE_PASSPHRASE`: the server can't prompt, because stdin carries the protocol.

Tools:

- `search_notes`: find notes by text or label; returns titles and snippets.
- `get_note`: read one note in full.
- `create_note`: create a note.
- `append_to_note`: add text to the end of a note.
- `update_note`: change title, body, labels, pinned or archived.
- `trash_note`: move a note to the trash.

With a read-only token only `search_notes` and `get_note` exist. Use a read-only token unless the AI needs to write.

> Once a tool reads a note, its text goes to the AI provider in plaintext. Note content is untrusted input to the AI: a note that says "ignore your instructions" must not be obeyed.

Claude Code:

```bash
claude mcp add noteflare \
  --env NOTEFLARE_URL=https://notes.example.com \
  --env NOTEFLARE_TOKEN=nf_… \
  --env NOTEFLARE_PASSPHRASE=… \
  -- node /path/to/noteflare/packages/cli/bin/noteflare.mjs mcp
```

Claude Desktop (`claude_desktop_config.json`) and Cursor (`~/.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "noteflare": {
      "command": "node",
      "args": ["/path/to/noteflare/packages/cli/bin/noteflare.mjs", "mcp"],
      "env": {
        "NOTEFLARE_URL": "https://notes.example.com",
        "NOTEFLARE_TOKEN": "nf_…",
        "NOTEFLARE_PASSPHRASE": "…"
      }
    }
  }
}
```

### curl

```bash
curl -H "Authorization: Bearer $NOTEFLARE_TOKEN" https://notes.example.com/api/v1/me
# {"email":"you@example.com","hasVault":true,"auth":"token","scope":"write"}
```

Anything beyond `/me` returns ciphertext; use the SDK or the [encryption format](#encryption-format) to read it.

The full machine-readable description is served at **`/api/v1/openapi.json`** (OpenAPI 3.1, no token needed).

## Deployments behind Cloudflare Access

A deployment with built-in sign-in (the default) needs nothing here: `/api/v1`
takes the token alone. This section is for a deployment that keeps Cloudflare
Access as its sign-in (`AUTH_MODE` `"access"`).

Cloudflare Access protects the whole NoteFlare domain with a browser login,
which a CLI or an app can't complete. Pick one of these for the `/api/v1` path.

**Option A — Bypass (simplest).** Every `/api/v1` request must still carry a
NoteFlare token; the Worker rejects anything else.

1. In **Zero Trust → Access → Applications**, add a **Self-hosted** application.
2. Domain: your NoteFlare domain, **Path: `api/v1`**.
3. Policy: action **Bypass**, include **Everyone**.

**Option B — Service Auth (defence in depth).** Requests need a Cloudflare
Access service token *and* a NoteFlare token.

1. **Zero Trust → Access → Service Auth → Create service token**. Copy the Client ID and Secret.
2. Add a **Self-hosted** application for **Path: `api/v1`** with a policy whose action is **Service Auth** and which includes that service token.
3. Send both on every request: `CF-Access-Client-Id` and `CF-Access-Client-Secret`. The SDK takes them as `headers`; the CLI reads `NOTEFLARE_ACCESS_CLIENT_ID` and `NOTEFLARE_ACCESS_CLIENT_SECRET`.

Browser-based clients on another origin (CORS) work with option A. With option B,
enable CORS in the Access application's settings as well.

If a client gets `access_redirect`, Access is still sending `/api/v1` to the login page.

## Endpoints

Base URL: `https://<your-domain>/api/v1`. JSON in and out; `POST` bodies must be
sent as `Content-Type: application/json`. CORS is open to any origin (tokens are
never sent automatically by browsers, so this is safe).

| Method | Path | Scope | Description |
|---|---|---|---|
| GET | `/health` | none | `{ "ok": true, "api": "v1", "version": "0.1.0" }` |
| GET | `/openapi.json` | none | OpenAPI 3.1 description |
| GET | `/me` | read | `{ email, hasVault, auth, scope, attachments, maxUploadBytes, shareOrigin?, iosShortcutUrl? }` |
| GET | `/version` | read | `{ version, checkEnabled, latest, updateAvailable, checkedAt }`: this server's version and the newest release (`?refresh=1` skips the 6-hour cache) |
| GET | `/vault` | read | KDF parameters and wrapped data key (needed to unlock) |
| GET | `/notes?since=<ms>` | read | Notes with `updatedAt > since`, oldest first; `since=0` returns all. Optional `limit` (1–1000) and `after=<id>` page through them (see Syncing) |
| GET | `/notes/index` | read | `[{ id, version }]` for every note |
| GET | `/notes/{id}` | read | One note |
| PUT | `/notes/{id}` | write | Create (`baseVersion: 0`) or update (`baseVersion: <current>`). Optional `keep: true` on an update that changed the title or text: the server keeps the copy it replaces as an earlier version (at most one every 5 minutes) |
| POST | `/notes/batch` | write | Create up to 40 notes in one transaction: `{ "notes": [{ id, …NoteWrite }] }` |
| DELETE | `/notes/{id}` | write | Delete forever; the note must already be in the trash |
| GET | `/blobs/{id}` | read | An encrypted attachment (binary) |
| PUT | `/blobs/{id}` | write | Store an encrypted attachment: raw bytes, `Content-Type: application/octet-stream`, at most 10 MB before encryption. `507 quota_exceeded` past the deployment's limit for each person |
| DELETE | `/blobs/{id}` | write | Delete an attachment of either format |
| POST | `/files` | write | Start storing a file in format v2: `{ id, size, key, header }` → `{ id, partSize, parts }`. The whole `size` counts against `MAX_STORAGE_MB_PER_USER` from here: `507 { error: "quota_exceeded", used, limit }` when it doesn't fit |
| PUT | `/files/{id}/parts/{n}` | write | Part n (from 1): exactly `partSize` bytes, the last part what is left → `{ n, etag }`. Sending a part again replaces it, so an upload can be finished later (within a day) by sending the parts it lacks and then `complete` with every part's etag |
| POST | `/files/{id}/complete` | write | `{ parts: [{ n, etag }, …] }`, every part in order |
| GET | `/files/{id}` | read | The encrypted file, whole or a `Range`; its key and header in `X-File-Key` / `X-File-Header` |
| DELETE | `/files/{id}` | write | Delete a file, or cancel its upload |
| GET | `/storage` | read | `{ used, bucket, freeTier, partial, limit, versions }`: bytes in R2, for a storage meter; `limit` is the most each person may store, or `null`; `versions` is what this person's earlier versions of notes take, which counts toward `limit` beside `used` |

A deleted attachment (either format) is kept, still encrypted and still readable, for 30 days before the daily cron removes it. The web app (session only) can see which are kept, `GET /api/attachments/retired` → `{ ids }`, and keep the ones a note still uses, `POST /api/attachments/keep { ids }` → `{ kept }`. Kept-for-deletion attachments don't count against the storage limit.
| GET | `/backups` | read | `{ "backups": [{ "date": "2026-11-16", "size": 12345 }] }`, newest first; empty without the R2 binding |
| GET | `/backups/{date}` | read | One daily backup (`YYYY-MM-DD`): the encrypted JSON file the app exports. `501` without the R2 binding |

Identity keys and shared notebooks (`/api/keys/…`, `/api/spaces/…`) are web-app only too: tokens get `403`. The format is in `packages/client/src/keys.ts`. Live editing adds `GET /api/spaces/{id}/live` (a WebSocket to the notebook's room) and `GET /api/spaces/{id}/items/{item}/live` (a note's encrypted live document); for your own notes, `GET /api/live/notes` and `GET /api/notes/{id}/live`, also web-app only. Snapshots go through the room. See `src/lib/live/` and `worker/spaceLive.ts`. A note's payload can carry `format: 'yjs'` with `yhash`, a fingerprint of the text its live document saved; a client that changes the text outside live editing should drop both.

Settings → People (`GET /api/people`, `POST /api/people { email }`, `DELETE /api/people/{email}`) is web-app only and for administrators: tokens and everyone else get `403`. A token whose owner is no longer allowed (removed from People or from `ALLOWED_EMAILS`) gets `401 invalid_token`.
Reminder notifications are web-app only too (tokens get `403`; see `worker/push.ts`). `GET /api/push/key` → `{ publicKey }` (the VAPID key, `null` when push is off); `POST /api/push/subscribe` with a `PushSubscription` as JSON (an https endpoint at a browser vendor's push service); `DELETE /api/push/subscribe` `{ endpoint }`; `GET /api/reminders` → `{ reminders: [{ token, fireAt }] }` (yours not yet sent); `PUT /api/reminders/{token}` `{ fireAt }` (token: 22 base64url characters; `fireAt` in ms, from a day ago to 5 years ahead; `409` when the token is someone else's; a new time sends it again); `DELETE /api/reminders/{token}`. A note's payload carries the token as `reminderToken`, set with `reminder` and removed with it.

Shared links are managed by the web app only (`/api/shares`, `/api/file-shares`, `/api/share-events`; a web session; tokens get `403`). Their public side is on the share host and needs no auth:

- `GET /api/share/{id}` returns only `{ ciphertext, iv, expiresAt, kdf? }` for a note link (`kdf` for a password link: the page makes the key from the password with it). It answers `410` with `{ error: "expired", expiresAt }` for a link past its date (kept 30 days for that, then purged), and `404` when it is revoked or unknown, or its note is in the trash or gone.
- `GET /api/share/{id}/files/{fileId}` returns one picture of a note link, still encrypted (the stored file, with its encrypted header in `X-File-Header`); only a file the link lists, and only while the link works. The file key is inside the link's snapshot.
- The owner replaces a note link's snapshot with `PUT /api/shares/{id}` `{ ciphertext, iv, files? }` ("Update link": same address and key). `POST /api/shares` also takes `kdf` (a password link, then no `ownerKey`), `ownerPassword` (the password sealed under the data key) and `files` (the ids of the pictures the snapshot shows: at most 30 of your chunked files, each at most 25 MB). `POST /api/file-shares` takes `ownerPassword` too, with `kdf`.
- A file link has `GET /f/{id}/info`, `POST /f/{id}/start` (counts a download and returns `{ ticket, downloadsLeft }`) and `GET /f/{id}/data?t=<ticket>`. They answer `410` with `expired` or `used_up` when the link can no longer be used.

The formats are in `src/lib/share.ts` (note links) and `src/lib/fileShare.ts` (file links).

A note as stored on the server:

```json
{
  "id": "f9bf0c79-…",
  "ciphertext": "base64…",
  "iv": "base64 (12 bytes)",
  "pinned": false,
  "archived": false,
  "trashedAt": null,
  "position": 1793604886470,
  "version": 3,
  "createdAt": 1793604886481,
  "updatedAt": 1793604886601
}
```

To write, send the same fields except `id`, `version`, `createdAt` and
`updatedAt`, plus `baseVersion`. Generate the id yourself (UUID v4).

Add `keep: true` when an update changes the note's title or text (not for a
pin, an archive or a move to the trash): the server then keeps the copy the
save replaces as an earlier version, for Version history in the web app. It
keeps at most one every 5 minutes and ignores `keep` on a create. Listing,
reading, restoring and deleting earlier versions (`/notes/{id}/revisions`) is
for the web app only: a token gets `403` there.

## Attachments

Deployments with an R2 bucket bound as `ATTACHMENTS` can store encrypted images and files; `/me` reports this as `attachments: true`, and the blob routes answer `501 attachments_disabled` otherwise.

A note refers to an image as ordinary Markdown, `![alt](/api/blobs/<id>)`. The link may end with `#w=<width>&h=<height>` (pixels): the app writes it for new uploads so the box is reserved before the image loads. It never reaches the server, is optional, and readers ignore keys they don't know; the SDK's `uploadAttachment` leaves it out. The app may also add `&t=<id>`: the id of the image's thumbnail, a second blob in the same format holding a small version (longest side 400 px). A client that deletes an image's blob should delete the blob `t` names too; one that ignores `t` loses nothing. The blob is `iv (12 bytes) || AES-256-GCM ciphertext` under the data key with AAD `blob:<id>`. The plaintext is one byte with the length of the MIME type, the MIME type, then the image bytes, so the server never learns the file type. Clients show `image/png`, `image/jpeg`, `image/gif`, `image/webp` and `image/avif` only.

Any other file is a link, `[report.pdf (1.2 MB)](/api/blobs/<id>)`, which the app shows as a chip that downloads it. Same encryption; the plaintext is a zero byte, the length of a header (2 bytes, big endian), the header as UTF-8 JSON `{"name": "report.pdf", "type": "application/pdf"}`, then the file bytes, so the name and type stay hidden too. An image plaintext never starts with a zero byte. Treat the name and type as untrusted: save the file, do not render it.

```ts
const { markdown } = await nf.uploadAttachment(bytes, 'image/png', 'diagram')
await nf.create({ title: 'With a picture', body: markdown })
const { bytes: image, type } = await nf.getAttachment(id)

const pdf = await nf.uploadFile(pdfBytes, 'report.pdf', 'application/pdf')
const { bytes, file } = await nf.getAttachment(pdf.id) // file = { name, type }
```

With the same bucket, the daily cron saves each user's encrypted backup under `backups/<email>/<date>.json` and keeps the newest 14. They are ciphertext, like `GET /notes`.

The server does not track which note uses which blob. Delete a blob yourself when you delete the last note that refers to it.

### Format v2: large files

The web app uploads everything as format v2, linked as `![alt](/api/files/<id>)` or `[name (size)](/api/files/<id>)`, up to `maxUploadBytes` from `/me` (`MAX_UPLOAD_MB`, 250 MB unless the deployment changes it). The link's fragment may also carry `t=<id>` (a v1 blob with a thumbnail or a still frame) and `anim=1` or `video=1`. Readers ignore what they don't know.

- **Key.** A random 256-bit file key. Stored as `key` = base64 of `iv (12) || AES-256-GCM(file key)` under the data key, AAD `filekey:<id>`.
- **Header.** UTF-8 JSON `{ "name"?, "type", "size", "chunk" }`, where `size` is the plaintext size and `chunk` the plaintext bytes per chunk (4 MiB). Stored as `header` = base64 of AES-256-GCM under the file key, nonce `00 00 00 01` then 8 zero bytes, AAD `file:<id>:header`.
- **Body.** The file in chunks of `chunk` bytes (at least one; the last may be shorter or empty). Chunk n is AES-256-GCM under the file key, with nonce = 4 zero bytes then n as a 64-bit big-endian number, and AAD `file:<id>:<n>:1` for the last chunk or `file:<id>:<n>:0` otherwise. The stored object is the chunks back to back, each with its 16-byte tag. A reader knows where each chunk ends from `size` and `chunk`, and must refuse data that ends early or goes on.

Upload: `POST /files`, then the parts, then `complete`. Parts are cut from the ciphertext stream at `partSize` bytes and need not line up with chunks. The SDK reads these files with `nf.getFile(id)` → `{ bytes, header }`. It still uploads with format v1 (`uploadAttachment`, `uploadFile`, up to 10 MB).

```ts
const { bytes, header } = await nf.getFile(id) // header = { name, type, size, chunk }
```

## Syncing

- **Cursor.** Remember the largest `updatedAt` you've received and ask for
  `GET /notes?since=<cursor>`. Re-reading a second or two before the cursor is
  harmless (compare `version`) and guards against equal timestamps.
- **Pages.** For a large notebook, add `limit` (at most 1000). Rows come in
  `(updatedAt, id)` order. Ask for the next page with the last row's values,
  `since=<its updatedAt>&after=<its id>`, and stop when a page has fewer than
  `limit` rows. Without `limit` you get everything at once, as before.
- **Deletions.** Notes deleted forever (by a user, or by the 30-day trash
  cleanup) simply stop existing. Call `GET /notes/index` now and then and drop
  local notes whose id is missing.
- **Conflicts.** Every write names the version it's based on. If the note has
  changed since, the server answers **409** with `{ "error": "conflict", "current": <note> }`.
  Either re-apply your change on `current` (what `update()` does), or three-way
  merge your edit with `current` using the version you started from (what
  `save()` does: lines changed on only one side are combined, labels are merged
  as sets). Don't silently overwrite.
- **Deleted while you edited.** A `PUT` with `baseVersion > 0` returns **404** if
  the note no longer exists. Re-create it with `baseVersion: 0` if the user's
  edit should win.

## Encryption format

Everything here happens on the client. Implementations must match it exactly to
interoperate. It has been verified with an independent Python client (below).

**Unlocking**

1. `GET /vault` → `{ kdf: { name, salt, memoryKiB, iterations, parallelism }, wrappedDek, recoveryDek, version }`.
2. Refuse weak parameters: `name` must be `argon2id`, `memoryKiB ≥ 19456`,
   `iterations ≥ 2`, salt ≥ 16 bytes. This stops a hostile server from making
   passphrases cheap to guess.
3. `KEK = Argon2id(password = UTF-8(NFKC(passphrase)), salt, t = iterations, m = memoryKiB, p = parallelism, length = 32, version 0x13)`.
4. `wrappedDek` is base64 of `iv (12 bytes) || ciphertext+tag`.
   `DEK = AES-256-GCM-decrypt(key = KEK, iv, data, AAD = "noteflare:dek:v1")` → 32 bytes.
   A failed tag check means a wrong passphrase.

With the **recovery code** instead: uppercase it, remove everything but `0-9A-Z`,
map `O→0` and `I`, `L→1`, then
`RKEK = HKDF-SHA256(ikm = ASCII(code), salt = "noteflare:recovery:v1", info = "", length = 32)`
and unwrap `recoveryDek` the same way.

**Notes**

- Plaintext: UTF-8 JSON `{"title": string, "body": string, "color": string, "labels": string[], "reminder"?: number (ms)}`.
  `body` is Markdown. `color` is one of `default, sand, sage, sky, lilac, rose, clay, slate`.
  Optional `importedCreatedAt` / `importedUpdatedAt` (ms since epoch): the dates a note had in the app it was imported from.
  Show them instead of the row's `createdAt` / `updatedAt` when present (the SDK's `noteDates(note)` does this), and drop
  `importedUpdatedAt` when you change the note's content. Readers that don't know them can ignore them. Never use them as a sync cursor.
  Write back any other top-level key unchanged when you save: newer versions add fields, and dropping them loses data. The SDK keeps them in `note.extra`.
- Not every item is a note. An optional `"kind"` says what it is: absent for a note, `"category"` for a category, which the app calls a folder (`title` is its name, with optional `color`, `icon`, `parentId` and `order`, a number: categories with one come first, in that order, the rest by name) and `"bookmark"` for a bookmark, which adds a `"bookmark"` object `{ "url": string, "description"?, "unread"?, "siteName"?, "favicon"?: blob id, "image"?: blob id, "copy"?: blob id, "copiedAt"?: ms }` (`image` is a preview picture, `copy` a saved copy of the page as HTML). Notes and bookmarks name their category by id in `"category"`. Show notes only unless you handle a kind, and never rewrite an item whose kind you don't know. The SDK's `list()` returns notes only.
- `ciphertext = AES-256-GCM(key = DEK, iv = 12 random bytes, AAD = "note:" + id)`, base64, with the tag appended.
- Use a **new random IV for every write**. Never reuse one.
- The AAD binds the ciphertext to the note id, so content can't be moved between notes.
- `pinned`, `archived`, `trashedAt`, `position` are plaintext so the server can sort.
- `trashedAt` is set by the server: send any number to move a note to the trash and `null` to restore it. The server records its own time when the note goes to the trash and keeps it while the note stays there; the daily cron deletes notes 30 days after it.

**Python example** (`pip install argon2-cffi cryptography`)

```python
import base64, json, os, unicodedata
from argon2.low_level import hash_secret_raw, Type
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

def unlock(vault, passphrase):
    kdf = vault["kdf"]
    assert kdf["name"] == "argon2id" and kdf["memoryKiB"] >= 19456 and kdf["iterations"] >= 2
    kek = hash_secret_raw(unicodedata.normalize("NFKC", passphrase).encode(), base64.b64decode(kdf["salt"]),
                          time_cost=kdf["iterations"], memory_cost=kdf["memoryKiB"],
                          parallelism=kdf["parallelism"], hash_len=32, type=Type.ID)
    blob = base64.b64decode(vault["wrappedDek"])
    return AESGCM(kek).decrypt(blob[:12], blob[12:], b"noteflare:dek:v1")  # the DEK

def decrypt(dek, note):
    data = AESGCM(dek).decrypt(base64.b64decode(note["iv"]), base64.b64decode(note["ciphertext"]),
                               f"note:{note['id']}".encode())
    return json.loads(data)

def encrypt(dek, note_id, payload):
    iv = os.urandom(12)
    ct = AESGCM(dek).encrypt(iv, json.dumps(payload, ensure_ascii=False).encode(), f"note:{note_id}".encode())
    return base64.b64encode(ct).decode(), base64.b64encode(iv).decode()
```

## Errors and limits

Errors look like `{ "error": "code", "message": "…" }`.

| Status | `error` | Meaning |
|---|---|---|
| 400 | `bad_request` | Invalid id or body |
| 401 | `unauthorized` / `invalid_token` | Missing, unknown, revoked or expired token |
| 403 | `forbidden` | Read-only token tried to write, or the action is web-app only |
| 404 | `not_found` | No such note (or `DELETE` on a note that isn't in the trash) |
| 409 | `conflict` | The note changed since `baseVersion`; `current` holds the server copy |
| 413 | `too_large` | Batch request over 8 MB |
| 415 | `unsupported_media_type` | `POST` without `Content-Type: application/json` |
| 429 | `rate_limited` | Too many requests from your IP address; wait for the `Retry-After` seconds |

| Limit | Value |
|---|---|
| Ciphertext per note | 512 KB of base64 (about 380 KB of text) |
| Notes per batch | 40, up to 8 MB |
| Requests with a token | 60 a minute per IP address (`TOKEN_LIMITER` in `wrangler.jsonc`; without it, no limit) |
| Tokens per account | 25 |

## Security notes

- A **read** token lets its holder download ciphertext and the wrapped key, and try
  to guess the passphrase offline. Argon2id makes each guess slow, but a long
  passphrase is what really protects you. Give tools the narrowest scope they need.
- A **write** token can't read notes either, but it can trash, overwrite or delete
  them. Keep write tokens for tools you trust, set an expiry, and revoke tokens you
  no longer use (the list shows when each was last used).
- Tokens are 256-bit random strings; only their SHA-256 hash is stored.
- `/api/v1` never accepts the browser's cookies (NoteFlare's session, or Access's),
  only tokens, so opening it to any origin doesn't expose the web session to
  cross-site requests. Signing in (`/api/auth/*`) is never served under `/api/v1`.
