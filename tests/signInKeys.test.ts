/**
 * Built-in sign-in keys (docs/LOGIN-PLAN.md, phase 2): one Argon2id run gives the key that wraps the
 * data key (unchanged) and the passphrase's sign-in key; the recovery code gives one too.
 * Known answers were computed independently, with Python's `cryptography` (OpenSSL's Argon2id, HKDF).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  createVault,
  derivePassphraseKeys,
  fromB64,
  newRecoveryCode,
  recoveryAuthKey,
  rewrapVault,
  toB64,
  unlockWithKeys,
  unlockWithPassphrase,
  unlockWithPassphraseKeys,
  unlockWithRecovery,
  UnsafeKdfError,
  WrongSecretError,
} from '../src/lib/crypto'
import type { VaultRecord } from '../shared/types'

const old = JSON.parse(readFileSync(join(__dirname, 'fixtures/vault-0.10.json'), 'utf8')) as {
  passphrase: string
  recoveryCode: string
  dek: string
  record: VaultRecord
}
const PASS = old.passphrase
const KDF = old.record.kdf // 19 MiB, t=2: the smallest the clients accept, so the tests stay quick
const AUTH_KEY = 'oyEE4kpPntQkZcsxaMpEZ15Z5X6/9QLOvQE/x9FIKtw='
const ARGON2_OUTPUT = 'gYJZtjEAJqjg26xdLmknq8/bB7MiWPrE9hsYuA+SkIU='
const RECOVERY_AUTH_KEY = 'dXnna26Vre/hrpuMaSWDAlPd5Y1gForS6LQc5sRCkkk='

const raw = async (k: CryptoKey) => toB64(new Uint8Array(await crypto.subtle.exportKey('raw', k)))

describe('the passphrase sign-in key', () => {
  it('matches the known answer: HKDF-SHA256(Argon2id output, salt "noteflare:auth:v1")', async () => {
    expect((await derivePassphraseKeys(PASS, KDF)).authKey).toBe(AUTH_KEY)
  }, 60_000)

  it('is stable for a passphrase and salt, differs with either, and is not the wrapping key', async () => {
    const again = await derivePassphraseKeys(PASS, KDF)
    expect(again.authKey).toBe(AUTH_KEY)
    expect(again.authKey).not.toBe(ARGON2_OUTPUT) // the wrapping key is the Argon2id output itself
    expect(fromB64(again.authKey)).toHaveLength(32)
    expect((await derivePassphraseKeys(PASS + '!', KDF)).authKey).not.toBe(AUTH_KEY)
    const otherSalt = { ...KDF, salt: toB64(new Uint8Array(16).fill(7)) }
    expect((await derivePassphraseKeys(PASS, otherSalt)).authKey).not.toBe(AUTH_KEY)
  }, 60_000)

  it('comes from the same run as unlocking', async () => {
    const { dek, authKey } = await unlockWithPassphraseKeys(old.record, PASS, true)
    expect(authKey).toBe(AUTH_KEY)
    expect(await raw(dek)).toBe(old.dek)
  }, 60_000)

  it('checks KDF settings before deriving anything: a hostile server cannot weaken them', async () => {
    for (const weak of [
      { ...KDF, memoryKiB: 1024 },
      { ...KDF, iterations: 1 },
      { ...KDF, salt: toB64(new Uint8Array(8)) },
      { ...KDF, name: 'pbkdf2' as 'argon2id' },
      { ...KDF, memoryKiB: 4 * 1024 * 1024 },
    ]) {
      await expect(derivePassphraseKeys(PASS, weak)).rejects.toBeInstanceOf(UnsafeKdfError)
    }
  })
})

describe('a vault made before sign-in keys existed', () => {
  it('still unlocks with the passphrase and the recovery code, to the same data key', async () => {
    expect(await raw(await unlockWithPassphrase(old.record, PASS, true))).toBe(old.dek)
    expect(await raw(await unlockWithRecovery(old.record, old.recoveryCode, true))).toBe(old.dek)
  }, 60_000)

  it('opens with keys derived before the record was at hand (signing in), with no second Argon2id run', async () => {
    const keys = await derivePassphraseKeys(PASS, KDF)
    expect(await raw((await unlockWithKeys(old.record, keys, true))!)).toBe(old.dek)
    // A record whose settings moved on since (the passphrase changed meanwhile): the caller derives again.
    expect(await unlockWithKeys({ ...old.record, kdf: { ...KDF, salt: toB64(new Uint8Array(16).fill(9)) } }, keys)).toBeNull()
    const wrong = await derivePassphraseKeys('not it', KDF)
    await expect(unlockWithKeys(old.record, wrong)).rejects.toBeInstanceOf(WrongSecretError)
  }, 60_000)
})

describe('the recovery sign-in key', () => {
  it('matches the known answer: HKDF-SHA256(normalized code, salt "noteflare:recovery-auth:v1")', async () => {
    expect(await recoveryAuthKey(old.recoveryCode)).toBe(RECOVERY_AUTH_KEY)
    // Typed loosely, it's the same code.
    expect(await recoveryAuthKey(' 01234 56789 abcde fghjk mnpqr ')).toBe(RECOVERY_AUTH_KEY)
    expect(await recoveryAuthKey('O1234-56789-ABCDE-FGHJK-MNPQR')).toBe(RECOVERY_AUTH_KEY)
    expect(await recoveryAuthKey('11234-56789-ABCDE-FGHJK-MNPQR')).not.toBe(RECOVERY_AUTH_KEY)
  })
})

describe('making and changing a vault gives the keys to save', () => {
  it('createVault: both sign-in keys, matching the record', async () => {
    const v = await createVault(PASS)
    expect(v.authKey).toBe((await unlockWithPassphraseKeys(v.record, PASS)).authKey)
    expect(v.recoveryAuthKey).toBe(await recoveryAuthKey(v.recoveryCode))
    expect(JSON.stringify(v.record)).not.toContain(v.authKey) // never part of the stored record
    expect(JSON.stringify(v.record)).not.toContain(v.recoveryAuthKey)
  }, 60_000)

  it('rewrapVault: proves the old secret, and gives the new passphrase\'s key', async () => {
    const v = await createVault(PASS)
    const byPass = await rewrapVault(v.record, { passphrase: PASS }, 'a new passphrase')
    expect(byPass.proof).toEqual({ currentAuthKey: v.authKey })
    expect(byPass.authKey).toBe((await unlockWithPassphraseKeys(byPass.record, 'a new passphrase')).authKey)
    expect(byPass.authKey).not.toBe(v.authKey)

    const byCode = await rewrapVault(v.record, { recoveryCode: v.recoveryCode }, 'another one')
    expect(byCode.proof).toEqual({ currentRecoveryAuthKey: v.recoveryAuthKey, recoveryAuthKey: v.recoveryAuthKey })
  }, 60_000)

  it('newRecoveryCode: the passphrase\'s key as proof, and the new code\'s key', async () => {
    const v = await createVault(PASS)
    const n = await newRecoveryCode(v.record, PASS)
    expect(n.authKey).toBe(v.authKey)
    expect(n.recoveryAuthKey).toBe(await recoveryAuthKey(n.recoveryCode))
    expect(n.recoveryAuthKey).not.toBe(v.recoveryAuthKey)
  }, 60_000)
})
