// The end of each chat as this phone last read it, kept on the phone: going back to one shows it
// at once, before the Mac answers (or while it can't). Forgotten when the phone is removed.
import type { ChatEnd } from '../app/chat-tail'

const DB = 'logit-chats'
const STORE = 'ends'
/** The last chats read; older ones are read from the Mac again. */
const KEPT = 40

interface Kept {
  at: number
  end: ChatEnd
}

/** Those read since the app opened: the next visit waits for no disk. */
const memory = new Map<string, ChatEnd>()

const done = async <T>(req: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('IndexedDB failed'))
  })

let db: Promise<IDBDatabase> | null = null
async function store(mode: IDBTransactionMode) {
  if (db === null) {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    db = done(req)
  }
  return (await db).transaction(STORE, mode).objectStore(STORE)
}

export async function keptChat(id: string): Promise<ChatEnd | null> {
  const known = memory.get(id)
  if (known !== undefined) return known
  try {
    const kept = (await done((await store('readonly')).get(id))) as Kept | undefined
    return kept?.end ?? null
  } catch {
    return null
  }
}

export async function keepChat(id: string, end: ChatEnd): Promise<void> {
  memory.set(id, end)
  try {
    const ends = await store('readwrite')
    await done(ends.put({ at: Date.now(), end } satisfies Kept, id))
    if ((await done(ends.count())) <= KEPT) return
    let oldest: { at: number; id: IDBValidKey } | null = null
    const cursor = ends.openCursor()
    cursor.onsuccess = () => {
      const row = cursor.result
      if (row === null) {
        if (oldest !== null) ends.delete(oldest.id)
        return
      }
      const { at } = row.value as Kept
      if (oldest === null || at < oldest.at) oldest = { at, id: row.key }
      row.continue()
    }
  } catch {
    // Refused or full: the next visit waits for the Mac.
  }
}

/** This phone was removed: nothing of that Mac's stays on it. */
export async function forgetChats(): Promise<void> {
  memory.clear()
  try {
    await done((await store('readwrite')).clear())
  } catch {
    // Nothing was kept.
  }
}
