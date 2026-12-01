# UX audit screenshots

Before and after screenshots for the pull request that fixed the UX audit, taken from the demo build
(`bun run build:demo`) in Chromium at 1440×900 and at 390×844 with touch emulation. They are here only
so the pull request can show them; this folder can be deleted once it's merged.

`second/` holds the before/after pairs for the second audit's pull request, from production demo builds
(`build:demo`) of `main` and the branch, in Chromium at 2×: 1440×900, and 390×844 with touch. It can be
deleted once that's merged too.

`third/` holds before/after pairs for the UX review pull request (UX-01 to UX-27): `main` at 75b5585 and the
branch, served by `wrangler dev` with ~620 notes, in Chromium at 1440×900 (2×) and 390×844 (touch, 3×). It can be
deleted once that's merged too.

`fourth/` holds before/after pairs for the pull request that finishes the v0.10.0 UX review (`main` at 7964d27 and the branch), served by `wrangler dev` with ~150 notes, in Chromium at 2×: 1440×900, and 390×844 with touch. It can be deleted once that's merged too.

`mobile/` holds before/after pairs for phase 1 of the mobile review (M-01 to M-21): demo builds (`build:demo`) of
`main` at f8fe7df and the branch, in Chromium emulating an iPhone 15 at 2× (375×647, 393×793 and 852×393, with
safe-area insets and a simulated keyboard). It can be deleted once that's merged too.

Phase 2 of the mobile review (M-04, M-05, M-11, M-20, M-21) adds its pairs to `mobile/` too (`m04-*`, `m11-*`, `m20-*`,
`m21-*`): demo builds of `main` at f5a05b8 and the branch, in Chromium emulating an iPhone 15 at 2× (393×793, and
360×640 for the format bar).

Phase 3 (M-07, M-08, M-10) adds `m07-*`, `m08-*` and `m10-*`: demo builds of `main` at e5439db and the branch, in
Chromium emulating an iPhone 15 at 2× (393×793 with a 34 px home indicator inset, 360×640, 375×647 and 852×393, some
with a simulated keyboard).

Phase 4 (M-12 to M-16) adds `m12-*` to `m16-*`: demo builds of `main` at 2b151d8 and the branch, in Chromium emulating
an iPhone 15 at 2× (393×793 with a 34 px home indicator inset), with `navigator.share`, `Notification` and
`navigator.standalone` stubbed to stand in for iOS, and touch drags sent through CDP.

Phase 5 (M-09) adds `m09-*`: demo builds of `main` at eb530df and the branch, in Chromium emulating an iPhone 15 at 2×
(393×793 with a 34 px home indicator inset): the board, the board scrolled to its end, an open note, selection mode, the
drawer and a toast.
