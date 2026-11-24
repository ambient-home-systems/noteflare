/**
 * Deleted attachments are kept on the server for 30 days (see retireStored in worker/files.ts),
 * because a note on a device that hadn't synced yet may still use one. This is that device's side:
 * it asks which deleted ones are still kept and tells the server to keep those its notes use (the
 * trash included), without saying which notes.
 */
import { api } from './api'
import { itemBlobIds } from './attachments'

type Item = Parameters<typeof itemBlobIds>[0]

export interface KeepHttp {
  retiredAttachments: () => Promise<{ ids: string[] }>
  keepAttachments: (ids: string[]) => Promise<{ kept: number }>
}

/** Keep the deleted attachments these items still use. How many were kept; never throws. */
export async function keepUsedAttachments(items: Iterable<Item>, http: KeepHttp = api): Promise<number> {
  try {
    const { ids } = await http.retiredAttachments()
    if (!ids.length) return 0
    const retired = new Set(ids.map((i) => i.toLowerCase()))
    const used = new Set<string>()
    for (const n of items) for (const id of itemBlobIds(n)) if (retired.has(id)) used.add(id)
    let kept = 0
    const list = [...used]
    for (let i = 0; i < list.length; i += 500) kept += (await http.keepAttachments(list.slice(i, i + 500))).kept
    return kept
  } catch {
    return 0
  }
}
