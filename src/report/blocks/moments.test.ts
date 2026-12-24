import { describe, expect, test } from 'bun:test'

import { beat, filmTime, type Moment, momentAt, momentsOf, readingTime, stillOf } from './moments'

const NOTES = [
  { at: 2, text: 'You ask for a refund button.' },
  { at: 8, text: 'It asks one question, with a picture of each answer.' },
  { at: 9, text: 'You pick one.' },
]

/** The moment at `i`, which must be there. */
function nth(moments: Moment[], i: number): Moment {
  const moment = moments.at(i)
  if (moment === undefined) throw new Error(`no moment ${i}`)
  return moment
}

describe('moments', () => {
  const moments = momentsOf(NOTES, 20)
  const short = nth(moments, 1)

  test('the first stands from the first picture, the last to the end', () => {
    expect(moments.map((m) => [m.from, m.to])).toEqual([
      [0, 8],
      [8, 9],
      [9, 20],
    ])
  })

  test('a moment shorter than its note is held for what is missing', () => {
    const last = nth(moments, 2)
    expect(short.end - short.start).toBeCloseTo(readingTime(short.text))
    expect(short.end - short.start).toBeGreaterThan(3)
    // The one after starts later for who watches, at its own place in the film.
    expect(last.start).toBe(short.end)
    expect(last.from).toBe(9)
  })

  test('which one is current, and where the film then is', () => {
    expect(momentAt(moments, 0)).toBe(0)
    expect(momentAt(moments, 7.9)).toBe(0)
    expect(momentAt(moments, 8)).toBe(1)
    expect(momentAt(moments, 999)).toBe(2)
    expect(filmTime(short, 8.5)).toBe(8.5)
    // Held: the picture stays at the moment's end.
    expect(filmTime(short, 11)).toBe(9)
    expect(momentAt(moments, stillOf(short))).toBe(1)
  })

  test('notes out of order or past the end still draw', () => {
    const odd = momentsOf([{ at: 30, text: 'Late.' }, ...NOTES], 20)
    expect(odd.map((m) => m.text).at(-1)).toBe('Late.')
    expect(odd.every((m) => m.to >= m.from && m.end > m.start)).toBe(true)
    expect(momentsOf([], 20)).toEqual([])
  })

  test('before its length is known, each still has its time', () => {
    expect(momentsOf(NOTES, 0).every((m) => m.end > m.start)).toBe(true)
  })
})

describe('playing', () => {
  /** Plays to the end at 60 beats a second, with a film that runs only when it is let. */
  const watch = (length: number, real = length) => {
    const moments = momentsOf(NOTES, length)
    const seen = moments.map(() => 0)
    let film = 0
    let watched = 0
    for (let n = 0; n < 60 * 90; n++) {
      const next = beat(moments, watched, 1 / 60, film, film >= real)
      const now = momentAt(moments, watched)
      seen[now] = (seen[now] ?? 0) + 1 / 60
      expect(next.watched).toBeGreaterThanOrEqual(watched - 0.001)
      ;({ watched } = next)
      if (next.over) return { film, moments, seen, watched }
      if (!next.held) film = Math.min(real, film + 1 / 60)
    }
    throw new Error('it never ended')
  }

  test('every note is on screen long enough to read', () => {
    const { film, moments, seen, watched } = watch(20)
    for (const [i, m] of moments.entries())
      expect(seen[i] ?? 0).toBeGreaterThan(readingTime(m.text) - 0.15)
    expect(film).toBeGreaterThan(19.9)
    expect(watched).toBe(nth(moments, -1).end)
  })

  test('a film that stops short of its length still ends', () => {
    expect(watch(20, 19.7).film).toBeCloseTo(19.7)
  })
})
