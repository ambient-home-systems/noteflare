# UX review fixes (review of 620d5a5, v0.10.0)

Running checklist for the pull request that closes the 33 issues of the UX/UI and functionality review.
Several issues were already fixed by later pull requests (#20, #23, #25, #26) before this work started;
those are marked **earlier** with what this branch added on top, if anything.

| ID | Status | Notes |
| --- | --- | --- |
| CFG-01 | done | People (earlier); README "Add a family member", `ALLOWED_EMAILS` format comment, multi-address test |
| DATA-01 | done | Delete forever: 8 s Undo, delete sent afterwards or on pagehide (`src/lib/pendingDelete.ts`) |
| ED-01 | earlier | Click on reading text edits there (verified: caret in the clicked paragraph) |
| MOB-01 | done | Phone bar: Checklist, Attach (+ Take a photo), Labels, Color, Reminder, More; 44 px; no Edit/Preview on phones |
| REM-01 | done | A: notify prompt + overdue panel; B: Web Push (migration 0016, `worker/push.ts`, cron, SW) |
| STAB-01 | done | Lighter reveal, low-end skip, `scripts/unlock-smoke.mjs` (0 crashes / 40) |
| NAV-01 | earlier | + aliases |
| SRCH-01 | in progress | |
| SHR-01 | done | Pending invites (migration 0017), optional verification, joined notice, Move notes picker |
| LOCK-01 | earlier | + "When I close the app", Protected choice |
| ED-02 | done | Format bar + shortcuts |
| IA-01 | earlier | |
| MENU-01 | earlier | + theme and shortcuts in the account menu |
| IMG-01 | earlier | |
| REM-02 | done | Reminders always in the sidebar |
| CONS-01 | earlier | `grep window.confirm` empty |
| EMPTY-01 | earlier | |
| ED-03 | done | Folder / BookCopy icons; Reminder on the bar |
| CARD-01 | earlier | + long-press selects |
| BM-01 | earlier | |
| HDR-01 | earlier | + sync popover, theme out of header |
| FAB-01 | todo | |
| LIST-01 | todo | |
| ED-04 | earlier | |
| A11Y-01…05 | earlier | re-checked with axe |
| PERF-01 | todo | |
| SAVE-01 | todo | |
| ONB-01 | todo | |
| BM-02 | todo | |
