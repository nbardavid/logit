// A page of this Mac, run by the installed Chrome (src-tauri/src/chrome.rs): its picture comes
// frame by frame, the pointer and the keys go back, in order.
import { Channel, invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { useEffect, useRef, useState } from 'react'

import { browserId } from './browser-tabs'

let asked: Promise<boolean> | undefined

/** Whether this Mac's pages open in Chrome; null until known. */
export function useChromeReady(): boolean | null {
  const [ready, setReady] = useState<boolean | null>(null)
  useEffect(() => {
    let on = true
    asked ??= invoke<boolean>('page_ready').then(
      (r) => r,
      () => false
    )
    void asked.then((r) => on && setReady(r))
    return () => void (on = false)
  }, [])
  return ready
}

/** Where the page is drawn in its place, and how much it is scaled. */
export interface Laid {
  x: number
  y: number
  width: number
  height: number
  zoom: number
}

/** A native list the page opened: Chrome has no window to draw its menu in. */
export interface PageList {
  x: number
  y: number
  width: number
  height: number
  picked: number
  options: { label: string; disabled: boolean }[]
}

export type PageInput =
  | {
      kind: 'mouse'
      event: 'mousePressed' | 'mouseReleased' | 'mouseMoved' | 'mouseWheel'
      x: number
      y: number
      button: string
      buttons: number
      clicks: number
      modifiers: number
      dx?: number
      dy?: number
    }
  | {
      kind: 'key'
      down: boolean
      key: string
      code: string
      keyCode: number
      text: string
      modifiers: number
      repeat: boolean
      command: string
    }
  | { kind: 'text'; text: string }
  | { kind: 'copy'; cut: boolean }
  | { kind: 'pick'; index: number }
  /** The user points at an element for the agent (use-grab.ts): the page is told nothing. */
  | { kind: 'grab'; event: 'over' | 'take' | 'off'; x: number; y: number }

/** Adds `next`, a move or a scroll joining the same one just before it. */
export function joined(waiting: PageInput[], next: PageInput): PageInput[] {
  const last = waiting.at(-1)
  if (last?.kind === 'grab' && next.kind === 'grab' && last.event === 'over')
    if (next.event === 'over') return [...waiting.slice(0, -1), next]
  if (last?.kind === 'mouse' && next.kind === 'mouse' && last.event === next.event) {
    const rest = waiting.slice(0, -1)
    if (next.event === 'mouseMoved') return [...rest, next]
    if (next.event === 'mouseWheel') {
      const by = { dx: (last.dx ?? 0) + (next.dx ?? 0), dy: (last.dy ?? 0) + (next.dy ?? 0) }
      return [...rest, { ...next, ...by }]
    }
  }
  return [...waiting, next]
}

/** Sends inputs one batch at a time: a key never overtakes the one before. */
export function sender(send: (inputs: PageInput[]) => Promise<unknown>) {
  let waiting: PageInput[] = []
  let busy = false
  const flush = async () => {
    busy = true
    while (waiting.length > 0) {
      const inputs = waiting
      waiting = []
      await send(inputs).catch(() => {})
    }
    busy = false
  }
  return (input: PageInput) => {
    waiting = joined(waiting, input)
    if (!busy) void flush()
  }
}

/** Draws `url`'s page in `canvas`, inside `place`, while `shown`. */
export function useChromePage(
  url: string,
  place: HTMLElement | null,
  canvas: HTMLCanvasElement | null,
  shown: boolean
) {
  const id = browserId(url)
  const [laid, setLaid] = useState<Laid | null>(null)
  const [cursor, setCursor] = useState('default')
  const [list, setList] = useState<PageList | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** Goes up to ask for the page again: Chrome left, or the user retries. */
  const [turn, setTurn] = useState(0)
  /** Told by Chrome, applied with the first picture of that shape: nothing stretches. */
  const wanted = useRef<Laid | null>(null)

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const heard = [
      listen<Laid & { id: string }>('browser-laid', ({ payload }) => {
        if (payload.id === id) wanted.current = payload
      }),
      listen<{ id: string; hint: { cursor?: string; list?: PageList } }>(
        'browser-hint',
        ({ payload }) => {
          if (payload.id !== id) return
          if (payload.hint.cursor !== undefined) setCursor(payload.hint.cursor)
          if (payload.hint.list) setList(payload.hint.list)
        }
      ),
      listen('browser-gone', () => {
        clearTimeout(timer)
        timer = setTimeout(() => setTurn((t) => t + 1), 600)
      }),
    ]
    return () => {
      clearTimeout(timer)
      for (const l of heard) void l.then((f) => f())
    }
  }, [id])

  useEffect(() => {
    if (!shown || place === null || canvas === null) return
    let on = true
    let next: ArrayBuffer | null = null
    let drawing = false
    // Only the newest picture is drawn: those that come while one is decoded are skipped.
    const draw = async () => {
      drawing = true
      while (on && next !== null) {
        const blob = new Blob([next], { type: 'image/jpeg' })
        next = null
        const picture = await createImageBitmap(blob).catch(() => null)
        if (picture === null) continue
        const at = wanted.current
        const shape = picture.width / picture.height
        if (at !== null && Math.abs(shape / (at.width / at.height) - 1) < 0.03) {
          canvas.width = picture.width
          canvas.height = picture.height
          canvas.getContext('2d')?.drawImage(picture, 0, 0)
          setLaid(at)
        }
        picture.close()
      }
      drawing = false
    }
    const frames = new Channel<ArrayBuffer>()
    frames.onmessage = (picture) => {
      next = picture
      if (on && !drawing) void draw()
    }
    const space = () => ({
      height: place.clientHeight,
      scale: window.devicePixelRatio,
      width: place.clientWidth,
    })
    setError(null)
    invoke('page_show', { frames, id, space: space(), url }).catch(
      (error_) => on && setError(String(error_))
    )
    let frame = 0
    const resize = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        void invoke('page_space', { id, space: space() }).catch(() => {})
      })
    })
    resize.observe(place)
    return () => {
      on = false
      cancelAnimationFrame(frame)
      resize.disconnect()
      setList(null)
      void invoke('page_hide').catch(() => {})
    }
  }, [shown, url, id, place, canvas, turn])

  const [send] = useState(() => sender(async (inputs) => invoke('page_input', { id, inputs })))
  return {
    closeList: () => setList(null),
    cursor,
    error,
    laid,
    list,
    reload: () => void invoke('browser_reload', { id }).catch(() => {}),
    retry: () => setTurn((t) => t + 1),
    send,
  }
}
