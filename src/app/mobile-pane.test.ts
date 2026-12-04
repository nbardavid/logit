import { describe, expect, test } from 'bun:test'

import { lastSeenLabel, pairToken, relayError } from './mobile-pane'

test('pairToken is the code URL’s last part', () => {
  expect(pairToken('https://relay.example.com/#p=ROOM.PUB-key_x.TOK3n')).toBe('TOK3n')
})

describe('relayError', () => {
  test('accepts https and local http with a port, or nothing', () => {
    expect(relayError('')).toBeNull()
    expect(relayError('https://relay.example.com')).toBeNull()
    expect(relayError('https://relay.example.com/')).toBeNull()
    expect(relayError('http://localhost:8787')).toBeNull()
    expect(relayError('http://127.0.0.1:8787')).toBeNull()
  })
  test('refuses the rest', () => {
    expect(relayError('relay.example.com')).not.toBeNull()
    expect(relayError('http://relay.example.com')).not.toBeNull()
    expect(relayError('http://localhost')).not.toBeNull()
    expect(relayError('https://relay.example.com/app')).not.toBeNull()
  })
})

describe('lastSeenLabel', () => {
  const now = 10_000_000_000
  test('says when', () => {
    expect(lastSeenLabel(null, now)).toBe('Never connected')
    expect(lastSeenLabel(now - 30_000, now)).toBe('Last seen just now')
    expect(lastSeenLabel(now - 12 * 60_000, now)).toBe('Last seen 12 min ago')
    expect(lastSeenLabel(now - 3 * 3_600_000, now)).toBe('Last seen 3 h ago')
    expect(lastSeenLabel(now - 2 * 86_400_000, now)).toBe('Last seen 2 days ago')
    expect(lastSeenLabel(now - 86_400_000, now)).toBe('Last seen 1 day ago')
  })
})
