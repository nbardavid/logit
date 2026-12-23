import { expect, test } from 'bun:test'

import type { Block } from './model'

import { browserSummary, isLocal, isPointCall, localAddress, POINT_TOOL } from './agent-browser'

test('only the pages of this Mac are local', () => {
  expect(isLocal('http://localhost:5173/pay')).toBe(true)
  expect(isLocal('https://app.localhost')).toBe(true)
  expect(isLocal('http://127.0.0.1:80')).toBe(true)
  expect(isLocal('http://localhost.evil.com/')).toBe(false)
  expect(isLocal('https://example.com/?u=http://localhost')).toBe(false)
})

test('an inline code that is a local address opens, anything else stays code', () => {
  expect(localAddress('localhost:3000/pay')).toBe('http://localhost:3000/pay')
  expect(localAddress('http://localhost:3000')).toBe('http://localhost:3000')
  expect(localAddress('curl localhost:3000')).toBeNull()
  expect(localAddress('localhost')).toBeNull()
  expect(localAddress('src/app.tsx:42')).toBeNull()
})

test("a browser call says the page and what was done, in the page's words", () => {
  const steps = [
    { do: 'click', target: 'Pay' },
    { do: 'click', target: 'e12' },
    { do: 'eval', text: 'document.title' },
    { do: 'press', text: 'Enter' },
    { do: 'read' },
  ]
  expect(browserSummary({ steps, url: 'http://localhost:5173/' })).toBe(
    'localhost:5173 · click Pay · click · eval · press Enter · read'
  )
  expect(browserSummary({})).toBe('')
})

test('a point that was refused is a tool row, not a place to look at', () => {
  const call = (isError?: boolean): Block => ({
    id: 'p',
    input: { target: 'Pay' },
    json: '',
    kind: 'tool',
    name: POINT_TOOL,
    ...(isError !== undefined && { result: { isError, text: '' } }),
  })
  expect(isPointCall(call())).toBe(true)
  expect(isPointCall(call(false))).toBe(true)
  expect(isPointCall(call(true))).toBe(false)
})
