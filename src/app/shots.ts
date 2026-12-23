import { invoke, isTauri } from '@tauri-apps/api/core'
import { useEffect, useSyncExternalStore } from 'react'

// The screens Claude names by path (a `show` call's, a question's options): in the app the
// window loads them straight from the `shot:` scheme (files inside a workspace only, read on a
// thread of their own); a screen it can't load, and every screen in the web preview, goes
// through `shown_image`, which says why it is missing, and is kept while the window lives.
import type { Shot } from '../report/blocks/primitives'

// The screens read so far, by folder and path. Data URLs are heavy: past a few dozen, the
// oldest nothing drawn uses go, and come back from disk if they are drawn again.
const MAX_SHOTS = 48
// Replaced, never changed in place: a new map is what tells React (and its compiler, which
// caches a render whose inputs did not change) that a screen arrived.
let shots: ReadonlyMap<string, Shot> = new Map()
const inUse = new Map<string, number>()
const listeners = new Set<() => void>()

/** A picture given whole, with nothing to read. */
const inline = (path: string) => path.startsWith('data:')

const keyOf = (cwd: string, path: string) => `${cwd}\n${path}`

function settle(key: string, shot: Shot) {
  const next = new Map(shots).set(key, shot)
  for (const old of next.keys()) {
    if (next.size <= MAX_SHOTS) break
    if ((inUse.get(old) ?? 0) === 0) next.delete(old)
  }
  shots = next
  for (const l of listeners) l()
}

/** Holds screens while they are drawn, reading those not read yet. */
function hold(cwd: string, paths: readonly string[]) {
  const keys = paths.map((p) => keyOf(cwd, p))
  for (const k of keys) inUse.set(k, (inUse.get(k) ?? 0) + 1)
  if (!scheme) for (const p of paths) if (!inline(p)) read(cwd, p)
  return () => {
    for (const k of keys) inUse.set(k, (inUse.get(k) ?? 1) - 1)
  }
}

/** The app reads screens from its `shot:` scheme; the web preview has only the mock IPC. */
const scheme = isTauri()
const shotUrl = (cwd: string, path: string) =>
  `shot://localhost/?${new URLSearchParams({ cwd, path }).toString()}`

const readData = async (cwd: string, path: string) => invoke<string>('shown_image', { cwd, path })

/** Reads a screen through `shown_image`, once: its data URL, or why it is missing. */
function read(cwd: string, path: string) {
  const key = keyOf(cwd, path)
  if (shots.has(key)) return
  settle(key, { state: 'loading' })
  readData(cwd, path).then(
    (url) => settle(key, { state: 'ready', url }),
    (error: unknown) => settle(key, { reason: String(error), state: 'missing' })
  )
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}
const snapshot = () => shots

/**
 * The screens at `paths` in the workspace `cwd`, held while what calls this is drawn, which
 * draws again as each arrives. `failed`: the scheme could not draw one, so the command reads
 * it or says why not.
 */
export function useShots(cwd: string, paths: readonly string[]) {
  const seen = useSyncExternalStore(subscribe, snapshot)
  const names = paths.join('\n')
  useEffect(() => hold(cwd, names === '' ? [] : names.split('\n')), [cwd, names])
  const image = (path: string): Shot => {
    if (inline(path)) return { state: 'ready', url: path }
    return (
      seen.get(keyOf(cwd, path)) ??
      (scheme ? { state: 'ready', url: shotUrl(cwd, path) } : { state: 'loading' })
    )
  }
  return {
    failed: (path: string) => {
      if (!inline(path)) read(cwd, path)
    },
    image,
    /** A screen's URL once it can be drawn. */
    url: (path: string | undefined) => {
      const shot = path === undefined ? null : image(path)
      return shot?.state === 'ready' ? shot.url : undefined
    },
  }
}

/** A drawn screen's picture as a `data:` URL, which a canvas may read back. */
export async function shotData(url: string): Promise<string> {
  if (!url.startsWith('shot:')) return url
  const query = new URL(url).searchParams
  return readData(query.get('cwd') ?? '', query.get('path') ?? '')
}
