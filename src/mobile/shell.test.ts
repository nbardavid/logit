import { describe, expect, test } from 'bun:test'

import type { Catalog, Workspace } from '../model/catalog'

import { inward, restOf, settles } from './drag'
import {
  codeStep,
  firstTab,
  homeScreenFirst,
  hostSignals,
  isIos,
  listSections,
  pushAllowed,
  showInstall,
  statusLine,
  withLeaving,
  workspaceTabs,
} from './model'

const IOS_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
const ANDROID_CHROME =
  'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'

describe('the platform pick', () => {
  test('iOS Safari gets the install steps, Android pairs now', () => {
    const pick = (ua: string, standalone: boolean) =>
      codeStep('#p=room.key.tok', homeScreenFirst(ua, 5, standalone))
    expect(pick(IOS_SAFARI, false)).toBe('install')
    expect(pick(IOS_SAFARI, true)).toBe('pair')
    expect(pick(ANDROID_CHROME, false)).toBe('pair')
    expect(pick(ANDROID_CHROME, true)).toBe('pair')
  })
  test('Android may ask for notifications from a tab, iOS only once installed', () => {
    expect(pushAllowed(false, false)).toBe(true)
    expect(pushAllowed(true, false)).toBe(false)
    expect(pushAllowed(true, true)).toBe(true)
  })
  test('Install logit shows only with Chrome’s offer, outside the installed app', () => {
    expect(showInstall(true, false)).toBe(true)
    expect(showInstall(false, false)).toBe(false)
    expect(showInstall(true, true)).toBe(false)
  })
})

describe('a page opened from the code', () => {
  test('pairs at once, except in Safari on an iPhone', () => {
    expect(codeStep('#p=room.key.tok', false)).toBe('pair')
    // Safari's pairing would not reach the Home Screen app: only the steps, the code unspent.
    expect(codeStep('#p=room.key.tok', true)).toBe('install')
    expect(codeStep('', true)).toBe('none')
    expect(codeStep('', false)).toBe('none')
  })
})

const ws = (id: string, projectId: string, extra: Partial<Workspace> = {}): Workspace => ({
  base: 'main',
  branch: `logit/${id}`,
  createdAt: 0,
  id,
  name: id,
  path: `/w/${id}`,
  projectId,
  ...extra,
})

const catalog: Catalog = {
  chats: [],
  projects: [
    { id: 'p1', lastOpenedAt: 0, name: 'logit', path: '/p1' },
    { id: 'p2', lastOpenedAt: 0, name: 'rainhub', path: '/p2' },
  ],
  workspaces: [
    ws('amber', 'p1'),
    ws('teal', 'p1'),
    ws('violet', 'p1', { paused: true }),
    ws('coral', 'p2'),
    ws('sage', 'p2', { parentWorkspace: 'coral' }),
    ws('moss', 'p2'),
  ],
}

describe('the list', () => {
  test('orders needs first', () => {
    const unread = { moss: true, sage: true, teal: true }
    const { groups, needs } = listSections(catalog, unread)
    // Sidebar order across projects: teal (logit) before sage and moss (rainhub).
    expect(needs.map((w) => w.id)).toEqual(['teal', 'sage', 'moss'])
    // What needs the user is not listed a second time in its project.
    expect(groups.map((g) => g.rows.map((r) => r.ws.id))).toEqual([['amber'], ['coral']])
    expect(groups.map((g) => g.parked.map((r) => r.ws.id))).toEqual([['violet'], []])
  })

  test('keeps sub-workspaces under their parent', () => {
    const { groups } = listSections(catalog, {})
    const rainhub = groups[1]?.rows.map((r) => [r.ws.id, r.depth])
    expect(rainhub).toEqual([
      ['coral', 0],
      ['sage', 1],
      ['moss', 0],
    ])
  })

  test('a parked workspace never needs the user', () => {
    const { groups, needs } = listSections(catalog, { violet: true })
    expect(needs).toEqual([])
    expect(groups[0]?.parked.map((r) => r.ws.id)).toEqual(['violet'])
  })

  test("reads each workspace's signal from the host's list", () => {
    const signals = hostSignals(
      {
        ...catalog,
        chats: [
          {
            createdAt: 0,
            effort: '',
            id: 'c1',
            model: '',
            sessionId: null,
            title: 'a',
            workspaceId: 'amber',
          },
          {
            createdAt: 0,
            effort: '',
            id: 'c2',
            model: '',
            sessionId: null,
            title: 'b',
            workspaceId: 'amber',
          },
          {
            createdAt: 0,
            effort: '',
            id: 'c3',
            model: '',
            sessionId: null,
            title: 'c',
            workspaceId: 'teal',
          },
        ],
      },
      [
        { alive: true, historyLen: 0, id: 'c1', unread: false, waiting: false, working: true },
        { alive: true, historyLen: 0, id: 'c2', unread: false, waiting: true, working: false },
        { alive: true, historyLen: 0, id: 'c3', unread: true, waiting: false, working: false },
      ]
    )
    expect(signals.amber).toBe('waiting')
    expect(signals.teal).toBe('done')
    expect(signals.coral).toBeNull()
  })
})

describe('the status line', () => {
  test('shows_offline_state', () => {
    const at = new Date(2026, 11, 4, 14, 2).getTime()
    const now = new Date(2026, 11, 4, 16, 30).getTime()
    expect(statusLine({ offline: at }, now)?.text).toBe('Mac unreachable since 14:02')
  })

  test('names the day when it was not today', () => {
    const at = new Date(2026, 11, 3, 9, 5).getTime()
    const now = new Date(2026, 11, 4, 8, 0).getTime()
    expect(statusLine({ offline: at }, now)?.text).toBe('Mac unreachable since 3 Dec, 09:05')
  })

  test('says nothing while online', () => {
    expect(statusLine('online', 0)).toBeNull()
    expect(statusLine({ offline: null }, 0)?.text).toBe('Mac unreachable')
    expect(statusLine('connecting', 0)?.text).toBe('Connecting to your Mac…')
    expect(statusLine('online', 0, false)?.text).toBe('No internet connection')
  })
})

describe('a workspace', () => {
  const chats = [
    { id: 'c1', title: 'Fix the boat screens' },
    { id: 'c2', title: 'Review' },
  ]

  test('report tab leads when a page exists', () => {
    expect(workspaceTabs(true, chats.slice(0, 1)).map((t) => t.label)).toEqual(['Report', 'Chat'])
    expect(workspaceTabs(false, chats.slice(0, 1)).map((t) => t.label)).toEqual(['Chat'])
    // Several chats: each by its title.
    expect(workspaceTabs(true, chats).map((t) => t.label)).toEqual([
      'Report',
      'Fix the boat screens',
      'Review',
    ])
  })

  test('opens on the chat that waits, else on the page', () => {
    const tabs = workspaceTabs(true, chats)
    expect(firstTab(tabs, 'c2')).toBe('chat:c2')
    expect(firstTab(tabs, null)).toBe('report')
    expect(firstTab(workspaceTabs(false, []), null)).toBe('chat:new')
  })
})

test('tells iOS apart', () => {
  expect(isIos('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)', 5)).toBe(true)
  expect(isIos('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5)).toBe(true)
  expect(isIos('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0)).toBe(false)
  expect(isIos('Mozilla/5.0 (Linux; Android 15; Pixel 8)', 5)).toBe(false)
})

describe('a row that leaves the list', () => {
  test('stays after the one it followed until it has folded', () => {
    expect(withLeaving(['a', 'b', 'c'], ['a', 'c'])).toEqual(['a', 'b', 'c'])
    expect(withLeaving(['a', 'b', 'c'], ['b', 'c'])).toEqual(['a', 'b', 'c'])
    expect(withLeaving(['a', 'b', 'c', 'd'], ['a', 'd'])).toEqual(['a', 'b', 'c', 'd'])
  })
  test('the new order is the Mac’s', () => {
    expect(withLeaving(['a', 'b'], ['b', 'a', 'n'])).toEqual(['b', 'a', 'n'])
    expect(withLeaving([], ['a'])).toEqual(['a'])
  })
})

describe('a panel let go', () => {
  test('goes to the nearer side when put down, where it was thrown otherwise', () => {
    expect(settles(0.6, 0)).toBe(true)
    expect(settles(0.4, 0)).toBe(false)
    expect(settles(0.2, 0.003)).toBe(true)
    expect(settles(0.8, -0.003)).toBe(false)
  })
  test('a throw keeps its pace within bounds', () => {
    expect(restOf(0.5, 0)).toBe(260)
    expect(restOf(0.5, 0.05)).toBe(120)
    expect(restOf(1, 0.001)).toBe(260)
  })
  test('each edge opens towards the middle of the screen', () => {
    const size = { h: 400, w: 200 }
    expect(inward('left', 100, 0, size)).toBe(0.5)
    expect(inward('right', -100, 0, size)).toBe(0.5)
    expect(inward('bottom', 0, 100, size)).toBe(-0.25)
  })
})
