// logit relay: forwards ciphertext between one host and its phones, per room, and serves the PWA.
import { randomBytes } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'

import { ROOM_ID, RoomStore, verifyProof } from './rooms'

interface Data {
  room: string
  role: 'host' | 'phone'
  nonce: string // host: pending challenge until authenticated
  authed: boolean
  timer: ReturnType<typeof setTimeout> | null
  conn: string // phone
}
type Sock = Bun.ServerWebSocket<Data>
interface Room {
  host: Sock | null
  phones: Map<string, Sock>
}

const MAX_FRAME = 1024 * 1024
/**
 * What may wait for a slow phone. Past it Bun drops frames without a word, and the phone, seeing
 * the gap, starts over: this must hold all it may ask for at once.
 */
const MAX_WAITING = 64 * MAX_FRAME

const send = (ws: Sock, msg: object) => {
  try {
    ws.send(JSON.stringify(msg))
  } catch {}
}

export function startRelay(opts: {
  port: number
  /** Where it listens: loopback by default, behind the TLS proxy on the same machine. */
  hostname?: string
  dataFile: string
  staticDir: string
  authTimeoutMs?: number
}) {
  const store = new RoomStore(opts.dataFile)
  const live = new Map<string, Room>()
  const roomOf = (id: string) => {
    let r = live.get(id)
    if (!r) live.set(id, (r = { host: null, phones: new Map() }))
    return r
  }
  const staticRoot = resolve(opts.staticDir)

  const serveStatic = (pathname: string) => {
    let path: string
    try {
      path = resolve(join(staticRoot, decodeURIComponent(pathname)))
    } catch {
      return new Response('bad request', { status: 400 })
    }
    const inside = path === staticRoot || path.startsWith(staticRoot + sep)
    if (!inside || !existsSync(path) || !statSync(path).isFile())
      path = join(staticRoot, 'index.html')
    const name = path.slice(path.lastIndexOf(sep) + 1)
    const headers: Record<string, string> = {}
    if (name === 'index.html' || name === 'sw.js') headers['Cache-Control'] = 'no-cache'
    // Named after its content: a phone never asks for it twice.
    else if (path.startsWith(join(staticRoot, 'assets') + sep))
      headers['Cache-Control'] = 'public, max-age=31536000, immutable'
    if (!existsSync(path)) return new Response('not found', { status: 404 })
    return new Response(Bun.file(path), { headers })
  }

  const server = Bun.serve<Data>({
    fetch(req, srv) {
      const url = new URL(req.url)
      const m = /^\/r\/([^/]*)$/.exec(url.pathname)
      if (!m) return serveStatic(url.pathname)
      const room = m[1] ?? ''
      const role = url.searchParams.get('role')
      if (!ROOM_ID.test(room) || (role !== 'host' && role !== 'phone')) {
        return new Response('bad request', { status: 400 })
      }
      const data: Data = {
        authed: false,
        conn: randomBytes(8).toString('hex'),
        nonce: randomBytes(32).toString('hex'),
        role,
        room,
        timer: null,
      }
      if (srv.upgrade(req, { data })) return
      return new Response('upgrade required', { status: 426 })
    },
    hostname: opts.hostname ?? '127.0.0.1',
    port: opts.port,
    websocket: {
      backpressureLimit: MAX_WAITING,
      close(ws) {
        if (ws.data.timer !== null) clearTimeout(ws.data.timer)
        const { role, room } = ws.data
        const r = live.get(room)
        if (!r) return
        if (role === 'phone') {
          r.phones.delete(ws.data.conn)
          if (r.host) send(r.host, { conn: ws.data.conn, t: 'close' })
        } else if (r.host === ws) {
          r.host = null
          const now = Date.now()
          store.touch(room, now)
          for (const phone of r.phones.values()) send(phone, { since: now, t: 'host_offline' })
        }
        if (!r.host && r.phones.size === 0) live.delete(room)
      },
      // Bun closes the socket itself on a bigger frame (observed code: 1006, abnormal closure).
      maxPayloadLength: MAX_FRAME,
      message(ws, raw) {
        let msg: Record<string, unknown> | null
        try {
          msg = JSON.parse(typeof raw === 'string' ? raw : raw.toString())
        } catch {
          return
        }
        if (msg === null || typeof msg !== 'object') return
        const { role, room } = ws.data
        const r = roomOf(room)
        if (role === 'phone') {
          if (r.host?.data.authed === true) {
            if (typeof msg.d === 'string') send(r.host, { conn: ws.data.conn, d: msg.d })
            else if (msg.t === 'close') {
              send(r.host, { conn: ws.data.conn, t: 'close' })
              ws.close(1000)
            }
          }
          return
        }
        if (!ws.data.authed) {
          if (msg.t !== 'auth') return
          let rec = store.get(room)
          if (!rec) {
            // Only the first auth of an unregistered room may set the hash.
            if (typeof msg.secretHash !== 'string' || !/^[0-9a-f]{64}$/i.test(msg.secretHash)) {
              ws.close(4401, 'unauthorized')
              return
            }
            rec = { lastHostAt: null, secretHash: msg.secretHash.toLowerCase() }
            if (!verifyProof(rec.secretHash, ws.data.nonce, msg.proof)) {
              ws.close(4401, 'unauthorized')
              return
            }
            store.register(room, rec.secretHash)
          } else if (!verifyProof(rec.secretHash, ws.data.nonce, msg.proof)) {
            ws.close(4401, 'unauthorized')
            return
          }
          ws.data.authed = true
          if (ws.data.timer !== null) clearTimeout(ws.data.timer)
          const old = r.host
          r.host = ws
          if (old && old !== ws) {
            // The phones' sessions were with the old line: they start again from offline.
            const now = Date.now()
            for (const phone of r.phones.values()) send(phone, { since: now, t: 'host_offline' })
            old.close(4000, 'replaced')
          }
          send(ws, { t: 'ready' })
          for (const [conn, phone] of r.phones) {
            send(ws, { conn, t: 'open' })
            send(phone, { t: 'host_online' })
          }
          return
        }
        const phone = typeof msg.conn === 'string' ? r.phones.get(msg.conn) : undefined
        if (!phone) return
        if (msg.t === 'close') phone.close(1000)
        else if (typeof msg.d === 'string') send(phone, { d: msg.d })
      },
      open(ws) {
        const { role, room } = ws.data
        const r = roomOf(room)
        if (role === 'host') {
          // A registered room only needs the proof; the hash goes once, on first registration.
          send(ws, {
            nonce: ws.data.nonce,
            registered: store.get(room) !== undefined,
            t: 'challenge',
          })
          ws.data.timer = setTimeout(() => {
            if (!ws.data.authed) ws.close(4408, 'auth timeout')
          }, opts.authTimeoutMs ?? 10_000)
          return
        }
        r.phones.set(ws.data.conn, ws)
        if (r.host !== null) send(r.host, { conn: ws.data.conn, t: 'open' })
        else send(ws, { since: store.get(room)?.lastHostAt ?? null, t: 'host_offline' })
      },
    },
  })

  return {
    hostname: server.hostname as string,
    port: server.port as number,
    stop: () => void server.stop(true),
  }
}

if (import.meta.main) {
  const { hostname, port } = startRelay({
    dataFile: process.env.LOGIT_RELAY_DATA ?? 'relay-data.json',
    hostname: process.env.HOST ?? '127.0.0.1',
    port: Number(process.env.PORT ?? 8787),
    staticDir: process.env.LOGIT_RELAY_STATIC ?? 'dist-mobile',
  })
  // eslint-disable-next-line no-console
  console.log(`logit relay listening on ${hostname}:${port}`)
}
