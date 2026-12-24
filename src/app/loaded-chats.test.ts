import { expect, test } from 'bun:test'

import { keptLoaded } from './loaded-chats'

test('chats stay loaded by how recent and how long they are, the last few whatever happens', () => {
  const ids = Array.from({ length: 40 }, (_, i) => `c${i}`)
  expect(keptLoaded(ids, () => 1000)).toEqual(ids.slice(0, 24))
  expect(keptLoaded(ids, () => 20_000_000)).toEqual(ids.slice(0, 6))
})
