// Chrome's own install offer (`beforeinstallprompt`, Android and desktop Chrome): kept from the
// page's first moment, so the list can show one "Install logit" button that opens it. Safari
// has no such event: iOS gets the Home Screen steps instead (scan.tsx).
import { useSyncExternalStore } from 'react'

interface InstallPrompt extends Event {
  prompt(): Promise<unknown>
}

let offer: InstallPrompt | null = null
const changes = new Set<() => void>()
const changed = () => {
  for (const change of changes) change()
}

/** Listens for Chrome's offer; once, before the first render. */
export function captureInstall() {
  if (typeof window === 'undefined') return
  window.addEventListener('beforeinstallprompt', (event) => {
    // Kept for the button instead of Chrome's own banner.
    event.preventDefault()
    offer = event as InstallPrompt
    changed()
  })
  window.addEventListener('appinstalled', () => {
    offer = null
    changed()
  })
}

/** Whether Chrome offers to install the app now. */
export const useInstallOffer = () =>
  useSyncExternalStore(
    (onChange) => {
      changes.add(onChange)
      return () => void changes.delete(onChange)
    },
    () => offer !== null
  )

/** Opens Chrome's install dialog; an offer is good for one prompt. */
export async function promptInstall() {
  const current = offer
  offer = null
  changed()
  await current?.prompt()
}
