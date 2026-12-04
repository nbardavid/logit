// Room state and host authentication. The relay never sees a room secret.
//
// The host holds a secret string. It computes `secretHash = hex(sha256(utf8(secret)))` and
// registers that hash on the first auth of an unregistered room. To prove itself later it sends
// `proof = hex(HMAC-SHA256(key = raw bytes of the sha256 digest, msg = utf8(nonce hex string)))`.
// The relay holds the hash (hence the key), so it can verify proofs without the secret.
import { createHmac, timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'

export interface RoomRecord {
  secretHash: string
  lastHostAt: number | null
}

export const ROOM_ID = /^[A-Za-z0-9_-]{1,64}$/

export function verifyProof(secretHash: string, nonce: string, proof: unknown): boolean {
  if (typeof proof !== 'string' || !/^[0-9a-f]{64}$/i.test(proof)) return false
  if (!/^[0-9a-f]{64}$/i.test(secretHash)) return false
  const want = createHmac('sha256', Buffer.from(secretHash, 'hex')).update(nonce).digest()
  return timingSafeEqual(want, Buffer.from(proof, 'hex'))
}

export class RoomStore {
  private rooms: Record<string, RoomRecord> = {}

  constructor(private file: string) {
    if (existsSync(file)) {
      try {
        this.rooms = JSON.parse(readFileSync(file, 'utf8'))
      } catch (error) {
        // Never reset: an empty store would let anyone claim every room.
        throw new Error(`relay data file ${file} exists but cannot be parsed: ${String(error)}`)
      }
    }
  }

  get(room: string): RoomRecord | undefined {
    return this.rooms[room]
  }

  register(room: string, secretHash: string) {
    this.rooms[room] = { lastHostAt: null, secretHash }
    this.save()
  }

  touch(room: string, at: number) {
    const r = this.rooms[room] as RoomRecord | undefined
    if (r === undefined) return
    r.lastHostAt = at
    this.save()
  }

  private save() {
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, JSON.stringify(this.rooms))
    renameSync(tmp, this.file)
  }
}
