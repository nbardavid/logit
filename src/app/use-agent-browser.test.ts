import { expect, test } from 'bun:test'

import type { Artifact } from '../model/catalog'

import { pageFor } from './use-agent-browser'

const page = (url: string, chatId = ''): Artifact => ({ at: 0, chatId, title: '', url })
const APP = 'http://localhost:5173/'

test('an agent goes on in its own page of that server', () => {
  const tabs = [page('http://localhost:9000/', 'a'), page(APP, 'a')]
  expect(pageFor(tabs, 'a', undefined, `${APP}orders`)).toBe(APP)
  expect(pageFor(tabs, 'a', 'http://localhost:9000/', undefined)).toBe('http://localhost:9000/')
})

test("another chat's page, or the user's, is never taken elsewhere", () => {
  expect(pageFor([page(APP, 'b')], 'a', undefined, `${APP}orders`)).toBeNull()
  expect(pageFor([page(APP)], 'a', undefined, `${APP}orders`)).toBeNull()
  expect(pageFor([page(APP)], '', undefined, `${APP}orders`)).toBeNull()
})

test('with no address, the local page the user has open is the one meant', () => {
  const tabs = [page('https://claude.ai/artifact/x', 'a'), page(APP)]
  expect(pageFor(tabs, 'a', undefined, undefined)).toBe(APP)
  expect(pageFor([], 'a', APP, undefined)).toBeNull()
})
