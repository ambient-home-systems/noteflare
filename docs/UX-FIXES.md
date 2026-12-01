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
