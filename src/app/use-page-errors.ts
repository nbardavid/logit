// The pages of this Mac that broke: an error their own code let through (page/hints.js tells
// it), until they load again, or an agent goes through them without one.
import { listen } from '@tauri-apps/api/event'
import { useCallback, useEffect, useState } from 'react'

import { browserId } from './browser-tabs'

/** Errors by page id (`browserId`). */
export function usePageErrors() {
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({})
  const set = useCallback((id: string, error: string | null) => {
    setErrors((all) => {
      if ((all[id] ?? null) === error) return all
      const { [id]: _, ...rest } = all
      return error === null ? rest : { ...rest, [id]: error }
    })
  }, [])
  useEffect(() => {
    const heard = listen<{ id: string; hint: { broke?: string | null } }>(
      'browser-hint',
      ({ payload: { hint, id } }) => {
        if (hint.broke !== undefined) set(id, hint.broke)
      }
    )
    return () => void heard.then((stop) => stop())
  }, [set])
  return { clear: (url: string) => set(browserId(url), null), errors }
}
