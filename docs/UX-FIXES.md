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
