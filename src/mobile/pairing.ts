// The phone's side of pairing: what the QR says, and the identity the phone keeps afterwards.

/** What the QR's fragment holds: `#p=<room>.<b64url host point>.<token>` (devices.rs `pair_url`). */
export interface Pairing {
  room: string
  hostKey: Uint8Array
  token: string
}

/** Everything the phone keeps about its Mac, one record in IndexedDB. */
export interface Identity {
  /** The relay's origin, e.g. `https://relay.example.com`. */
  relay: string
  room: string
  /** The host's static public key: raw uncompressed P-256, 65 bytes. */
  hostKey: Uint8Array
  /** The phone's own static key; the private half is non-extractable. */
  keys: CryptoKeyPair
  publicRaw: Uint8Array
  paired: boolean
  /** The QR's one-time token, until the host says `paired`. */
  token?: string
}

const PART = /^[A-Za-z0-9_-]+$/
const ROOM = /^[A-Za-z0-9_-]{1,64}$/

export function toB64(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}

export function toB64Url(bytes: Uint8Array): string {
  return toB64(bytes).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

/** Standard or url-safe base64, padded or not. Throws on anything else. */
export function fromB64(s: string): Uint8Array {
  const std = s.replaceAll('-', '+').replaceAll('_', '/')
  const bin = atob(std.padEnd(std.length + ((4 - (std.length % 4)) % 4), '='))
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** The pairing in a URL fragment (with or without its `#`), or null when it is not one. */
export function parsePairing(hash: string): Pairing | null {
  const body = hash.trim().replace(/^#/, '')
  if (!body.startsWith('p=')) return null
  const parts = body.slice(2).split('.')
  if (parts.length !== 3) return null
  const [room = '', pub = '', token = ''] = parts
  if (!ROOM.test(room) || !PART.test(pub) || !PART.test(token)) return null
  let hostKey: Uint8Array
  try {
    hostKey = fromB64(pub)
  } catch {
    return null
  }
  if (hostKey.length !== 65 || hostKey[0] !== 4) return null
  return { hostKey, room, token }
}

/** What the phone calls itself on the Mac's list of devices. */
export function deviceName(ua: string): string {
  if (/iPad/.test(ua)) return 'iPad'
  if (/iPhone/.test(ua)) return 'iPhone'
  if (/Android/.test(ua)) return 'Android phone'
  return 'Phone'
}

/** A fresh identity for a scanned QR: a new key pair whose private half never leaves WebCrypto. */
export async function newIdentity(relay: string, p: Pairing): Promise<Identity> {
  const keys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, [
    'deriveBits',
  ])
  const publicRaw = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey))
  return {
    hostKey: p.hostKey,
    keys,
    paired: false,
    publicRaw,
    relay: new URL(relay).origin,
    room: p.room,
    token: p.token,
  }
}

export interface IdentityStore {
  load(): Promise<Identity | null>
  save(identity: Identity): Promise<void>
  clear(): Promise<void>
}

/** For tests, and wherever IndexedDB is missing. */
export function memoryStore(initial: Identity | null = null): IdentityStore {
  let held = initial
  return {
    clear: async () => {
      held = null
    },
    load: async () => held,
    save: async (identity) => {
      held = identity
    },
  }
}

const DB = 'logit-mobile'
const STORE = 'identity'
const KEY = 'me'

async function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('IndexedDB failed'))
  })
}

/** One record, `me`, in the `identity` store of the `logit-mobile` database. */
export function indexedDbStore(): IdentityStore {
  let db: Promise<IDBDatabase> | null = null
  const open = async () => {
    if (!db) {
      const req = indexedDB.open(DB, 1)
      req.onupgradeneeded = () => req.result.createObjectStore(STORE)
      db = request(req)
    }
    return db
  }
  const store = async (mode: IDBTransactionMode) =>
    (await open()).transaction(STORE, mode).objectStore(STORE)
  return {
    clear: async () => {
      await request((await store('readwrite')).delete(KEY))
    },
    load: async () =>
      ((await request((await store('readonly')).get(KEY))) as Identity | undefined) ?? null,
    save: async (identity) => {
      await request((await store('readwrite')).put(identity, KEY))
    },
  }
}

let fallback: IdentityStore | null = null

/** IndexedDB in the browser, memory where there is none (tests). */
export function defaultStore(): IdentityStore {
  fallback ??= typeof indexedDB === 'undefined' ? memoryStore() : indexedDbStore()
  return fallback
}

export async function loadIdentity(
  store: IdentityStore = defaultStore()
): Promise<Identity | null> {
  return store.load()
}

export async function saveIdentity(
  identity: Identity,
  store: IdentityStore = defaultStore()
): Promise<void> {
  return store.save(identity)
}

export async function clearIdentity(store: IdentityStore = defaultStore()): Promise<void> {
  return store.clear()
}
