// The phone app's service worker: shows the Mac's pushes (a chat asks, a page stops) and, on a
// tap, brings the app forward on that workspace. Built on its own as `/sw.js` (no imports):
// it caches nothing, the app is only useful live.

export {}

interface PushPayload {
  title?: string
  body?: string
  workspace?: string
}

interface NotificationLike {
  data: { workspace?: string } | null
  close(): void
}

interface WindowClientLike {
  url: string
  focus(): Promise<unknown>
  navigate(url: string): Promise<unknown>
  postMessage(message: unknown): void
}

interface Scope {
  registration: {
    showNotification(title: string, options: Record<string, unknown>): Promise<void>
  }
  clients: {
    matchAll(o: { type: 'window'; includeUncontrolled: boolean }): Promise<WindowClientLike[]>
    openWindow(url: string): Promise<unknown>
    claim(): Promise<void>
  }
  skipWaiting(): Promise<void>
  addEventListener(type: string, listener: (event: never) => void): void
}

interface Waiting {
  waitUntil(p: Promise<unknown>): void
}

const sw = self as unknown as Scope

sw.addEventListener('install', () => void sw.skipWaiting())
sw.addEventListener('activate', (event: Waiting) => event.waitUntil(sw.clients.claim()))

sw.addEventListener('push', (event: Waiting & { data: { json(): unknown } | null }) => {
  let payload: PushPayload = {}
  try {
    payload = (event.data?.json() ?? {}) as PushPayload
  } catch {
    // Not JSON: still say something rather than a silent push.
  }
  const title = payload.title ?? 'logit'
  event.waitUntil(
    sw.registration.showNotification(title, {
      body: payload.body ?? '',
      data: { workspace: payload.workspace },
      icon: '/icon-192.png',
      // One notification per workspace: a newer moment replaces the older.
      tag: payload.workspace ?? 'logit',
    })
  )
})

sw.addEventListener('notificationclick', (event: Waiting & { notification: NotificationLike }) => {
  event.notification.close()
  const workspace = event.notification.data?.workspace
  const target = workspace === undefined ? '/' : `/#w=${encodeURIComponent(workspace)}`
  event.waitUntil(
    (async () => {
      const open = await sw.clients.matchAll({ includeUncontrolled: true, type: 'window' })
      const client = open[0]
      if (client === undefined) return sw.clients.openWindow(target)
      // The app open already: it goes to the workspace itself, without a reload.
      client.postMessage({ workspace })
      return client.focus()
    })()
  )
})
