/**
 * Keys besides your data key that attachments may be encrypted under: the keys of the shared
 * notebooks you're in (current and older), registered while they're open (spaces.tsx). A file or
 * image is opened with your data key first, then with these; AES-GCM refuses a wrong key at once,
 * so trying them needs no record of which key a stored object was made with.
 */
let others: () => CryptoKey[] = () => []

export function setOtherKeys(source: () => CryptoKey[]) {
  others = source
  return () => {
    if (others === source) others = () => []
  }
}

/** Run `open` with your data key, then each other key, until one works; the first error if none does. */
export async function withAnyKey<T>(dek: CryptoKey, open: (key: CryptoKey) => Promise<T>): Promise<T> {
  try {
    return await open(dek)
  } catch (first) {
    for (const key of others()) {
      try {
        return await open(key)
      } catch {
        /* the next one */
      }
    }
    throw first
  }
}

/** Where an upload goes and what it's encrypted with: a shared notebook's id and its current key. */
export interface SpaceTarget {
  id: string
  key: CryptoKey
}
