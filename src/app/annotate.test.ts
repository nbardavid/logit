import { describe, expect, test } from 'bun:test'

import { annotated } from '../report/blocks/zoom'
import { notesText } from './annotate'

const pin = (text: string, x = 0.421, y = 0.17) => ({ text, x, y })

describe('notes on a screen', () => {
  const zoom = {
    files: [{ after: 'shots/a.png', before: 'shots/b.png', caption: 'The menu' }],
    side: 'after' as const,
    step: 0,
    steps: [
      { after: 'data:a', before: 'data:b', caption: 'The menu' },
      { after: 'data:c', caption: 'Settings' },
    ],
  }
  test('each screen annotated comes once, in order, without its empty pins', () => {
    const shots = annotated(zoom, {
      '0:after': [pin('Too tight'), pin('  ')],
      '0:before': [pin('')],
      '1:after': [pin('Fine')],
    })
    expect(shots).toEqual([
      {
        caption: 'The menu',
        file: 'shots/a.png',
        pins: [pin('Too tight')],
        side: 'after',
        url: 'data:a',
      },
      { caption: 'Settings', pins: [pin('Fine')], url: 'data:c' },
    ])
  })
  test('read as a numbered list, with places only when no picture goes along', () => {
    const shot = {
      caption: 'The menu',
      file: 'shots/a.png',
      pins: [pin('Too tight\n here'), pin('Wrong word', 1, 0)],
      side: 'after' as const,
      url: 'data:a',
    }
    expect(notesText(shot, false)).toBe(
      'Notes on “The menu” (after, shots/a.png):\n1. Too tight here\n2. Wrong word'
    )
    expect(notesText({ caption: 'Settings', pins: [pin('Fine')], url: 'data:c' }, true)).toBe(
      'Notes on “Settings”:\n1. (42% across, 17% down) Fine'
    )
  })
})
