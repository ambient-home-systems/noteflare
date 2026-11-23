# Logo concepts

Six replacements for the current logo (a note carrying a cloud). They keep the app's look: the orange tile (`#FBAD41 → #F6821F → #EE6A12`), warm neutrals, the paper note tints from `src/index.css`, and the same 512 px tile with 112 px corners.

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

**Recommendation: B, the keyhole note.** It keeps the silhouette you already know (a folded note on orange), says what the app is for, and stays readable as a 16 px tab icon. If bookmarks end up central, D is the runner-up. Either way, the animated F works well as the lock-screen and unlock graphic. It stays still under reduced motion.

![Frames of the animated F: cipher blocks resolve into a line of text, then re-encrypt](f-animation-frames.png)

## Applying the chosen logo

The app uses these files. When a concept is picked, all of them get regenerated from its SVG:

| File | Use | Notes |
| --- | --- | --- |
| `public/favicon.svg` | Browser tab, app header, About, lock screen, install dialog | Rounded tile, as in the concept |
| `public/icons/icon.svg` | Source for the PNG icons | Square tile (no rounded corners), since platforms apply their own mask |
| `public/icons/icon-192.png`, `icon-512.png` | Web app manifest | From `icon.svg` |
| `public/icons/icon-maskable-512.png` | Android adaptive icon | Keep the mark inside the central 80 % safe zone |
| `public/icons/apple-touch-icon.png` | iOS home screen | 180 px, square, no transparency |
| `docs/*.png`, `public/screenshots/*.jpg`, `docs/demo.gif` | README and the install dialog | Retake after the change; they show the old logo |
