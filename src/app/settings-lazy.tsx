import { type ComponentProps, lazy, Suspense } from 'react'

import { readSettings } from './settings-read'

// Settings load beside the app, not before it: fetched once the window is idle, so ⌘, still
// opens at once.
const load = async () => import('./settings-view')
const Lazy = lazy(async () => load().then((m) => ({ default: m.SettingsView })))
setTimeout(() => {
  void load()
  void readSettings().catch(() => {})
}, 3000)

export function SettingsView(props: ComponentProps<typeof Lazy>) {
  return (
    <Suspense fallback={null}>
      <Lazy {...props} />
    </Suspense>
  )
}
