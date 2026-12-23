import { expect, test } from 'bun:test'

import { initialChat, reduceLine } from './model'
import { seenImages } from './seen'

test('images a tool gave Claude are kept with its result, each shown once', () => {
  const use = (id: string, name: string, input: object) => ({ id, input, name, type: 'tool_use' })
  const got = (id: string, content: unknown, logitSeen?: string[]) =>
    JSON.stringify({
      message: { content: [{ content, logitSeen, tool_use_id: id, type: 'tool_result' }] },
      type: 'user',
    })
  const png = { source: { data: 'QUJD', media_type: 'image/png', type: 'base64' }, type: 'image' }
  const lines = [
    JSON.stringify({
      message: {
        content: [
          use('a', 'Read', { file_path: '/w/shots/a.png' }),
          use('b', 'mcp__chrome-devtools__take_screenshot', { format: 'png' }),
          use('c', 'Bash', { command: 'ls' }),
        ],
        id: 'm',
      },
      type: 'assistant',
    }),
    // As the host names it, live and in a kept transcript; then as an older host sends it.
    got('a', '', ['seen:ab.png']),
    got('b', [{ text: 'Took it', type: 'text' }, png], ['seen:ab.png']),
    got('c', 'a.png'),
  ]
  let state = initialChat
  for (const l of lines) state = reduceLine(state, l)
  const blocks = state.turns[0]?.blocks ?? []
  expect(seenImages(blocks, '/w')).toEqual([
    { caption: 'shots/a.png', src: 'seen:ab.png' },
    { caption: 'Take screenshot', src: 'data:image/png;base64,QUJD' },
  ])
  expect(blocks[1]?.kind === 'tool' && blocks[1].result?.text).toBe('Took it')
  expect(blocks[2]?.kind === 'tool' && blocks[2].result).toEqual({ isError: false, text: 'a.png' })
})
