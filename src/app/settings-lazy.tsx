import { type ComponentProps, lazy, Suspense } from 'react'

// Settings load beside the app, not before it: fetched once the window is idle, so ⌘, still
// opens at once.
const load = async () => import('./settings-view')
const Lazy = lazy(async () => load().then((m) => ({ default: m.SettingsView })))
setTimeout(() => void load(), 3000)

/** Settings, closed before a prompt it hands to a new chat. */
export function SettingsView(props: ComponentProps<typeof Lazy>) {
  const onAsk = (prompt: string) => {
    props.onClose()
    props.onAsk(prompt)
  }
  return (
    <Suspense fallback={null}>
      <Lazy {...props} onAsk={onAsk} />
    </Suspense>
  )
}
