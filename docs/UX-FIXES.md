# UX review fixes (review of 620d5a5, v0.10.0)

Checklist for the pull request that closes the 33 issues of the UX/UI and functionality review.
Several issues had already been fixed by the pull requests that followed the review (#20, #23, #25,
#26) before this work started. Those are marked **earlier**, with what this branch added on top.

| ID | Status | What changed (this branch) | Verified by |
| --- | --- | --- | --- |
| CFG-01 | done | README "Add a family member"; `ALLOWED_EMAILS` format comment (no new addresses); Settings → People was earlier | `tests/auth.test.ts` (several addresses, `@domain`) |
| DATA-01 | done | Delete forever: hidden at once, 8 s Undo, delete sent afterwards or on page hide (`src/lib/pendingDelete.ts`) | `tests/pendingDelete.test.ts` |
| ED-01 | earlier | One click on reading text edits there | Playwright: caret lands in the clicked paragraph |
| MOB-01 | done | Phone bar: Checklist, Attach (+ Take a photo), Labels, Color, Reminder, More at 44 px; no Edit/Preview on phones, Done returns to reading | Playwright 360×640: `scrollWidth == clientWidth`, all 44×44 |
| REM-01 | done | Part A: notify prompt, blocked-notifications help, overdue panel. Part B: Web Push, migration 0016, `worker/push.ts`, minute cron, service worker | `tests/push.test.ts` (critical), `tests/reminders.test.ts`, local cron run |
| STAB-01 | done | 12 cards max, 240-char noise, no glow, skipped on low-end devices | `scripts/unlock-smoke.mjs`: 0 crashes in 2×20 unlocks with the reveal running |
| NAV-01 | earlier | + `/notes/<id>`, `/protected/…`, `?media=files`, Settings aliases | `tests/router.test.ts` |
| SRCH-01 | done | NFKD folding (ở, ø, ß…), every-word and phrase matching, "Search everywhere", "Search all notebooks" | `tests/search.test.ts` (incl. 2 000-note timing) |
| SHR-01 | done | Pending invites (migration 0017), optional verification with 4-word phrase, joined notice, ready toast, Move notes picker | `tests/spaceInvites.test.ts`, `tests/fingerprintWords.test.ts`, two-user browser run |
| LOCK-01 | earlier | + "Only when I close the app", Protected lock 1/5/15 min | `tests/autoLock.test.ts` |
| ED-02 | done | Format bar + Ctrl/⌘ shortcuts, native undo | `tests/editing.test.ts` |
| IA-01 | earlier | (notebook switcher, one current place) | axe + `aria-current` count = 1 |
| MENU-01 | earlier | + Theme and Keyboard shortcuts in the account menu (6 items) | Playwright |
| IMG-01 | earlier | (Images and files, `/media`) | — |
| REM-02 | done | Reminders always in the sidebar, empty state with notify prompt | Playwright |
| CONS-01 | earlier | `grep window.confirm/alert/prompt src` is empty | grep |
| EMPTY-01 | earlier | (EmptyState everywhere) | — |
| ED-03 | done | Folder / BookCopy icons; Reminder on the bar | — |
| CARD-01 | done | Desktop: Color, Archive, ⋯; touch long-press starts select | Playwright |
| BM-01 | done | Read later off by default; "Add a link…" bar on wide screens (the rest earlier) | `tests/bookmarks.test.ts` |
| BM-02 | done | `IOS_SHORTCUT_URL` → Get the Shortcut; README steps | `tests/iosShortcut.test.ts` |
| HDR-01 | done | Sync details menu with Sync now; theme and layout switches out of the header | Playwright |
| FAB-01 | done | "Take a note…" bar ≥1024 px, FAB below that with bottom padding | Playwright 1440 |
| LIST-01 | done | Compact 58 px rows, draggable, keyboard-navigable | Playwright |
| ED-04 | earlier | Title first on a new note | — |
| A11Y-01 | earlier | Articles with one open button | axe: 0 nested-interactive |
| A11Y-02 | earlier | Contrast tokens | axe: 0 color-contrast, all 8 colors, both themes |
| A11Y-03 | earlier | Larger checkbox targets | — |
| A11Y-04 | done | Protected's field gets a visible label (others earlier) | axe |
| A11Y-05 | done | Skip link lands on the first card (roving focus earlier) | Playwright |
| Tablet | earlier | Drawer + two columns, one ⋯ per card on touch | Playwright 768×1024 |
| PERF-01 | partly | Lock screen JS ≈ 800 KB → 456 KB (≈145 KB gzip); 250 KB isn't reachable with React DOM (207 KB alone) | build output |
| SAVE-01 | done | No contradictory toast; trashing an oversize note works and clears the banner | `tests/sync.test.ts` (critical) |
| ONB-01 | done | Install and Invite family steps; phone toasts at the top | `tests/onboarding.test.ts` |
| Small items | done | Not you? Sign out; backup passphrase note; "New folder" row (earlier); bookmark dialog labels (earlier) | — |

# Mobile review fixes, phase 1: keyboard, landscape and layout (M-01 to M-21)

The mobile review of the app on an iPhone (installed and in Safari) found 21 issues in five phases. This
section records phase 1. Everything was measured in the demo build in Chromium emulating iPhones
(`devices['iPhone 15']` with the viewport overridden, safe areas through
`Emulation.setSafeAreaInsetsOverride`, the keyboard simulated by forcing `--vvh` and
`html[data-keyboard=open]`); **none of it has been checked in Safari on a real iPhone**. Screenshots:
`docs/ux-audit/mobile/`.

A phone is now defined once: the `phone:` and `desk:` variants in `src/index.css` and `PHONE_QUERY` in
`src/lib/phone.ts` (a narrow screen, or a touch screen under 500 px tall and under 1024 px wide). Every
`max-sm:` became `phone:` and every `sm:` became `desk:`, so a phone on its side gets the phone layout
everywhere at once. Use these two variants for new phone rules, not `max-sm:`/`sm:` (a test fails on them).

| ID | Status | What changed | Checked by |
| --- | --- | --- | --- |
| M-01 | done | While typing on a phone (`phone:keyboard:`): status row, reminder chip and label/folder chips hidden, title row tighter and clamped to its first line unless focused, format bar and action bar one row that scrolls sideways with a fade at the edge. Format buttons still prevent pointer-down. Contents and the chips are back when the keyboard closes | Playwright, keyboard simulated: text area 108 → 233 px at 375×647 (305 px keyboard), 223 → 348 px at 393×793 (336 px); every bar button 44×44; `scrollWidth == clientWidth`; scrolled to the end, More is clear of the fade |
| M-02 | done | `phone:`/`desk:` variants and `PHONE_QUERY` (`src/lib/phone.ts`); all `max-sm:`/`sm:` replaced; `narrow` in NoteEditor and the Toaster use `PHONE_QUERY`; the two `(max-width: 639px)` blocks in `index.css` (card text size, editor view transition) use `@variant phone` | `tests/phone.test.ts` (CSS and JS queries equal, `desk:` is exactly not-`phone:`, no `max-sm:`/`sm:` left, 9 screen sizes). Playwright 852×393: editor full screen; with a 200 px keyboard the whole editor (title, text, one bar) fits in the 193 px left |
| M-03 | done | Header and page container pad `max(12px or 24px, safe-area inset)` on each side; selection bar spans between the insets; editor, its Contents sheet and Settings pad the left and right insets on phones | Playwright 852×393, insets 59/59/21: Menu button 24 → 59 px from the left, Account ends at 793 (was 828), cards 59–793 |
| M-06 | done | MDN browser-compat-data: `field-sizing` from Safari 26.2 (iOS mirrors it), Chrome 123, Firefox 152. `useAutoGrow` (`src/hooks/useAutoGrow.ts`, logic in `src/lib/autoGrow.ts`) sets the height from `scrollHeight` only when `CSS.supports('field-sizing', 'content')` is false, keeping the scroll position of the ancestors; used by the note body, the title on phones and `ui/textarea.tsx` | `tests/autoGrow.test.ts`; Playwright with `CSS.supports` and the property both disabled: body and title heights equal those with native `field-sizing` (435 and 74 px) |
| M-17 | done | Title is a one-row textarea that wraps on phones (field-sizing or the M-06 fallback); line breaks pasted in become spaces; `maxLength` 300, Enter → text, Ctrl/⌘+Enter closes, `onSelect` unchanged. On `desk:` it stays one line, 36 px, as before | Playwright 393×793: a 65-character title on three lines; 1440×900 screenshot identical to before |
| M-18 | done | The full-screen editor and the Contents sheet are pinned with `left: 0` and no `translate-x` on phones, as Settings was | Playwright 393 and 375 at 2×: the first device pixel column was the backdrop's grey (135,134,134), now the note's color |
| M-19 | done | `touch-only:` variant (`not (any-pointer: fine)`) hides the "/" and Ctrl K hints; the field's room for them is kept only with a fine pointer | Playwright 852×393 touch: 2 → 0 visible `kbd` in the header |

Desktop: the board and an open note at 1440×900 are pixel-identical to before (apart from the clock in "Edited…").
Not changed here, for phase 2's target sweep (M-11): at 360 px the format bar's eight buttons shrink to 40×44,
as they did before this change.

# Mobile review fixes, phase 2: touch interaction and target sizes (M-04, M-05, M-11, M-20, M-21)

Measured the same way as phase 1: the demo build in Chromium emulating an iPhone 15 (`devices['iPhone 15']`,
viewport overridden, safe areas through CDP), against a build of `main` at f5a05b8. **Nothing here has been
checked in Safari on a real iPhone.** Screenshots at 2×: `docs/ux-audit/mobile/m04-*`, `m11-*`, `m20-*`, `m21-*`.

Two helpers for later work: the `touch-hit` utility in `src/index.css` gives a positioned, unclipped control a
44×44 target on touch screens without changing how it looks, and `TOUCH_ONLY_QUERY` in `src/lib/phone.ts` is the
`touch-only:` variant for scripts (`tests/phone.test.ts` keeps them equal).

| ID | Status | What changed | Checked by |
| --- | --- | --- | --- |
| M-04 | done | `RemovableChip` (`src/components/RemovableChip.tsx`), used for a note's label and folder chips and for the bookmark dialog's (which had the same tap-removes pattern). On a touch-only screen the chip is a plain 32 px pill and a visible × (24 px, 44×44 target) removes it; rows of chips are 12 px apart so two rows' targets don't overlap. With a mouse or trackpad the chip is the button, struck through on hover, as before | Playwright 393×793 touch: tapping the chip's text changes nothing, the × removes it; 1440×900 open note pixel-identical to `main` |
| M-05 | done, unverified on iOS | `@media (pointer: coarse)`: cards (`article[data-note]`) and everything in them but fields get `-webkit-user-select: none`, `user-select: none` and `-webkit-touch-callout: none`. MDN browser-compat-data 8.1.11: iOS Safari needs the `-webkit-` prefix for `user-select` (from 3) and supports `-webkit-touch-callout` (from 2). The open note is not a card, so its text stays selectable | Playwright: a long press still starts select mode with the card picked and selects no text; a tap 12 px off a card's checkbox still ticks it; the open note's text is `user-select: auto`. **Chromium can't show the bug**: it already turns selection off for `draggable="true"` elements, which every board card is (`userSelect` is `none` on `main` too), so only a real iPhone can confirm the fix |
| M-11 | done | Each listed target: search clear 24 → 44×44; color swatches 32 → 44 (menu widened to fit 4 a row); Sort and Filter 40 → 44 wide (`Button size="sm"` gets `min-w-11` on touch); drawer close 40 → 44; New folder row 36 → 44; Labels toggle 28 → 44; Settings switches (`ui/segmented.tsx`) 36 → 44; show-passphrase 40 → 44. Found by the sweep and fixed too: menu rows 40 → 44 (`ui/dropdown-menu.tsx`, ahead of M-10's sheets), the Labels and Folder menus' search fields 32 → 44, text fields (`ui/input.tsx`) 36 → 44 on touch, the Insert table grid 32 → 44 pitch (40 px cells with a 44 px target), template chips on a new note 28–30 → 44 targets, the breadcrumb's parent link 28 → 44 tall, checkboxes in notes and cards 33×40 → 44×44 (rows 2 px taller each), a note's title on a phone 30 → 44 tall, the bookmark dialog's Read later row 44 tall, and the format bar's eight buttons at 360 px 40 → 44 wide (its sides give way from 12 to 4 px only below 376 px) | Playwright sweep at 393×793 with touch of every interactive element's hit area (its box, or a `::after`/`::before` target, hit-tested so a clipped one counts as small): board, search, drawer, every place, card, account, Sort and Filter menus, an open note reading and editing with every bar menu, More's dialogs, select mode and its menus, Settings (every tab, scrolled), the bookmark dialog, the quick switcher, the lock screen. Left under 44 on purpose: a text field's inner `<input>` whose whole 44 px box focuses it (Find), a checkbox inside a 44 px `<label>`, and the card checkbox's target stopping 1 px short where the card's edge is. 360×640: `scrollWidth == clientWidth` on the board and in the editor; with a 305 px keyboard at 375×647 the text still has 238 px |
| M-20 | done | Phone header gap 12 → 8 px, the search field's left padding 40 → 36 px on phones, and the right padding for the clear button only when there is something to clear: the text has 175 px at 393 (was 139). "Search bookmarks" (146 px) fits from 375 px wide. Placeholders still too long end in "…" (`text-overflow: ellipsis`): at 393, "Search images and files" and most French and German places | Canvas measurements of every place's placeholder in all six languages at 360, 375 and 393; screenshots |
| M-21 | done | The note body is `font-sans` on touch screens (`[@media(pointer:coarse)]`), still 16 px with line height 1.7: about 44 characters of ordinary text a line at 393 px instead of 36. FindMarks, LiveCarets and the note-link picker all measure through `caretPosition`/`rangesRects` in `LiveCarets.tsx`, which copy the textarea's computed font, so they follow the change without code changes. No WYSIWYG | Playwright 393×793: Find's highlights sit on "the" in all three places on screen; the `[[` picker opens under the caret's line; screenshots before and after |

Desktop: the board, an open note and the Sort menu at 1440×900 are pixel-identical to `main` (Playwright, animations off).

# Mobile review fixes, phase 3: toasts, selection bar and menus (M-07, M-08, M-10)

Measured as in phases 1 and 2: the demo build in Chromium emulating an iPhone 15 (`devices['iPhone 15']`, viewport
overridden, safe areas through CDP, the keyboard simulated by forcing `--vvh` and `html[data-keyboard=open]`), against a
build of `main` at e5439db. **Nothing here has been checked in Safari on a real iPhone.** Screenshots at 2×:
`docs/ux-audit/mobile/m07-*`, `m08-*`, `m10-*`.

For later work: anything fixed to the bottom of the board that toasts must clear gets `data-toast-clear` (the New note
button and the selection bar have it; the tab bar of M-09 will need it); the board's `<main>` has `data-toast-board`.
A phone bar's button with its name under the icon is `<Button size="tab">`.

| ID | Status | What changed | Checked by |
| --- | --- | --- | --- |
| M-07 | done | `src/lib/toastPlace.ts` decides; `ui/sonner.tsx` watches the page. On a phone, toasts are at the bottom (`bottom-center`) only while the board is on screen and no dialog, drawer, editor or menu is open (`[role=dialog\|alertdialog\|menu][data-state=open]`) and the keyboard is closed; otherwise at the top, as ONB-01 had them always. At the bottom they start 12 px above the highest `data-toast-clear` control (its computed `bottom`, which includes the home indicator's inset, plus its height), or `1rem` + the inset when there's none. The lock screen has no `data-toast-board`, so its toasts stay at the top. Sonner uses `offset` above 600 px wide, so a phone on its side gets the same offsets. Undo and other toast actions keep their 24 px look with a 44×44 `touch-hit` target | `tests/toastPlace.test.ts`. Playwright 393×793 (inset 34): after Archive on the board the toast sits 671 → 615, 12 px above the New note button (683); while selecting, a label's Undo toast ends 12 px above the bar (602 vs 614); with a note open, Copy link's toast is at the top (y 8), and moves to the bottom once the note closes; Undo's target 48×44. Desktop 1440×900: toast pixel-identical |
| M-08 | done | Phones (`PHONE_QUERY`) get their own second row: **Labels**, **Folder**, **Archive** (or Unarchive), **Trash** and **More**, each icon with its name under it (`Button size="tab"`, 56 px tall, sharing the width; names 10 px, the size of iOS's own tab bar labels, so one-word names fit at 360 px). More (`src/components/SelectionMore.tsx`) has labelled rows: Pin/Unpin (Mark as read/unread on Bookmarks), Move to notebook… (its notebooks in the menu's place, with Back), Download, Merge (with "Pick two or more notes to merge" under it while it can't), and the colors as a labelled group of swatches. Download and Merge left the top row, which is now just ×, the count and Select all. The board's bottom padding grows while selecting on a phone so the last card clears the taller bar. Short names in all six languages (`sel.archive`, `sel.unarchive`, `sel.trash`); the desktop bar is unchanged | Playwright: at 393 the five buttons are 71×56, at 360×640 64×56; `scrollWidth == clientWidth` at both; every bar name in all six languages measured in the 360 px button: the longest, "Zurückholen", is 61 px of the 61 px there (at 11 px it overflowed by 11 px, so the names are 10 px). Desktop 1440×900 selection bar pixel-identical |
| M-10 | done | `ui/dropdown-menu.tsx` marks every menu `data-slot="menu"`; `src/index.css` (`@variant phone`) pins Radix's wrapper to the visible screen (`--vvt`, `--vvh`) and makes the menu a sheet: full width, top corners rounded, padded for the home indicator (not while the keyboard is up) and the notch sides, at most the visible height less 3rem and scrolling inside, sliding up, with the page dimmed behind. Rows are 44 px on `phone:` as on touch. Roles, focus, typeahead, Escape and tap-outside are Radix's as before; submenus keep the "Back" pattern (no caller uses Radix submenus). Found while testing: the sheet covers the button that opened it, so a mouse released where it pressed (a narrow desktop window) picked the row under it; on phones a release now picks a row only if the press started in the menu (a finger's release always goes to the button it pressed). Reminder hints use the sheet's width. Color swatches sit 4 to a row in a sheet | Playwright 393×793: card ⋯, Sort, Filter, account, and in a note Labels, Color, Remind me and More (and its panels) are each 393 wide at the bottom with rows ≥ 44; "Tomorrow morning" and its date on one line (was wrapped in 256 px). Labels with its search field and a simulated keyboard: the sheet ends exactly at the keyboard (457 at 393×793 with 336 px; 342 at 375×647 with 305 px; 193 at 852×393 with 200 px). Landscape 852×393: More scrolls inside (539 / 344 px). Desktop 1440×900: board, Sort menu and card menu pixel-identical |

Not checked anywhere but a real iPhone, and worth checking there: that iOS leaves the sheet where `--vvt`/`--vvh` put it
while the keyboard opens and closes, that a toast moving between top and bottom as a note closes doesn't look broken,
and that a long press-and-drag from a menu's button still behaves.

# Mobile review fixes, phase 4: iOS and installed-app behaviour (M-12 to M-16)

Measured as in phases 1 to 3: the demo build in Chromium emulating an iPhone 15 (`devices['iPhone 15']`, 393×793, a
34 px home indicator inset through CDP), against a build of `main` at 2b151d8. iOS's own behaviour was stood in for by
scripts: `navigator.share`/`canShare` stubbed, `window.Notification` deleted (Safari before installing),
`navigator.standalone` and `Notification.permission` overridden (installed, blocked), touch drags sent with CDP
`Input.dispatchTouchEvent`. **Nothing here has been checked in Safari on a real iPhone.** Screenshots at 2×:
`docs/ux-audit/mobile/m12-*` to `m16-*`.

| ID | Status | What changed | Checked by |
| --- | --- | --- | --- |
| M-12 | done | `src/lib/shareNotes.ts`. **Share…** in a note's Print and export (where `navigator.share` exists): the note's Copy as Markdown text (`noteMarkdown`), with its title. With notes selected, the phone bar's More has **Share…**: one note as text; several as the Download Markdown files (`toMarkdownFile`, frontmatter and folder included), `.md` if `canShare` takes them, else the same as `.txt` (Chrome's share list has no `.md`), else one text with a line between notes. `share()` is called inside the tap, before any await, as Safari requires. A closed sheet says nothing; a failure says "Couldn't share". The desktop selection bar is unchanged | `tests/shareNotes.test.ts`. Playwright with a recording `share` stub: the editor's Share sent `{ title, text }` of the open note; three selected notes went as three `.md` files with their frontmatter. Without `navigator.share` (desktop Chromium) neither row shows |
| M-13 | done | `src/lib/notifyAdvice.ts` decides (logic moved out of `NotifyPrompt.tsx`). (a) iOS, not installed, no `Notification`: new `install` state, "On iPhone and iPad, reminders can alert you only from NoteFlare on your Home Screen… Here in Safari, they ring only while NoteFlare is open", with **Add to Home Screen…** opening the existing InstallHelpDialog, now one app-wide dialog (`setInstallHelpOpen` in `src/lib/pwa.ts`). Installed on iOS without `Notification` (before 16.4) keeps "only while open". (b) Blocked, installed on iOS: "open the Settings app, tap Notifications, then NoteFlare, and turn on Allow Notifications" (`rem.notifyBlockedIos`); browsers keep the address-bar wording. Shown in the reminder menu and the Reminders page's empty state | `tests/notifyAdvice.test.ts`. Playwright: the reminder menu with `Notification` deleted (before: "Reminders ring only while NoteFlare is open in a tab or window."), its Add to Home Screen… opens the steps; with standalone + denied, the Settings wording |
| M-14 | done, wording unverified on iOS | Apple's iPhone User Guide ("Turn a website into an app in Safari on iPhone", the version served now; its version picker lists iOS 26 and 27) says to tap the **Page Menu** (…) button, then **Share**, or Share directly when the tab layout is Bottom or Top; then Add to Home Screen, with **Open as Web App**, then Add. (We read a summary of the page, not every word of it.) Steps now: "Tap the Share button in Safari. If you don't see it, tap ••• first, then Share." / "Scroll down and choose “Add to Home Screen”." / "Leave “Open as Web App” on if you see it, then tap Add…". All six languages; the Safari menu names in de/es/fr/pt/vi are our best rendering of Apple's, not checked on a device in those languages | Screenshot `m14-install-after.png` |
| M-15 | done | `public/theme.js`: a classic external script in `<head>` (render-blocking, allowed by `script-src 'self'`) adds `dark` before the first paint. `index.html` has two `theme-color` tags, light and dark, by `prefers-color-scheme`; when the stored theme differs from the system's, the script and `src/lib/theme.ts` (used by `useTheme` and `main.tsx`) set both to it, and Follow system restores each. Vite rewrites the script's address to `/demo/theme.js` in the demo; the service worker's precache list has `/theme.js` (every public file is listed) | `tests/theme.test.ts` runs `public/theme.js` against `applyTheme` for every stored theme × system setting. Playwright with the app's module blocked (what the first paint shows), system dark: `<body>` was `rgb(247,246,244)` with no `dark`, now `rgb(24,24,26)`; system light + stored dark: both tags `#18181a`; switching theme in the account menu rewrites both. `dist/sw.js` lists `/theme.js` |
| M-16 | done, unverified on iOS | `src/lib/pullToSync.ts` (distance with resistance, phases, start conditions) and `src/hooks/usePullToSync.ts`, `src/components/PullIndicator.tsx` under the header. Touch screens (`pointer: coarse`), only at `scrollY` 0, one finger, not while selecting, with the editor, Settings, the drawer or Protected's unlock open, nor with any open dialog or menu on the page or the keyboard up. Direction is decided on the first touchmove: down cancels that and every following touchmove, which is what keeps Safari's pull to reload (and Chrome's pull to refresh) from starting; sideways and up are left alone. Letting go past 64 px calls the existing `syncNow` (which now returns its promise) and shows "Syncing…" until it ends (at least 0.7 s). Second guard: `overscroll-behavior-y: contain` on `html` and `body` on touch screens. Reduced motion: the sign appears without moving, turning or spinning | `tests/pullToSync.test.ts`. Playwright with CDP touches: a 60 px drag shows "Pull to sync" and does nothing on release; a 200 px drag shows "Release to sync", then "Syncing…", gone after; touchmoves `defaultPrevented`; scrolled to 300, sideways, or with a note open: no indicator, no prevented moves. `main` shows nothing for the same drags |

Desktop: the board and an open note at 1440×900 are pixel-identical to `main` (Playwright, animations off).

Not checked anywhere but a real iPhone, and worth checking there:
- M-12: that the share sheet opens from the menu row (Safari's user-activation rules), which apps take `.md` files, and
  that sharing from the installed app works.
- M-13: that Safari before installing really has no `Notification` on the current iOS, and that an installed app's
  notification switch is under Settings → Notifications → NoteFlare (it may be under Settings → Apps on newer iOS).
- M-14: the steps in each Safari tab layout (Compact, Bottom, Top) on iOS 18 and 26, and the menu names in each language.
- M-15: that iOS's status bar follows the two `theme-color` tags in the installed app with the "default" status bar
  style, and that a dark launch shows no light frame (the launch screen comes from the manifest's colors too).
- M-16: that cancelling touchmove stops Safari's pull to reload in the browser (the most important one: a reload locks
  the notebook), that the installed app doesn't bounce oddly with `overscroll-behavior` set, and that a pull that
  starts on a card doesn't start iOS's drag of the card.

# Mobile review fixes, phase 5: bottom tab bar (M-09)

Measured as in phases 1 to 4: the demo build in Chromium emulating an iPhone 15 (`devices['iPhone 15']`, 393×793 with a
34 px home indicator inset; also 360×640, 375×647 and 852×393), against a build of `main` at eb530df. **Nothing here has
been checked in Safari on a real iPhone.** Screenshots at 2×: `docs/ux-audit/mobile/m09-*` (board, board scrolled to the
end, an open note, selection mode, the drawer, a toast).

| ID | Status | What changed | Checked by |
| --- | --- | --- | --- |
| M-09 | done | `src/components/TabBar.tsx`: Notes, Bookmarks, Reminders (the drawer's places, through the same `goPlace`) and Search (focuses the header's search box from the tap, so iOS opens the keyboard), each `<Button size="tab">` with its name under the icon, the current one in the link color. Shown on a phone held upright only (`TABBAR_QUERY` in `src/lib/phone.ts`: under 640 px wide and portrait); a phone on its side keeps the drawer alone, having too little height. 57 px plus the home indicator's inset, padded for the notch sides, `keyboard:hidden`, `data-toast-clear` (so M-07's toasts stack above it), left out while selecting, when the selection bar takes its place. The New note button moves 12 px above it (`bottom: 4.3125rem + inset`) and the board's bottom padding grows by the same (11.75rem + inset). One `aria-current="page"`: the tab marks the place only while the drawer is closed (`currentTab` in `src/lib/tabBar.ts`), and the wide-screen sidebar, which was in the page on phones hidden by CSS, is rendered only at 1024 px and up. The drawer is unchanged (it still lists Notes, Bookmarks and Reminders, for a phone on its side) | `tests/tabBar.test.ts`. Playwright at 393×793: bar 702–793, four tabs 91×56; New note button 634–690 (12 px above); a toast after Archive 566–622, 12 px above the button; scrolled to the end, the last card ends 95 px above the button (92 on `main`); simulated keyboard: bar hidden; selecting: no bar, selection bar where it was; Bookmarks, Reminders and Notes tabs go to `/bookmarks`, `/reminders`, `/notes`; Search focuses the search box. `aria-current="page"` in the DOM: 1 on the board, 1 with the drawer open (it was 2 on `main`: the hidden sidebar and the drawer), 1 with a note open; on Images, Archive and Trash no tab is marked, as no place was visibly marked on a phone before. 360×640 and 375×647: tabs 83 and 87 wide, `scrollWidth == clientWidth`. 852×393, 768×1024 and 1440×900: pixel-identical to `main` |

Not checked anywhere but a real iPhone, and worth checking there: that the bar sits on the home indicator's inset in the
installed app and in Safari (where Safari's own toolbar is below the page), that it hides cleanly as the keyboard opens and
closes, and that the backdrop blur under it doesn't cost scrolling smoothness on older iPhones.

# Desktop review fixes, items 3 to 5: editor, list view and smaller items (D-03a to D-05e)

Items 1 (drag to reorder with a live preview) and 2 (right-click menu, Ctrl/⌘+click and Shift+click selection, Ctrl/⌘+A,
Delete) of the desktop review shipped earlier. These are the rest, for a mouse and keyboard on screens from 1280×720 to
2560×1440. Measured with Playwright in Chromium against the demo build, and against a build of `main` at 42e7d33 for the
"unchanged" checks. Phones (390×844, touch) are pixel-identical to `main` for the board, an open note (reading and
editing), the list view, Settings and Bookmarks. **Not checked in Firefox or Safari, nor on a Mac (the ⌘ paths).**

| ID | Status | What changed | Checked by |
| --- | --- | --- | --- |
| D-03a | done | **Expand** in the editor's header beside Pin (`Maximize2`/`Minimize2`, tooltip Expand/Shrink, `aria-pressed`, `desk:` only), and **Ctrl/⌘+Shift+Enter**. Expanded: `desk:` `min(100vw − 4rem, 80rem)` × `100dvh − 4rem`, a flex column whose middle (text and Contents) takes the rest and scrolls; the text in a centred `max-w-[46rem]` column. Not expanded is the old layout. Kept per device (`noteflare:editorWide`, `src/lib/desktopPrefs.ts`); ignored on phones. No view transition on toggle (a plain size change); opening still morphs | `tests/desktopPrefs.test.ts`. At 1920×1080: 672 px wide (as `main`), expanded 1280×1016, text column 736 px; a 60-paragraph note scrolls (scrollHeight 4318, clientHeight 848) with Close at the same place before and after. Reload keeps it. Opening while expanded ran one view transition. Find marks, and the `[[` list's offset from the text (34, 62 px), are the same in both sizes |
| D-03b | done | The text area is `font-sans text-base` (16 px, line height 1.7) on desktop; **Settings → General → Editing font** (Proportional / Monospace, `Segmented`) switches to the old `font-mono` 14 px. Kept per device (`noteflare:editFont`), followed at once by an open note (`useSyncExternalStore`). Touch screens stay proportional, and the row is hidden there | Computed style after reload: JetBrains Mono 14px / 23.8px. Find marks on matched text in both fonts and both sizes (screenshots). A click in Preview put the caret in the clicked paragraph. Editing logic is text-only (`tests/editing.test.ts`) |
| D-03c | done | Ctrl/⌘+Enter moved from the text area's and title's own handlers into the editor's window key handler (with Ctrl/⌘+F and P): it saves and closes from anywhere in the note, except its menus, the `[[` list and nested dialogs. The find bar's fields no longer take Ctrl/⌘+Enter as "next match" | Ctrl+Enter with focus on the Expand button closed the note; with More open it did not |
| D-04 | done | List view from `lg:` up: `max-w-5xl` (the page title and "Take a note…" bar too). Rows are a table when the list's section (`@container`) is at least 42rem: title and text, labels (two, then "+n" with the rest in `title`), reminder, edited, ⋯ in fixed widths, and from 56rem the folder in its own column (below that it leads the labels column, with one label). `ListHeader` above the first section, outside `data-reorder`: Title and Edited set the place's sort with `setSort`, the active one back to Your order; plain words in Trash and Reminders. Dates: `listDate` and `fullDateTime` in `src/lib/time.ts`, from `editedTime` | `tests/time.test.ts`. 1920 and 1440: list 1024 px; every row's columns at identical x (13 rows: long/short titles, 0/1/5 labels, with and without folder); header over them. 1024: 720 px, folder folded in. Edited → `{"notes":"edited"}`, Sort menu "Last edited", survives reload; menu Title → header Title pressed; Title again → Your order. Drag in the list: dropped order equals the preview, and survives reload. 800 px and phone: identical to `main` |
| D-05a | done | Settings on `desk:`: `max-w-4xl`, `min(46rem, 100dvh − 4rem)` tall, only the panel scrolls. Recovery notes and People keep to 40rem | 896×736 at 1080p, 896×656 at 720p; General scrolls inside its panel, the others fit. People not shown in the demo |
| D-05b | done | `src/components/ResizableSidebar.tsx`: a 6 px `role="separator"` on the sidebar's edge (`lg:`), 1 px line on hover/focus, pointer capture, no text selection while dragging, double-click 14rem, ←/→ 1rem, Home/End 12/26rem. `noteflare:sidebarWidth`, clamped on read (`clampSidebarWidth`, `sidebarWidthForKey`) | `tests/desktopPrefs.test.ts`. Drag to 20rem then past the limit (26rem); board 4 → 3 columns; keys and double-click as described; hiding and showing the sidebar keeps 25rem; stored 99 reads as 26 |
| D-05c | done | `J`/`K` focus the next/previous card (`J` with none focused: the first), under the single-letter guard. `Alt+N` (by `e.code`) makes a new note from anywhere on the board, the search box too; on a Mac, Option+N in a text field is left to type ñ. Both in the shortcuts list | j/k/ctrl+j as expected; `j` typed in the search box stays text; Alt+N in the search box opened a new note |
| D-05d | done | Bookmarks: Ctrl/⌘+click picks (starts select mode), Shift+click picks a range, via `toggleSelected`; right-click opens the bookmark's actions at the pointer with `PointMenu` (exported from `NoteActions.tsx`); the link, selected text, select mode and Shift keep the browser's menu; focus returns to the link | Plain click on the link opened a tab; Ctrl+click picked 1, Shift+click 3; Ctrl+click on the link picked and opened nothing; right-click menu at the pointer (2 px off); `contextmenu` on the link not prevented |
| D-05e | done | Cards: no hover lift, shadow kept. Search box: `/` as before; "Go to Ctrl K" only from `xl:`. Sidebar New note shows `C` (`aria-keyshortcuts="c Alt+N"`) | Card's box unchanged on hover; hints at 1440 and 1024 |

Dark theme at 1440×900: header names 6.9:1, the active one 14.9:1, the handle's line 6.9:1 against the page; the Expand
icon 11:1 on a note's color. Keyboard: Tab reaches the handle, the column headers, Expand and the Editing font, each
with a focus ring; Esc closes a note and Settings as before.
