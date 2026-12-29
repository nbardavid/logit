import { expect, test } from 'bun:test'
import { gzipSync } from 'node:zlib'

import { deriveKeys, ecdh, Opener, Sealer } from './crypto'
import { fromB64, type Identity, memoryStore, newIdentity, toB64, toB64Url } from './pairing'
import { callFrames, connect, installIpc, type LinkStatus, type SocketLike } from './transport'

// A test double of the host's link (src-tauri/src/remote/link.rs, phone.rs, calls.rs), faithful
// to task-4-report's wire: clear hellos, then sealed JSON, parts past a size, `unpaired` then close.

const enc = new TextEncoder()
const dec = new TextDecoder()
const ROOM = 'room-1'
const CATALOG = { chats: [], projects: [{ id: 'p1' }], workspaces: [] }
const P256 = { name: 'ECDH', namedCurve: 'P-256' } as const

const gen = async () => crypto.subtle.generateKey(P256, false, ['deriveBits'])
const raw = async (k: CryptoKey) => new Uint8Array(await crypto.subtle.exportKey('raw', k))

interface Call {
  id: number
  cmd: string
  args: Record<string, unknown>
}

class FakeSocket implements SocketLike {
  onopen: (() => void) | null = null
  onmessage: ((ev: { data: unknown }) => void) | null = null
  onclose: ((ev: { code: number; reason: string }) => void) | null = null
  open = true
  /** Dead without a word, as a page's socket after the phone slept. */
  frozen = false
  constructor(
    private relay: FakeRelay,
    readonly conn: number
  ) {}
  send(data: string) {
    if (this.open && !this.frozen) this.relay.fromPhone(this, data)
  }
  close(code = 1000) {
    this.relay.closed(this, code)
  }
  /** The relay's frame to the phone, after the current task, as a socket would. */
  deliver(msg: object) {
    const data = JSON.stringify(msg)
    setTimeout(() => this.open && !this.frozen && this.onmessage?.({ data }), 0)
  }
}

/** The relay (relay/server.ts) for one room, in memory: one host and its phones. */
class FakeRelay {
  phones: FakeSocket[] = []
  dials = 0
  host: FakeHost | null
  since: number | null = null
  constructor(host: FakeHost) {
    this.host = host
  }
  socket = (url: string): SocketLike => {
    expect(url).toBe(`wss://relay.example.com/r/${ROOM}?role=phone`)
    this.dials++
    const ws = new FakeSocket(this, this.dials)
    this.phones.push(ws)
    setTimeout(() => {
      ws.onopen?.()
      if (this.host) this.host.opened(ws)
      else ws.deliver({ since: this.since, t: 'host_offline' })
    }, 0)
    return ws
  }
  fromPhone(ws: FakeSocket, data: string) {
    const msg = JSON.parse(data) as { d?: string }
    if (this.host && typeof msg.d === 'string') void this.host.frame(ws, msg.d)
  }
  closed(ws: FakeSocket, code: number) {
    if (!ws.open) return
    ws.open = false
    this.phones = this.phones.filter((p) => p !== ws)
    this.host?.gone(ws)
    setTimeout(() => ws.onclose?.({ code, reason: '' }), 0)
  }
  hostOffline(since: number) {
    this.since = since
    this.host = null
    for (const p of this.phones) p.deliver({ since, t: 'host_offline' })
  }
  hostOnline(host: FakeHost) {
    this.host = host
    for (const p of this.phones) {
      host.opened(p)
      p.deliver({ t: 'host_online' })
    }
  }
  /**
   * The Mac's line is replaced by a new one (it redialled before the relay saw the old one
   * die), as the relay did before it said `host_offline` first: only `host_online`.
   */
  hostReplaced(host: FakeHost) {
    this.host = host
    for (const p of this.phones) {
      host.opened(p)
      p.deliver({ t: 'host_online' })
    }
  }
  /** Every phone socket goes dead, with no close. */
  freeze() {
    for (const p of this.phones) p.frozen = true
  }
  /** The network drops: every phone socket ends abnormally. */
  drop() {
    for (const p of this.phones) this.closed(p, 1006)
  }
}

interface HostConn {
  sealer: Sealer | null
  opener: Opener | null
  phone: string | null
  known: boolean
  chain: Promise<void>
  /** A long call's parts so far. */
  parts: string[]
}

class FakeHost {
  devices = new Map<string, { id: string; name: string }>()
  tokens = new Set(['TOKEN'])
  calls: Call[] = []
  /** Side messages (no id): `viewing`, `push`, `vapid`. */
  side: Record<string, unknown>[] = []
  conns = new Map<FakeSocket, HostConn>()
  /** Pictures asked for and not answered yet, and the most there were at once. */
  drawing = 0
  mostDrawn = 0
  /** A Mac that compresses, for a phone whose hello says it reads that. */
  offersZip = false
  zipped = 0
  private zips = false
  private constructor(readonly keys: CryptoKeyPair) {}
  static async make() {
    return new FakeHost(await gen())
  }
  /** The same Mac's host after a restart: same key and phones, no connections. */
  again() {
    const next = new FakeHost(this.keys)
    next.devices = this.devices
    return next
  }
  async pub() {
    return raw(this.keys.publicKey)
  }
  opened(ws: FakeSocket) {
    this.conns.set(ws, {
      chain: Promise.resolve(),
      known: false,
      opener: null,
      parts: [],
      phone: null,
      sealer: null,
    })
  }
  gone(ws: FakeSocket) {
    this.conns.delete(ws)
  }
  async frame(ws: FakeSocket, d: string) {
    const c = this.conns.get(ws)
    if (!c) return
    c.chain = c.chain.then(async () => this.handle(ws, c, fromB64(d)))
    await c.chain
  }
  async send(ws: FakeSocket, msg: object) {
    const c = this.conns.get(ws)
    if (!c?.sealer) return
    const plain = enc.encode(JSON.stringify(msg))
    if (this.zips) this.zipped++
    const sent = this.zips ? new Uint8Array(gzipSync(plain)) : plain
    ws.deliver({ d: toB64(await c.sealer.seal(sent)) })
  }
  /** Ends a connection as `refuse` does: told why, then closed by the relay. */
  async refuse(ws: FakeSocket) {
    await this.send(ws, { event: 'unpaired' })
    setTimeout(() => ws.close(1000), 0)
  }
  private async handle(ws: FakeSocket, c: HostConn, bytes: Uint8Array) {
    if (!c.opener) {
      const v = JSON.parse(dec.decode(bytes)) as { hello: { phone: string; eph: string } }
      if (this.offersZip) this.zips = (v.hello as { z?: number }).z === 1
      const phone = fromB64(v.hello.phone)
      const phoneEph = fromB64(v.hello.eph)
      const eph = await gen()
      const keys = await deriveKeys(
        enc.encode(ROOM),
        await ecdh(this.keys.privateKey, phoneEph),
        await ecdh(this.keys.privateKey, phone),
        await ecdh(eph.privateKey, phoneEph)
      )
      c.phone = toB64(phone)
      c.known = this.devices.has(c.phone)
      c.sealer = new Sealer(keys.toPhone)
      c.opener = new Opener(keys.toHost)
      const hello = { hello: { eph: toB64(await raw(eph.publicKey)) } }
      ws.deliver({ d: toB64(enc.encode(JSON.stringify(hello))) })
      return
    }
    let v = JSON.parse(dec.decode(await c.opener.open(bytes))) as Record<string, unknown>
    const phone = c.phone ?? ''
    // A long call in parts, joined as link.rs does.
    if (typeof v.part === 'string') {
      c.parts.push(v.part)
      return
    }
    if (typeof v.parts === 'number') {
      v = JSON.parse(c.parts.splice(0).join('')) as Record<string, unknown>
    }
    if ('pair' in v) {
      const { name, token } = v.pair as { token: string; name: string }
      if (!this.devices.has(phone)) {
        if (!this.tokens.delete(token)) return this.refuse(ws)
        this.devices.set(phone, { id: `dev${this.devices.size + 1}`, name })
      }
      c.known = true
      return this.send(ws, { paired: { id: this.devices.get(phone)?.id } })
    }
    if (!c.known || !this.devices.has(phone)) return this.refuse(ws)
    if (!('id' in v)) {
      this.side.push(v)
      if (v.vapid === true) return this.send(ws, { vapid: 'VAPID-KEY' })
      return
    }
    if (typeof v.id !== 'number' || typeof v.cmd !== 'string') return
    const call = v as unknown as Call
    this.calls.push(call)
    switch (call.cmd) {
      case 'catalog':
        return this.send(ws, { id: call.id, ok: CATALOG })
      case 'report_list': {
        // A long answer, in parts.
        const text = JSON.stringify(['a'.repeat(30), 'b'.repeat(30)])
        await this.send(ws, { id: call.id, part: text.slice(0, 20) })
        await this.send(ws, { id: call.id, part: text.slice(20) })
        return this.send(ws, { id: call.id, parts: 2 })
      }
      case 'chat_open': {
        const chan = call.args.onLine as string
        await this.send(ws, { id: call.id, ok: null })
        await this.send(ws, { chan, line: '{"type":"system"}' })
        // A long line, in parts.
        await this.send(ws, { chan, part: '{"type":"assistant",' })
        await this.send(ws, { chan, line: '"n":1}' })
        return this.send(ws, { chan, line: '{"type":"logit_live"}' })
      }
      case 'chat_send':
        return this.send(ws, { id: call.id, ok: (call.args.line as string).length })
      case 'shown_image':
        this.drawing += 1
        this.mostDrawn = Math.max(this.mostDrawn, this.drawing)
        // On a thread of its own, as the host answers.
        setTimeout(() => {
          this.drawing -= 1
          void this.send(ws, { id: call.id, ok: call.args.path })
        }, 10)
        return
      case 'hang':
        // Never answered: what a dead line leaves pending.
        return
      default:
        return this.send(ws, { err: 'not available on the phone', id: call.id })
    }
  }
}

const tick = async (ms = 5) => new Promise((r) => setTimeout(r, ms))

async function until(what: () => boolean, ms = 2000) {
  const end = Date.now() + ms
  while (!what()) {
    if (Date.now() > end) throw new Error('timed out')
    await tick()
  }
}

async function setup(
  opts: {
    paired?: boolean
    offline?: number
    reopen?: boolean
    silence?: number
    stale?: number
    zips?: boolean
  } = {}
) {
  const host = await FakeHost.make()
  host.offersZip = opts.zips === true
  const relay = new FakeRelay(host)
  if (opts.offline !== undefined) relay.hostOffline(opts.offline)
  const pairing = { hostKey: await host.pub(), room: ROOM, token: 'TOKEN' }
  let identity: Identity = await newIdentity('https://relay.example.com', pairing)
  if (opts.paired === true) {
    identity = { ...identity, paired: true, token: undefined }
    host.devices.set(toB64(identity.publicRaw), { id: 'dev0', name: 'iPhone' })
  }
  const store = memoryStore(identity)
  const statuses: LinkStatus[] = []
  const link = connect(identity, (s) => statuses.push(s), {
    backoff: { first: 10, max: 40 },
    name: 'iPhone',
    reopen: opts.reopen,
    silence: { dead: opts.silence ?? 60_000, stale: opts.stale ?? 60_000 },
    socket: relay.socket,
    store,
  })
  return { host, identity, link, relay, statuses, store }
}

test('pairs then calls catalog', async () => {
  const { host, identity, link, statuses, store } = await setup()
  expect(await link.invoke('catalog')).toEqual(CATALOG)
  expect(statuses).toEqual(['connecting', 'online'])
  expect(host.devices.get(toB64(identity.publicRaw))?.name).toBe('iPhone')
  expect(host.tokens.size).toBe(0)
  const saved = await store.load()
  expect(saved?.paired).toBe(true)
  expect(saved?.token).toBeUndefined()
  // A long answer comes in parts; a refused call rejects with the host's words.
  expect(await link.invoke('report_list')).toEqual(['a'.repeat(30), 'b'.repeat(30)])
  expect(await link.invoke('term_open', { id: 't' }).catch((error: unknown) => error)).toBe(
    'not available on the phone'
  )
  link.close()
})

test('reads what the Mac compressed', async () => {
  const { host, link } = await setup({ paired: true, zips: true })
  expect(await link.invoke('catalog')).toEqual(CATALOG)
  expect(host.zipped).toBeGreaterThan(0)
  link.close()
})

test('streams chat lines to a Channel', async () => {
  const { host, link } = await setup({ paired: true })
  const g = globalThis as unknown as { window?: unknown }
  g.window ??= globalThis
  installIpc(link)
  // What `invoke` and `new Channel()` from `@tauri-apps/api/core` do with the internals
  // (imported directly, that module may be mocked by another test file in the same run).
  const internals = (
    globalThis as unknown as {
      __TAURI_INTERNALS__: {
        invoke: (cmd: string, args?: object) => Promise<unknown>
        transformCallback: (cb: (m: unknown) => void) => number
      }
    }
  ).__TAURI_INTERNALS__
  const invoke = async (cmd: string, args?: object) => internals.invoke(cmd, args)
  const lines: string[] = []
  const channel = {
    id: internals.transformCallback(() => {}),
    onmessage: (line: string) => lines.push(line),
  }
  expect(await invoke('chat_open', { id: 'chat1', onLine: channel, start: null })).toBeNull()
  await until(() => lines.length === 3)
  expect(lines).toEqual([
    '{"type":"system"}',
    '{"type":"assistant","n":1}',
    '{"type":"logit_live"}',
  ])
  const open = host.calls.find((c) => c.cmd === 'chat_open')
  expect(open?.args).toEqual({ id: 'chat1', onLine: String(channel.id), start: null })
  // Answered on the phone, never sent.
  expect(await invoke('read_settings')).toEqual({ settings: {} })
  expect(typeof (await invoke('plugin:app|version'))).toBe('string')
  expect(await invoke('plugin:window|is_focused')).toBe(false)
  expect(host.calls.map((c) => c.cmd)).toEqual(['chat_open'])
  expect(await invoke('term_open').catch((error: unknown) => error)).toBe(
    'not available on the phone'
  )
  link.close()
})

test('reports offline then online', async () => {
  const { host, link, relay, statuses } = await setup({ offline: 1234, paired: true })
  const answer = link.invoke('catalog')
  await until(() => statuses.length === 2)
  expect(statuses).toEqual(['connecting', { offline: 1234 }])
  relay.hostOnline(host)
  expect(await answer).toEqual(CATALOG)
  expect(statuses.at(-1)).toBe('online')
  relay.hostOffline(5678)
  await until(() => typeof statuses.at(-1) === 'object')
  expect(statuses).toEqual([
    'connecting',
    { offline: 1234 },
    'connecting',
    'online',
    { offline: 5678 },
  ])
  link.close()
})

test('unpaired goes to scan', async () => {
  const { link, relay, statuses, store } = await setup({ paired: true })
  await until(() => statuses.at(-1) === 'online')
  // The Mac removes the phone: its next frame is refused.
  const host = relay.host
  host?.devices.clear()
  expect(await link.invoke('catalog').catch((error: unknown) => error)).toBe('unpaired')
  await until(() => statuses.at(-1) === 'unpaired')
  expect(await store.load()).toBeNull()
  await tick(60)
  expect(relay.dials).toBe(1)
})

test('a spent token goes to scan', async () => {
  const { host, link, statuses, store } = await setup()
  host.tokens.clear()
  await until(() => statuses.at(-1) === 'unpaired')
  expect(await store.load()).toBeNull()
  expect(await link.invoke('catalog').catch((error: unknown) => error)).toBe('unpaired')
})

test('reopens channels after a reconnect', async () => {
  const { host, link, relay, statuses } = await setup({ paired: true })
  const lines: string[] = []
  const channel = { id: 42, onmessage: (line: string) => lines.push(line) }
  await link.invoke('chat_open', { id: 'chat1', onLine: channel, start: { cwd: '/w' } })
  await until(() => lines.length === 3)
  relay.drop()
  await until(() => relay.dials === 2 && statuses.at(-1) === 'online')
  await until(() => lines.length === 6)
  const opens = host.calls.filter((c) => c.cmd === 'chat_open')
  expect(opens.map((c) => c.args)).toEqual([
    { id: 'chat1', onLine: '42', start: { cwd: '/w' } },
    { id: 'chat1', onLine: '42', start: null },
  ])
  expect(statuses).toEqual(['connecting', 'online', 'connecting', 'online'])
  // A call made while the line is down waits for it.
  relay.drop()
  await until(() => statuses.length === 5)
  const later = link.invoke('chat_send', { id: 'chat1', line: 'hi' })
  expect(await later).toBe(2)
  link.close()
})

test('a frame from a stranger ends the connection', async () => {
  const { link, relay, statuses } = await setup({ paired: true })
  await until(() => statuses.at(-1) === 'online')
  const ws = relay.phones[0]
  ws?.deliver({ d: toB64(new Uint8Array(40)) })
  await until(() => relay.dials === 2 && statuses.at(-1) === 'online')
  expect(await link.invoke('catalog')).toEqual(CATALOG)
  link.close()
})

test('the url is the relay origin over websockets', async () => {
  const { relaySocketUrl } = await import('./transport')
  expect(relaySocketUrl('https://r.example.com', 'abc')).toBe(
    'wss://r.example.com/r/abc?role=phone'
  )
  expect(relaySocketUrl('http://localhost:8787/', 'abc')).toBe(
    'ws://localhost:8787/r/abc?role=phone'
  )
  expect(toB64Url(new Uint8Array([0xff]))).toBe('_w')
})

test('side messages go sealed, the VAPID key comes back as an event', async () => {
  const { host, link, statuses } = await setup({ paired: true })
  const events: Record<string, unknown>[] = []
  link.listen((e) => events.push(e))
  await until(() => statuses.at(-1) === 'online')
  link.tell({ viewing: 'ws-amber' })
  link.tell({ vapid: true })
  await until(() => events.some((e) => e.event === 'vapid'))
  expect(host.side).toEqual([{ viewing: 'ws-amber' }, { vapid: true }])
  expect(events).toContainEqual({ event: 'vapid', key: 'VAPID-KEY' })
  link.close()
})

test('a side message while offline is dropped, not queued', async () => {
  const { host, link, relay, statuses } = await setup({ paired: true })
  await until(() => statuses.at(-1) === 'online')
  relay.drop()
  await until(() => statuses.at(-1) === 'connecting')
  link.tell({ viewing: null })
  await until(() => statuses.at(-1) === 'online')
  await tick(20)
  expect(host.side).toEqual([])
  link.close()
})

test('without reopen, a reconnect leaves the chat streams to the caller', async () => {
  const { host, link, relay, statuses } = await setup({ paired: true, reopen: false })
  const lines: string[] = []
  const channel = { id: 7, onmessage: (line: string) => lines.push(line) }
  await link.invoke('chat_open', { id: 'chat1', onLine: channel, start: null })
  await until(() => lines.length === 3)
  relay.drop()
  await until(() => statuses.filter((s) => s === 'online').length === 2)
  await tick(20)
  expect(host.calls.filter((c) => c.cmd === 'chat_open')).toHaveLength(1)
  link.close()
})

test('a replaced host line fails what was pending and opens the chats again', async () => {
  const { host, link, relay, statuses } = await setup({ paired: true })
  const lines: string[] = []
  const channel = { id: 9, onmessage: (line: string) => lines.push(line) }
  await link.invoke('chat_open', { id: 'chat1', onLine: channel, start: null })
  await until(() => lines.length === 3)
  const hung = link.invoke('hang').catch((error: unknown) => error)
  await until(() => host.calls.some((c) => c.cmd === 'hang'))
  relay.hostReplaced(host.again())
  expect(await hung).toBe('Mac reconnected')
  await until(() => statuses.at(-1) === 'online' && lines.length === 6)
  expect(statuses).toEqual(['connecting', 'online', 'connecting', 'online'])
  expect(relay.host?.calls.map((c) => c.args)).toEqual([{ id: 'chat1', onLine: '9', start: null }])
  expect(await link.invoke('catalog')).toEqual(CATALOG)
  link.close()
})

test('a call past one relay frame goes in parts the host joins', async () => {
  const line = '"\u0001é😀'.repeat(150_000)
  const frames = callFrames({ args: { id: 'chat1', line }, cmd: 'chat_send', id: 3 })
  expect(frames.length).toBeGreaterThan(2)
  for (const f of frames) expect(enc.encode(f).length).toBeLessThanOrEqual(700_000)
  expect(JSON.parse(frames.at(-1) ?? '')).toEqual({ id: 3, parts: frames.length - 1 })
  const { link } = await setup({ paired: true })
  expect(await link.invoke('chat_send', { id: 'chat1', line })).toBe(line.length)
  expect(callFrames({ args: {}, cmd: 'catalog', id: 1 })).toEqual([
    '{"args":{},"cmd":"catalog","id":1}',
  ])
  link.close()
})

test('a line gone silent is dropped and dialled again, by itself', async () => {
  const { link, relay, statuses } = await setup({ paired: true, silence: 60 })
  await until(() => statuses.at(-1) === 'online')
  // The page slept: the socket is dead, and nobody says so.
  relay.freeze()
  await until(() => relay.dials === 2 && statuses.at(-1) === 'online')
  link.close()
})

test('a line that speaks is kept', async () => {
  const { host, link, relay, statuses } = await setup({ paired: true, silence: 80 })
  await until(() => statuses.at(-1) === 'online')
  for (let i = 0; i < 12; i++) {
    const ws = relay.phones[0]
    if (ws) await host.send(ws, { event: 'host_list', list: {} })
    await tick(20)
  }
  expect(relay.dials).toBe(1)
  link.close()
})

test('back on screen, a silent line is replaced at once; a fresh one is kept', async () => {
  const { link, relay, statuses } = await setup({ paired: true, silence: 60_000, stale: 30 })
  await until(() => statuses.at(-1) === 'online')
  link.wake()
  expect(relay.dials).toBe(1)
  relay.freeze()
  await tick(50)
  link.wake()
  expect(relay.dials).toBe(2)
  await until(() => statuses.at(-1) === 'online')
  expect(await link.invoke('catalog')).toEqual(CATALOG)
  link.close()
})

test('a read under way when the line drops is asked again; an action is not', async () => {
  const { host, link, relay, statuses } = await setup({ paired: true })
  await until(() => statuses.at(-1) === 'online')
  relay.freeze()
  const read = link.invoke('catalog')
  const action = link.invoke('chat_send', { id: 'c', line: 'x' }).catch((error: unknown) => error)
  await tick(20)
  relay.drop()
  expect(await action).toBe('connection lost')
  expect(await read).toEqual(CATALOG)
  expect(host.calls.map((c) => c.cmd)).toEqual(['catalog'])
  link.close()
})

test('a chat full of pictures asks for a few at a time, and gets them all', async () => {
  const { host, link } = await setup({ paired: true })
  const paths = Array.from({ length: 40 }, (_, i) => `seen:${i}.png`)
  const got = await Promise.all(
    paths.map(async (path) => link.invoke<string>('shown_image', { cwd: '/w', path }))
  )
  expect(got).toEqual(paths)
  expect(host.mostDrawn).toBe(4)
  link.close()
})
