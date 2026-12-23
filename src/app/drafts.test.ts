import { describe, expect, test } from 'bun:test'

import { joinDraft } from './drafts'

const image = (data: string) => ({ data, mediaType: 'image/png' })
const add = { images: [image('b')], text: 'Notes' }

describe('joinDraft', () => {
  test('goes after what was written, pictures in the same order', () => {
    expect(joinDraft({ images: [image('a')], text: 'Look: ' }, add)).toEqual({
      grabs: [],
      images: [image('a'), image('b')],
      text: 'Look:\n\nNotes',
    })
    expect(joinDraft({ images: [], text: ' \n' }, add).text).toBe('Notes')
  })
  test('a chip never touches the words, and keeps its place', () => {
    const grab = (name: string) => ({ about: '', kind: 'button', name })
    const draft = { grabs: [grab('a')], images: [], text: '/fix ' }
    expect(joinDraft(draft, { grabs: [grab('b')], images: [], text: '' })).toEqual({
      ...draft,
      grabs: [grab('a'), grab('b')],
    })
  })
  test('a command or a shell line never takes the notes as its own', () => {
    expect(joinDraft({ images: [], text: '!rm x' }, add).text).toBe('Notes\n\n!rm x')
    expect(joinDraft({ images: [], text: '/clear' }, add).text).toBe('Notes\n\n/clear')
  })
})
