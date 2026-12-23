import { expect, test } from 'bun:test'

import { joined, type PageInput, sender } from './use-chrome-page'

const mouse = (event: string, x: number, dy = 0) =>
  ({
    button: 'none',
    buttons: 0,
    clicks: 0,
    dy,
    event,
    kind: 'mouse',
    modifiers: 0,
    x,
    y: 0,
  }) as PageInput

test('moves and scrolls join, presses never do', () => {
  let all: PageInput[] = []
  for (const i of [mouse('mouseMoved', 1), mouse('mouseMoved', 2)]) all = joined(all, i)
  expect(all).toMatchObject([{ x: 2 }])
  for (const i of [mouse('mouseWheel', 2, 10), mouse('mouseWheel', 2, 5)]) all = joined(all, i)
  expect(all).toMatchObject([{ x: 2 }, { dy: 15 }])
  for (const i of [mouse('mousePressed', 2), mouse('mousePressed', 2)]) all = joined(all, i)
  expect(all).toHaveLength(4)
})

test('one batch at a time, in order', async () => {
  const sent: string[][] = []
  let free = () => {}
  const send = sender(async (inputs) => {
    sent.push(inputs.map((i) => (i.kind === 'text' ? i.text : '')))
    await new Promise<void>((done) => (free = done))
  })
  for (const text of ['a', 'b', 'c']) send({ kind: 'text', text })
  expect(sent).toEqual([['a']])
  free()
  await Bun.sleep(1)
  expect(sent).toEqual([['a'], ['b', 'c']])
})
