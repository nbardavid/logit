// A chat moving to the other assistant (Claude ↔ Codex) mid-way: what the new one is told of
// the conversation so far, and what says an assistant is signed out.

import type { ChatState, Turn } from './model'

import { grabLabel } from './grab'
import { writerOf } from './relay'

/** How much of the conversation the new assistant reads: its end, when it is longer. */
const HANDOFF_CHARS = 60_000
/** A tool call's input, at most. */
const INPUT_CHARS = 200

function brief(input: Record<string, unknown>): string {
  const main = ['command', 'file_path', 'path', 'pattern', 'url', 'description', 'prompt']
    .map((k) => input[k])
    .find((v): v is string => typeof v === 'string')
  const text = (main ?? JSON.stringify(input)).replaceAll(/\s+/g, ' ').trim()
  return text.length > INPUT_CHARS ? `${text.slice(0, INPUT_CHARS)}…` : text
}

function turnLines(turn: Turn): string[] {
  const who = turn.role === 'user' ? 'User' : 'Assistant'
  return turn.blocks.flatMap((b) => {
    switch (b.kind) {
      case 'text': {
        return b.text.trim() === '' ? [] : [`${who}: ${b.text.trim()}`]
      }
      case 'command': {
        return [`User ran /${b.name}${b.args === '' ? '' : ` ${b.args}`}`]
      }
      case 'shell': {
        return [`User ran in the shell: ${b.command}`]
      }
      case 'tool': {
        return [`[${b.name}: ${brief(b.input)}]${b.result?.isError === true ? ' (failed)' : ''}`]
      }
      case 'note': {
        return [`(${b.text})`]
      }
      case 'grabs': {
        return b.grabs.map((g) => `[The user pointed at: ${grabLabel(g)}]\n${g.about}`)
      }
      case 'relay': {
        return [`Another agent (${writerOf(b.relay)}) wrote: ${b.relay.text}`]
      }
      case 'image': {
        return [`${who}: [an image]`]
      }
      case 'output':
      case 'thinking': {
        return []
      }
    }
  })
}

/**
 * What the assistant a chat moves to reads before its first prompt: the conversation so far,
 * each prompt and answer in full, each tool call as one line.
 */
export function handoffText(state: ChatState, to: string): string {
  let body = state.turns.flatMap(turnLines).join('\n\n')
  if (body.length > HANDOFF_CHARS) body = `[earlier part left out]\n\n${body.slice(-HANDOFF_CHARS)}`
  return [
    `The user moved this chat to you (${to}) from another assistant, in logit. Here is the`,
    'conversation so far, tool calls shortened to one line. Carry on from where it is; the',
    'files it changed are in the working tree as it left them.',
    '',
    body,
  ].join('\n')
}

/** Words that say the assistant has nobody signed in, or a login it can no longer use. */
const SIGNED_OUT =
  /failed to authenticate|claude auth login|run \/login|not logged in|oauth token has expired|invalid api key|codex is not signed in|codex login/i

/** The chat's last error says its assistant is signed out: a sign-in, not an error, fixes it. */
export function signedOut(state: ChatState): boolean {
  const error = state.errors.at(-1)
  return error !== undefined && SIGNED_OUT.test(error)
}

/**
 * The chat as shown while signed out: the card says it once, so the error and Claude's answer
 * repeating it go.
 */
export function withoutSignInError(state: ChatState): ChatState {
  const last = state.turns.at(-1)
  const echo =
    last?.role === 'assistant' &&
    last.blocks.length > 0 &&
    last.blocks.every((b) => b.kind === 'text' && SIGNED_OUT.test(b.text))
  if (!echo) return { ...state, errors: [] }
  // The exchange keeps its end (how long it took) on the prompt.
  const turns = state.turns.slice(0, -1)
  const prompt = turns.at(-1)
  if (prompt && last.end) turns[turns.length - 1] = { ...prompt, end: last.end }
  return { ...state, errors: [], turns }
}
