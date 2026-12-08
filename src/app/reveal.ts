import { getCurrentWindow } from '@tauri-apps/api/window'

let shown = false

/**
 * Shows the window, which opens hidden, once what is drawn has been painted: it appears
 * whole instead of empty then filling in. Called when the app is ready, and after a moment
 * whatever happens; the host shows it after 3 s if the page never gets this far.
 */
export function reveal() {
  if (shown || !('__TAURI_INTERNALS__' in window)) return
  shown = true
  requestAnimationFrame(() => {
    requestAnimationFrame(() => void getCurrentWindow().show())
  })
}
