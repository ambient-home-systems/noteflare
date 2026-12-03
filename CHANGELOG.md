# Changelog

All notable changes to NoteFlare are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [semantic versioning](https://semver.org/). Before 1.0, a minor version may contain breaking changes; they are listed under **Breaking**.

## [Unreleased]

### Breaking

- **Signing in without Cloudflare Access is now the default** (phase 5 of [docs/LOGIN-PLAN.md](docs/LOGIN-PLAN.md)). With `AUTH_MODE` unset, a deployment signs people in itself unless Access is set up: its `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` are set, or values the old in-app Access setup saved are in its database. A new deployment, or one that never set up Access, therefore opens on **Set up NoteFlare** (the administrator's email and the setup code from its database) instead of the Access setup. **Deployments behind Access are unchanged**, and set `AUTH_MODE` to `"access"` to keep Access whatever else is set. To move a deployment from Access, follow "Switching a deployment over" in the plan; don't remove Access first. Local development: `dev.vars.sample` now sets `AUTH_MODE=access` for the quick login as `DEV_USER_EMAIL` (copy it again into `.dev.vars`).
- **The in-app Cloudflare Access setup is gone**: the first-run screen that took a Cloudflare API token and created the Access application, `GET`/`POST /api/setup`, and the `SETUP_LIMITER` rate limit (remove its block from your `wrangler.jsonc` if you kept your own). To use Access, create the application by hand and set its two values (README → Deploy). Values that setup saved keep working.

### Added

- **Stay unlocked when reloading**: Settings → Security → **When this tab reloads** → **Stay unlocked** (off by default, per device). Reloading the page or taking an app update then keeps that tab unlocked until it would lock anyway; a new tab or window still asks. The data key stays non-extractable; see SECURITY.md for what it means to keep it in the browser's storage meanwhile.
- **Expand** an open note on a computer: the button beside Pin (or **Ctrl/⌘+Shift+Enter**) makes the note take most of the screen, always that tall, with its title and toolbars in place and the text scrolling between them in a column that stays easy to read; the Contents column sits beside it as before. **Shrink** goes back. The choice is kept on this device and applies to every note until you change it; phones, where a note already fills the screen, are unchanged.
- The list view uses a desktop screen: from 1024px wide it is up to 64rem across (the "Take a note…" bar and the page's title line up with it) and reads as a table, with columns for the title and a line of text, the folder, the labels (two, then "+n" naming the rest), the reminder and when the note was last edited, which line up from row to row. A quiet header names them; **Title** and **Edited** sort the list, the same choice as the Sort menu, and choosing the one that's on goes back to Your order. Edited shows the time for today's notes, the day and month for this year's, and the year for older ones, with the full date and time on hover. A narrow list (a small window, or a wide sidebar) folds the folder in with the labels, and below 1024px rows are as before.
- The sidebar can be made wider or narrower on a wide screen: drag its right edge (between 12 and 26rem), or focus the edge with Tab and use ←/→, Home and End; a double-click goes back to the usual width. The width is kept on this device, also while the sidebar is hidden. The phone drawer is unchanged.
- **J** and **K** go to the next and previous note on the board, as the arrow keys do (with no note focused, J goes to the first), and **Alt+N** makes a new note from anywhere on the board, also from the search box, where C would be typed. On a Mac, Option+N in a text field still types ñ. Both are in the keyboard shortcuts list.
- Bookmarks work with the mouse as notes do: **Ctrl/⌘+click** a bookmark to select it (starting select mode), **Shift+click** to select every bookmark from the one selected last, and **right-click** one for its menu, opened where you clicked. A plain click on a bookmark's link still opens it, and right-clicking the link itself, selected text or with Shift keeps the browser's own menu.
- **Settings → General → Editing font**: Proportional (the default) or Monospace, kept on this device. Monospace lines up Markdown tables and code; touch screens always edit in the proportional font, as before.
- Mouse and keyboard on the board, as in a desktop app. **Right-click** a note for its menu (the ⋯ menu, opened where you clicked; in the trash, Restore and Delete forever); the Menu key and Shift+F10 open it for the focused note. The browser’s own menu stays on links, on selected text, in select mode and with Shift. **Ctrl/⌘+click** selects a note (starting select mode) or takes it out of the selection, and **Shift+click** selects every note from the one selected last to it. **Ctrl/⌘+A** selects all the notes or bookmarks shown instead of the page’s text. **Delete** (⌘+⌫ on a Mac) moves the selected notes to the trash, or the note that has the focus, and the focus goes on to the next one; Undo is in the toast. None of them act while you type in a field, in a shared notebook you can only view, or (selecting and Delete) in the trash. The keyboard shortcuts list has a new **On the board** group, and now scrolls inside its dialog instead of running off short screens.
- **Set up a new deployment from the browser.** With no administrator named (`ALLOWED_EMAILS` unset in `wrangler.jsonc` and in the database), **Set up NoteFlare** takes your email with the setup code and makes you the administrator, saved in the database, so your address never needs to be in your repository. The code is replaced once used, so only one person can claim this. With an administrator named, the setup code is only for the addresses listed, as before.
- Share link additions: a **QR code** beside every link, with **Download PNG** (black on white, made in your browser). **A password on note links**, as file links have: the link then holds no key and the page asks for it. **Copy link and password** copies both, on two lines, for any link with a password. **Include pictures** shares a note's pictures with it, decrypted by the page in the reader's browser (pictures only, up to 25 MB each and 30 a link). A link's page says **Shared on …**, and **Update link** shows the note as it is now at the same address. An expired link's page says when it expired, instead of "expired or revoked".
- Print and export a note: **Print and export** in a note's More menu, and **Ctrl/⌘+P** with a note open. **Print…** prints the note alone, as it reads (checkboxes, highlighted code, formulas, diagrams and pictures), on white paper, with links' addresses after them; the browser's **Save as PDF** gives a PDF with real, selectable text. **Download Markdown** saves a .md file (a .zip with its pictures and files when it has any) that NoteFlare and other apps read back; **Download web page** saves one HTML file with the pictures inside it, which loads nothing from anywhere. **Copy as Markdown** and **Copy with formatting** (for mail and documents; pictures left out) put it on the clipboard. With notes selected, **Download** gives one .zip of them. Viewers of a shared notebook can print and download too, and so can Protected notes while Protected is open.
- Merge notes: with two or more notes selected, **Merge** in the selection bar makes one new note of them, in the order the board shows them: each note's text under its title, with a line between them. You can change the title (the first note's); labels are combined, the folder and color are the first note's, and it's pinned if any of them was. The earliest reminder still to come is kept. The originals go to the trash, and one **Undo** puts them back and removes the merged note. The dialog says when reminders are dropped or public links will stop working, and refuses a result too large for one note. Pictures and files stay where they are.
- Templates: **Save as template** in a note's More menu keeps its title, text, color and labels as a template in that notebook. A new, empty note offers your templates as chips under its text, with **All templates…**; choose one and the note fills in, the caret where the template says. **Templates** (from the chips, the icon on the "Take a note…" bar, or the quick switcher) lists yours to use, edit, rename and delete, and **Starters** to add from: meeting notes, weekly review, shopping list, packing list, recipe and journal. `{{date}}`, `{{time}}` and `{{weekday}}` are filled in when a note is made, and `{{cursor}}` marks where the caret goes; nothing else is replaced. Templates are encrypted like notes, sync and go to the trash like them (marked **Template** there), stay off the board, search, Reminders and label counts, and are left out by older apps, the SDK and the CLI. In a shared notebook, editors make and change them and a viewer can copy one to their own. Markdown export writes them to `Templates/` with `kind: template`, and import reads them back.
- Diagrams and formulas: a fenced code block marked `mermaid` is drawn as a diagram when a note is open to read (in its light or dark), and a click opens it large with its source a click away; editing shows the source, as for any code. Formulas are written `$…$` in a line, and `$$…$$` on lines of their own or in a block marked `math`, and drawn with KaTeX. `$` starts a formula only when what follows isn't a space, and a closing `$` can't be followed by a digit, so "$5 and $10" stays text; `\$` is a dollar; code is never looked in. A diagram or formula that can't be drawn shows why, with its source. Mermaid and KaTeX are fetched the first time a note needs them, never for the lock screen; cards show a small **Diagram** tile instead of drawing one. A diagram is shown as a picture, so nothing in it can run or load anything, and a formula can't link or load anything either. Shared links show the source as code, and export, search and find use the source.
- Sort and filter: a **Sort** menu on Notes, the Archive and Bookmarks: **Your order** (as before, and the default), **Last edited**, **Date created** or **Title** (in your language's order, "Note 2" before "Note 10", untitled notes last). Pinned notes stay first; the choice is kept on this device for each place. "Last edited" means the title, text or labels changed: pinning or moving a note doesn't count, and each note now keeps that time inside its encrypted copy. In another sort, rearranging by dragging or Alt+↑/↓ says to switch back to Your order; dragging onto a folder still works. A **Filter** menu beside it: a color, **No label**, **Has unticked checkboxes**, **Has attachments**. Filters on show as chips with ×, go in the address (`?color=sage&has=tasks`), combine with the folder, label and search, and a board they empty says which filters hide notes, with **Clear filters**.
- Quick switcher: **Ctrl/⌘+K** opens a box over the page. Empty, it lists the notes you opened last on this device; as you type, notes and bookmarks (title, folder and a line of text; titles that start with what's typed first, then titles that hold it, then text, the most recently edited first), then folders, labels, notebooks, places (each Settings tab too) and commands (New note, New checklist, New bookmark, Sync now, Lock now, the theme and Keyboard shortcuts). ↑ and ↓ move, Enter goes, Ctrl/⌘+Enter opens in a new tab, Esc closes. It looks in the open notebook first, then your notes and shared notebooks; Protected only from inside Protected, and then only there. A viewer of a shared notebook isn't offered New note there. In a note's text Ctrl/⌘+K is still Link; from anywhere else in an open note it opens the switcher. The notes opened last are kept as ids on this device and go at sign-out; Protected's are kept in memory until it locks.
- Find and replace in a note: **Ctrl/⌘+F** with a note open (or **Find in note** in its More menu, on phones too) shows a find bar above the text, with a count, previous and next (Enter and Shift+Enter) and Esc to close; a second Ctrl/⌘+F lets the browser's own find through. It forgives case and accents as search does ("pho" finds "Phở", "strasse" finds "Straße"); **Aa** matches them exactly. What's typed is looked for as written first, and only when the note doesn't have it so does each word count on its own. Every match is marked, the current one more strongly, while reading and while editing. While editing, **Replace** and **Replace all** (Ctrl+H, or ⌘⌥F on a Mac); Replace all is one edit, so one Undo takes it back. A note opened from a search opens with that search in the bar and its first match in view. What's typed in the bar stays in memory and goes when the note closes.
- Contents: a note with three or more headings gets a **Contents** button above its text. It lists the headings, indented under one another: a column beside the text on wide screens, a sheet from the bottom on phones. Choose one to go there: reading, the text scrolls to it; editing, the caret goes to the end of its line. While you read, the section in view is marked. Branches fold, and what you folded is remembered for each note until NoteFlare locks (in memory only, never the headings' words). A shared link to a note with three or more headings starts with a folded **Contents** list; its entries scroll the page and never change the link.
- Links between notes: type `[[` in a note's text to pick another note in the notebook (recently edited first, narrowed as you type, accents forgiven) and link to it, or **Create a note titled …** to make one and link it at once. The format bar's Link button also offers **Link to note…**. Paste a note's address and it becomes a link with the note's title; **Copy link to note** in a note's menu copies one. A click opens the linked note in the app (Back returns), Ctrl/⌘-click opens it in a new tab, and a link to a note in the trash or deleted says so. Under an open note, **Linked from** lists the notes in this notebook that link to it. Markdown export writes links as relative paths between the files, so they work in other Markdown apps; importing Markdown turns relative `.md` links and Obsidian `[[wikilinks]]` between the files back into links, and a restored backup keeps its links. Notes moved to another notebook together keep the links among them. Links stay inside the encrypted note: the server learns nothing new.
- Version history: **Version history…** in a note's More menu lists its earlier versions by day and time (and who saved each, in a shared notebook). Read one as it was, or as **Changes** against the note now, then **Restore this version** (with Undo; the text it replaces is kept too), **Copy to a new note**, or delete one or all of them. A version is kept when a note's text changes, at most every 5 minutes: all of them for a day, then one a day for 90 days. Versions stay encrypted (each is the note's earlier ciphertext, unchanged), go when the note is deleted for good, and count toward your storage under Settings → Storage. Moving a note with versions into or out of Protected asks first, since its versions can't go with it. Works in Protected, shared notebooks and the demo.
- Reminders reach you with NoteFlare closed: Web Push, with nothing in the push itself (the notification says only "NoteFlare reminder"). The server keeps an opaque random token and a time per reminder, never which note. Set the `VAPID_*` secrets to turn it on (`node scripts/vapid.mjs`); without them reminders still alert while the app is open, and the app says so. Turn notifications on from a note's reminder menu or the Reminders page; if the browser blocks them, it says how to allow them.
- "Overdue reminders" after unlocking: reminders that came due while NoteFlare was closed or locked, at the top of Notes and Reminders, each with Open, Done and Snooze 1 hour.
- Delete forever has Undo: the note leaves the trash at once, and only after 8 seconds (or when you close or leave the page) is it deleted, with its images.
- A format bar while editing: Bold, Italic, Heading, Bulleted and Numbered list, Quote, Link and Code, each with Undo. Shortcuts: Ctrl/⌘+B, I, K, E, Shift+7 and Shift+8.
- Family sharing: invite someone who hasn't set up NoteFlare yet. The invite waits ("Waiting for … to set up NoteFlare", with Copy invite message), survives reloads, and turns into "… is ready" with Add now once they've set up. Adding no longer needs comparing key fingerprints first: a member shows "Not verified" with Verify now (both fingerprints and a four-word phrase) and Mark as verified, kept on your device. Someone added to a notebook sees "<owner> shared <name> with you" once. "Move notes into <name>" picks your notes and bookmarks to move in, with one Undo.
- Search finds every word, in any order ("onion ginger"), and "quoted phrases" as written. A search narrowed by a folder or label says so, with "Search everywhere in <notebook>", and "Search all notebooks" lists matches in your notes and shared notebooks (never Protected), each with its notebook.
- "Take a note…" at the top of Notes on wide screens, with New checklist and a picture/file button; "Add a link…" on Bookmarks.
- A real list view: one compact row per note with its color, title, a line of text, folder and labels, reminder, date and ⋯.
- Settings → Security: auto-lock "Only when I close the app", and "Lock Protected after" 1, 5 or 15 minutes.
- Get started also offers Install on this device and Invite family; each ticks itself.
- The lock screen has "Not you? Sign out", which says first if changes would be lost.
- On touch screens, a long press on a card starts select mode with it picked.
- Attach in a note on a phone offers Take a photo.
- `IOS_SHORTCUT_URL`: link a Shortcut you made once, and the iPhone section offers "Get the Shortcut" instead of the steps.
- Addresses written as `/notes/<id>`, `/protected/notes`, `?media=files` and `/settings/appearance` (or `sharing`, `about`) work too.
- `scripts/unlock-smoke.mjs`: unlocks many times in fresh browsers with motion on and counts crashes.

- Family can sign in. `ALLOWED_EMAILS` names the administrators; they let other people in from **Settings → People** (an email, or `@domain` for everyone there), with no redeploy, and remove them again (their notes stay stored and come back if they're added again). Someone signed in to Cloudflare but not on the list sees "This NoteFlare is private" with "Use a different account", instead of an endless "Sign in again". Adding someone to a shared notebook says, under the address, when they can't open NoteFlare yet (administrators get a link to People) or haven't set it up yet.
- Addresses for everything: `/notes`, `/bookmarks`, `/media`, `/reminders`, `/archive`, `/trash`, a shared notebook (`/nb/…`), an open note (`…/note/…`), Settings (`/settings/…`), and a folder, label or search in the address. Back closes the open note, the phone drawer and Settings before it leaves a place, so Android's Back no longer closes the app with a note open. Reloading and unlocking returns to where you were. An address to something that's gone shows the nearest place and says so; one in Protected asks for your passphrase first.
- Settings → General → Animations: Follow system, On or Off, on this device. Off turns off every animation, the page transitions and the theme circle included.
- After first setup, where passkeys work, a card offers "Unlock faster with Face ID, Touch ID or Windows Hello" once (Set up, or Not now for good). With a passkey, the lock screen offers it first.
- Settings → Security → Lock automatically after: 4 hours, besides 1, 5, 15, 30 and 60 minutes.
- Search finds matches in Bookmarks and the Archive too, listed after this place's own ("Bookmarks (2) →", "In Archive (1) →", each a jump there with the search kept), and a search that finds nothing here offers "Look in the Archive" when archived notes match.
- Select several notes to give them a color or move them to another notebook (their images and files go with them). Moving several into a folder can be undone too.
- An Attachments strip under the text while editing: each picture as a thumbnail (click for a larger view) and each file with its name and size, in order, each with Remove.
- The note editor's More menu: Insert table…, Folder…, Remind me…, Move to notebook…, Share link…, Make a copy, Pin, Archive and Move to trash, each with its name.
- Typing a letter in a note open for reading starts editing with it.
- Labels in the sidebar, under Folders (they fold, and stay folded on this device). The label chips above the board stay on narrower screens, and the chosen one shows × to clear it.
- Arrow keys move between cards; Tab stops once per card (and on its checkboxes), and on a card's buttons only once you're in it.
- Bookmarks: a line under the filters says what the unread dot means, until "Got it". "Read later" on a new bookmark starts as the last one was saved on this device.
- Lock now at the bottom of the menu on phones.
- A note in the trash says so at the top: "This note is in the trash. Restore it to edit."
- Protected notes. Move a note to **Protected** (Move to notebook, on any note), or write one there. Protected notes don't show on the board, in search, labels, reminders or images. Opening Protected asks for your passphrase or a passkey again, and it locks when you leave it, after 5 minutes without activity, or after a minute in the background. They're kept apart on the server too, never served to API tokens, and backups include them, still encrypted. Moving a note keeps its attachments and ends its public links.
- Shared notebooks. Make one with the + beside Notebooks in the sidebar, then add people on this deployment by email address as editors or viewers. Before adding someone you see their key's fingerprint, to compare with what they see under Settings → Verify your identity. A shared notebook has its own folders, labels, bookmarks and trash; edits from different people merge like edits from your own devices and arrive while the app is open. Cards say who edited a note last. Move a note into a shared notebook, or back to your notes, from its actions. Viewers can read, pin and archive for themselves, and copy notes into their own. The owner changes roles, removes people (the notebook moves to a new key they don't get) and can delete it; others can leave. Everything in it, its name included, is encrypted for its members only. Images and files work there too: they're stored as the notebook's, under its key, and moving a note in or out copies them. Owners and editors can set reminders on its notes. Backups include your shared notebooks, still encrypted, and restoring one you've lost puts its notes in your own notes, in a folder named after it (without their files).
- Bookmarks as cards, with the page's preview image (fetched by the Worker, shrunk and encrypted in your browser). Switch between list and cards above the bookmarks; older bookmarks can get a picture from their ⋯ menu.
- Click a bookmark's site to see only that site's bookmarks.
- Save a copy of a page from a bookmark's ⋯ menu: the text, headings, lists, tables, links and pictures, encrypted, readable later even if the page changes or goes away. Scripts and styles are left out, the pictures are kept inside the copy, and it opens in a sandboxed frame. There's also a link to the page in the Wayback Machine.
- Select several bookmarks to label them, file them in a folder, mark them read or to read later, archive them or move them to the trash.
- Move a bookmark to another notebook (a shared one, or Protected) from its ⋯ menu, with its icon, preview and saved copy.
- Settings → Your data → Export and backup → Download bookmarks (.html): a bookmarks file browsers and linkding can import, with your folders.
- Put folders in your own order: drag one onto another, or use Move up and Move down in its ⋯ menu.
- Imports go to the notebook that's open: a shared notebook you can edit (with its images), or Protected while it's open.
- Share by link works on older attachments too: the file is saved again in the current format first, and your notes point at the copy.
- On a public file link, Firefox and Safari save files of 32 MB or more straight to disk instead of holding them in memory.
- Drag a card or a bookmark onto a folder in the sidebar (or onto No folder) to move it there.
- Markdown front matter can say `category: Work/Clients`. The export writes it, and the import files the note in that folder, matching your folders by name or making them. Settings → Your data → Import → "Import a Markdown folder, keeping its folders" keeps a folder's folders, and their folders as subfolders.
- File links can expire on a date you pick (up to a year ahead) and allow any number of downloads up to 10,000.
- Share an image by link from the button on its corner when a note is open.
- Pause an upload from its tile, and resume it. If the tab closes or reloads during an upload, the note offers to finish it: pick the same file and only the rest is sent.
- `MAX_STORAGE_MB_PER_USER` sets how much each person's attachments may take (unset: no limit). Settings → Your data → Storage shows your allowance, and an upload past it says why it was refused.
- Live editing in shared notebooks: when several people (or your own devices) have the same note open, each sees the others' typing as it happens, with their cursors and names in the text and who's typing above it. Edits are merged as they arrive, encrypted with the notebook's key; the server relays and keeps them without being able to read them. An edit made offline or in an older app is merged in when it arrives.
- Live editing of your own notes between your devices: open the same note on your laptop and your phone and each shows the other's typing as it happens, encrypted with your data key. A note is live only while it's open in two or more places; alone, the editor works as before, and nothing is kept on the server.
- When someone selects text in a note you're editing together, you see their selection, tinted in their color.
- Settings → Security → Verify your identity: the fingerprint of the key shared notebooks are encrypted for. It's made on your first unlock.
- Share files by link. "Share by link" beside a file in a note, in the Files tab or in the image viewer makes a public link on `share.mallownetwork.com` (`SHARE_HOST`). You can set an expiry from 1 hour to never, a download limit, a password and a message. The recipient's browser decrypts the file: the key is in the link, or comes from the password, and never reaches the server. Downloads count against the limit even when two people try at once.
- Settings → Your data → Shared links: every note and file link that hasn't expired, with downloads, views, last use and the visit log (country and browser only, no IP address), and Copy, Add 7 days and Revoke.
- Attachments up to 250 MB (set with `MAX_UPLOAD_MB`). Files are encrypted on your device in 4 MB chunks under a key of their own and uploaded in parts, so a dropped part is retried and memory use stays low; downloads are decrypted as they arrive, straight to disk in Chrome and Edge, and through the app's service worker in Firefox and Safari for files of 32 MB or more.
- Animated GIF, APNG, WebP and AVIF, and short MP4 and WebM videos (up to 50 MB) in notes. On the board and in the image library they show a still frame with a badge and play while you hover; in a note they play on their own, unless your system asks for reduced motion.
- Settings → Your data → Storage: how much of R2's free 10 GB your attachments and backups use, with a warning from 8 GB.
- Bookmarks, to replace a linkding server. Save a link with a title, description, your notes, labels and a folder; the title, description and site icon are filled in from the page. Mark links to read later, archive them, filter by label and search them. Save from a desktop browser with a bookmarklet, from Android's share menu with the installed app, or from an iOS Shortcut. A link shared from another app now becomes a bookmark instead of a note. Bookmarks and their icons are encrypted like notes, duplicates are flagged, they share the trash with notes, and backups keep them.
- Folders. Put each note in one, such as Work, Home or Recipes, with a color and an icon, and nest one level of subfolders. Wide screens list them down the side with counts; on phones they're in the drawer. Choosing one shows only its notes, and new notes go into it. Move notes from the editor or several at once from the selection bar. Deleting a folder keeps its notes, and Undo brings it all back. Folders are encrypted like notes, kept in backups, and stay folders in a Markdown export. Labels stay as they are: tags across folders.
- Deploys run on GitHub Actions: every pull request is checked, and every change to `main` is checked and deployed, with database migrations applied before the new code goes live. A rollback is one click on the Actions tab.
- Select several notes to pin or unpin them, or to archive them (in Archive, to take them out), each with Undo.
- A Show button inside passphrase fields (setup, unlock, recovery, Change passphrase and Protected). The passphrase is hidden again when the form is sent, so password managers still recognise the field.
- A "Skip to notes" link, the first thing Tab reaches once the notebook is open.
- Settings, from the account menu: General (language, theme, animations, install, keyboard shortcuts), Security (passkeys, change passphrase, auto-lock, verify your identity, new recovery code), People (administrators), Your data (import, export and backup, shared links, storage) and Advanced (API tokens, about and updates).
- Settings → Security → New recovery code. After your passphrase, a new code replaces the old one, which stops working straight away. It's shown once, with Copy, Download and "I've stored this", as at setup. Backups you made before still open with the old code, so make a new one afterwards.
- Auto-lock after 1, 5, 15, 30 or 60 minutes without activity (Settings → Security), chosen on each device. 15 minutes is still the default; Protected keeps its own 5.
- "Get started" after a new setup: add a passkey, import your notes, make a backup. Each step ticks itself off, and the list goes for good once they're done or you hide it.
- A search that finds nothing offers "Create a note titled …".
- Insert table, on the note editor's toolbar (in More on phones): pick a size on a grid, and the table goes in with its first heading selected, ready to type over. In a table, Tab moves to the next cell and Shift+Tab to the previous one; Tab in the last cell adds a row.
- Put bookmarks in your own order: drag one onto another, in the list or as cards, or move the focused one with Alt+↑ and Alt+↓. New bookmarks still start at the top.
- "Images" in the sidebar is now "Images and files", since it lists both, and its count includes files.
- Passphrase fields say when Caps Lock is on, and where you repeat a new passphrase they say as you type whether the two match.
- `node scripts/contrast.mjs` reports the contrast of muted text, links, code colors, input borders and the focus ring on every note color, in both themes. A test keeps them at WCAG AA.
- **Share…** where the device has a share sheet (iPhone, iPad, Android, Safari and Edge on desktop): in a note's **Print and export**, the note goes out as its text, as Copy as Markdown gives it; with notes selected on a phone, **More → Share…** sends them as Markdown files (as Download Markdown writes them), or as one text where files can't be shared. Nothing is sent anywhere else.
- A tab bar at the bottom of a phone held upright: **Notes**, **Bookmarks**, **Reminders** and **Search**, each with its name, in thumb reach. Search puts the caret in the search box. The ☰ drawer still has notebooks, folders, labels, Images and files, Archive and Trash. The bar steps aside while the keyboard is up and while selecting (the selection bar takes its place); the New note button and toasts sit above it. A phone on its side, tablets and wider screens are as before.
- Pull down on the notes, at the top, to sync on a touch screen: "Pull to sync", "Release to sync", then "Syncing…". It isn't there while selecting or with a note, dialog, menu or the drawer open, and it keeps the browser's own pull to reload (which would lock NoteFlare) from starting. With animations off, the sign doesn't move or spin.
- Accounts without Cloudflare Access (phase 4 of [docs/LOGIN-PLAN.md](docs/LOGIN-PLAN.md)), for deployments with `AUTH_MODE` set to `builtin`. A new deployment opens on **Set up NoteFlare**: the administrator (an address in `ALLOWED_EMAILS`) enters the setup code read from the deployment's database (the screen gives the command, and names the D1 console as the other way), then chooses a passphrase. Adding someone in **Settings → People** gives a link to send them (shown once, with Copy), good once for 7 days; they open it and choose their passphrase. **New link** replaces one; for someone who already has an account it's a sign-in link, good once for 24 hours, for when they've lost every way in (it signs them in; their notes still need their passphrase, a passkey or their recovery code). An administrator who is locked out uses **Administrator? Setup code** on the sign-in screen. **Settings → Security → Browsers** lists where you're signed in, with **Sign out** and **Sign out everywhere else**, and the browsers you trust, with **Forget**. `scripts/signin-smoke.mjs` runs all of it in a browser.
- Passkeys that sign in (phase 3 of [docs/LOGIN-PLAN.md](docs/LOGIN-PLAN.md)). A passkey you add from now on (Settings → Security → Passkeys) also signs you in, not only unlocks: the server checks it when it's added and keeps its public key. With `AUTH_MODE` set to `builtin`, **Sign in with a passkey** on the sign-in screen needs no email: one Face ID, Touch ID or security-key touch signs in and unlocks; where the passkey can't unlock (no PRF), it signs in and asks for your passphrase. Passkeys added before show **Unlocks only**, with **Set up for sign-in**: it makes a new passkey with the same name, removes the old one and, where the browser can, tells your password manager the old one is gone. Behind Access, passkeys unlock as before.
- Signing in without Cloudflare Access, with the passphrase (phase 2 of [docs/LOGIN-PLAN.md](docs/LOGIN-PLAN.md)). Behind Access nothing changes in how you get in, but your account gets ready for the switch: the first time you unlock with your passphrase, NoteFlare saves a sign-in key made from it (never the passphrase) and remembers this browser, without asking. **Settings → Security → Authenticator app** sets up a 6-digit code from an app on your phone (scan a QR code, or type the key), asked when your passphrase signs in on a browser your account hasn't used; replacing or removing it asks for your passphrase. Settings → Security also says when your recovery code can only unlock and not yet sign in (an account made before this version), which a new recovery code fixes. With built-in sign-in, a **Sign in** screen takes your email and passphrase once, which both signs in and unlocks; a new browser also asks for the code, and **Use recovery code** signs in with the code and sets a new passphrase. Five wrong tries in a row block that address for a minute, doubling up to an hour, but never on your own trusted browsers. Once your account has a sign-in key, changing the passphrase or recovery code needs the current one, which closes a gap where any signed-in session could replace your wrapped keys. A new passphrase ends your other sessions and forgets your other trusted browsers.
- The groundwork for signing in without Cloudflare Access (phase 1 of [docs/LOGIN-PLAN.md](docs/LOGIN-PLAN.md)), in the Worker only. It adds migration `0020_builtin_login.sql` (new tables and columns that Access mode never reads), the `AUTH_LIMITER` rate limit (20 a minute per IP, for the sign-in routes anyone will be able to call), and a daily clean-up of what has expired. In built-in mode: the session cookie alone says who you are (an Access token and `DEV_USER_EMAIL` are ignored); a session ends 30 days after it was last used and 180 days after it began; every `/api` request other than `GET` must come from the app's own origin; `POST /api/auth/signout` ends the session; removing someone in Settings → People ends theirs; and with no administrators nobody gets in. Failed passphrase, code and recovery attempts will be counted per account (five free, then 1 minute doubling to an hour), and a stranger's never count against your trusted devices.

### Removed

- The in-app Cloudflare Access setup (see Breaking). Access itself stays supported, set up by hand.
- The donation link, the "Update now" button and the links to the original project's website. Source and problem reports now open this copy's own repository.

### Changed

- Cards no longer rise under the pointer; their shadow still deepens, so a dense board stays still as you move across it. In the search box, the Ctrl/⌘+K hint now says what it does (**Go to**) and shows only on wide screens; **/** still marks the box. The sidebar's **New note** button shows its shortcut, **C**.
- Settings is larger on a computer: up to 56rem wide and 46rem tall (less on a short screen), with the tabs down the side and only the tab's content scrolling, so it no longer scrolls inside a small box on a 1080p screen. Longer sentences keep to a line length that reads easily. Phones keep the full-screen page.
- On a computer a note's text is now edited in the same font as it reads, at 16px, instead of 14px monospace; Settings → General → Editing font switches back to monospace. **Ctrl/⌘+Enter** saves and closes a note from anywhere in it, also with the focus on a toolbar button or in the find bar, and not only from its title and text. Its menus and the dialogs opened from it keep their own keys.
- Dragging a note to reorder it shows where it will land: as you drag, the note (faint, outlined) moves to the place nearest the pointer and the other cards make room, in the grid and the list, and letting go keeps exactly what is shown. Before, the note went before or after the card under the pointer depending on which way it had come, could end up in another column, and a drop between cards went to the card last passed over. Dragging into or out of Pinned still pins or unpins; a note near the line between Pinned and Others stays in its own section unless it is dragged clearly into the other. Leaving the board, or Esc, puts the note back. Bookmarks are unchanged.
- The header keeps search, sync, Lock and your account. The sync cloud opens its details with Sync now; the theme switch is in the account menu (with Keyboard shortcuts), and the notes layout switch is beside Select.
- Wide screens have no floating New note button over the notes; phones and tablets keep it, with room below the last card.
- Cards on pointer screens show Color, Archive and ⋯ on hover (Pin stays in the corner).
- The note editor's toolbar: Checklist, Attach, Labels, Color, Reminder and More, 44 px each on phones. Phones have no Edit/Preview switch: tap the text to edit, Done to read again. Folder… has a folder icon and Move to notebook a book icon.
- Reminders is always in the sidebar, with an empty page that says how to set one.
- A new bookmark's Read later is off until you turn it on.
- Toasts on phones: over the notes they show at the bottom, in thumb reach, just above the New note button or the selection bar; while a note, a dialog, a menu or the keyboard is open they show at the top, so they never cover the editor's bar or a form. **Undo** in a toast is easier to tap (44 px).
- The selection bar on phones names its actions: **Labels**, **Folder**, **Archive**, **Trash** and **More**, each with its name under the icon. More lists Pin (or Mark as read), Move to notebook…, Download, Merge and the colors, each with its name.
- Menus on phones open as a sheet from the bottom of the screen: full width, rows 44 px tall, above the keyboard and clear of the home indicator, scrolling when they're long. That's every menu: a card's ⋯, a note's More, Labels, Color, Remind me, Attach, Sort, Filter, the account menu and the rest. Wider screens keep the menus beside their buttons.
- Only the language in use is downloaded, and rarely used screens load when first opened: the lock screen needs about half the JavaScript it did.
- Search also folds ø, ß, æ, œ and the Vietnamese horn (ơ, ư) and ignores extra spaces.
- Export and backup: "Restoring it needs the passphrase you use today" is a highlighted note.
- Protected's passphrase field has a visible label.
- The sidebar starts with a notebook switcher (My notes, Protected, your shared notebooks with their People and Rename, and New shared notebook), then New note (or New bookmark) on wide screens, the places, Folders, Labels, and Archive and Trash. There's no "All notes", "All bookmarks" or "All" chip any more: the place is everything, and choosing the chosen folder or label again leaves it. The page title is a breadcrumb, "Notes › Work › #dev", each part a way back.
- Choosing a folder while on Images and files or Bookmarks, when nothing there is in it, shows its notes. Folder counts count what the place you're in lists, and say so ("Folders · bookmarks"); the chosen folder keeps its count. Images and files narrow to the chosen folder.
- Settings has its own address and five tabs: General, Security, People (administrators), Your data and Advanced. The account menu keeps your email, sync status, Settings, Lock now and Sign out; Keyboard shortcuts are in Settings → General (and still on ?). An available update is marked in Settings → Advanced.
- Plainer words: Storage says how much is used, with a bar only against a per-person limit; nothing mentions R2 or "included free". About says nothing about update checks when they're off. Change passphrase: "Only the lock on them changes."
- The note editor's toolbar is Checklist, Attach, Labels, Color and More; nothing scrolls sideways on a phone. Open a saved note and the footer says "Click the text to edit" (or "Tap…").
- Search ignores accents ("pho" finds "Phở", "dang" finds "Đặng"), and looks in folder names too. The search box says what it searches ("Search the archive", "Search Family").
- Confirm buttons say exactly what happens: "Delete 4 notes forever", "Sign out and lose 2 unsynced changes", "Delete notebook for everyone".
- Shared note links show a checklist as ☐ and ☑, and each picture as "Image not shared", with a line saying how many were left out. The page uses its own small Markdown renderer, with no library.
- One or two pinned notes share the board with the others instead of a row of their own, and the board uses wide screens (6 columns at 1920 px).
- Every passphrase field has a visible label and a Show/Hide toggle; setup counts characters until the passphrase is long enough.
- The first notes show about a tenth of a second after unlocking (about 0.3 s on a new device), instead of 2–3 s with 600 notes: the first screen's notes are decrypted and shown first, and a card builds its menus only when you reach it. "Decrypting… n of m" shows until the rest are in.
- "NoteFlare is saved on this device and now opens offline" waits for the first unlock instead of appearing on the passphrase screen.
- Bookmarks call their tags labels, as notes do, and a label picker, on a note or a bookmark, offers the labels you use on either. The label chips above the board still filter notes, and Bookmarks still filters bookmarks.
- A shared notebook has a ⋯ menu beside People on its banner, and on its row in the sidebar: Rename notebook, People, and Leave notebook (or Delete notebook, if it's yours). Before, these were only inside the People dialog.
- Destructive actions ask in the app's own dialog instead of the browser's: a title, what will happen, Cancel, and a button named after the action, red when it deletes something, with focus on Cancel. Deleting one note forever from the trash, from its card or from the editor, now asks first too, naming the note.
- Notes still open in reading mode, as their card shows them, but one click or tap on the text starts editing where you clicked. It took a double-click before.
- The note editor: Edit/Preview sits under the title. Labels, Folder, Checklist, Color and Reminder stay on the toolbar; Archive, Share, Make a copy, Move to and Move to trash are in a More menu, with Move to trash last and set apart. The toolbar is one row on every screen, with Close at its end (Done at the top on phones). The bookmark dialog names Labels and Folder too.
- A new note starts with the cursor in its title. One made from a search, or shared to the app, already has its title and starts in its text.
- Editing a note shows its Markdown in a monospace font, so lists and code line up.
- The sidebar marks only where you are (Notes, Bookmarks, Archive…). The notebook and the folder that narrow it get a lighter mark, and Archive, Trash and Images and files mark no folder.
- Plainer words: "Set passphrase" at setup; Passkeys, Verify your identity and API tokens in Settings; numbered steps in the Cloudflare setup, which says what Zero Trust is when it mentions it; and Change passphrase says your notes and your recovery code stay the same. A wrong passphrase and a wrong recovery code each have their own message. The iPhone Shortcut steps are five shorter ones.
- Muted text, links and code colors are a step deeper (lighter in the dark theme) so they read on every note color, input borders are darker, and the focus ring is solid instead of half transparent.
- Empty Trash, Archive, label and Reminders views, and searches that find nothing, say what belongs there. A search that finds nothing offers Clear search.
- Disabled buttons like Save bookmark are grey instead of a faded orange.
- Checklist boxes are easier to tap: a larger target everywhere, and taller rows on touch screens.
- The sync indicator is a cloud, so it isn't mistaken for Lock now beside it.
- Card actions show faintly at rest instead of leaving an empty strip, and fully on hover or keyboard focus. On touch screens a card has one ⋯ instead: color, Pin, Remind me and the rest are in it.
- Phones fit more cards on a screen (two instead of about one and a half): tighter padding and type, and long cards are cut shorter. The New note button folds to its icon while you scroll down, so it covers less of them.
- Pinned notes share their row instead of leaving half of it empty, and a long card fades out at its edge without a blank band below.
- Cards, dialogs, menus, the note editor and the New note button share one set of corners, shadows and surface colors, in both themes. Dialogs are white (dark grey in the dark theme) like the editor, and the search box has a visible edge.
- The lock screen's ciphertext is quieter and keeps clear of the form.
- In list view, and in Bookmarks, the heading and Select line up with the notes.
- Navigation moved to the sidebar: Notes, Bookmarks, Reminders and Images and files at the top, then your notebooks and folders, with Archive and Trash at the bottom. The ☰ button shows or hides it, and on phones opens it as a drawer. Wide screens show a sidebar icon for it; ☰ is for the drawer. The header is one row: labels sit under the page title, and the board says where you are ("Work / Notes"). Only the place you're in is marked: "All" has no count, and "All notes" in the folder list appears once you have a folder.
- The account menu holds your email and sync status, Settings, Keyboard shortcuts, Lock now and Sign out. Everything else moved to Settings.
- Moving several notes to the trash, deleting a label and deleting a folder no longer ask first: each has Undo, like moving one note to the trash. Revoking an API token (it was "Click again to revoke") or a public link, and removing a passkey, now ask in the app's dialog.
- The folder dialog and the label menu say how they differ: a note is in one folder, and can have many labels.
- The reminder menu and the empty Reminders view say reminders ring only while NoteFlare is open.
- Touch targets are at least 44px on phones, the sync button included.
- Public links get their own hostname, which serves only shared links: never the app, its service worker or the API. New note links use it too; old ones keep working. The Worker now runs first for every request so it can enforce this.
- Note links count their views.
- Uploads show their progress as a percentage, with the preview coming into focus through cipher text as it reaches the server.
- The Markdown export leaves out files over 100 MB, and anything past 500 MB in all, and says how many.
- The first sync of a large notebook arrives in pages of 500 instead of one response.
- A new logo: three fanned note cards, in the browser tab, the app, and the icon on your home screen.
- The release check is off unless `UPDATE_CHECK_REPO` names a public repository, so the Worker no longer contacts GitHub by default.
- The editor warns when a note gets close to the largest size the server saves (about 384 KB of text).

### Fixed

- Reordering notes in one row (a row of pinned notes, or notes of the same height) changed their order but not where they were drawn, until the page was loaded again: the board skipped laying out when the same places merely belonged to other cards. Dragging and Alt+↑/↓ both showed it.
- iPhone and iPad in Safari: reminders said they ring only while NoteFlare is open. They now say that alerts with NoteFlare closed need it on the Home Screen, with **Add to Home Screen…** for the steps. In NoteFlare on the Home Screen, blocked notifications point to the Settings app (Notifications, then NoteFlare) instead of an address bar it doesn't have.
- The Add to Home Screen steps fit Safari's newer layout too: if Share isn't on the toolbar, tap ••• first; leave "Open as Web App" on.
- Opening NoteFlare in the dark theme no longer flashes light first, and the phone's status bar takes the theme's color from the start, also when NoteFlare's theme differs from the system's.
- Phones: typing in a note with the keyboard up leaves more room for the text. The "Edited…" line and the label and folder chips step aside while you type, the title shows its first line, and the format buttons and the note's buttons share one row that scrolls sideways (on an iPhone SE, about 230 px of text instead of about 110).
- A phone on its side gets the phone layout: the note fills the screen, dialogs sit above the keyboard, and the header, the board, the selection bar, the open note and Settings keep clear of the notch.
- A long title shows in full in an open note on a phone, over as many lines as it needs, instead of being cut off.
- The text of a note grows with what you type on iPhones and iPads before iOS 26.2 too, instead of scrolling in a small box.
- No thin dark line down the left edge of an open note on some phones.
- The "/" and Ctrl K hints in the search box are gone on touch screens without a keyboard or mouse.
- Touch screens: tapping a label or folder chip in an open note (or in the bookmark dialog) no longer takes it off at once. Each chip has a visible × that removes it; the chip itself does nothing when tapped. With a mouse, clicking the chip still removes it, as before.
- Touch screens: a long press on a card on the board only picks the card. Its text can't be selected and shows no callout (Save image, link preview); links and checkboxes in cards still work, and the text of an open note is still selectable.
- Touch screens: controls that were smaller than 44 × 44 now take taps over at least that much: the search box's clear button, the color swatches, Sort and Filter, the drawer's close button, New folder and Labels rows, the switches in Settings, the show-passphrase button, menu rows, the search fields in the Labels and Folder menus, the Insert table grid, template chips on a new note, the breadcrumb at the top of a folder or label, checkboxes in notes and cards, a note's title on a phone, text fields, and the format buttons on a 360 px wide phone.
- "Search bookmarks" fits in the search box on a phone (from 375 px wide); longer placeholders end in "…" instead of being cut off mid-letter.
- Touch screens: a note's text is edited in the app's own font instead of a monospaced one, so more fits on a line (about 44 characters of ordinary text instead of 36 on an iPhone 15). Find's highlights, other people's carets and the note-link picker still line up with it.
- Dragging a note to rearrange the board sometimes did nothing: letting go just past a card's edge, or in the gap between cards, dropped it on the board instead of the card, though the card was still highlighted. A drop anywhere on the board now goes to the highlighted card. And when two notes sit at the same place in the order (notes made at the same moment, as an import does), a note dropped between them could stay where it was; the section's order is now numbered afresh when that happens.
- In Safari, cards on the board could still go blank, or jump between columns, as the pointer moved over them. Safari draws cards inside CSS columns wrongly when they move or animate, so the board no longer uses them: NoteFlare places each card itself, in the shortest column so far, in every browser, and Safari now skips drawing cards far off screen as other browsers do, which keeps large boards quick. Cards keep every effect (the lift on hover, the press, the fade on long cards). The board now reads across and then down, and Tab and screen readers go through the cards in the board's order.
- Safari 18 and later (Mac, iPhone and iPad) didn't offer passkeys, though it supports them: it doesn't announce the feature NoteFlare needs, so NoteFlare now goes by its version. Setting up a passkey still says so if it can't work.
- After an update, NoteFlare could open to a blank page: a piece of the app that had moved was answered with the page itself, which the browser refused, and the offline copy could keep that answer. A missing piece now gets a plain "not found", is never kept offline, and the app reloads once to fetch the new version; if it still can't load, it says so with a **Reload** button instead of a blank page.
- On a Mac, Ctrl-clicking a row in the quick switcher opened the browser's menu (Ctrl-click is a right-click there). ⌘-click opens it in a new tab, as ⌘+Enter does.
- In Safari (Mac, iPhone and iPad), notes on the board could go blank and the columns jump (five became three) as the pointer moved over them. Safari took cards in the later columns for off-screen ones and skipped drawing them; it now draws every card, as other browsers still skip only cards far off screen.
- A note open to read that's mostly diagrams and formulas could hardly be edited on a phone (there's no Edit switch there): only a tap on its words started editing. A tap on the empty space below the note now starts editing at the end, and a tap on a formula starts editing at its source. A tap on a diagram still opens it large.
- On iPhone and iPad, picking a note in the list that **Link → Link to note…** (or `[[`) opens did nothing: the tap took focus from the text and the list closed before the pick. The list now stays for the tap and links the note where `[[` was.
- In NoteFlare added to the Home Screen on iPhone or iPad, **Print…** did nothing: iOS doesn't let Home Screen apps print. It now says so and offers **Share as web page**, which can be printed from Files or Safari.
- Print did nothing on iPhone and iPad (and in Safari): those browsers only print during the tap that asks for it, and the note was still being drawn. Opening **Print and export** now gets the note ready, so **Print…** prints at once; if it isn't ready yet, a **Ready to print** dialog appears and its **Print** button prints.
- A note whose text starts with a line of `---` and has another `---` further down showed nothing of what was between them, when reading and on its card (the text was still there when editing). A leading `---` is a rule now, like any other, and Contents lists the headings under it. Importing a Markdown file that opens with a rule no longer drops the text up to the next rule as front matter: only lines that read as YAML (`title: …`) are.
- A note too large to save showed "will retry on your next edit" while the editor said to shorten it, and couldn't be moved to the trash. There's no toast now, and trashing it works (a saved note's last saved text goes to the trash), clearing the banner.
- The unlock animation does less: 12 cards at most, shorter ciphertext, no glow, and none on devices with little memory or four cores or fewer.
- "Skip to notes" lands on the first note.
- Unlocking no longer runs a page transition, and no more than 12 cards take part in any transition, with one transition at a time: Chromium's tab could crash shortly after unlocking a board of notes.
- A note editor that fails to draw keeps what was typed, closes, and offers Reopen.
- Ending a list with Enter on an empty item leaves a blank line, so the next line isn't part of the last item; an empty indented item moves out a level first.
- The label and folder search boxes in a note get what you type (the menu took it), and Enter makes a new label.
- A note in the trash opened editable; it's read-only now, with Restore and Delete forever.
- The unselected side of Edit/Preview reads at AA contrast on every note color, in both themes.
- Cards are articles with one open button instead of a button holding other buttons, and an untitled card is named by its first line.
- After choosing a folder in the editor's More menu, More opened on the folder list again.
- A shared note's page showed the note's Markdown as raw text: a table was a block of pipes and dashes. It now shows it formatted, as the app does: tables, headings, lists and checklists, quotes, code and links. HTML in a note still shows as text, and pictures show as their description.
- Recovering with your code asked for the new passphrase once, so a typo locked you out again. It's asked twice now, as at setup.
- On phones, the selection bar ran off the screen and cut off Move to trash, and the note editor's toolbar cut off Labels and the Edit/Preview switch.
- In Bookmarks, the search box said "Search notes" and the empty folder list said "Group your notes". Archive in the sidebar counted archived notes; there it now counts and opens archived bookmarks, and the empty view's "Add bookmark" is "New bookmark", like the button.
- The board's bottom leaves room for the New note button above a phone's home indicator, and for the two-row selection bar.
- A note open in the editor didn't show changes made to it elsewhere (on another device whose connection was down, through the API or the iPhone Shortcut), and the next keystroke saved over them. The open note now takes them in as they arrive, merged with what you're typing, and your cursor stays where it was.
- Merging a folder edited on two devices lost its place in your own order.
- A deleted picture or file could be lost for a copy of its note that another device hadn't synced yet. Deleted attachments are now kept, still encrypted, for 30 days, and a device whose notes still use one keeps it; the rest are removed after that. They don't count against the storage limit meanwhile.
- The iPhone Shortcut steps under Bookmarks → Save links from anywhere match the current Shortcuts app (iOS 27), one tap at a time, with a picture of the finished shortcut: Details in the bottom bar, actions added from Search, the address built in a Text action, and the back arrow to save. The link opens in Safari.
- Bookmarks with long titles made the whole page scroll sideways on phones. Titles now wrap to two lines, and a row's actions are in a ⋯ menu on phones.
- Chrome's tab could crash on a board where a card held tall pictures or video next to other cards.
- A change the server refused was dropped, and could then be overwritten from another device. It now stays on this device, listed in a banner with Try again, Copy text and Undo my change, and the header says "not saved". A note too large to save is held back instead of being sent.
- Delete forever and Empty trash deleted a note's images straight away, so a note that came back (restored on another device, or after a conflicting edit) had lost them. Images now go only once the server has deleted the note, and only if no note still uses them.
- A device whose clock was behind could get trashed notes purged early. The server now records when a note went to the trash.
- Sharing a long note failed in Chrome, Edge and on Android.
- A change from another device could be missed when its server time fell just before this device's last sync. It is now fetched when the app reopens or comes back online.
- Uploads are streamed to storage instead of held in the Worker's memory.
- Downloaded attachments stayed in the browser's cache after signing out. They're no longer cached there, and signing out clears what was.

## [0.10.0] - 2026-11-19

### Changed

- Editing a note in this version keeps whatever a newer version of NoteFlare added to it.

### Fixed

- The Update NoteFlare workflow no longer stops with "The update could not be merged automatically" when a new version changes a file your copy doesn't have, such as the workflow files the Deploy button leaves out.

## [0.9.0] - 2026-11-19

### Added

- Set a reminder on a note: NoteFlare lists it under Reminders and tells you when it's due while the app is open.
- A live demo you can try in your browser, with sample notes and nothing to deploy.

### Changed

- The account menu is shorter: Import and Language each open from one row.
- Share links are about half as long, and just as private. Links you've already sent keep working.

### Fixed

- Menus taller than the screen now scroll, so Lock and Sign out are always within reach on a phone or a small window.

## [0.8.0] - 2026-11-18

### Added

- Google Keep import now brings your images: drop the Keep folder or the Takeout .zip with image storage turned on. Without it, notes import as before and you're told how many images were skipped.
- Images: a gallery of every image in your notes, with a Files tab for other attachments. Search it or filter by label, then jump straight to the note.
- Rename or delete a label everywhere at once: open the label, then **Edit label**. Renaming to a label that exists merges the two.
- Make a copy of a note from its menu.
- Images you've already seen now show offline, and aren't downloaded again each time you open the app.

### Changed

- Images now say what's wrong: offline, deleted, storage turned off or can't be decrypted — with Retry when the connection hiccups, and no more jumping text while they load.
- Uploads show a preview with progress and a Cancel button.

### Fixed

- Boards with hundreds of notes are quick again: opening a note, typing in it and closing it no longer lag.
- First-run login setup no longer fails with “Check your connection” when the database migrations weren't applied. It now says so and tells you how to fix it: run `bun run db:migrate:remote`, or deploy again.

## [0.7.0] - 2026-11-17

### Added

- Label several notes at once: tap Select, pick your notes, then add or remove a label for all of them. One Undo puts everything back.

## [0.6.0] - 2026-11-17

### Changed

- Imported notes keep their original dates from Standard Notes, Evernote, Simplenote, Google Keep or Markdown files. A note shows when it was last edited there until you edit it here, and exports keep those dates.

### Fixed

- Importing a Standard Notes backup works with the .zip file Standard Notes downloads. Before, the file couldn't be picked and a dropped zip was ignored. Other exports packed as a .zip, such as Simplenote's, now import too.

## [0.5.0] - 2026-11-16

### Added

- Attach any file to a note, not only images: a PDF, a spreadsheet, a zip. It is encrypted on your device like everything else and shows as a chip with its name and size; click it to download the file. Needs the optional attachment storage, up to 10 MB per file.
- Select several notes, or everything in the current view, and move them to the trash in one go. They stay in the trash for 30 days, so you can restore them.

### Changed

- Security improvements to exporting notes.

## [0.4.0] - 2026-11-16

### Added

- Update NoteFlare from the app: after a one-time setup, **Update now** in About and updates installs the new version for you.
- Scripts and apps using an API token can make up to 60 requests a minute; past that they are asked to wait a minute.
- Share a note with anyone by link: they read it without signing in, and the server can't. Links can expire, and you can revoke them.
- Unlock with Face ID, Touch ID, Windows Hello or a security key: add a passkey from the Account menu; your passphrase keeps working.
- Import your notes from Evernote, Simplenote and Standard Notes: drop the export file and every note arrives encrypted.
- NoteFlare now speaks Spanish, French, German and Brazilian Portuguese, and picks your browser's language the first time.
- Changes appear on your other open devices right away, without waiting or reloading.
- With image storage turned on, NoteFlare saves an encrypted backup every day and keeps the last 14; restore one from Export and backup.
- Deploy with an AI coding agent: paste the prompt from the README into Claude Code, Codex or a similar tool.
- Let Claude, Cursor and other AI tools read and write your notes through the CLI's MCP server; notes are decrypted on your computer.

## [0.3.0] - 2026-11-15

### Added

- A new deployment now sets up its own Cloudflare login: paste a Cloudflare API token on the first screen instead of configuring Zero Trust and editing files.

## [0.2.0] - 2026-11-15

### Changed

- Signing out now clears everything NoteFlare kept on this device, and signs out your other open tabs too.
- Auto-lock also counts the time your device was asleep, so your notes are locked when you come back.

### Fixed

- Opening a note dims the whole page again, header included, and the note grows smoothly into the editor.
- Pressing Unlock with an empty passphrase now asks for it instead of blaming the server.

## [0.1.0] - 2026-11-14

First public release.

### Notes

- Google Keep–style board: pin, archive, trash (purged after 30 days, or emptied with one button), eight colors, labels and search.
- Reorder notes by dragging a card onto another, or with Alt+arrow keys on a focused card. Dropping onto a pinned note pins.
- Archive and Trash stay in reach beside the label filters, however many labels there are.
- Markdown notes rendered with TanStack Markdown, with checklists you can tick from the card and syntax highlighting for 26 common languages in code blocks.
- English and Vietnamese interface.
- Decrypt-in-place unlock, View Transitions and motion that respects reduced-motion settings.
- Markdown editor helpers: Enter continues lists and checklists, Tab indents, a checklist button and Ctrl/⌘+Shift+L.
- Grid or list layout, keyboard shortcut sheet (`?`), and a smooth, reduced-motion-aware animation system.
- Installable app polish: share text and links to NoteFlare (Android), open `.md` files with it (desktop), screenshots in the install dialog, Add to Home Screen steps on iPhone and iPad, and relaunching reuses the open window.
- Faster start: the notes view and Argon2id load after the lock screen appears (first download 567 KB → 343 KB).
- Updates wait for you to tap Reload instead of switching versions underneath an open page.
- Built for phones: no zoom when a field gets focus, layouts that stay above the on-screen keyboard (iOS and Android), Done at the top of the editor, and touch targets of at least 40px.

### Import, export and images

- Drag a folder or `.md` files anywhere to import; duplicates are skipped. An Obsidian vault works.
- Import from Google Keep: drop the Keep folder of a Google Takeout export. Text, checklists, labels, colors, pinned and archived are kept.
- Export and backup in the account menu: download your notes as Markdown (.zip), download an encrypted backup, and restore one.
- Encrypted images (optional): attach, paste or drop images into a note. They are encrypted on your device and stored in an R2 bucket. Off unless you add the `ATTACHMENTS` R2 binding in `wrangler.jsonc`.

### Updates

- **About and updates** shows this deployment's version, checks GitHub for a newer release through the Worker (cached, no tracking, `UPDATE_CHECK_REPO` to change or turn off) and shows the bundled changelog.
- A **What's new** prompt after each update.
- One-click update for copies made by the Deploy button: add `.github/workflows/update.yml` to your copy once, then use **Run workflow**. Your `wrangler.jsonc` settings are kept.
- `bun run release` cuts a version from this changelog; tagging it publishes a GitHub release with the same notes.

### Security

- End-to-end encryption: Argon2id passphrase key, AES-256-GCM per note bound to the note id.
- Recovery code generated at setup; change the passphrase without re-encrypting notes.
- Clients refuse unsafe key-derivation settings sent by a server.
- Sign-in through Cloudflare Access, with the JWT verified inside the Worker. A deployment with no Access in front of it says so and links to the setup guide.
- The lock screen shows your email masked, e.g. `m••••••h@example.com`.
- Strict Content Security Policy, HSTS, `X-Frame-Options` and `Cross-Origin-Opener-Policy`; hardening headers on API responses.
- Optional `ALLOWED_EMAILS` allowlist checked by the Worker on top of Cloudflare Access, for sessions and tokens.
- `DEV_USER_EMAIL` works only on `localhost`, so it can't open a deployed app by mistake.
- Key-derivation settings are bounds-checked by both the server and the client.
- Release notes are shown without images, so the app never contacts third parties.
- Release workflow: only a dependency-free job can publish; Dependabot for Bun and Actions.

### Offline and sync

- Installable PWA that opens, unlocks and edits offline.
- Changes queue on the device and sync when back online.
- The header says when your notes were last synced ("Synced 2 min ago"); clicking it syncs now. The account menu shows the same line, for phones.
- Automatic three-way merge when two devices edit the same note; a conflict copy only when both changed the same lines.

### Integrations

- Public, versioned API at `/api/v1` with an OpenAPI 3.1 description.
- Personal access tokens with read or write scope, expiry and revocation.
- `GET`, `PUT` and `DELETE /api/v1/blobs/{id}` for encrypted attachments, and `uploadAttachment`, `getAttachment`, `deleteAttachment` in the SDK.
- `@noteflare/client` TypeScript SDK that encrypts and decrypts on the client.
- `noteflare` CLI: list, show, add, append, trash, export to Markdown.

### Deploy

- One-click Deploy to Cloudflare button; D1 is created automatically.
- Runs on the Workers and D1 free tiers.
