import { describe, expect, test } from 'bun:test'

import { handoffText, signedOut, withoutSignInError } from './handoff'
import { type ChatState, replayTranscript } from './model'

const user = (text: string, uuid: string) =>
  JSON.stringify({ message: { content: text, role: 'user' }, type: 'user', uuid })
const assistant = (id: string, content: unknown[]) =>
  JSON.stringify({ message: { content, id, role: 'assistant' }, type: 'assistant', uuid: id })

describe('handoffText', () => {
  test('tells the conversation so far, tool calls on one line', () => {
    const state = replayTranscript([
      user('fix the login', 'u1'),
      assistant('m1', [
        { id: 't1', input: { command: 'bun test' }, name: 'Bash', type: 'tool_use' },
        { text: 'Fixed.', type: 'text' },
      ]),
    ])
    const text = handoffText(state, 'Codex')
    expect(text).toContain('to you (Codex)')
    expect(text).toContain('User: fix the login')
    expect(text).toContain('[Bash: bun test]')
    expect(text).toContain('Assistant: Fixed.')
  })

  test('keeps the end of a long conversation', () => {
    const long = 'x'.repeat(70_000)
    const state = replayTranscript([user(long, 'u1'), user('last words', 'u2')])
    const text = handoffText(state, 'Claude')
    expect(text).toContain('[earlier part left out]')
    expect(text).toContain('User: last words')
    expect(text.length).toBeLessThan(61_000)
  })
})

describe('sign-in errors', () => {
  const expired =
    'Failed to authenticate: this login reached its time limit. Run `claude auth login`.'
  const state: ChatState = {
    ...replayTranscript([user('hello', 'u1'), assistant('m1', [{ text: expired, type: 'text' }])]),
    errors: [expired],
  }

  test('a failed login reads as signed out, another error does not', () => {
    expect(signedOut(state)).toBe(true)
    expect(signedOut({ ...state, errors: ['Codex is not signed in.'] })).toBe(true)
    expect(signedOut({ ...state, errors: ['Overloaded'] })).toBe(false)
    expect(signedOut({ ...state, errors: [] })).toBe(false)
  })

  test('the card replaces the error and the answer repeating it', () => {
    const shown = withoutSignInError(state)
    expect(shown.errors).toEqual([])
    expect(shown.turns.map((t) => t.role)).toEqual(['user'])
  })

  test('a real answer stays', () => {
    const answered = {
      ...replayTranscript([user('hello', 'u1'), assistant('m1', [{ text: 'Hi', type: 'text' }])]),
      errors: [expired],
    }
    expect(withoutSignInError(answered).turns).toHaveLength(2)
  })
})

describe('replay', () => {
  test('a logit_note line marks where the chat moved', () => {
    const state = replayTranscript([
      user('hello', 'u1'),
      JSON.stringify({ text: 'Continued with Codex', type: 'logit_note' }),
      user('again', 'u2'),
    ])
    const notes = state.turns.flatMap((t) => t.blocks).filter((b) => b.kind === 'note')
    expect(notes.map((b) => (b.kind === 'note' ? b.text : ''))).toEqual(['Continued with Codex'])
  })
})
