import { expect, test } from 'bun:test'

import { perObject } from './per-object'

test('an object is read once, another one on its own', () => {
  let reads = 0
  const size = perObject((list: readonly number[]) => {
    reads += 1
    return list.length
  })
  const list = [1, 2]
  expect([size(list), size(list), size([1])]).toEqual([2, 2, 1])
  expect(reads).toBe(2)
})

test('nothing is an answer too', () => {
  let reads = 0
  const none = perObject((_of: object): string | undefined => {
    reads += 1
    return
  })
  const o = {}
  none(o)
  none(o)
  expect(reads).toBe(1)
})
