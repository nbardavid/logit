// This phone's notifications: what the browser allows, and its subscription handed to the Mac.
import type { Feed } from './hub'

import { fromB64 } from './pairing'

/** This phone's push subscription, made with the Mac's key and handed to the Mac. */
export async function subscribe(feed: Feed) {
  const registration = await navigator.serviceWorker.ready
  const key = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => {
      off()
      reject(new Error('the Mac sent no key'))
    }, 10_000)
    const off = feed.onVapid((k) => {
      clearTimeout(timer)
      off()
      resolve(k)
    })
    feed.tell({ vapid: true })
  })
  const wanted = fromB64(key)
  let sub = await registration.pushManager.getSubscription()
  const had = sub?.options.applicationServerKey
  const same =
    had != null &&
    new Uint8Array(had).length === wanted.length &&
    new Uint8Array(had).every((b, i) => b === wanted[i])
  // Made with another key (the Mac's changed): it would never deliver.
  if (sub !== null && !same) {
    await sub.unsubscribe()
    sub = null
  }
  sub ??= await registration.pushManager.subscribe({
    applicationServerKey: wanted,
    userVisibleOnly: true,
  })
  feed.tell({ push: sub.toJSON() })
}

type Permission = NotificationPermission | 'unsupported'

export const notificationState = (): Permission =>
  typeof Notification === 'undefined' ||
  !('serviceWorker' in navigator) ||
  !('PushManager' in window)
    ? 'unsupported'
    : Notification.permission
