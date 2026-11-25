import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { en, type MessageKey } from './en'

export type { MessageKey }
export type Lang = 'en' | 'vi' | 'es' | 'fr' | 'de' | 'pt'
export const LANGS: { code: Lang; name: string }[] = [
  { code: 'en', name: 'English' },
  { code: 'es', name: 'Español' },
  { code: 'fr', name: 'Français' },
  { code: 'de', name: 'Deutsch' },
  { code: 'pt', name: 'Português (Brasil)' },
  { code: 'vi', name: 'Tiếng Việt' },
]

type Dict = Record<MessageKey, string>

/**
 * English is built in (it's also the fallback); each other language is its own file, fetched only
 * when it's the one in use (PERF-01): the lock screen doesn't carry five languages it won't show.
 */
const dicts: Partial<Record<Lang, Dict>> = { en }
const loaders: Record<Exclude<Lang, 'en'>, () => Promise<Dict>> = {
  vi: () => import('./vi').then((m) => m.vi),
  es: () => import('./es').then((m) => m.es),
  fr: () => import('./fr').then((m) => m.fr),
  de: () => import('./de').then((m) => m.de),
  pt: () => import('./pt').then((m) => m.pt),
}

/** Fetch a language's strings (once). English until they arrive, or if they can't be fetched. */
export async function loadLang(l: Lang): Promise<void> {
  if (dicts[l] || l === 'en') return
  try {
    dicts[l] = await loaders[l]()
  } catch {
    /* offline and not cached: English */
  }
}

/** Before the first render: the language in use, so the first screen isn't English for a moment. */
export const ready = () => loadLang(current)

/**
 * Pick the first browser language we speak, by prefix ('es-419' → 'es',
 * 'pt-PT' → 'pt'). First match wins, English otherwise.
 */
export function detectLang(prefs: readonly string[]): Lang {
  for (const pref of prefs) {
    const p = pref.toLowerCase()
    if (p.startsWith('es')) return 'es'
    if (p.startsWith('fr')) return 'fr'
    if (p.startsWith('de')) return 'de'
    if (p.startsWith('pt')) return 'pt'
    if (p.startsWith('vi')) return 'vi'
    if (p.startsWith('en')) return 'en'
  }
  return 'en'
}

function readLang(): Lang {
  try {
    const saved = localStorage.getItem('lang')
    if (saved && LANGS.some((l) => l.code === saved)) return saved as Lang
  } catch {
    /* ignore */
  }
  try {
    return detectLang(navigator.languages ?? [navigator.language])
  } catch {
    /* ignore */
  }
  return 'en'
}

let current: Lang = readLang()

/**
 * Translate a key. Usable outside React too (toasts from the note store),
 * where it reads the language last set by <I18nProvider>.
 */
export function t(key: MessageKey, vars?: Record<string, string | number>): string {
  let s = dicts[current]?.[key] ?? en[key]
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v))
  return s
}

const DATE_LOCALES: Record<Lang, string> = {
  en: 'en-US',
  vi: 'vi-VN',
  es: 'es-ES',
  fr: 'fr-FR',
  de: 'de-DE',
  pt: 'pt-BR',
}

export const dateLocale = () => DATE_LOCALES[current]

interface I18nState {
  lang: Lang
  setLang: (l: Lang) => void
  t: typeof t
}

const I18nContext = createContext<I18nState>({ lang: current, setLang: () => {}, t })

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(current)

  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])

  const setLang = useCallback((l: Lang) => {
    try {
      localStorage.setItem('lang', l)
    } catch {
      /* ignore */
    }
    void loadLang(l).then(() => {
      current = l
      setLangState(l)
    })
  }, [])

  // A new `t` per language so memoized components re-render too.
  const tr = useCallback<typeof t>((key, vars) => t(key, vars), [lang]) // eslint-disable-line react-hooks/exhaustive-deps

  return <I18nContext.Provider value={{ lang, setLang, t: tr }}>{children}</I18nContext.Provider>
}

export const useI18n = () => useContext(I18nContext)
