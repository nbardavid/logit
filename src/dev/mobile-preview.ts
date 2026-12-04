// The phone app's browser preview (`bun run web:dev`, then `/mobile.html?preview`): the
// desktop preview's fixtures (mock-ipc.ts, with all its flags) stand in for the Mac, and a fake
// feed for the link. Flags: `?offline` the Mac unreachable since 14:02 today, `?unpaired` the
// Scan screen (Scan pairs at once), `?pairing` the code opened in Safari on an iPhone (the Home
// Screen step, nothing paired).
import { invoke } from '@tauri-apps/api/core'

import type { HostList } from '../app/use-host'
import type { Feed } from '../mobile/hub'
import type { LinkStatus } from '../mobile/transport'

import './mock-ipc'

export async function previewStart(
  params: URLSearchParams
): Promise<{ feed: Feed; install: boolean }> {
  const at = new Date()
  at.setHours(14, 2, 0, 0)
  let status: LinkStatus = 'online'
  if (params.has('unpaired') || params.has('pairing')) status = 'unpaired'
  else if (params.has('offline')) status = { offline: at.getTime() }
  const changes = new Set<() => void>()
  const lists = new Set<(list: HostList) => void>()
  // The host's list every 2 s, as the Mac sends it.
  setInterval(() => {
    if (status !== 'online') return
    void invoke<{ list: HostList }>('host_status').then((s) => {
      for (const handler of lists) handler(s.list)
    })
  }, 2000)
  const feed: Feed = {
    onHostList: (handler) => {
      lists.add(handler)
      return () => void lists.delete(handler)
    },
    onVapid: () => () => {},
    async pair() {
      status = 'online'
      for (const change of changes) change()
    },
    status: () => status,
    subscribe: (onChange) => {
      changes.add(onChange)
      return () => void changes.delete(onChange)
    },
    tell: () => {},
    wake: () => {},
  }
  return { feed, install: params.has('pairing') }
}
