import { expect, test } from 'bun:test'

import { deriveKeys, ecdh, Opener, Sealer } from './crypto'
import vectors from './crypto-vectors.json'

const unhex = (s: string) => new Uint8Array((s.match(/../g) ?? []).map((h) => parseInt(h, 16)))
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('')

async function failed(p: Promise<unknown>): Promise<boolean> {
  try {
    await p
    return false
  } catch {
    return true
  }
}

async function derived() {
  const v = vectors
  return deriveKeys(unhex(v.room), unhex(v.esSh), unhex(v.ssSh), unhex(v.esEh))
}

test('matches the Rust vectors', async () => {
  const keys = await derived()
  // Keys are non-extractable: prove equality through the frame instead.
  const plain = unhex(vectors.plain)
  const sealed = await new Sealer(keys.toHost, BigInt(vectors.counter)).seal(plain)
  expect(hex(sealed)).toBe(vectors.frame)
  expect(hex(await new Opener(keys.toHost).open(unhex(vectors.frame)))).toBe(vectors.plain)
  // And the other direction key differs.
  expect(await failed(new Opener(keys.toPhone).open(unhex(vectors.frame)))).toBe(true)
})

test('refuses a replay', async () => {
  const keys = await derived()
  const s = new Sealer(keys.toHost)
  const o = new Opener(keys.toHost)
  const f0 = await s.seal(new Uint8Array([1]))
  const f1 = await s.seal(new Uint8Array([2]))
  await o.open(f1)
  expect(await failed(o.open(f1))).toBe(true)
  expect(await failed(o.open(f0))).toBe(true)
})

test('refuses a gap: a frame the relay dropped', async () => {
  const keys = await derived()
  const s = new Sealer(keys.toHost)
  const o = new Opener(keys.toHost)
  const f0 = await s.seal(new Uint8Array([1]))
  await s.seal(new Uint8Array([2]))
  const f2 = await s.seal(new Uint8Array([3]))
  await o.open(f0)
  expect(await failed(o.open(f2))).toBe(true)
})

test('refuses a tampered frame', async () => {
  const keys = await derived()
  const frame = await new Sealer(keys.toHost).seal(new Uint8Array([1, 2, 3]))
  frame.set([(frame.at(-1) ?? 0) ^ 1], frame.length - 1)
  expect(await failed(new Opener(keys.toHost).open(frame))).toBe(true)
})

test('ecdh agrees on raw points', async () => {
  const gen = async () =>
    crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
  const [a, b] = [await gen(), await gen()]
  const raw = async (k: CryptoKey) => new Uint8Array(await crypto.subtle.exportKey('raw', k))
  const pa = await raw(a.publicKey)
  expect(pa.length).toBe(65)
  expect(hex(await ecdh(a.privateKey, await raw(b.publicKey)))).toBe(
    hex(await ecdh(b.privateKey, pa))
  )
})

test('both direction keys match the Rust vectors', async () => {
  const keys = await derived()
  const plain = unhex(vectors.plain)
  for (const [mine, theirs] of [
    [keys.toHost, vectors.toHost],
    [keys.toPhone, vectors.toPhone],
  ] as const) {
    const raw = await crypto.subtle.importKey('raw', unhex(theirs), 'AES-GCM', false, ['decrypt'])
    const frame = await new Sealer(mine, 9n).seal(plain)
    expect(hex(await new Opener(raw).open(frame))).toBe(vectors.plain)
  }
})
