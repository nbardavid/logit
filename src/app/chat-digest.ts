import type { Signal } from '../model/catalog'
import type { ChatTab } from './use-chats'

import { runningAgents } from '../chat/model'
import { REPORT_TOOL } from '../chat/reports'
import { chatFacts } from './beside'
import { movedOn } from './needs'

/**
 * What the window around a chat reads of it, as values compared one by one: the sidebar's
 * signal, the tabs' titles, the needs and pages (a question, a report, turns ended). Streamed
 * text changes none of them.
 */
export function digest(c: ChatTab): readonly unknown[] {
  const s = c.state
  const tools = s.turns.flatMap((t) => t.blocks.filter((b) => b.kind === 'tool'))
  const answered = (name: string) =>
    tools.filter((b) => b.name === name && b.result !== undefined).length
  return [
    c.record,
    c.cwd,
    c.unread,
    c.moved,
    s.status,
    s.pending,
    s.queued,
    s.commands,
    s.errors,
    runningAgents(s).length,
    s.turns.filter((t) => t.end !== undefined).length,
    movedOn(s),
    // What the right panel's rule reads (beside.ts).
    JSON.stringify(chatFacts(s)),
    answered(REPORT_TOOL),
    answered('AskUserQuestion'),
  ]
}

export function chatSignal(chat: ChatTab): Signal | null {
  if (chat.state.pending.length > 0) return 'waiting'
  // A sub-agent still at work keeps the chat working, its main turn over or not.
  if (chat.state.status === 'working' || runningAgents(chat.state).length > 0) return 'working'
  return chat.unread ? 'done' : null
}
