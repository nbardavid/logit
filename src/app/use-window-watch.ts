import { getCurrentWindow } from '@tauri-apps/api/window'
import { type RefObject, useEffect } from 'react'

/**
 * The chat on screen, while the window has the focus, is being watched: what it finished is
 * read. `id` is the tab on screen in normal mode, else null.
 */
export function useWatching(
  watching: RefObject<string | null>,
  id: string | null,
  seen: (id: string) => void
) {
  useEffect(() => {
    const look = async () => {
      const focused = await getCurrentWindow().isFocused()
      watching.current = focused ? id : null
      if (watching.current !== null) seen(watching.current)
    }
    void look()
    const unlisten = getCurrentWindow().onFocusChanged(() => void look())
    return () => void unlisten.then((f) => f())
  }, [id, seen, watching])
}
