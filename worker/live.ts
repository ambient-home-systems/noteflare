/** One change as the other devices hear about it: which note, and its new version (0 = deleted). */
export interface LiveChange {
  id: string
  version: number
}

/**
 * The socket message. Picks the fields on purpose: nothing else may ever leave through it.
 * `space` names the shared notebook the notes are in, and `protected` marks the owner's
 * protected notes; without either they are the owner's own notes.
 */
export function liveMessage(changes: { id: string; version: number }[], space?: string, collection?: 'protected'): string {
  return JSON.stringify({
    type: 'changed',
    ...(space && { space }),
    ...(collection === 'protected' && { protected: true }),
    notes: changes.map(({ id, version }) => ({ id, version })),
  })
}

/** "Your shared notebooks changed" (a member, a role or a key): the apps fetch the list again. */
export const spacesMessage = () => JSON.stringify({ type: 'spaces' })

/**
 * Tell the user's other open devices to pull. One Durable Object per user, so a socket only
 * hears about its owner's notes. Does nothing when the LIVE binding is missing (older configs).
 */
export function notifyLive(
  env: { LIVE?: DurableObjectNamespace },
  ctx: { waitUntil(p: Promise<unknown>): void },
  user: string,
  changes: LiveChange[],
  collection?: 'protected',
) {
  if (changes.length === 0) return
  send(env, ctx, [user], liveMessage(changes, undefined, collection))
}

/**
 * Tell every member of a shared notebook: the notes that changed in it, or (without changes)
 * that the notebook itself changed. Each member hears it through their own Durable Object.
 */
export function notifySpace(
  env: { LIVE?: DurableObjectNamespace },
  ctx: { waitUntil(p: Promise<unknown>): void },
  members: string[],
  space: string,
  changes?: LiveChange[],
) {
  send(env, ctx, members, changes ? liveMessage(changes, space) : spacesMessage())
}

function send(env: { LIVE?: DurableObjectNamespace }, ctx: { waitUntil(p: Promise<unknown>): void }, users: string[], body: string) {
  if (!env.LIVE) return
  for (const user of new Set(users)) {
    const stub = env.LIVE.get(env.LIVE.idFromName(user))
    ctx.waitUntil(stub.fetch('https://live/notify', { method: 'POST', body }).then(() => undefined, () => undefined))
  }
}
