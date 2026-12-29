import { expect, test } from 'bun:test'

import type { Turn } from '../chat/model'

import { type ChatEnd, joinTurns, keptState, stateOf } from './chat-tail'

const turn = (id: string, text = id): Turn => ({
  blocks: [{ kind: 'text', text }],
  id,
  role: 'assistant',
})
const ids = (turns: readonly Turn[]) => turns.map((t) => t.id).join('')

test('earlier turns go before those on screen, which stay as they are', () => {
  const live = turn('d', 'still being written')
  // The prompt being answered (b) is kept at the top of what was cut after it.
  const joined = joinTurns(
    ['a', 'b', 'c', 'd'].map((t) => turn(t)),
    [turn('b'), live, turn('e')]
  )
  expect(ids(joined)).toBe('abcde')
  expect(joined[3]).toBe(live)
})

test('a chat read again keeps what was scrolled up to, and forgets one that was cleared', () => {
  expect(ids(joinTurns([turn('a'), turn('b')], [turn('b'), turn('c')]))).toBe('abc')
  expect(ids(joinTurns([turn('a'), turn('b')], [turn('x')]))).toBe('x')
  expect(ids(joinTurns([], [turn('x')]))).toBe('x')
  // Only the prompt being answered is shared: what came right after it is not here.
  const cut = [turn('p'), turn('y')]
  expect(ids(joinTurns([turn('a'), turn('p'), turn('b')], cut, true))).toBe('py')
  expect(ids(joinTurns([turn('a'), turn('p'), turn('y')], cut, true))).toBe('apy')
  // An echo the Mac never had does not come back.
  expect(ids(joinTurns([turn('a'), turn('echo')], [turn('a'), turn('b')]))).toBe('ab')
})

test('a call left open in the older part is over', () => {
  const call: Turn = {
    blocks: [{ id: 't1', input: {}, json: '', kind: 'tool', name: 'Bash' }],
    id: 'call',
    role: 'assistant',
  }
  const [first] = joinTurns([call, turn('b')], [turn('b')])
  expect(first?.blocks[0]).toMatchObject({ stopped: true })
})

test('a kept chat shows its turns and asks nothing', () => {
  const end: ChatEnd = {
    before: [JSON.stringify({ message: { content: 'hello' }, type: 'user', uuid: 'u1' })],
    historyLen: 1,
    live: true,
    more: false,
    replay: [
      JSON.stringify({
        request: { subtype: 'can_use_tool', tool_name: 'Bash' },
        request_id: 'q',
        type: 'control_request',
      }),
    ],
  }
  expect(stateOf(end).pending).toHaveLength(1)
  const kept = keptState(end, false)
  expect(kept.pending).toHaveLength(0)
  expect(kept.status).toBe('idle')
  expect(ids(kept.turns)).toBe('u1')
})
