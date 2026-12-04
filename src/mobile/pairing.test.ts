import { expect, test } from 'bun:test'

import {
  deviceName,
  fromB64,
  memoryStore,
  newIdentity,
  parsePairing,
  toB64,
  toB64Url,
} from './pairing'

async function hostPoint(): Promise<Uint8Array> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ])
  return new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
}

test('parses the QR fragment', async () => {
  const point = await hostPoint()
  const pub = toB64Url(point)
  const p = parsePairing(`#p=Room_1-x.${pub}.tok-EN_9`)
  expect(p?.room).toBe('Room_1-x')
  expect(p?.token).toBe('tok-EN_9')
  expect([...(p?.hostKey ?? [])]).toEqual([...point])
  // Without the `#`, as `location.hash.slice(1)` would give it.
  expect(parsePairing(`p=R.${pub}.T`)?.room).toBe('R')

  expect(parsePairing('')).toBeNull()
  expect(parsePairing('#x=R.P.T')).toBeNull()
  expect(parsePairing(`#p=R.${pub}`)).toBeNull()
  expect(parsePairing(`#p=R/oom.${pub}.T`)).toBeNull()
  expect(parsePairing(`#p=R.${pub}.`)).toBeNull()
  // A key that is not a raw uncompressed point.
  expect(parsePairing(`#p=R.${toB64Url(point.slice(1))}.T`)).toBeNull()
  expect(parsePairing(`#p=R.${toB64Url(new Uint8Array(65))}.T`)).toBeNull()
})

test('base64 both ways', () => {
  const bytes = new Uint8Array([0xfb, 0xff, 0x00, 0x3e, 0x3f])
  expect(toB64(bytes)).toBe('+/8APj8=')
  expect(toB64Url(bytes)).toBe('-_8APj8')
  expect([...fromB64('+/8APj8=')]).toEqual([...bytes])
  expect([...fromB64('-_8APj8')]).toEqual([...bytes])
})

test('names the device from its user agent', () => {
  const ua = (s: string) => deviceName(s)
  expect(ua('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')).toBe('iPhone')
  expect(ua('Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)')).toBe('iPad')
  expect(ua('Mozilla/5.0 (Linux; Android 15; Pixel 9)')).toBe('Android phone')
  expect(ua('Mozilla/5.0 (X11; Linux x86_64)')).toBe('Phone')
})

test('a new identity keeps its private key out of reach', async () => {
  const p = parsePairing(`#p=R.${toB64Url(await hostPoint())}.T`)
  if (!p) throw new Error('no pairing')
  const id = await newIdentity('https://relay.example.com', p)
  expect(id.paired).toBe(false)
  expect(id.token).toBe('T')
  expect(id.publicRaw.length).toBe(65)
  expect(id.keys.privateKey.extractable).toBe(false)
  const store = memoryStore()
  expect(await store.load()).toBeNull()
  await store.save(id)
  expect((await store.load())?.room).toBe('R')
  await store.clear()
  expect(await store.load()).toBeNull()
})
