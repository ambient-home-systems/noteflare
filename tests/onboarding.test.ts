import { describe, expect, it } from 'vitest'
import { checklist, completeStep, dismissOnboarding, ONBOARDING_KEY, readOnboarding, startOnboarding, type OnboardingStep } from '../src/lib/onboarding'

const memory = () => {
  const data = new Map<string, string>()
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), data }
}
const ALL: OnboardingStep[] = ['passkey', 'import', 'backup']

describe('the getting-started checklist', () => {
  it("doesn't show unless this device just set up NoteFlare", () => {
    const store = memory()
    expect(readOnboarding(store)).toBeNull()
    expect(checklist(readOnboarding(store), ALL)).toBeNull()
    completeStep('import', ALL, store)
    expect(readOnboarding(store)).toBeNull()
  })

  it('lists the steps in order, ticking them off as they are done', () => {
    const store = memory()
    startOnboarding(store)
    expect(checklist(readOnboarding(store), ALL)).toEqual([
      { step: 'passkey', done: false },
      { step: 'import', done: false },
      { step: 'backup', done: false },
    ])
    completeStep('backup', ALL, store)
    completeStep('backup', ALL, store)
    expect(readOnboarding(store)).toEqual({ done: ['backup'], finished: false })
    expect(checklist(readOnboarding(store), ALL)?.map((s) => s.done)).toEqual([false, false, true])
  })

  it('goes for good once every step that applies is done', () => {
    const store = memory()
    startOnboarding(store)
    // A browser without passkeys: two steps.
    const applies: OnboardingStep[] = ['import', 'backup']
    expect(checklist(readOnboarding(store), applies)?.map((s) => s.step)).toEqual(['import', 'backup'])
    completeStep('import', applies, store)
    completeStep('backup', applies, store)
    expect(readOnboarding(store)?.finished).toBe(true)
    expect(checklist(readOnboarding(store), ALL)).toBeNull()
    // Starting again (another setup on this device) doesn't bring it back.
    startOnboarding(store)
    expect(checklist(readOnboarding(store), ALL)).toBeNull()
  })

  it('goes for good once dismissed', () => {
    const store = memory()
    startOnboarding(store)
    completeStep('passkey', ALL, store)
    dismissOnboarding(store)
    expect(readOnboarding(store)).toEqual({ done: ['passkey'], finished: true })
    expect(checklist(readOnboarding(store), ALL)).toBeNull()
    completeStep('import', ALL, store)
    expect(checklist(readOnboarding(store), ALL)).toBeNull()
  })

  it('reads damaged or foreign values as not started, and ignores unknown steps', () => {
    const store = memory()
    store.data.set(ONBOARDING_KEY, '{not json')
    expect(readOnboarding(store)).toBeNull()
    store.data.set(ONBOARDING_KEY, JSON.stringify({ done: ['import', 'teleport', 7], finished: 'yes' }))
    expect(readOnboarding(store)).toEqual({ done: ['import'], finished: false })
  })
})

describe('the passkey card', () => {
  const memory = () => {
    const data = new Map<string, string>()
    return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) }
  }
  it('is offered once after setup and never again after Not now', async () => {
    const { offerPasskey, closePasskeyPrompt, passkeyPromptPending } = await import('../src/lib/onboarding')
    const store = memory()
    expect(passkeyPromptPending(store)).toBe(false)
    offerPasskey(store)
    expect(passkeyPromptPending(store)).toBe(true)
    closePasskeyPrompt(store)
    expect(passkeyPromptPending(store)).toBe(false)
    // A second setup on this device (after signing out, storage is cleared; without, it isn't offered again).
    offerPasskey(store)
    expect(passkeyPromptPending(store)).toBe(false)
  })
})

describe('Install and Invite family (ONB-01)', () => {
  it('lists them where they apply, in order, and finishes once every applying step is done', () => {
    const store = memory()
    startOnboarding(store)
    const applies: OnboardingStep[] = ['import', 'backup', 'install', 'family']
    expect(checklist(readOnboarding(store), applies)?.map((s) => s.step)).toEqual(['install', 'import', 'family', 'backup'])
    // Where the app can't be installed (already installed, or no prompt), the step isn't shown.
    expect(checklist(readOnboarding(store), ['import', 'backup', 'family'])?.map((s) => s.step)).toEqual(['import', 'family', 'backup'])
    for (const s of ['install', 'family', 'import'] as const) completeStep(s, applies, store)
    expect(readOnboarding(store)?.finished).toBe(false)
    completeStep('backup', applies, store)
    expect(readOnboarding(store)?.finished).toBe(true)
  })
})
