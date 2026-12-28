// Messages agents write to each other (src-tauri/src/exchange.rs): the signed block one arrives
// in, read back so the chat shows who wrote it, and the call that sends one with where it is.
import type { Block, ChatState, Turn } from './model'

import { type Provider, PROVIDER_NAMES } from '../model/agents'

export const RELAY_TOOL = 'mcp__logit__relay'
export const SEND_TOOL = 'mcp__logit__chat_send'

export interface Relay {
  /** Its prompt's uuid, in the chat it was written to. */
  id: string
  /** The assistant that wrote it. */
  by: Provider
  /** The chat it comes from, the colour word of its workspace and what that one works on. */
  chat: string
  workspace: string
  task: string
  /** That chat is in this same workspace. */
  beside: boolean
  exchange: string
  /** `note`: nothing goes back by itself; `notice`: no answer will come, and why. */
  kind: 'answer' | 'message' | 'note' | 'notice'
  /** The message it answers. */
  answers: string | null
  about: string
  text: string
}

const KINDS = ['answer', 'message', 'note', 'notice'] as const
const BLOCK = /<relay>\n([\s\S]*?)\n<\/relay>/g

function relayOf(body: string): Relay | null {
  const at = body.indexOf('\n\n')
  // Its first line is the note to the agent.
  const [, ...rows] = (at === -1 ? body : body.slice(0, at)).split('\n')
  const head = new Map(
    rows.map((row): [string, string] => {
      const cut = row.indexOf(': ')
      return [row.slice(0, cut), row.slice(cut + 2)]
    })
  )
  const get = (key: string) => head.get(key) ?? ''
  const kind = KINDS.find((k) => k === get('kind'))
  const by = get('from')
  if (kind === undefined || get('message') === '' || (by !== 'claude' && by !== 'codex'))
    return null
  return {
    about: get('about'),
    answers: get('answers') || null,
    beside: get('beside') === 'yes',
    by,
    chat: get('chat'),
    exchange: get('exchange'),
    id: get('message'),
    kind,
    task: get('task'),
    text: at === -1 ? '' : body.slice(at + 2).trim(),
    workspace: get('workspace'),
  }
}

/** A prompt's own words, and the messages of other agents in it (Codex takes several at once). */
export function splitRelays(message: string): { relays: Relay[]; text: string } {
  if (!message.includes('<relay>')) return { relays: [], text: message }
  const relays: Relay[] = []
  const text = message.replaceAll(BLOCK, (whole, body: string) => {
    const relay = relayOf(body)
    if (relay === null) return whole
    relays.push(relay)
    return ''
  })
  return { relays, text: relays.length === 0 ? text : text.trim() }
}

/** The message a turn is, when another agent wrote it and not the user. */
export function relayIn(turn: Turn): Relay | null {
  const first = turn.blocks[0]
  return first?.kind === 'relay' ? first.relay : null
}

export const relayTurn = (relay: Relay): Turn => ({
  blocks: [{ kind: 'relay', relay }],
  id: relay.id,
  role: 'user',
})

/** What a chat is named after, when another agent's message is its first prompt. */
export function relayTitle(prompt: string): string {
  const { relays, text } = splitRelays(prompt)
  if (text !== '' || !relays[0]) return text
  const { about } = relays[0]
  return about === '' ? relays[0].text : about.charAt(0).toUpperCase() + about.slice(1)
}

/** Who wrote it, in two or three words. */
export const writerOf = (r: Relay) =>
  r.beside || r.workspace === ''
    ? PROVIDER_NAMES[r.by]
    : `${PROVIDER_NAMES[r.by]} in ${r.workspace}`

const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** A call that writes to another agent, once its words are there: shown as what it says. */
export const isRelayCall = (b: Block): b is Block & { kind: 'tool' } =>
  b.kind === 'tool' &&
  (b.name === RELAY_TOOL || b.name === SEND_TOOL) &&
  str(b.input.text).trim() !== ''

/** Where a message sent is: on its way, in the other's chat, taken by it, or not going to be. */
export type SentState = 'delivered' | 'failed' | 'read' | 'sending'

export interface SentRelay {
  text: string
  /** Who it was written to, as its sender names it. */
  to: string
  /** The chat it went to, and the assistant there; empty and null until it is delivered. */
  chat: string
  by: Provider | null
  state: SentState
  why: string
}

/** What the host said of the messages sent (`logit_relay`), by their id. */
export type Relays = Readonly<Record<string, { state: 'failed' | 'read'; why: string }>>

/**
 * Where each message this chat sent is, as far as it knows: the host's word, else what came back
 * for it (all that is left of it once the chat is read from its transcript).
 */
export function sentStates(state: Pick<ChatState, 'relays' | 'turns'>): Relays {
  const back = state.turns.flatMap((t) => {
    const r = relayIn(t)
    if (r === null || r.answers === null) return []
    const failed = r.kind === 'notice'
    const why = failed ? r.text.replace(/^No answer will come\.\s*/, '') : ''
    return [[r.answers, { state: failed ? 'failed' : 'read', why }] as const]
  })
  return { ...Object.fromEntries(back), ...state.relays }
}

const NAMES: Record<string, string> = { claude: 'Claude', codex: 'Codex' }

export function sentRelay(block: Block & { kind: 'tool' }, known: Relays): SentRelay {
  const { input, result, stopped } = block
  let told: Record<string, unknown> = {}
  try {
    told = JSON.parse(result?.text ?? '{}') as Record<string, unknown>
  } catch {
    // A refusal is plain words.
  }
  const asked = str(input.to) || str(input.workspace)
  const base: Omit<SentRelay, 'state'> = {
    by: told.by === 'claude' || told.by === 'codex' ? told.by : null,
    chat: str(told.chat),
    text: str(input.text).trim(),
    to: str(told.to) || (NAMES[asked.toLowerCase()] ?? asked),
    why: '',
  }
  if (result?.isError === true) return { ...base, state: 'failed', why: result.text }
  if (result === undefined)
    return stopped === true
      ? { ...base, state: 'failed', why: 'Stopped before it was sent.' }
      : { ...base, state: 'sending' }
  const at = known[str(told.id)]
  return at ? { ...base, ...at } : { ...base, state: 'delivered' }
}
