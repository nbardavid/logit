import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { createHash, createHmac } from 'node:crypto'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { RoomStore } from './rooms'
import { startRelay } from './server'

type Msg = Record<string, unknown>
let dir: string
let relay: ReturnType<typeof startRelay>
const socks: WebSocket[] = []

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'relay-'))
  writeFileSync(join(dir, 'index.html'), '<h1>pwa</h1>')
  relay = startRelay({ dataFile: join(dir, 'data.json'), port: 0, staticDir: dir })
})
afterEach(() => {
  for (const s of socks) s.close()
  socks.length = 0
  relay.stop()
})

// A socket with a queue of parsed messages and a close promise.
function open(path: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${relay.port}${path}`)
  socks.push(ws)
  const queue: Msg[] = []
  const waiters: ((m: Msg) => void)[] = []
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data))
    const w = waiters.shift()
    if (w) w(m)
    else queue.push(m)
  }
  const closed = new Promise<number>((res) => (ws.onclose = (e) => res(e.code)))
  const next = async (): Promise<Msg> =>
    await new Promise((res, rej) => {
      if (queue.length) return res(queue.shift() as Msg)
      waiters.push(res)
      setTimeout(() => rej(new Error('timeout')), 2000)
    })
  const opened = new Promise<void>((res) => (ws.onopen = () => res()))
  return { closed, next, opened, ws }
}

const hash = (secret: string) => createHash('sha256').update(secret).digest()
const proof = (secret: string, nonce: string) =>
  createHmac('sha256', hash(secret)).update(nonce).digest('hex')

/** A host that authenticates as link.rs does: the hash only for an unregistered room. */
async function host(room: string, secret: string) {
  const h = open(`/r/${room}?role=host`)
  const ch = await h.next()
  expect(ch.t).toBe('challenge')
  const auth: Msg = { proof: proof(secret, String(ch.nonce)), t: 'auth' }
  if (ch.registered !== true) auth.secretHash = hash(secret).toString('hex')
  h.ws.send(JSON.stringify(auth))
  return h
}

describe('relay', () => {
  test('registers a room then demands the same secret', async () => {
    const h = await host('room1', 's3cret')
    expect((await h.next()).t).toBe('ready')
    expect(JSON.parse(readFileSync(join(dir, 'data.json'), 'utf8')).room1.secretHash).toBe(
      hash('s3cret').toString('hex')
    )
    h.ws.close()
    await h.closed

    const bad = await host('room1', 'other')
    expect(await bad.closed).toBe(4401)

    const good = await host('room1', 's3cret')
    expect((await good.next()).t).toBe('ready')
  })

  test('forwards phone frames to the host and back by conn', async () => {
    const h = await host('r2', 'k')
    await h.next()
    const p = open('/r/r2?role=phone')
    await p.opened
    const opened = await h.next()
    expect(opened.t).toBe('open')
    p.ws.send(JSON.stringify({ d: 'aGk=' }))
    expect(await h.next()).toEqual({ conn: opened.conn, d: 'aGk=' })
    h.ws.send(JSON.stringify({ conn: opened.conn, d: 'eW8=' }))
    expect(await p.next()).toEqual({ d: 'eW8=' })
  })

  test('tells phones the host is offline then online', async () => {
    const p = open('/r/r3?role=phone')
    expect(await p.next()).toEqual({ since: null, t: 'host_offline' })
    const h = await host('r3', 'k')
    await h.next()
    expect((await p.next()).t).toBe('host_online')
    expect((await h.next()).t).toBe('open')
    h.ws.close()
    const off = await p.next()
    expect(off.t).toBe('host_offline')
    expect(typeof off.since).toBe('number')
  })

  test('the challenge says whether the room is registered', async () => {
    const h = open('/r/r8?role=host')
    expect((await h.next()).registered).toBe(false)
    h.ws.close()
    await h.closed
    const first = await host('r8', 'k')
    expect((await first.next()).t).toBe('ready')
    first.ws.close()
    await first.closed
    const again = open('/r/r8?role=host')
    const ch = await again.next()
    expect(ch.registered).toBe(true)
    // The proof alone lets it in.
    again.ws.send(JSON.stringify({ proof: proof('k', String(ch.nonce)), t: 'auth' }))
    expect((await again.next()).t).toBe('ready')
  })

  test('a replacing host: phones hear offline before online', async () => {
    const old = await host('r9', 'k')
    await old.next()
    const p = open('/r/r9?role=phone')
    await old.next()
    const fresh = await host('r9', 'k')
    expect((await fresh.next()).t).toBe('ready')
    expect((await p.next()).t).toBe('host_offline')
    expect((await p.next()).t).toBe('host_online')
    expect(await old.closed).toBe(4000)
  })

  test('listens on loopback by default', () => {
    expect(relay.hostname).toBe('127.0.0.1')
  })

  test('closes a phone when the host says so', async () => {
    const h = await host('r4', 'k')
    await h.next()
    const p = open('/r/r4?role=phone')
    const { conn } = await h.next()
    h.ws.send(JSON.stringify({ conn, t: 'close' }))
    expect(await p.closed).toBe(1000)
  })

  test('refuses frames over 1 MiB', async () => {
    const h = await host('r5', 'k')
    await h.next()
    const p = open('/r/r5?role=phone')
    await p.opened
    p.ws.send('x'.repeat(1024 * 1024 + 1))
    // Bun enforces maxPayloadLength itself and closes abnormally (1006).
    expect([1006, 1009]).toContain(await p.closed)
  })

  test('serves index.html for unknown paths', async () => {
    const res = await fetch(`http://127.0.0.1:${relay.port}/some/where`)
    expect(await res.text()).toBe('<h1>pwa</h1>')
    expect(res.headers.get('cache-control')).toBe('no-cache')
    const bad = await fetch(`http://127.0.0.1:${relay.port}/r/bad!id?role=phone`)
    expect(bad.status).toBe(400)
  })

  test('closes a host with a bad proof', async () => {
    const h = open('/r/r6?role=host')
    await h.next()
    h.ws.send(
      JSON.stringify({ proof: 'a'.repeat(64), secretHash: hash('k').toString('hex'), t: 'auth' })
    )
    expect(await h.closed).toBe(4401)
  })

  test('closes a host that never authenticates', async () => {
    relay.stop()
    relay = startRelay({
      authTimeoutMs: 100,
      dataFile: join(dir, 'data.json'),
      port: 0,
      staticDir: dir,
    })
    const h = open('/r/r7?role=host')
    expect(await h.closed).toBe(4408)
  })

  test('404 when there is no index.html', async () => {
    relay.stop()
    const empty = mkdtempSync(join(tmpdir(), 'relay-empty-'))
    relay = startRelay({ dataFile: join(dir, 'd2.json'), port: 0, staticDir: empty })
    const res = await fetch(`http://127.0.0.1:${relay.port}/x`)
    expect(res.status).toBe(404)
  })

  test('refuses to start on a corrupt data file', () => {
    const file = join(dir, 'bad.json')
    writeFileSync(file, '{not json')
    expect(() => new RoomStore(file)).toThrow('cannot be parsed')
    expect(() => startRelay({ dataFile: file, port: 0, staticDir: dir })).toThrow()
  })
})
