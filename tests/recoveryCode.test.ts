import { describe, expect, it, vi } from 'vitest'
import worker from '../worker/index'
import { createVault, decryptNote, encryptNote, newRecoveryCode, rewrapVault, unlockWithPassphrase, unlockWithRecovery, WrongSecretError } from '../src/lib/crypto'
import type { VaultRecord } from '../shared/types'
import { sqliteD1 } from './helpers/d1'

// Only exists inside the Workers runtime.
vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

const PASS = 'a long and memorable passphrase'
const NOTE_ID = '11111111-2222-4333-8444-555555555555'
const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as never

describe('a new recovery code', () => {
  it('opens the same data key; the old code stops working and the passphrase keeps working', async () => {
    const { record, dek, recoveryCode: oldCode } = await createVault(PASS)
    const enc = await encryptNote(dek, NOTE_ID, { title: 'T', body: 'kept', color: 'default', labels: [] })

    const { record: next, recoveryCode } = await newRecoveryCode(record, PASS)
    expect(recoveryCode).toMatch(/^([0-9A-Z]{5}-){4}[0-9A-Z]{5}$/)
    expect(recoveryCode).not.toBe(oldCode)
    // Only the recovery copy changes: the passphrase's copy, its KDF settings and the version stay.
    expect(next.wrappedDek).toBe(record.wrappedDek)
    expect(next.kdf).toEqual(record.kdf)
    expect(next.version).toBe(record.version)
    expect(next.recoveryDek).not.toBe(record.recoveryDek)

    const viaNew = await unlockWithRecovery(next, recoveryCode)
    expect((await decryptNote(viaNew, NOTE_ID, enc.ciphertext, enc.iv)).body).toBe('kept')
    expect(viaNew.extractable).toBe(false)
    await expect(unlockWithRecovery(next, oldCode)).rejects.toBeInstanceOf(WrongSecretError)
    const viaPass = await unlockWithPassphrase(next, PASS)
    expect((await decryptNote(viaPass, NOTE_ID, enc.ciphertext, enc.iv)).body).toBe('kept')
  }, 60_000)

  it('needs the passphrase', async () => {
    const { record } = await createVault(PASS)
    await expect(newRecoveryCode(record, 'not the passphrase')).rejects.toBeInstanceOf(WrongSecretError)
  }, 60_000)

  it('survives a later passphrase change, which keeps the code it has', async () => {
    const { record } = await createVault(PASS)
    const { record: withCode, recoveryCode } = await newRecoveryCode(record, PASS)
    const { record: changed } = await rewrapVault(withCode, { passphrase: PASS }, 'another passphrase entirely')
    await unlockWithRecovery(changed, recoveryCode)
  }, 60_000)

  it("is saved by the Worker's existing vault update, with its version check, and the old code no longer opens what it serves", async () => {
    const env = { ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', DEV_USER_EMAIL: 'me@example.com', UPDATE_CHECK_REPO: 'off', DB: sqliteD1() } as never
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await worker.fetch(
        new Request(`http://localhost/api${path}`, {
          method,
          headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
          body: body !== undefined ? JSON.stringify(body) : undefined,
        }) as never,
        env,
        ctx,
      )
      return { status: res.status, body: (await res.json().catch(() => null)) as unknown }
    }

    // Since built-in sign-in, a new vault brings its sign-in keys, and an update proves the passphrase.
    const { record, recoveryCode: oldCode, authKey, recoveryAuthKey } = await createVault(PASS)
    expect((await call('PUT', '/vault', { ...record, authKey, recoveryAuthKey })).body).toEqual({ version: 1 })
    const served = (await call('GET', '/vault')).body as VaultRecord

    const { record: next, recoveryCode, recoveryAuthKey: nextKey } = await newRecoveryCode(served, PASS)
    expect((await call('PUT', '/vault', { ...next, currentAuthKey: authKey, recoveryAuthKey: nextKey })).body).toEqual({ version: 2 })
    // A second save from the same starting version is refused, not saved over the first.
    const again = await newRecoveryCode(served, PASS)
    expect((await call('PUT', '/vault', { ...again.record, currentAuthKey: authKey, recoveryAuthKey: again.recoveryAuthKey })).status).toBe(409)

    const now = (await call('GET', '/vault')).body as VaultRecord
    expect(now.version).toBe(2)
    expect(now.wrappedDek).toBe(record.wrappedDek)
    await unlockWithRecovery(now, recoveryCode)
    await unlockWithPassphrase(now, PASS)
    await expect(unlockWithRecovery(now, oldCode)).rejects.toBeInstanceOf(WrongSecretError)
  }, 60_000)
})
