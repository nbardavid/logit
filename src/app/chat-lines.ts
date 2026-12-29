// The lines a chat is made of, as the host streams them and as its transcript keeps them.
import { invoke } from '@tauri-apps/api/core'

import type { ChatRecord } from '../model/catalog'

import { type Provider, PROVIDER_NAMES, providerOf } from '../model/agents'

/** The host's mark between a chat's replay and what happens from now on. */
export function isLive(line: string): boolean {
  try {
    return (
      line.includes('logit_live') && (JSON.parse(line) as { type?: unknown }).type === 'logit_live'
    )
  } catch {
    return false
  }
}

/** The host's word that the chat's Claude has ended. */
export function isExit(line: string): boolean {
  try {
    return (
      line.includes('logit_exit') && (JSON.parse(line) as { type?: unknown }).type === 'logit_exit'
    )
  } catch {
    return false
  }
}

/** The host's word that it stopped the chat's idle Claude to save memory (`logit_sleep`). */
export function isSleep(line: string): boolean {
  try {
    return (
      line.includes('logit_sleep') &&
      (JSON.parse(line) as { type?: unknown }).type === 'logit_sleep'
    )
  } catch {
    return false
  }
}

/**
 * A prompt a window sent (`logit_sent`), with its text; null for any other line, and for the
 * host's own (its `/compact` has no uuid: nobody wrote it).
 */
export function sentPrompt(line: string): { text: string; uuid: string } | null {
  if (!line.includes('logit_sent')) return null
  try {
    const m = JSON.parse(line) as {
      type?: string
      message?: { type?: string; uuid?: string; message?: { content?: unknown } }
    }
    const sent = m.message
    if (m.type !== 'logit_sent' || sent?.type !== 'user' || typeof sent.uuid !== 'string')
      return null
    const content = sent.message?.content
    const parts = Array.isArray(content) ? (content as { text?: unknown }[]) : [{ text: content }]
    const text = parts.map((c) => (typeof c.text === 'string' ? c.text : '')).join('')
    return { text, uuid: sent.uuid }
  } catch {
    return null
  }
}

/**
 * A chat's transcript lines: `chat_history` sends the window raw bytes, joined by newlines, and
 * the phone (whose link carries JSON) the lines themselves.
 */
export async function readHistory(sessionId: string, workspaceId: string): Promise<string[]> {
  const raw = await invoke<ArrayBuffer | string[]>('chat_history', { sessionId, workspaceId })
  if (Array.isArray(raw) && (raw.length === 0 || typeof raw[0] === 'string')) return raw
  const text = new TextDecoder().decode(raw as ArrayBuffer)
  return text === '' ? [] : text.split('\n')
}

/** Which assistant ran a session: Codex's ids say so (`codex.rs`). */
const sessionProvider = (session: string): Provider =>
  session.startsWith('codex-') ? 'codex' : 'claude'

/**
 * What a chat said before it moved to the other assistant: each earlier session's transcript,
 * each followed by the line saying where it went on (`logit_note`).
 */
export async function earlierLines(record: ChatRecord): Promise<string[]> {
  const earlier = record.earlier ?? []
  const read = await Promise.all(
    earlier.map(async (s) => readHistory(s, record.workspaceId).catch(() => []))
  )
  return read.flatMap((lines, i) => [
    ...lines,
    JSON.stringify({ text: wentOn(record, i), type: 'logit_note' }),
  ])
}

/** Where a chat went on after its `i`th earlier session. */
export function wentOn(record: ChatRecord, i: number): string {
  const next = record.earlier?.[i + 1]
  const provider = next === undefined ? providerOf(record.model) : sessionProvider(next)
  return `Continued with ${PROVIDER_NAMES[provider]}`
}

/** A sub-agent's line, which `chat_history` appends after the session's own (`logitAgent`). */
function isAgentLine(line: string): boolean {
  try {
    return 'logitAgent' in (JSON.parse(line) as object)
  } catch {
    return false
  }
}

/** How many lines of the session's own transcript there are: what the host counts from. */
export const historyLength = (history: readonly string[]) =>
  history.filter((l) => !isAgentLine(l)).length

/**
 * The transcript as it was when the host started Claude: its first `len` lines of its own, then
 * the sub-agents'. Cutting the whole list would let sub-agent lines push the cut past the
 * start, and the host's replay would add those messages again, out of place.
 */
export function historyBefore(history: readonly string[], len: number): string[] {
  const own = history.filter((l) => !isAgentLine(l))
  return [...own.slice(0, len), ...history.filter(isAgentLine)]
}

/** Hands a `cancel_async_message` answer to whoever asked for it. */
export function settleUnqueue(line: string, waiting: Map<string, (cancelled: boolean) => void>) {
  try {
    const m = JSON.parse(line) as {
      type?: string
      response?: { request_id?: string; response?: { cancelled?: unknown } }
    }
    if (m.type !== 'control_response') return
    waiting.get(m.response?.request_id ?? '')?.(m.response?.response?.cancelled === true)
  } catch {
    // Not JSON: not an answer.
  }
}
