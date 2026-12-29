// The phone's link to its Mac: a WebSocket to the relay, the handshake, then sealed calls and
// chat lines (the host side is src-tauri/src/remote/link.rs, phone.rs and calls.rs).

import { emit } from '@tauri-apps/api/event'
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks'

import { deriveKeys, ecdh, Opener, Sealer } from './crypto'
import {
  defaultStore,
  deviceName,
  fromB64,
  type Identity,
  type IdentityStore,
  toB64,
} from './pairing'

export type LinkStatus = 'connecting' | 'online' | { offline: number | null } | 'unpaired'

/** The part of a browser WebSocket the link uses. */
export interface SocketLike {
  onopen: (() => void) | null
  onmessage: ((ev: { data: unknown }) => void) | null
  onclose: ((ev: { code: number; reason: string }) => void) | null
  send(data: string): void
  close(code?: number, reason?: string): void
}

/** What `invoke` hands over for a `Channel` (Tauri's own, or any object with `onmessage`). */
export interface ChannelLike {
  id?: number | string
  onmessage: (message: string) => void
}

export interface Link {
  /** A host command; rejects with the host's error string (or `unpaired`, `connection lost`). */
  invoke<T = unknown>(cmd: string, args?: Record<string, unknown>): Promise<T>
  /** Host events past the handshake, e.g. `{event: 'host_list', list}`. Returns the unlisten. */
  listen(handler: (event: Record<string, unknown>) => void): () => void
  /**
   * A side message, not a call (`{viewing}`, `{push}`, `{vapid: true}`): sent sealed when
   * online, dropped otherwise (the caller says it again once online). The VAPID key comes
   * back to `listen` as `{event: 'vapid', key}`.
   */
  tell(message: Record<string, unknown>): void
  status(): LinkStatus
  /**
   * The page came back, or the network did: dials now instead of waiting out the backoff, and
   * replaces a line that has been quiet (a phone asleep loses its socket without a word).
   */
  wake(): void
  close(): void
}

export interface ConnectOptions {
  store?: IdentityStore
  socket?: (url: string) => SocketLike
  /** The name the Mac lists this phone under; from the user agent by default. */
  name?: string
  backoff?: { first: number; max: number }
  /**
   * How long the Mac may say nothing, in ms: `dead` for a line on screen, `stale` when the page
   * comes back. It sends its list every two seconds, so a quiet line is a lost one.
   */
  silence?: { dead: number; stale: number }
  /**
   * Re-open the chat streams after a reconnect (true by default). The phone shell turns it off
   * and opens its chats again itself, on a fresh transcript, so the host's replay is not
   * added to what it already shows.
   */
  reopen?: boolean
}

/** Asked again on the next line when this one drops: asking twice changes nothing. */
const READS = new Set([
  'catalog',
  'chat_history',
  'claude_models',
  'git_branches',
  'host_status',
  'pr_view',
  'pr_view_url',
  'project_candidates',
  'report_get',
  'report_list',
  'shown_image',
])

const enc = new TextEncoder()
const dec = new TextDecoder()
const P256 = { name: 'ECDH', namedCurve: 'P-256' } as const

/**
 * Pictures asked for at once: a chat may name dozens, the Mac refuses a phone's 33rd call, and
 * what the user does must not wait behind them.
 */
const PICTURES = 4

/** The relay takes frames up to 1 MiB; a sealed message this long (UTF-8), in base64, fits. */
const MAX_PLAIN = 700_000
const PART = 512 * 1024

/** The hello says so (`z`): the Mac then compresses what is worth it. */
const canUnzip = typeof DecompressionStream !== 'undefined'
/** The first byte of a compressed message; JSON never starts with it. */
const GZIP = 0x1f

async function unzip(bytes: Uint8Array): Promise<Uint8Array> {
  const plain = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Uint8Array(await new Response(plain).arrayBuffer())
}

/** Where to cut `text` to keep at most `max` code units, never inside a surrogate pair. */
const cut = (text: string, max: number) => {
  const at = Math.min(max, text.length)
  const code = text.charCodeAt(at - 1)
  return at < text.length && code >= 0xd800 && code <= 0xdbff ? at - 1 : at
}

/**
 * A call's sealed plaintexts: the call itself, or, past what one relay frame carries, its JSON
 * in parts, `{id, part}`… then `{id, parts: n}` (the host joins the parts and parses them as
 * the call), the same rule as the host's long answers.
 */
export function callFrames(call: { id: number; cmd: string; args: unknown }): string[] {
  const whole = JSON.stringify(call)
  if (enc.encode(whole).length <= MAX_PLAIN) return [whole]
  const out: string[] = []
  let rest = whole
  while (rest.length > 0) {
    // Escaping and UTF-8 can make a piece several times longer: smaller until it fits.
    let max = PART
    let text: string
    let at: number
    for (;;) {
      at = cut(rest, max)
      text = JSON.stringify({ id: call.id, part: rest.slice(0, at) })
      if (enc.encode(text).length <= MAX_PLAIN || max <= 1024) break
      max = Math.floor(max / 2)
    }
    out.push(text)
    rest = rest.slice(at)
  }
  out.push(JSON.stringify({ id: call.id, parts: out.length }))
  return out
}

/** `https://relay` → `wss://relay/r/<room>?role=phone` (`http` → `ws` for a local relay). */
export function relaySocketUrl(relay: string, room: string): string {
  return `${relay.replace(/\/+$/, '').replace(/^http/, 'ws')}/r/${room}?role=phone`
}

interface Pending {
  resolve: (value: unknown) => void
  reject: (reason: unknown) => void
}

interface Call extends Pending {
  cmd: string
  args: Record<string, unknown>
}

interface Session {
  ws: SocketLike
  eph: CryptoKeyPair | null
  sealer: Sealer | null
  opener: Opener | null
  ready: boolean
  gone: boolean
  /** When it last said anything (its dial, at first). */
  heard: number
  /** Frames in, strictly one at a time: `Opener.open` is never called concurrently. */
  inbox: Promise<void>
  /** Frames out, in counter order. */
  outbox: Promise<void>
}

const isChannel = (v: unknown): v is ChannelLike =>
  typeof v === 'object' && v !== null && typeof (v as ChannelLike).onmessage === 'function'

const isExit = (line: string) => {
  try {
    return (JSON.parse(line) as { type?: unknown }).type === 'logit_exit'
  } catch {
    return false
  }
}

export function connect(
  identity: Identity,
  onStatus: (s: LinkStatus) => void,
  opts: ConnectOptions = {}
): Link {
  const store = opts.store ?? defaultStore()
  const name = opts.name ?? deviceName(typeof navigator === 'undefined' ? '' : navigator.userAgent)
  const first = opts.backoff?.first ?? 1000
  const max = opts.backoff?.max ?? 15_000
  const socket = opts.socket ?? ((url: string) => new WebSocket(url) as unknown as SocketLike)
  const reopen = opts.reopen ?? true
  const silence = opts.silence ?? { dead: 12_000, stale: 5000 }
  const url = relaySocketUrl(identity.relay, identity.room)
  const room = enc.encode(identity.room)

  let me = identity
  let status: LinkStatus = 'connecting'
  let session: Session | null = null
  let closed = false
  let timer: ReturnType<typeof setTimeout> | null = null
  let delay = first
  let nextId = 1
  let nextChan = 1
  /** Sent, awaiting their answer on this session (with long answers' parts). */
  const pending = new Map<number, Call & { parts: string[] }>()
  /** Not sent yet: they go once the link is online. */
  const queue: Call[] = []
  const chans = new Map<string, ChannelLike>()
  const chanParts = new Map<string, string[]>()
  /** Chat streams to re-open after a reconnect: channel id → chat id. */
  const live = new Map<string, string>()
  const listeners = new Set<(event: Record<string, unknown>) => void>()

  let pictures = 0
  const picturesWaiting: (() => void)[] = []
  /** Its turn to fetch a picture; what it gives back lets the next one go. */
  const pictureTurn = async () => {
    if (pictures >= PICTURES) await new Promise<void>((resolve) => picturesWaiting.push(resolve))
    else pictures += 1
    return () => {
      const next = picturesWaiting.shift()
      if (next) next()
      else pictures -= 1
    }
  }

  const set = (s: LinkStatus) => {
    status = s
    onStatus(s)
  }

  const failAll = (reason: string, also: Iterable<Pending>) => {
    for (const p of [...pending.values(), ...also]) p.reject(reason)
    pending.clear()
  }

  /** The line dropped: reads wait for the next one, actions say they were cut. */
  const cutOff = (reason: string) => {
    const calls = [...pending.values()]
    pending.clear()
    for (const { args, cmd, reject, resolve } of calls) {
      if (READS.has(cmd)) queue.push({ args, cmd, reject, resolve })
      else reject(reason)
    }
  }

  const sendSealed = (s: Session, msg: object) => sendText(s, JSON.stringify(msg))

  const sendText = (s: Session, text: string) => {
    const sealer = s.sealer
    if (!sealer) return
    s.outbox = s.outbox
      .then(async () => {
        const frame = await sealer.seal(enc.encode(text))
        // Keys from a handshake since replaced are no use to the host.
        if (s.gone || s.sealer !== sealer) return
        s.ws.send(JSON.stringify({ d: toB64(frame) }))
      })
      .catch(() => {})
  }

  const send = (s: Session, call: Call) => {
    const id = nextId++
    pending.set(id, { ...call, parts: [] })
    // Queued together on the outbox: a long call's parts are never split by another frame.
    for (const text of callFrames({ args: call.args, cmd: call.cmd, id })) sendText(s, text)
  }

  const hello = async (s: Session) => {
    s.sealer = null
    s.opener = null
    s.ready = false
    s.eph = await crypto.subtle.generateKey(P256, false, ['deriveBits'])
    const eph = new Uint8Array(await crypto.subtle.exportKey('raw', s.eph.publicKey))
    const own = { eph: toB64(eph), phone: toB64(me.publicRaw) }
    const msg = { hello: canUnzip ? { ...own, z: 1 } : own }
    if (!s.gone) s.ws.send(JSON.stringify({ d: toB64(enc.encode(JSON.stringify(msg))) }))
  }

  const ready = (s: Session) => {
    s.ready = true
    delay = first
    set('online')
    if (!reopen) live.clear()
    for (const [chan, chat] of live) {
      const reopen: Call = {
        args: { id: chat, onLine: chan, start: null },
        cmd: 'chat_open',
        reject: () => live.delete(chan),
        resolve: () => {},
      }
      send(s, reopen)
    }
    for (const call of queue.splice(0)) send(s, call)
  }

  const unpaired = async (s: Session) => {
    closed = true
    clearInterval(watch)
    s.gone = true
    await store.clear()
    failAll('unpaired', queue.splice(0))
    set('unpaired')
    s.ws.close(1000)
  }

  const sealed = async (s: Session, v: Record<string, unknown>) => {
    if (typeof v.id === 'number') {
      const p = pending.get(v.id)
      if (!p) return
      if (typeof v.part === 'string') {
        p.parts.push(v.part)
        return
      }
      pending.delete(v.id)
      if ('parts' in v) p.resolve(JSON.parse(p.parts.join('')))
      else if ('ok' in v) p.resolve(v.ok)
      else p.reject(typeof v.err === 'string' ? v.err : 'error')
      return
    }
    if (typeof v.chan === 'string') {
      const parts = chanParts.get(v.chan) ?? []
      if (typeof v.part === 'string') {
        chanParts.set(v.chan, [...parts, v.part])
        return
      }
      if (typeof v.line !== 'string') return
      chanParts.delete(v.chan)
      const line = parts.join('') + v.line
      if (isExit(line)) live.delete(v.chan)
      chans.get(v.chan)?.onmessage(line)
      return
    }
    if (typeof v.paired === 'object' && v.paired !== null) {
      const { token: _spent, ...rest } = me
      me = { ...rest, paired: true }
      await store.save(me)
      if (!s.ready) ready(s)
      return
    }
    if (v.event === 'unpaired') return unpaired(s)
    if (typeof v.vapid === 'string') for (const l of listeners) l({ event: 'vapid', key: v.vapid })
    if (typeof v.event === 'string') for (const l of listeners) l(v)
  }

  const frame = async (s: Session, data: string) => {
    if (s.gone) return
    const msg = JSON.parse(data) as { t?: unknown; since?: unknown; d?: unknown }
    if (msg.t === 'host_offline') {
      s.ready = false
      s.sealer = null
      s.opener = null
      cutOff('The Mac is offline')
      set({ offline: typeof msg.since === 'number' ? msg.since : null })
      return
    }
    if (msg.t === 'host_online') {
      // A new line from the Mac (it redialled, maybe replacing a stale one): nothing more
      // comes for what was asked of the old one, and its chat streams are gone.
      s.ready = false
      s.sealer = null
      s.opener = null
      cutOff('Mac reconnected')
      chanParts.clear()
      if (status !== 'connecting') set('connecting')
      return hello(s)
    }
    if (typeof msg.d !== 'string') return
    const bytes = fromB64(msg.d)
    if (!s.opener) {
      // The host's hello, in clear; a wrong host can derive nothing the phone opens.
      if (!s.eph) return
      const v = JSON.parse(dec.decode(bytes)) as { hello?: { eph?: unknown } }
      if (typeof v.hello?.eph !== 'string') throw new Error('bad hello')
      const keys = await deriveKeys(
        room,
        await ecdh(s.eph.privateKey, me.hostKey),
        await ecdh(me.keys.privateKey, me.hostKey),
        await ecdh(s.eph.privateKey, fromB64(v.hello.eph))
      )
      s.sealer = new Sealer(keys.toHost)
      s.opener = new Opener(keys.toPhone)
      if (me.paired) ready(s)
      else sendSealed(s, { pair: { name, token: me.token ?? '' } })
      return
    }
    const opened = await s.opener.open(bytes)
    const plain = opened[0] === GZIP ? await unzip(opened) : opened
    const v = JSON.parse(dec.decode(plain)) as unknown
    if (typeof v === 'object' && v !== null) await sealed(s, v as Record<string, unknown>)
  }

  /** Leaves a line that no longer answers: its socket's own close may take minutes. */
  const drop = (s: Session) => {
    s.ws.close(1000)
    ended(s)
  }

  // While the Mac is away its silence is normal; asleep, the page's timers sleep too (`wake`).
  const watch = setInterval(() => {
    const s = session
    if (s === null || (typeof status === 'object' && !s.ready)) return
    if (Date.now() - s.heard > silence.dead) drop(s)
  }, silence.dead / 4)

  const ended = (s: Session) => {
    s.gone = true
    if (session !== s) return
    session = null
    if (closed) failAll('closed', [])
    else cutOff('connection lost')
    chanParts.clear()
    if (closed) return
    if (status === 'online') set('connecting')
    timer = setTimeout(dial, delay)
    delay = Math.min(delay * 2, max)
  }

  function dial() {
    timer = null
    if (closed) return
    const ws = socket(url)
    const s: Session = {
      eph: null,
      gone: false,
      heard: Date.now(),
      inbox: Promise.resolve(),
      opener: null,
      outbox: Promise.resolve(),
      ready: false,
      sealer: null,
      ws,
    }
    session = s
    // Anything that goes wrong in a frame ends this connection; the backoff dials again.
    const step = (fn: () => Promise<void> | void) => {
      s.inbox = s.inbox.then(fn).catch(() => {
        if (s.gone) return
        s.gone = true
        ws.close(1000)
      })
    }
    ws.onopen = () => step(async () => hello(s))
    ws.onmessage = (ev) => {
      s.heard = Date.now()
      step(async () => frame(s, String(ev.data)))
    }
    ws.onclose = () => {
      s.inbox = s.inbox.then(() => ended(s))
    }
  }

  set('connecting')
  dial()

  const ask = async (cmd: string, wire: Record<string, unknown>) =>
    new Promise<unknown>((resolve, reject) => {
      const call: Call = { args: wire, cmd, reject, resolve }
      if (closed) reject('closed')
      else if (session?.ready === true) send(session, call)
      else queue.push(call)
    })

  return {
    close() {
      closed = true
      clearInterval(watch)
      if (timer !== null) clearTimeout(timer)
      timer = null
      failAll('closed', queue.splice(0))
      const s = session
      if (s) {
        s.gone = true
        s.ws.close(1000)
      }
    },
    async invoke<T = unknown>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
      // Rejected with a string, as Tauri's own `invoke` rejects.
      if (closed) return Promise.reject(status === 'unpaired' ? 'unpaired' : 'closed')
      const wire: Record<string, unknown> = {}
      for (const [key, value] of Object.entries(args)) {
        if (!isChannel(value)) {
          wire[key] = value
          continue
        }
        const chan = String(value.id ?? `c${nextChan++}`)
        chans.set(chan, value)
        wire[key] = chan
      }
      if (cmd === 'shown_image') {
        const done = await pictureTurn()
        return ask(cmd, wire).finally(done) as Promise<T>
      }
      const answer = await ask(cmd, wire)
      if (cmd === 'chat_open' && typeof wire.onLine === 'string' && typeof wire.id === 'string') {
        for (const [chan, chat] of live) if (chat === wire.id) live.delete(chan)
        live.set(wire.onLine, wire.id)
      }
      return answer as T
    },
    listen(handler) {
      listeners.add(handler)
      return () => listeners.delete(handler)
    },
    status: () => status,
    tell(message) {
      if (session?.ready === true) sendSealed(session, message)
    },
    wake() {
      if (closed) return
      delay = first
      if (session !== null) {
        if (Date.now() - session.heard < silence.stale) return
        drop(session)
      }
      if (timer !== null) clearTimeout(timer)
      dial()
    },
  }
}

const VERSION = (import.meta.env.VITE_LOGIT_VERSION as string | undefined) ?? 'mobile'

/** What the phone shell answers itself: these never reach the host. */
function local(cmd: string, args: Record<string, unknown>): { value: unknown } | null {
  switch (cmd) {
    case 'plugin:opener|open_url':
      // A link in a chat or a page opens in the phone's browser.
      if (typeof args.url === 'string' && typeof window !== 'undefined')
        window.open(args.url, '_blank', 'noopener')
      return { value: null }
    case 'plugin:app|version':
      return { value: VERSION }
    case 'plugin:window|is_focused':
      return { value: typeof document !== 'undefined' && document.hasFocus() }
    case 'read_settings':
      return { value: { settings: {} } }
    default:
      return null
  }
}

/**
 * Makes `invoke` and `Channel` from `@tauri-apps/api/core` go over the link, so the desktop's
 * hooks run unchanged on the phone. Events (`listen`, `emit`) stay on the page.
 */
export function installIpc(link: Link): void {
  mockWindows('main')
  mockIPC(
    async (cmd, args) => {
      const given = (args ?? {}) as Record<string, unknown>
      const answer = local(cmd, given)
      if (answer) return answer.value
      return link.invoke(cmd, given)
    },
    { shouldMockEvents: true }
  )
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('focus', () => void emit('tauri://focus', true))
    window.addEventListener('blur', () => void emit('tauri://blur', false))
  }
}
