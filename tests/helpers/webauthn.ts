/**
 * A software passkey for tests: a real P-256 key, and authenticator data, attestation objects and
 * signatures built by hand to the WebAuthn spec (attestation "none"). It plays the browser and the
 * authenticator so registration and sign-in can be checked end to end by the server's library.
 * WebCrypto only, so it runs in Node and in workerd alike.
 */

export const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
export const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
const utf8 = (s: string) => new TextEncoder().encode(s)
const sha256 = async (b: Uint8Array) => new Uint8Array(await crypto.subtle.digest('SHA-256', b as Uint8Array<ArrayBuffer>))
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) out.set(p, (o += p.length) - p.length)
  return out
}

// ---------------------------------------------------------------- CBOR (just what WebAuthn needs)

type Cbor = number | string | Uint8Array | Map<number | string, Cbor>
function head(major: number, n: number): Uint8Array {
  if (n < 24) return new Uint8Array([(major << 5) | n])
  if (n < 256) return new Uint8Array([(major << 5) | 24, n])
  if (n < 65536) return new Uint8Array([(major << 5) | 25, n >> 8, n & 255])
  return new Uint8Array([(major << 5) | 26, (n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255])
}
export function cbor(v: Cbor): Uint8Array {
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v)
  if (typeof v === 'string') return concat(head(3, utf8(v).length), utf8(v))
  if (v instanceof Uint8Array) return concat(head(2, v.length), v)
  return concat(head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)]))
}

// ---------------------------------------------------------------- the authenticator

export const FLAG = { UP: 0x01, UV: 0x04, BE: 0x08, BS: 0x10, AT: 0x40 } as const

/** ECDSA signature from WebCrypto (r‖s) to the DER form WebAuthn uses. */
function derSignature(raw: Uint8Array): Uint8Array {
  const int = (b: Uint8Array) => {
    let i = 0
    while (i < b.length - 1 && b[i] === 0) i++
    let v = b.slice(i)
    if (v[0] & 0x80) v = concat(new Uint8Array([0]), v)
    return concat(new Uint8Array([0x02, v.length]), v)
  }
  const body = concat(int(raw.slice(0, 32)), int(raw.slice(32)))
  return concat(new Uint8Array([0x30, body.length]), body)
}

export interface SoftPasskey {
  credentialId: Uint8Array
  id: string
  userHandle: Uint8Array
  counter: number
  keys: CryptoKeyPair
}

export async function newSoftPasskey(userHandle: Uint8Array): Promise<SoftPasskey> {
  const keys = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair
  const credentialId = crypto.getRandomValues(new Uint8Array(32))
  return { credentialId, id: b64url(credentialId), userHandle, counter: 0, keys }
}

interface Ceremony {
  challenge: string
  origin: string
  rpId: string
  /** Flags to set; default UP|UV. */
  flags?: number
  /** Client data type, to test a wrong one. */
  type?: string
}

/** What `navigator.credentials.create()` returns, as JSON (RegistrationResponseJSON). */
export async function softRegister(pk: SoftPasskey, c: Ceremony) {
  const jwk = await crypto.subtle.exportKey('jwk', pk.keys.publicKey)
  const cose = cbor(
    new Map<number, Cbor>([
      [1, 2], // kty: EC2
      [3, -7], // alg: ES256
      [-1, 1], // crv: P-256
      [-2, fromB64url(jwk.x!)],
      [-3, fromB64url(jwk.y!)],
    ]),
  )
  const flags = (c.flags ?? FLAG.UP | FLAG.UV) | FLAG.AT
  const idLen = new Uint8Array([pk.credentialId.length >> 8, pk.credentialId.length & 255])
  const authData = concat(await sha256(utf8(c.rpId)), new Uint8Array([flags]), new Uint8Array(4), new Uint8Array(16), idLen, pk.credentialId, cose)
  const clientData = utf8(JSON.stringify({ type: c.type ?? 'webauthn.create', challenge: c.challenge, origin: c.origin, crossOrigin: false }))
  const attestationObject = cbor(new Map<string, Cbor>([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]))
  return {
    id: pk.id,
    rawId: pk.id,
    type: 'public-key' as const,
    response: { clientDataJSON: b64url(clientData), attestationObject: b64url(attestationObject), transports: ['internal'] },
    clientExtensionResults: {},
    authenticatorAttachment: 'platform' as const,
  }
}

/** What `navigator.credentials.get()` returns, as JSON (AuthenticationResponseJSON). */
export async function softAssert(pk: SoftPasskey, c: Ceremony) {
  pk.counter++
  const count = new Uint8Array([(pk.counter >>> 24) & 255, (pk.counter >>> 16) & 255, (pk.counter >>> 8) & 255, pk.counter & 255])
  const authData = concat(await sha256(utf8(c.rpId)), new Uint8Array([c.flags ?? FLAG.UP | FLAG.UV]), count)
  const clientData = utf8(JSON.stringify({ type: c.type ?? 'webauthn.get', challenge: c.challenge, origin: c.origin, crossOrigin: false }))
  const signed = concat(authData, await sha256(clientData))
  const raw = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pk.keys.privateKey, signed as Uint8Array<ArrayBuffer>))
  return {
    id: pk.id,
    rawId: pk.id,
    type: 'public-key' as const,
    response: { clientDataJSON: b64url(clientData), authenticatorData: b64url(authData), signature: b64url(derSignature(raw)), userHandle: b64url(pk.userHandle) },
    clientExtensionResults: {},
    authenticatorAttachment: 'platform' as const,
  }
}
