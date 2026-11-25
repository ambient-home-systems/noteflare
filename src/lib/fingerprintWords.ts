/**
 * A short phrase for a key's fingerprint, easier to read aloud than 32 characters: SHA-256 of
 * the fingerprint (spaces and letter case ignored), its first four bytes each picking a word from a
 * fixed list of 256. Both people see the same words for the same key. Four words are 32 bits: enough
 * to catch a mistake or a swapped key when comparing, while the full fingerprint stays the strong check.
 *
 * The list is part of what people compare, so it never changes (nor its order).
 */
export const FINGERPRINT_WORDS: readonly string[] = [
  'acorn', 'actor', 'agent', 'album', 'alarm', 'amber', 'anchor', 'angle', 'apple', 'apron', 'arrow',
  'atlas', 'attic', 'badge', 'baker', 'banjo', 'barn', 'basin', 'basket', 'beach', 'beard', 'bell', 'bench',
  'berry', 'bike', 'bird', 'blossom', 'board', 'boat', 'bone', 'book', 'boot', 'bottle', 'bowl', 'box',
  'branch', 'bread', 'brick', 'bridge', 'broom', 'brush', 'bucket', 'butter', 'button', 'cabin', 'cable',
  'cake', 'camel', 'camera', 'candle', 'canoe', 'canyon', 'card', 'carpet', 'carrot', 'castle', 'cat',
  'cave', 'cello', 'chair', 'chalk', 'cheese', 'cherry', 'chess', 'circle', 'clock', 'cloud', 'clover',
  'coast', 'coat', 'cocoa', 'coffee', 'coin', 'comet', 'compass', 'copper', 'coral', 'corn', 'cotton',
  'cradle', 'crane', 'crayon', 'cricket', 'crown', 'cup', 'curtain', 'daisy', 'desert', 'diamond', 'dinner',
  'dog', 'dolphin', 'donkey', 'door', 'dragon', 'drum', 'duck', 'eagle', 'earth', 'echo', 'elbow', 'engine',
  'falcon', 'feather', 'fence', 'fern', 'field', 'finger', 'fire', 'flag', 'flute', 'forest', 'fork', 'fox',
  'frog', 'garden', 'gate', 'giant', 'ginger', 'glass', 'globe', 'glove', 'goat', 'grape', 'grass', 'guitar',
  'hammer', 'harbor', 'harp', 'hat', 'hazel', 'heart', 'helmet', 'hill', 'honey', 'horse', 'hotel', 'island',
  'ivory', 'jacket', 'jelly', 'jungle', 'kettle', 'key', 'kite', 'kitten', 'ladder', 'lake', 'lamp', 'lemon',
  'letter', 'lily', 'lion', 'lizard', 'magnet', 'mango', 'maple', 'marble', 'meadow', 'melon', 'mirror',
  'monkey', 'moon', 'motor', 'mountain', 'mouse', 'mug', 'museum', 'needle', 'nest', 'night', 'ocean',
  'olive', 'onion', 'orange', 'otter', 'owl', 'paddle', 'palace', 'panda', 'paper', 'parrot', 'peach',
  'peanut', 'pearl', 'pencil', 'pepper', 'piano', 'pillow', 'pilot', 'pine', 'planet', 'plum', 'pocket',
  'pony', 'potato', 'puzzle', 'quilt', 'rabbit', 'radio', 'rain', 'raven', 'ribbon', 'river', 'robin',
  'rocket', 'roof', 'rose', 'ruby', 'saddle', 'salad', 'sand', 'scarf', 'school', 'sheep', 'shell', 'ship',
  'shoe', 'silver', 'skate', 'sky', 'sleeve', 'snail', 'snow', 'sock', 'sofa', 'spoon', 'spring', 'star',
  'stone', 'storm', 'sugar', 'summer', 'sun', 'swan', 'table', 'tiger', 'toast', 'tomato', 'tower', 'train',
  'tree', 'tulip', 'turtle', 'valley', 'violin', 'wagon', 'walnut', 'water', 'whale', 'wheel', 'window',
  'winter', 'wolf', 'yard', 'zebra',
]

/** The fingerprint without spaces, in capitals: the form the phrase is made from. */
const canonical = (fingerprint: string) => fingerprint.replace(/\s+/g, '').toUpperCase()

/** Four words for a fingerprint (as `fingerprint()` in keys.ts gives it). */
export async function fingerprintWords(fingerprint: string): Promise<string[]> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical(fingerprint))))
  return [...hash.slice(0, 4)].map((b) => FINGERPRINT_WORDS[b])
}

/** A fingerprint in blocks of four characters, for showing: "ABCD EFGH …". */
export const fingerprintBlocks = (fingerprint: string) => canonical(fingerprint).match(/.{1,4}/g) ?? []
