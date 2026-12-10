import { invoke } from '@tauri-apps/api/core'
import { useCallback, useEffect } from 'react'

import { keyedCache, useCached } from '@/lib/keyed-cache'

export interface SetupStatus {
  exists: boolean
  path: string
}

const POLL_MS = 3000

/** Each project's last answer, so a workspace switched to draws its Setup dot at once. */
const statuses = keyedCache<SetupStatus>('logit.setup.status')

/** Whether the project has a setup script, re-read while it may be edited elsewhere. */
export function useSetup(projectId: string | null) {
  const status = useCached(statuses, projectId) ?? null

  const read = useCallback(async () => {
    if (projectId === null) return
    const next = await invoke<SetupStatus>('setup_status', { projectId }).catch(() => null)
    if (next !== null) statuses.set(projectId, next)
  }, [projectId])

  useEffect(() => {
    void read()
    // Edited elsewhere means the window is away: read again on the way back, not meanwhile.
    const timer = setInterval(() => document.hasFocus() && void read(), POLL_MS)
    const onFocus = () => void read()
    window.addEventListener('focus', onFocus)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [read])

  return { refresh: read, status }
}
