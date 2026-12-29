import { expect, test } from 'bun:test'

import { earlier, FIRST, firstShown, joinedAbove, PAGE } from './use-window'

test('a long chat opens on its last exchanges', () => {
  expect(firstShown(null, 0)).toBe(0)
  expect(firstShown(null, FIRST)).toBe(0)
  expect(firstShown(null, 100)).toBe(100 - FIRST)
})

test('once fixed, the start stays: new exchanges extend the window at the end', () => {
  expect(firstShown(80, 103)).toBe(80)
  expect(firstShown(80, 50)).toBe(50)
})

test('scrolling up brings the page before, down to the first exchange', () => {
  expect(earlier(80)).toBe(80 - PAGE)
  expect(earlier(PAGE - 1)).toBe(0)
})

test('older exchanges read later join above without moving the window', () => {
  expect(joinedAbove(['a', 'b', 'c'], 'c')).toBe(2)
  expect(joinedAbove(['a', 'b'], 'a')).toBe(0)
  // Another conversation (cleared): nothing to keep in place.
  expect(joinedAbove(['x'], 'a')).toBe(0)
})
