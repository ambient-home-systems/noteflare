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
