// What the phone's screens talk to: the link to the Mac (or, in the browser preview, the
// fixtures), its status, its events and the side messages. One per page; pairing again
// (after a removal) swaps the link underneath without the screens noticing.
import type { HostList } from '../app/use-host'

import { type Identity, newIdentity, parsePairing, saveIdentity } from './pairing'
import { connect, installIpc, type Link, type LinkStatus } from './transport'

export interface Feed {
  status: () => LinkStatus
  /** Status changes. */
  subscribe: (onChange: () => void) => () => void
  /** The host's list of chats, as it changes (every 2 s while online). */
  onHostList(handler: (list: HostList) => void): () => void
  /** The catalog or a task page was written on the Mac: read them again. */
  onChanged(handler: () => void): () => void
  /** The VAPID key, once asked with `tell({vapid: true})`. */
  onVapid(handler: (key: string) => void): () => void
  tell(message: Record<string, unknown>): void
  /** Dial now (the page came back, the network did). */
  wake(): void
  /** A code read from the QR (its whole URL): pairs this phone with that Mac. */
  pair(url: string): Promise<void>
}

/** A code's URL as an identity to keep: its relay is the code's own origin. */
export async function identityFrom(url: string): Promise<Identity | null> {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  const pairing = parsePairing(parsed.hash)
  if (pairing === null) return null
  return newIdentity(parsed.origin, pairing)
}

class Listeners<T> {
  private set = new Set<(value: T) => void>()
  add(handler: (value: T) => void) {
    this.set.add(handler)
    return () => void this.set.delete(handler)
  }
  emit(value: T) {
    for (const handler of this.set) handler(value)
  }
}

/** The live feed: one link at a time, installed as Tauri's IPC once. */
export function liveFeed(identity: Identity | null): Feed {
  let link: Link | null = null
  let status: LinkStatus = identity === null ? 'unpaired' : 'connecting'
  const changes = new Listeners<void>()
  const lists = new Listeners<HostList>()
  const changed = new Listeners<void>()
  const vapids = new Listeners<string>()

  const start = (id: Identity) => {
    link?.close()
    link = connect(
      id,
      (s) => {
        status = s
        changes.emit()
      },
      // The screens open their chats again on a fresh transcript after a reconnect.
      { reopen: false }
    )
    link.listen((event) => {
      if (event.event === 'host_list') lists.emit(event.list as HostList)
      else if (event.event === 'changed') changed.emit()
      else if (event.event === 'vapid' && typeof event.key === 'string') vapids.emit(event.key)
    })
  }

  // Calls made before a link exists wait for one, as calls wait for a link to come online.
  const waiting: (() => void)[] = []
  installIpc({
    close: () => link?.close(),
    async invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
      if (link === null) await new Promise<void>((resolve) => waiting.push(resolve))
      return (link as unknown as Link).invoke<T>(cmd, args)
    },
    listen: () => () => {},
    status: () => status,
    tell: (message) => link?.tell(message),
    wake: () => link?.wake(),
  })
  if (identity !== null) start(identity)

  return {
    onChanged: (handler) => changed.add(handler),
    onHostList: (handler) => lists.add(handler),
    onVapid: (handler) => vapids.add(handler),
    async pair(url) {
      const id = await identityFrom(url)
      if (id === null) throw new Error('This is not a logit code')
      await saveIdentity(id)
      start(id)
      for (const resolve of waiting.splice(0)) resolve()
    },
    status: () => status,
    subscribe: (onChange) => changes.add(onChange),
    tell: (message) => link?.tell(message),
    wake: () => link?.wake(),
  }
}
