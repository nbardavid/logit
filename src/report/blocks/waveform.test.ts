import { expect, test } from 'bun:test'

import { barsPath, clock, peaksOf } from './waveform'

test('peaks are the loudest point of each part, the loudest of all at 1', () => {
  expect(peaksOf([0.1, -0.5, 0.25, 0], 2)).toEqual([1, 0.5])
  expect(peaksOf([0, 0, 0], 3)).toEqual([0, 0, 0])
  // Fewer samples than parts: every part still has one.
  expect(peaksOf([1, 0.5], 4)).toEqual([1, 1, 0.5, 0.5])
})

test('bars fill the width on whole pixels; without peaks, a line of dots', () => {
  expect(barsPath([1, 0.5], 6, 28)).toBe('M0 0h2v28h-2zM4 7h2v14h-2z')
  expect(barsPath(null, 6, 28)).toBe('M0 13h2v2h-2zM4 13h2v2h-2z')
  // A width that is no multiple of 4: the last bar still ends on the edge.
  expect(barsPath(null, 9, 28)).toBe('M0 13h2v2h-2zM7 13h2v2h-2z')
  expect(barsPath([1], 0, 28)).toBe('')
})

test('times read as a player says them', () => {
  expect([0, 7.9, 750, 3723].map(clock)).toEqual(['0:00', '0:07', '12:30', '1:02:03'])
})
