import { lazy, Suspense, useState, type ComponentType, type JSX } from 'react'

/**
 * A dialog whose code is fetched the first time it opens (PERF-01): the notebook's own file stays
 * smaller, and Settings' less-used screens (API tokens, backups, shared links, storage, About,
 * Save from anywhere) cost nothing until someone opens one. Once opened it stays mounted, so it
 * closes with its usual animation.
 */
export function lazyDialog<P extends { open: boolean }>(load: () => Promise<ComponentType<P>>): ComponentType<P> {
  const Inner = lazy(() => load().then((C) => ({ default: C })))
  return function LazyDialog(props: P) {
    const [seen, setSeen] = useState(props.open)
    if (props.open && !seen) setSeen(true)
    if (!seen) return null
    return (
      <Suspense fallback={null}>
        <Inner {...(props as P & JSX.IntrinsicAttributes)} />
      </Suspense>
    )
  }
}
