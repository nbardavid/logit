// What was read last, by key, kept for the window's life (and, given a storage key, across
// launches): a surface that comes back shows it at once while it reads again behind.
import { useSyncExternalStore } from 'react'

export interface KeyedCache<T> {
  get: (key: string) => T | undefined
  set: (key: string, value: T) => void
  subscribe: (listener: () => void) => () => void
}

/**
 * A cache shared by every component reading it. With `storage`, it is mirrored to
 * localStorage (the last `max` keys), so the next launch draws from it too.
 */
export function keyedCache<T>(storage?: string, max = 40): KeyedCache<T> {
  const map = new Map<string, T>()
  const listeners = new Set<() => void>()
  if (storage !== undefined) {
    try {
      const raw = localStorage.getItem(storage)
      const saved: unknown = raw === null ? null : JSON.parse(raw)
      if (Array.isArray(saved)) for (const [k, v] of saved as [string, T][]) map.set(k, v)
    } catch {
      // A convenience only: without it, the first read draws.
    }
  }
  const persist = () => {
    if (storage === undefined) return
    try {
      localStorage.setItem(storage, JSON.stringify([...map].slice(-max)))
    } catch {
      // Same: the cache still holds for this window.
    }
  }
  return {
    get: (key) => map.get(key),
    set(key, value) {
      // Latest last, so the mirror keeps the keys used most recently.
      map.delete(key)
      map.set(key, value)
      persist()
      for (const l of listeners) l()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

const none = () => () => {}

/** The cached value for `key` (undefined before its first read), redrawn when it changes. */
export function useCached<T>(cache: KeyedCache<T>, key: string | null): T | undefined {
  return useSyncExternalStore(key === null ? none : cache.subscribe, () =>
    key === null ? undefined : cache.get(key)
  )
}
