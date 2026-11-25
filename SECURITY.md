# Security

NoteFlare's whole promise is that the server can't read your notes. This file is the threat model for this deployment: what it protects, what it doesn't, and what the server can see. Read it again before changing anything in `packages/client/src/crypto.ts`, `worker/auth.ts`, `worker/tokens.ts`, `worker/shares.ts` or the note wire format.

## Threat model

### What we protect against

- **The server operator and Cloudflare reading your notes.** Everything about a note's content is encrypted in the browser before upload.
- **A compromised or malicious Worker trying to weaken your key.** Clients refuse key-derivation settings outside safe bounds (Argon2id memory 19–256 MiB, iterations 2–16, parallelism 1–4, salt ≥ 16 bytes). The Worker enforces the same bounds when a vault is saved.
- **Swapping or replaying ciphertext between notes.** Each note is encrypted with its id as additional authenticated data, so moved ciphertext fails to decrypt.
- **Leaked API tokens, with a strong passphrase.** A token only ever yields ciphertext and the wrapped key; reading notes needs the passphrase too. See the caveat below.
- **Forged identity headers and Access misconfiguration.** The Worker verifies the Cloudflare Access JWT's signature, issuer and audience itself, so a Bypass policy or a missing Access app never opens `/api`. On top of the Access policy the Worker checks its own list, for sessions, tokens and local development alike: the administrators in `ALLOWED_EMAILS` and the people they added in Settings → People. Someone Access lets in who isn't on it gets `403 not_allowed` (naming only their own address); a token of someone removed stops working within 30 seconds. Only administrators can read or change the list, and nobody can add or remove an administrator from the app. With no administrators and nobody added, everyone Access lets in may use NoteFlare. Adding someone to a shared notebook tells the person adding whether an address with no NoteFlare account yet is on the list (that one address, never the list), so the app can say what to do.
- **Guessing tokens or flooding the setup.** Requests that carry an API token are limited to 60 a minute per IP address, and the first-run setup to 10 a minute (Workers rate-limit bindings in `wrangler.jsonc`; over the limit → `429`). Tokens are random 256-bit values, so the limit mainly stops wasted requests and noisy scans.
- **A local-development setting left on in production.** `DEV_USER_EMAIL` only works for requests to `localhost`; anywhere else the app stays locked.
- **Cross-site requests.** Writes need `Content-Type: application/json` (so browsers preflight them), `/api` sends no CORS headers, and `/api/v1` ignores cookies.
- **Third-party requests from the app.** Notes and the vault never leave your deployment. The CSP limits connections to your own origin, and release notes are shown without images, so viewing them doesn't contact another server. Bookmark icons are stored encrypted with the bookmark, so the bookmark list loads nothing from other sites; only opening a bookmark visits it.
- **The bookmark preview being used against your network.** `POST /api/unfurl` fetches the page you're saving. It needs a web session (tokens get `403`), is limited to 30 requests a minute, fetches only `http(s)` on the standard ports, refuses IP addresses, single-label and local names (`localhost`, `.local`, `.internal`, `.lan`, `home.arpa`) and this deployment's own hosts, checks every redirect the same way (5 at most), reads at most 1 MB of the page, 100 KB of an icon and 2 MB of a preview image (pictures only, no SVG) within 5 seconds each, and sends no cookies. Asked to, it sends the page itself back for a saved copy, and fetches up to 12 of its pictures (`POST /api/unfurl/images`, the same checks for each, 1.5 MB each and 8 MB in all); it keeps nothing. It runs on Cloudflare's network, not yours, so it can't reach a home network.

### What we don't protect against

- **A compromised device or browser.** Malware, a malicious extension or someone with your unlocked laptop can read what you can read.
- **A malicious build of the front end.** If whoever controls your deployment ships modified JavaScript, it can capture your passphrase. You run your own deployment, so this is you, but review changes you pull.
- **Weak passphrases.** Argon2id slows guessing; it doesn't make "password1" safe.
- **Metadata analysis.** See the table below.
- **Someone who can use your unlocked device's passkeys.** A passkey unlocks NoteFlare like the passphrase does. Anyone who passes your device's Face ID, Touch ID or PIN, or your passkey provider's account (for synced passkeys), can unlock. Remove a passkey in NoteFlare when you lose that device.
- **Losing both your passphrase and recovery code.** There is no backdoor, so there is no recovery. While you still have one of them, Settings → Security can replace the other: Change passphrase, or New recovery code.
- **Offline guessing after a leak.** Anyone who gets the wrapped key and salt can try passphrases offline at Argon2id speed. That includes a leaked token (read or write), a copy of the database, or the offline copy on a lost device. A long passphrase makes this impractical; a short one doesn't. Treat tokens like a copy of your encrypted database.
- **A malicious server rolling notes back or hiding them.** Encryption stops the server reading or forging content. It can still serve an older version of a note, withhold or delete notes, or change the unencrypted flags (pinned, archived, trashed), which could send a note to the trash to be purged. Keep exports (`noteflare export`) of anything you can't lose.
- **Remote images in your own notes.** `![](https://…)` in a note loads that image when the note is shown, which tells the image's host your IP address. Images are fetched without a referrer, but avoid remote images in sensitive notes.
- **Your browser's history.** The app's addresses name where you are: the place, a shared notebook's or note's random id, and in your own notes and shared notebooks the label (`?l=`) and search (`?q=`) you used, and a folder's id. They stay in this browser's history on this device, never on the server, and the tab's title is only the place (never a note's title). Nothing chosen or typed inside Protected goes into an address beyond its place and a note's id.
- **Exports you download.** A Markdown export is plain text and decrypted images. The encrypted backup stays encrypted, but anyone holding it can try passphrases offline, like a copy of the database.
- **Someone else finishing a new deployment's setup.** Until its login exists, NoteFlare's first screen accepts a Cloudflare API token to create it. The token is accepted only if it can read a random code kept in this deployment's D1 database; the code never leaves the Worker, so a token for another account can't finish the setup. The token is used once and never stored.
- **Guessing the password of a file link.** A password link carries no key: its key is PBKDF2-SHA256 (600 000 rounds) of the password. Anyone who has the link can fetch the salt and wrapped key and guess passwords offline at that speed. Use a long password, or a link with the key in it.
- **Anyone holding a shared link.** A shared link carries its own key after `#`, so whoever has the whole link can read that snapshot of the note until it expires or you revoke it. Send links only to people you trust; revoke them when they are no longer needed. The key never reaches the server, the share page loads no scripts or images from elsewhere and sends no referrer (it shows the note's Markdown by building it from a fixed set of elements in your browser: HTML in the note shows as text, only http(s) and mailto links work, and no pictures load), but a link pasted into a chat or a browser history is readable by whoever sees it there.
- **The Worker seeing the link you're saving.** To fill in a bookmark's title and icon, the Worker fetches the page as soon as the link field holds a valid link, so it sees that link. It stores nothing: what comes back is encrypted in the browser. The site sees a request from Cloudflare, not from your IP address. Every bookmark is fetched this way; keep a link that is too private for that in a note instead.
- **Abuse by people you let in.** Anyone your Access policy and NoteFlare's own list (administrators and Settings → People) admit can store notes until the D1 free tier runs out, so keep the policy narrow. Attachments can be capped for each person with `MAX_STORAGE_MB_PER_USER` (files added to a shared notebook count as the uploader's); notes have no such cap.

### What the server can and can't see

| Visible to the server (and Cloudflare) | Encrypted, never visible |
| --- | --- |
| Your Cloudflare Access email | Note titles |
| How many notes, folders, bookmarks and attachments you have (together: a folder or a bookmark looks like a note), their ids and ciphertext sizes. An image larger than 400 px, an animated image or a video is stored with a small second blob (a thumbnail or still frame) uploaded right after it. A large file arrives in parts of about 8 MB, so the server sees an upload's progress | Note bodies, attached images, their thumbnails and files |
| Created/updated timestamps and version numbers | Labels, folders (names, colors, icons, which note is in which), bookmarks (links, titles, descriptions, read state, site icons, preview images and saved copies of pages), the name and type of each attachment, and which note an attachment or thumbnail belongs to |
| Pinned, archived and trashed flags, sort position | Colors |
| Argon2id salt and parameters, wrapped (encrypted) keys | Your passphrase, recovery code and data key |
| Passkey names, credential ids and PRF salts | The secret each passkey's PRF returns |
| Which notes are protected (they're in a table of their own), and their counts, sizes and timestamps | Protected notes' content, as for any note |
| Your public identity key; shared notebooks: who is in which, with what role, who added whom, who last changed each shared note and when, who added each of its files and when, and with live editing who has which note open (in a shared notebook, or your own notes on your devices), and when and how much each person types | Your private identity key, every notebook key, and shared notes', files', live edits' and cursors' content |
| How much each person's attachments take, when a storage limit is set | |
| Who may use NoteFlare: the emails (or `@domain`s) administrators added in Settings → People, who added each and when (`allowed_people`) | |
| Reminder notifications, when turned on: each browser's push subscription (an endpoint at its vendor's push service, with its keys), per person, and when a push last reached it | |
| Reminder schedule: for each reminder, an opaque random token and the time it fires, and whether it was sent | Which note a reminder is for, and anything in it (the token is kept inside the encrypted note) |
| API token names, scopes, prefixes and last-used times (token values are stored only as SHA-256 hashes) | |
| Shared links: which note or file each one points to, when it was created and expires, its download limit, and how often and when it was opened and downloaded, with the visitor's country and browser family (no IP address is stored) | The shared snapshot (title and text), a file link's message, and every link key (in the link, from a password, or in the owner's copy under the data key) |
| Request IPs and times, as for any Cloudflare Worker | |

Apart from the bookmark preview above, which runs only when you save a link, the Worker makes no outbound requests by default. With reminder notifications set up (the `VAPID_*` secrets), it sends an empty push, with no payload, to your browsers' push endpoints when a reminder is due; only the browser vendor's push services (Google, Mozilla, Apple, Microsoft) are accepted as endpoints. That push service learns that a notification was sent to your device at that time, nothing else; the notification itself says only "NoteFlare reminder". If `UPDATE_CHECK_REPO` names a public repository, it asks the GitHub API for that repository's latest release every few hours, so the app can show an update notice; the request contains no user data.

### What a token can do

| | Read token | Write token | Web session |
| --- | --- | --- | --- |
| Download ciphertext and wrapped keys | ✓ | ✓ | ✓ |
| Create, update, trash or delete notes | | ✓ | ✓ |
| Change the passphrase (re-wrap keys) | | | ✓ |
| Create or revoke tokens | | | ✓ |
| Add or remove passkeys | | | ✓ |

Tokens are accepted only on `/api/v1`, never as cookies, so they can't be used for CSRF. The web app's `/api` routes accept only a Cloudflare Access session.

## Hardening checklist for your deployment

- [ ] Cloudflare Access protects the whole Worker, with a policy that names your email(s), not "everyone".
- [ ] `ALLOWED_EMAILS` lists your own email (the administrator), and Settings → People lists the same people as the Access policy.
- [ ] `DEV_USER_EMAIL` is not set in production (it's ignored there, but there's no reason to set it).
- [ ] If `/api/v1` uses a Bypass policy, add a Cloudflare rate-limiting rule for `/api/v1/*` (one rule is available on the free plan).
- [ ] The share host (`SHARE_HOST`, `share.mallownetwork.com`) has no Access application, and your Access application doesn't cover it (no `*.mallownetwork.com` wildcard). The main host needs no Bypass rules: links made before the share host still work through `/s/*` and `/api/share/*` there if you kept that Bypass. Revoke shared links you no longer need.
- [ ] Tokens have an expiry and the narrowest scope that works; revoke the ones you no longer use.
- [ ] Your passphrase is long (a sentence of 5+ words), and the recovery code is stored somewhere separate from it.
- [ ] You read every diff before `bun run deploy`: the app's JavaScript sees your passphrase.

## Cryptography at a glance

- Passphrase → **Argon2id** (64 MiB, t=3, p=1) → key-encryption key.
- Recovery code (Crockford base32) → **HKDF-SHA256** → recovery key. A new recovery code (Settings → Security, after your passphrase) wraps the same data key under a fresh code and replaces the old wrapped copy on the server, so the old code stops opening it. Copies of the vault made before keep the old wrapped copy: a backup file, and the offline copy on a device until it next connects. The old code still opens those, so make a new backup afterwards.
- Passkey: WebAuthn **PRF** output (32 bytes, for a random 32-byte salt per passkey) → **HKDF-SHA256** (info = credential id) → passkey key. Passkeys don't log in (Cloudflare Access does), so there's no server challenge: only the real passkey can produce the PRF output that unwraps the data key.
- A random 256-bit data key, wrapped with **AES-256-GCM** under each of those keys.
- Each note: **AES-256-GCM** with a random 96-bit IV and AAD `note:<id>`.
- Each attachment uploaded since format v2: a random 256-bit **file key**, wrapped by the data key (AES-256-GCM, AAD `filekey:<id>`). The file is encrypted in 4 MiB chunks, **AES-256-GCM** under that key. The nonce is the chunk number, which is safe because the key is used for one file only; the AAD is `file:<id>:<n>:<last>`, so chunks can't be changed, reordered, swapped between files or cut off. The name, type and size are in a header encrypted under the same key. The wrapped key and header are stored beside the ciphertext (R2 metadata and D1).
- Older attachments, thumbnails, still frames and bookmark icons: **AES-256-GCM** under the data key, with a random 96-bit IV and AAD `blob:<id>`; the file name and type are inside the ciphertext.
- Only PNG, JPEG, GIF, WebP and AVIF images, and MP4 and WebM videos, are ever displayed (from blob URLs, which the CSP allows for images and media). Any other file is only saved as a download, never opened inside the app.
- A thumbnail is an attachment like any other: its own id, IV and AAD. Its id is written only inside the encrypted note.
- On your device the app keeps notes, the wrapped keys and downloaded attachments in IndexedDB as the same ciphertext the server holds; decrypted notes and images exist only in memory. Signing out deletes all of it.
- Shared notebooks: each person has an **ECDH P-256** identity key, its private half wrapped by their data key. A notebook's **AES-256** key is wrapped for each member's public key with an ephemeral ECDH exchange, then HKDF-SHA256 and AES-GCM. The wrapping is bound to the notebook, the key version and the member's email. Removing a member moves the notebook to a new key, which seals the old one so remaining members can still read older notes. The server refuses writes under an old key. Settings → Security → Verify your identity shows a fingerprint of your public key. When the owner adds someone, the app shows that person's fingerprint first, to compare with what they see under Verify your identity before their key gets the notebook's key; under People, anyone in a notebook can check any member's fingerprint. A matching fingerprint rules out a server handing out a different key. Someone removed keeps whatever they already saw, but can't read anything written after.
- A shared notebook's files: the file key is wrapped by the notebook's key instead of yours, and the object is stored as the notebook's. Members fetch it through their membership; anyone else gets a 404. Your backups include the notebooks you're in as the server holds them (ciphertext, the notebook key wrapped for you, its key chain and your wrapped identity key), so the backup's data key alone opens them.
- A bookmark's saved copy of a page is rebuilt in your browser from a short list of plain HTML tags, with no scripts, styles, forms or frames, then encrypted like an attachment. Its pictures are drawn again in the browser and kept inside the copy as `data:` URLs (the copy's own policy allows images from `data:` only). It's shown in a frame sandboxed without scripts or same-origin access, under the app's CSP, so it can't run code or load anything from the site.
- An upload cut off by a reload can be finished later: the device keeps the file's id, its wrapped key, the encrypted header and the parts already sent (`localStorage`, cleared on sign-out). None of it names the file without the data key.
- Live editing, when a note is open in two or more apps at once: each edit (a Yjs update) and each cursor position is AES-256-GCM under the shared notebook's key (or, for your own notes between your devices, your data key), with additional data naming the note, the live session and what it is (`space:<id>:item:<id>:live:<session>:doc`, `note:<id>:live:<session>:doc`, or `…:aware`). The server stores the edits in order and relays both through a Durable Object (one per notebook, one per person); it learns who has which note open and when they type, but not what. It keeps a session's edits only while the session lasts. Only owners and editors can write, under the notebook's current key and in the session going on, and a change of role, key or members closes everyone's connection to the room.
- A deleted attachment stays on the server, still encrypted, for 30 days before it's removed. To keep one a note still uses, a device sends the server the ids of deleted attachments its notes use (from the list the server gives it), without saying which notes.
- The public file page may register its own download worker (`/f/sw.js`, scope `/f/`, the share host's only service worker) to stream a large save in browsers without a save picker. It handles nothing but `/f/__download/<id>`, holds no keys and only passes on what the page already decrypted.
- Large saves in browsers without a save picker go through the app's service worker: the page posts decrypted chunks to it over a `MessageChannel`, and it answers a one-time `/__download/<random id>` request with them as an `attachment`. The bytes never leave the browser, and the server answers that path with 404.
- Protected notes are encrypted with the data key under the additional data `protected:<id>`, so a protected row can't pass for a note or the other way round. They sit in their own table, which API tokens can't reach, and their own database on the device. The app fetches and decrypts them only after you enter your passphrase again (checked by unwrapping the data key from your vault) or use a passkey (checked by unwrapping that passkey's copy). They lock again when you leave them, after 5 minutes without activity, after a minute in the background, and with the app. This keeps them from anyone using your unlocked app. It doesn't keep them from someone who can run code in it (dev tools, a malicious extension), because the key that opens them is the data key already in memory.
- In the browser the data key is a non-extractable `CryptoKey` held only in memory.
- Random 96-bit IVs are safe for far more saves than a person makes (the limit is around 2³² encryptions per key).

The implementation lives in [`packages/client/src/crypto.ts`](packages/client/src/crypto.ts) and [`packages/client/src/fileCrypto.ts`](packages/client/src/fileCrypto.ts), about 750 lines using WebCrypto and `hash-wasm`. **It has not been independently audited.**
