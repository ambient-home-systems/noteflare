/**
 * Passkeys that unlock the vault, through the WebAuthn PRF extension.
 *
 * A passkey here is not a login (Cloudflare Access does that): it only yields a secret.
 * The PRF extension returns 32 bytes that depend on the passkey and on a salt we pass in;
 * the same passkey and salt always give the same bytes, and they never leave the browser.
 * crypto.ts derives a wrapping key from them. So no server challenge is needed: a fake
 * passkey response can't produce the bytes that unwrap the data key.
 */
import type { PasskeyRecord } from '../../shared/types'
import { fromB64 } from './crypto'
import { isWebKit } from './platform'

export class PasskeyCancelledError extends Error {}
/** The passkey was created, but its authenticator can't do PRF. */
export class PasskeyNoPrfError extends Error {}

interface PrfResults {
  enabled?: boolean
  results?: { first?: BufferSource }
}

const toB64url = (bytes: ArrayBuffer | Uint8Array) => {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  let s = ''
  for (const x of b) s += String.fromCharCode(x)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

const fromB64url = (s: string) => fromB64(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4))

const random = (n: number) => crypto.getRandomValues(new Uint8Array(n))

/**
 * Safari 18 and later (macOS 15, iOS and iPadOS 18) support PRF with passkeys, but WebKit's
 * getClientCapabilities lists no extensions, so it never says so. Every browser on iPhone and iPad is
 * WebKit, so there the system's version counts.
 */
export function webKitHasPrf(ua = typeof navigator === 'undefined' ? '' : navigator.userAgent): boolean {
  if (!isWebKit(ua)) return false
  const ios = /(?:iPhone|iPad|iPod).*? OS (\d+)_/.exec(ua)
  const safari = /Version\/(\d+)/.exec(ua)
  const major = Number((ios ?? safari)?.[1] ?? 0)
  return major >= 18
}

/**
 * True when this browser says it supports PRF (or is Safari 18 or later, which does without saying).
 * Browsers without PublicKeyCredential.getClientCapabilities (older ones) are treated as unsupported.
 * Where support turns out to be missing after all, creating a passkey says so (PasskeyNoPrfError).
 */
export async function passkeysSupported(): Promise<boolean> {
  try {
    if (typeof PublicKeyCredential === 'undefined' || !window.isSecureContext) return false
    const caps = await (PublicKeyCredential as unknown as { getClientCapabilities?: () => Promise<Record<string, boolean>> }).getClientCapabilities?.()
    if (caps?.['extension:prf'] === true) return true
    return caps?.['extension:prf'] === undefined && webKitHasPrf()
  } catch {
    return false
  }
}

function prfOf(cred: PublicKeyCredential): PrfResults | undefined {
  return (cred.getClientExtensionResults() as { prf?: PrfResults }).prf
}

function cancelled(e: unknown): never {
  if (e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'AbortError')) throw new PasskeyCancelledError()
  throw e
}

/** Ask for one of `passkeys` and return its id and PRF output. */
export async function getPasskeySecret(passkeys: Pick<PasskeyRecord, 'id' | 'salt'>[]): Promise<{ id: string; prf: BufferSource }> {
  const evalByCredential: Record<string, { first: BufferSource }> = {}
  for (const p of passkeys) evalByCredential[p.id] = { first: fromB64(p.salt) }
  const cred = (await navigator.credentials
    .get({
      publicKey: {
        challenge: random(32),
        allowCredentials: passkeys.map((p) => ({ type: 'public-key', id: fromB64url(p.id) })),
        userVerification: 'required',
        extensions: { prf: { evalByCredential } } as AuthenticationExtensionsClientInputs,
      },
    })
    .catch(cancelled)) as PublicKeyCredential | null
  if (!cred) throw new PasskeyCancelledError()
  const first = prfOf(cred)?.results?.first
  if (!first) throw new PasskeyNoPrfError()
  return { id: toB64url(cred.rawId), prf: first }
}

/** Create a passkey for NoteFlare on this site and return its id and PRF output for `salt`. */
export async function createPasskey(email: string, salt: string): Promise<{ id: string; prf: BufferSource }> {
  const cred = (await navigator.credentials
    .create({
      publicKey: {
        rp: { name: 'NoteFlare' },
        user: { id: random(16), name: email, displayName: email },
        challenge: random(32),
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },
          { type: 'public-key', alg: -257 },
        ],
        authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
        extensions: { prf: { eval: { first: fromB64(salt) } } } as AuthenticationExtensionsClientInputs,
      },
    })
    .catch(cancelled)) as PublicKeyCredential | null
  if (!cred) throw new PasskeyCancelledError()
  const prf = prfOf(cred)
  if (prf?.enabled === false) throw new PasskeyNoPrfError()
  const id = toB64url(cred.rawId)
  // Most browsers only report PRF support at creation; ask the new passkey once more for the output.
  if (prf?.results?.first) return { id, prf: prf.results.first }
  return getPasskeySecret([{ id, salt }])
}

/** A default name for a new passkey, e.g. "Mac · Chrome". */
export function defaultPasskeyName(ua = navigator.userAgent): string {
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : ''
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : ''
  return [os, browser].filter(Boolean).join(' · ') || 'Passkey'
}

// ---------------------------------------------------------------- passkeys that sign in (built-in sign-in)
// The server makes the challenge and verifies the answer (@simplewebauthn/server). Here the options
// it sends are turned into WebAuthn's arguments and the browser's answer into JSON: encoding only.
// What goes to the server never carries the PRF output: `clientExtensionResults` is always sent empty.

/** The registration options POST /api/auth/passkeys/options gives (WebAuthn's JSON form). */
export interface CreationOptionsJSON {
  rp: { name: string; id?: string }
  user: { id: string; name: string; displayName: string }
  challenge: string
  pubKeyCredParams: { type: 'public-key'; alg: number }[]
  timeout?: number
  excludeCredentials?: { id: string; type: 'public-key'; transports?: string[] }[]
  authenticatorSelection?: AuthenticatorSelectionCriteria
  attestation?: AttestationConveyancePreference
}

/** The sign-in options POST /api/auth/passkey/options gives. */
export interface RequestOptionsJSON {
  challenge: string
  rpId?: string
  timeout?: number
  userVerification?: UserVerificationRequirement
}

/** WebAuthn is there at all (signing in with a passkey works even where PRF doesn't: then it only signs in). */
export const webAuthnAvailable = () => typeof PublicKeyCredential !== 'undefined' && typeof window !== 'undefined' && window.isSecureContext

const buf = (b: ArrayBuffer | ArrayBufferView | undefined | null) => (b ? toB64url(b instanceof ArrayBuffer ? b : new Uint8Array(b.buffer, b.byteOffset, b.byteLength)) : undefined)

/**
 * Create a passkey that signs in, for the server's options, with the PRF input `salt`. Returns its
 * id, its PRF output (kept here, to wrap the data key), and the registration to send for verifying.
 */
export async function createSignInPasskey(options: CreationOptionsJSON, salt: string) {
  const cred = (await navigator.credentials
    .create({
      publicKey: {
        rp: options.rp,
        user: { ...options.user, id: fromB64url(options.user.id) },
        challenge: fromB64url(options.challenge),
        pubKeyCredParams: options.pubKeyCredParams,
        timeout: options.timeout,
        excludeCredentials: (options.excludeCredentials ?? []).map((c) => ({ type: 'public-key', id: fromB64url(c.id), transports: c.transports as AuthenticatorTransport[] | undefined })),
        authenticatorSelection: options.authenticatorSelection,
        attestation: options.attestation ?? 'none',
        extensions: { prf: { eval: { first: fromB64(salt) } } } as AuthenticationExtensionsClientInputs,
      },
    })
    .catch(cancelled)) as PublicKeyCredential | null
  if (!cred) throw new PasskeyCancelledError()
  const prf = prfOf(cred)
  if (prf?.enabled === false) throw new PasskeyNoPrfError()
  const response = cred.response as AuthenticatorAttestationResponse
  const id = toB64url(cred.rawId)
  const registration = {
    id,
    rawId: id,
    type: 'public-key',
    response: {
      clientDataJSON: buf(response.clientDataJSON)!,
      attestationObject: buf(response.attestationObject)!,
      transports: typeof response.getTransports === 'function' ? response.getTransports() : [],
    },
    authenticatorAttachment: cred.authenticatorAttachment ?? undefined,
    clientExtensionResults: {}, // never the PRF output
  }
  // Most browsers only report PRF support at creation; ask the new passkey once more for the output.
  const output = prf?.results?.first ?? (await getPasskeySecret([{ id, salt }])).prf
  return { id, prf: output, registration }
}

/**
 * Sign in with any passkey of this site that signs in (no address asked): the server's challenge,
 * and the PRF input `salt` in the same ceremony. Returns the assertion to send (no PRF output in it),
 * the passkey's id, and its PRF output when the authenticator gave one (null: signed in, still locked).
 */
export async function signInPasskey(options: RequestOptionsJSON, salt: string) {
  const cred = (await navigator.credentials
    .get({
      publicKey: {
        challenge: fromB64url(options.challenge),
        rpId: options.rpId,
        timeout: options.timeout,
        allowCredentials: [],
        userVerification: options.userVerification ?? 'required',
        extensions: { prf: { eval: { first: fromB64(salt) } } } as AuthenticationExtensionsClientInputs,
      },
    })
    .catch(cancelled)) as PublicKeyCredential | null
  if (!cred) throw new PasskeyCancelledError()
  const response = cred.response as AuthenticatorAssertionResponse
  const id = toB64url(cred.rawId)
  const assertion = {
    id,
    rawId: id,
    type: 'public-key',
    response: {
      clientDataJSON: buf(response.clientDataJSON)!,
      authenticatorData: buf(response.authenticatorData)!,
      signature: buf(response.signature)!,
      userHandle: buf(response.userHandle),
    },
    authenticatorAttachment: cred.authenticatorAttachment ?? undefined,
    clientExtensionResults: {}, // never the PRF output
  }
  return { id, assertion, prf: prfOf(cred)?.results?.first ?? null }
}

/**
 * After an unlock-only passkey is replaced: where the browser can, tell the passkey's provider it's
 * gone, so the stale entry leaves the person's password manager. Best effort.
 */
export async function forgetPasskeyHere(id: string) {
  const signal = (PublicKeyCredential as unknown as { signalUnknownCredential?: (o: { rpId: string; credentialId: string }) => Promise<void> }).signalUnknownCredential
  if (typeof signal === 'function') await signal.call(PublicKeyCredential, { rpId: location.hostname, credentialId: id }).catch(() => {})
}
