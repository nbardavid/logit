// Encrypted session shared with the host (src-tauri/src/remote/crypto.rs is the twin).
// One key per direction; a frame is an 8-byte big-endian counter, then ciphertext and tag.
// The nonce is 4 zero bytes followed by that counter. Only `crypto.subtle` is used.

const INFO = new TextEncoder().encode('logit-mobile v1')

export interface SessionKeys {
  toHost: CryptoKey
  toPhone: CryptoKey
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/** HKDF-SHA256: salt is the room, input is the three DH secrets in order, 64 bytes split in two. */
export async function deriveKeys(
  room: Uint8Array,
  esSh: Uint8Array,
  ssSh: Uint8Array,
  esEh: Uint8Array
): Promise<SessionKeys> {
  const ikm = await crypto.subtle.importKey('raw', concat(esSh, ssSh, esEh), 'HKDF', false, [
    'deriveBits',
  ])
  const okm = new Uint8Array(
    await crypto.subtle.deriveBits(
      { hash: 'SHA-256', info: INFO, name: 'HKDF', salt: room },
      ikm,
      512
    )
  )
  const key = async (raw: Uint8Array) =>
    crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])
  return { toHost: await key(okm.slice(0, 32)), toPhone: await key(okm.slice(32)) }
}

/** ECDH P-256 over raw uncompressed 65-byte points; returns the 32-byte shared secret. */
export async function ecdh(priv: CryptoKey, pubRaw: Uint8Array): Promise<Uint8Array> {
  const pub = await crypto.subtle.importKey(
    'raw',
    pubRaw,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  )
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: pub }, priv, 256))
}

function nonce(counter: bigint): Uint8Array {
  const n = new Uint8Array(12)
  new DataView(n.buffer).setBigUint64(4, counter)
  return n
}

export class Sealer {
  constructor(
    private key: CryptoKey,
    private counter = 0n
  ) {}

  async seal(plain: Uint8Array): Promise<Uint8Array> {
    const counter = this.counter++
    const ct = new Uint8Array(
      await crypto.subtle.encrypt({ iv: nonce(counter), name: 'AES-GCM' }, this.key, plain)
    )
    const frame = new Uint8Array(8 + ct.length)
    new DataView(frame.buffer).setBigUint64(0, counter)
    frame.set(ct, 8)
    return frame
  }
}

export class Opener {
  private last: bigint | null = null

  constructor(private key: CryptoKey) {}

  /**
   * The first frame may carry any counter; after that only the next one is accepted: the
   * transport is ordered, so a gap is a frame the relay dropped.
   */
  async open(frame: Uint8Array): Promise<Uint8Array> {
    if (frame.length < 8 + 16) throw new Error('frame too short')
    const counter = new DataView(frame.buffer, frame.byteOffset, 8).getBigUint64(0)
    if (this.last !== null && counter !== this.last + 1n) throw new Error('out of order frame')
    let plain: ArrayBuffer
    try {
      plain = await crypto.subtle.decrypt(
        { iv: nonce(counter), name: 'AES-GCM' },
        this.key,
        frame.subarray(8)
      )
    } catch {
      throw new Error('bad frame')
    }
    this.last = counter
    return new Uint8Array(plain)
  }
}
