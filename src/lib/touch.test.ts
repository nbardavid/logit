import { expect, test } from 'bun:test'

import { beyond } from '../report/blocks/zoom'
import { swipeAxis } from './touch'

test('a swipe is sideways or down, never up', () => {
  expect(swipeAxis(30, 10)).toBe('x')
  expect(swipeAxis(-30, 10)).toBe('x')
  expect(swipeAxis(4, 20)).toBe('down')
  expect(swipeAxis(4, -20)).toBeNull()
})

test('swiping goes through both sides of a pair, then to the next step', () => {
  const steps = [
    { after: 'b', before: 'a', caption: 'One' },
    { after: 'c', caption: 'Two' },
  ]
  const at = (step: number, side: 'before' | 'after') => ({ side, step, steps })
  const place = (z: ReturnType<typeof beyond>) => z && `${z.step}:${z.side}`
  expect(place(beyond(steps, at(0, 'before'), 1))).toBe('0:after')
  expect(place(beyond(steps, at(0, 'after'), 1))).toBe('1:after')
  expect(beyond(steps, at(1, 'after'), 1)).toBeNull()
  expect(place(beyond(steps, at(1, 'after'), -1))).toBe('0:after')
  expect(place(beyond(steps, at(0, 'after'), -1))).toBe('0:before')
  expect(beyond(steps, at(0, 'before'), -1)).toBeNull()
})
