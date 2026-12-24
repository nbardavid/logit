import { expect, test } from 'bun:test'

import { earlier, FIRST, firstShown, PAGE } from './use-window'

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
