import { expect, test } from 'bun:test'

import { fitted } from './motion'

const room = { height: 600, left: 100, top: 50, width: 1000 }

test('a picture enlarged lands whole and centred in its room', () => {
  expect(fitted({ height: 1000, width: 2000 }, room)).toEqual({
    height: 500,
    left: 100,
    top: 100,
    width: 1000,
  })
})

test('and never larger than itself', () => {
  expect(fitted({ height: 100, width: 200 }, room)).toEqual({
    height: 100,
    left: 500,
    top: 300,
    width: 200,
  })
})
