# Logo

**In use: C, the card stack** (chosen 2026-11-23). Three fanned paper cards in the app's note tints, for notes, links and files in one place.

## Concepts

Six replacements for the previous logo (a note carrying a cloud). They keep the app's look: the orange tile (`#FBAD41 → #F6821F → #EE6A12`), warm neutrals, the paper note tints from `src/index.css`, and the same 512 px tile with 112 px corners.

The main thing they all drop is the cloud. The README says the logo deliberately avoids Cloudflare's marks, and a cloud on an orange tile is the closest thing to them.

![Logo concepts, each at 152 px on light and dark backgrounds, at 48, 32 and 16 px, and in the app header](concepts-preview.png)

| Concept | File | Idea | Best if |
| --- | --- | --- | --- |
| A · Ember note | [a-ember-note.svg](concepts/a-ember-note.svg) | The same folded note, carrying a flame | You keep the name NoteFlare and want the smallest change |
| B · Keyhole note | [b-keyhole-note.svg](concepts/b-keyhole-note.svg) | The folded note, sealed with a keyhole | Privacy is the headline; the clearest at 16 px |
| C · Card stack | [c-card-stack.svg](concepts/c-card-stack.svg) | Three fanned cards in the note tints | The app grows into notes + links + files, or gets a new name |
| D · Bookmark spark | [d-bookmark-spark.svg](concepts/d-bookmark-spark.svg) | A ribbon bookmark with a four-point flare | Bookmarks become a main feature |
| E · Spark monogram | [e-spark-monogram.svg](concepts/e-spark-monogram.svg) | A one-stroke rounded N with a spark | You want an app-icon look; tied to the name |
| F · Decrypting page | [f-decrypting-page.svg](concepts/f-decrypting-page.svg), [animated](concepts/f-decrypting-page-animated.svg) | Cipher blocks turning into text, like the unlock | You want the mark to echo the decrypt-in-place animation |

The animated F is still a good candidate for the lock-screen and unlock graphic. It stays still under reduced motion.

![Frames of the animated F: cipher blocks resolve into a line of text, then re-encrypt](f-animation-frames.png)

## Where the logo lives

All of these come from `concepts/c-card-stack.svg`. To change the logo, update every file in this table:

| File | Use | How it's made |
| --- | --- | --- |
| `public/favicon.svg` | Browser tab, app header, About, lock screen, install help, README | The concept as is: rounded tile |
| `public/icons/icon.svg` | Source for the square icons | Same mark on a square tile; platforms apply their own corner mask |
| `public/icons/icon-192.png`, `icon-512.png` | Web app manifest (`any`) | `favicon.svg` rendered at size, transparent corners |
| `public/icons/icon-maskable-512.png` | Android adaptive icon | Square tile, mark scaled to 86 % around the center so it stays inside the 80 % safe circle with room to spare; no transparency |
| `public/icons/apple-touch-icon.png` | iOS home screen | `icon.svg` at 180 px; no transparency |
| `public/screenshots/*.jpg` | Install dialog, README | Taken from the demo build (`bun run dev:demo`) with the demo banner hidden |

The PNGs were rendered in Chromium (Playwright), so gradients and anti-aliasing match what browsers draw.
