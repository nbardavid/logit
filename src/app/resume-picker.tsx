import { invoke } from '@tauri-apps/api/core'
import { useEffect, useState } from 'react'

import { keyedCache, useCached } from '@/lib/keyed-cache'

import { Picker, type PickerItem } from './picker'
import { listable, orderSessions, originLabel, type Session } from './resume'

/** `/resume`'s or `/mcp`'s palette, for the chat it was typed in. (`/model` and `/effort`
 * open the chat's own model picker.) */
export interface CommandPick {
  name: 'resume' | 'mcp'
  chatId: string
  args: string
}

interface Props {
  projectId: string
  /** The project's main checkout. */
  mainPath: string
  /** The project's workspaces, to name where a session ran. */
  workspaces: { id: string; name: string; path: string }[]
  /** The workspace on screen: its sessions come first. */
  currentPath: string
  /** The session of the chat `/resume` was typed in. */
  currentSession: string | null
  /** The open tabs: picking a session open in one goes to it. */
  chats: readonly { record: { sessionId: string | null; title: string } }[]
  initialQuery: string
  onPick: (session: Session) => void
  onClose: () => void
}

function age(ms: number): string {
  const m = Math.round((Date.now() - ms) / 60_000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m}m ago`
  if (m < 60 * 24) return `${Math.round(m / 60)}h ago`
  return `${Math.round(m / (60 * 24))}d ago`
}

/** Each project's sessions as last read: `/resume` lists them at once and reads again behind. */
const lists = keyedCache<Session[]>()

/** `/resume`: the project's earlier Claude sessions, wherever in it they ran. */
export function ResumePicker(props: Props) {
  const { currentPath, mainPath, projectId, workspaces } = props
  const read = useCached(lists, projectId)
  const sessions = read === undefined ? null : orderSessions(read, currentPath)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void invoke<Session[]>('claude_sessions', { projectId })
      .then((list) => lists.set(projectId, list.filter(listable)))
      .catch((error_: unknown) => setError(String(error_)))
  }, [projectId])

  const openSessions: Partial<Record<string, string>> = Object.fromEntries(
    props.chats.flatMap(({ record }) =>
      record.sessionId === null ? [] : [[record.sessionId, record.title]]
    )
  )
  // An open session says so in place of its age: it is live, and picking it goes to its tab.
  const when = (s: Session) => {
    if (s.id === props.currentSession) return 'this chat'
    return openSessions[s.id] === undefined ? age(s.updatedAt) : 'open in tab'
  }
  // A session open in a tab goes by the tab's title, as the tab bar shows it.
  const items: PickerItem[] = (sessions ?? []).map((s) => {
    const label = openSessions[s.id] ?? (s.title || s.firstPrompt)
    return {
      key: s.id,
      label,
      meta: `${originLabel(s, workspaces, mainPath)} · ${when(s)}`,
      sub: label === s.firstPrompt ? undefined : s.firstPrompt,
    }
  })
  let empty = 'No earlier sessions in this project.'
  if (error !== null && sessions === null) empty = error
  else if (sessions === null) empty = 'Loading sessions…'

  return (
    <Picker
      title="Resume a session"
      items={items}
      filterable
      initialQuery={props.initialQuery}
      empty={empty}
      onClose={props.onClose}
      onPick={(id) => {
        const session = sessions?.find((s) => s.id === id)
        if (session) props.onPick(session)
      }}
    />
  )
}
