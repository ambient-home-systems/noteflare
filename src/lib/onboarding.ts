import { useCallback, useSyncExternalStore } from 'react'

/**
 * The "Get started" checklist shown after first setup: install the app, import notes, invite family,
 * make a backup (ONB-01; a passkey has its own card).
 * It's kept per device (localStorage, cleared on sign-out) and goes for good once dismissed or done.
 * Nothing about your notes is in it: just which steps are done.
 */
export type OnboardingStep = 'passkey' | 'import' | 'backup' | 'install' | 'family'
export const ONBOARDING_KEY = 'noteflare:gettingStarted'

export interface OnboardingState {
  /** Steps done so far. */
  done: OnboardingStep[]
  /** Hidden for good: dismissed, or every step done. */
  finished: boolean
}

type Store = Pick<Storage, 'getItem' | 'setItem'>
const local = (): Store | null => {
  try {
    return localStorage
  } catch {
    return null
  }
}
const STEPS: readonly OnboardingStep[] = ['passkey', 'install', 'import', 'family', 'backup']

/** The checklist's state on this device; null when it was never started here (not a new setup). */
export function readOnboarding(store: Store | null = local()): OnboardingState | null {
  try {
    const raw = store?.getItem(ONBOARDING_KEY)
    if (!raw) return null
    const data = JSON.parse(raw) as Partial<OnboardingState>
    return {
      done: Array.isArray(data.done) ? STEPS.filter((s) => data.done!.includes(s)) : [],
      finished: data.finished === true,
    }
  } catch {
    return null
  }
}

function write(state: OnboardingState, store: Store | null) {
  try {
    store?.setItem(ONBOARDING_KEY, JSON.stringify(state))
  } catch {
    /* storage blocked: the checklist just doesn't show */
  }
  listeners.forEach((l) => l())
}

/** Right after a new vault is made: show the checklist. Does nothing if it was started before. */
export function startOnboarding(store: Store | null = local()) {
  if (!readOnboarding(store)) write({ done: [], finished: false }, store)
}

/** A step was done. Once every step that applies is done, the checklist is finished for good. */
export function completeStep(step: OnboardingStep, applies: readonly OnboardingStep[] = STEPS, store: Store | null = local()) {
  const state = readOnboarding(store)
  if (!state || state.finished || state.done.includes(step)) return
  const done = STEPS.filter((s) => s === step || state.done.includes(s))
  write({ done, finished: applies.every((s) => done.includes(s)) }, store)
}

/** Hide it for good. */
export function dismissOnboarding(store: Store | null = local()) {
  const state = readOnboarding(store)
  if (state && !state.finished) write({ ...state, finished: true }, store)
}

/** The steps to show, in order, and whether each is done; null when the checklist shouldn't show. */
export function checklist(state: OnboardingState | null, applies: readonly OnboardingStep[]): { step: OnboardingStep; done: boolean }[] | null {
  if (!state || state.finished) return null
  const steps = STEPS.filter((s) => applies.includes(s)).map((step) => ({ step, done: state.done.includes(step) }))
  return steps.every((s) => s.done) ? null : steps
}

const listeners = new Set<() => void>()
let snapshot: { raw: string | null; state: OnboardingState | null } = { raw: null, state: null }
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}
const getSnapshot = () => {
  let raw: string | null = null
  try {
    raw = localStorage.getItem(ONBOARDING_KEY)
  } catch {
    /* blocked */
  }
  if (raw !== snapshot.raw) snapshot = { raw, state: readOnboarding() }
  return snapshot.state
}

/** The checklist for the board: its steps (null when hidden), and how to mark one done or dismiss it. */
export function useOnboarding(applies: readonly OnboardingStep[]) {
  const state = useSyncExternalStore(subscribe, getSnapshot, () => null)
  const key = applies.join()
  const complete = useCallback((step: OnboardingStep) => completeStep(step, key.split(',') as OnboardingStep[]), [key])
  return { steps: checklist(state, applies), complete, dismiss: () => dismissOnboarding() }
}

/**
 * "Unlock faster with Face ID, Touch ID or Windows Hello": a card offered once, on the device where
 * the vault was just made, until a passkey is added or it's put off with "Not now" (for good).
 */
export const PASSKEY_PROMPT_KEY = 'noteflare:passkeyPrompt'

/** A new vault on this device: offer a passkey on the board. Does nothing once it was offered here. */
export function offerPasskey(store: Store | null = local()) {
  try {
    if (!store?.getItem(PASSKEY_PROMPT_KEY)) store?.setItem(PASSKEY_PROMPT_KEY, 'pending')
  } catch {
    /* storage blocked: no card */
  }
  listeners.forEach((l) => l())
}

/** Not now, or a passkey was added: the card doesn't come back on this device. */
export function closePasskeyPrompt(store: Store | null = local()) {
  try {
    store?.setItem(PASSKEY_PROMPT_KEY, 'closed')
  } catch {
    /* storage blocked */
  }
  listeners.forEach((l) => l())
}

/** Whether the card is waiting on this device. */
export function passkeyPromptPending(store: Store | null = local()): boolean {
  try {
    return store?.getItem(PASSKEY_PROMPT_KEY) === 'pending'
  } catch {
    return false
  }
}

export function usePasskeyPrompt(): boolean {
  return useSyncExternalStore(subscribe, () => passkeyPromptPending(), () => false)
}
