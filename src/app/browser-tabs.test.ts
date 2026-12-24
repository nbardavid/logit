import { expect, test } from 'bun:test'

import type { Artifact } from '../model/catalog'

import {
  addressFor,
  afterClose,
  browserId,
  browserTabs,
  closeSurface,
  matchArtifacts,
  openSurface,
  pageCap,
  pageFor,
  readSurfaces,
  republished,
  shownSurfaces,
  shownView,
  surfaceOf,
  withPageTitles,
} from './browser-tabs'

const art = (url: string, at: number, closed = false): Artifact => ({
  at,
  chatId: 'c',
  closed,
  title: url,
  url,
})

test('tabs are the open artifacts, newest first', () => {
  expect(browserTabs(undefined)).toEqual([])
  expect(browserTabs([art('a', 1), art('b', 3), art('c', 2, true)]).map((a) => a.url)).toEqual([
    'b',
    'a',
  ])
})

test('closing the page on screen moves right, else left, else to the empty Artifacts view', () => {
  const tabs = [art('a', 3), art('b', 2), art('c', 1)]
  expect(afterClose({ browser: 'b' }, tabs, 'b')).toEqual({ browser: 'c' })
  expect(afterClose({ browser: 'c' }, tabs, 'c')).toEqual({ browser: 'b' })
  expect(afterClose({ browser: 'a' }, [art('a', 1)], 'a')).toBe('artifacts')
})

test('closing a tab that is not on screen leaves the view alone', () => {
  const tabs = [art('a', 2), art('b', 1)]
  expect(afterClose({ browser: 'a' }, tabs, 'b')).toEqual({ browser: 'a' })
  expect(afterClose('checks', tabs, 'b')).toBe('checks')
})

test('what shows: checks need a PR; Artifacts opens the last page seen, else the newest', () => {
  const tabs = [art('b', 2), art('a', 1)]
  expect(shownView('checks', false, tabs, null)).toBe('changes')
  expect(shownView('checks', true, tabs, null)).toBe('checks')
  expect(shownView({ browser: 'a' }, false, tabs, null)).toEqual({ browser: 'a' })
  expect(shownView('artifacts', false, tabs, 'a')).toEqual({ browser: 'a' })
  expect(shownView('artifacts', false, tabs, null)).toEqual({ browser: 'b' })
  expect(shownView('artifacts', false, tabs, 'gone')).toEqual({ browser: 'b' })
  expect(shownView({ browser: 'gone' }, true, tabs, null)).toEqual({ browser: 'b' })
  expect(shownView('report', false, tabs, null)).toBe('changes')
  expect(shownView('report', false, tabs, null, true)).toBe('report')
  expect(shownView('artifacts', false, [], 'a')).toBe('artifacts')
  expect(shownView({ browser: 'gone' }, false, [], null)).toBe('artifacts')
})

test('a page id is stable per url and fits a webview label', () => {
  const id = browserId('https://claude.ai/artifact/Q7qKRZLjujn7avFRs7C3Bv')
  expect(id).toMatch(/^[a-z0-9]{1,24}$/)
  expect(browserId('https://claude.ai/artifact/Q7qKRZLjujn7avFRs7C3Bv')).toBe(id)
  expect(browserId('https://claude.ai/artifact/other')).not.toBe(id)
})

test('a live publish of a known url is a republish (closed tabs count)', () => {
  const list = [art('a', 1), art('b', 2, true)]
  expect(republished(list, 'a')).toBe(true)
  expect(republished(list, 'b')).toBe(true)
  expect(republished(list, 'c')).toBe(false)
  expect(republished(undefined, 'a')).toBe(false)
})

test("a tab shows Claude's title, else the page's current one, never stored", () => {
  const titled = { ...art('a', 1), title: 'Flow' }
  const untitled = { ...art('b', 1), title: '' }
  const titles = { [browserId('a')]: 'Claude', [browserId('b')]: 'Release notes' }
  expect(withPageTitles([titled, untitled], titles).map((a) => a.title)).toEqual([
    'Flow',
    'Release notes',
  ])
  expect(withPageTitles([untitled], {})[0]?.title).toBe('')
})

test('a page never leaves the chat less than 420px', () => {
  // 1000px window, 221px of sidebar: 358px at most for the page.
  expect(pageCap(1000, 221)).toBe(358)
  expect(pageCap(1440, 0)).toBe(1019)
  expect(pageCap(600, 300)).toBe(0)
})

test('the artifact list filters by title or chat, any case, keeping the order', () => {
  const list = [
    { ...art('a', 3), chatId: 'c1', title: 'Worktrees: one per workspace' },
    { ...art('b', 2), chatId: 'c2', title: 'Quota windows' },
    { ...art('c', 1), chatId: 'c1', title: '' },
  ]
  const chatOf = (a: Artifact) => (a.chatId === 'c1' ? 'Port the menus' : 'Release notes')
  expect(matchArtifacts(list, '', chatOf).map((a) => a.url)).toEqual(['a', 'b', 'c'])
  expect(matchArtifacts(list, 'QUOTA', chatOf).map((a) => a.url)).toEqual(['b'])
  expect(matchArtifacts(list, 'menus', chatOf).map((a) => a.url)).toEqual(['a', 'c'])
  expect(matchArtifacts(list, ' artifact ', chatOf).map((a) => a.url)).toEqual(['c'])
})

test('opening a surface adds its tab at the end, or shows the one already open', () => {
  const none = { active: null, open: [] }
  const git = openSurface(none, 'git')
  expect(git).toEqual({ active: 'git', open: ['git'] })
  expect(openSurface(git, 'pr')).toEqual({ active: 'pr', open: ['git', 'pr'] })
  expect(openSurface({ active: 'pr', open: ['git', 'pr'] }, 'git')).toEqual({
    active: 'git',
    open: ['git', 'pr'],
  })
  expect(openSurface(git, 'git')).toBe(git)
})

test('closing the tab on screen hands over to its right, else its left, else none', () => {
  const three = { active: 'pr', open: ['git', 'pr', 'report'] } as const
  expect(closeSurface({ ...three, open: [...three.open] }, 'pr')).toEqual({
    active: 'report',
    open: ['git', 'report'],
  })
  expect(closeSurface({ active: 'report', open: ['git', 'report'] }, 'report')).toEqual({
    active: 'git',
    open: ['git'],
  })
  expect(closeSurface({ active: 'git', open: ['git'] }, 'git')).toEqual({ active: null, open: [] })
  expect(closeSurface({ active: 'git', open: ['git', 'pr'] }, 'pr')).toEqual({
    active: 'git',
    open: ['git'],
  })
})

test('the Report tab shows only while there is a report', () => {
  const s = { active: 'report' as const, open: ['git' as const, 'report' as const] }
  expect(shownSurfaces(s, true)).toBe(s)
  expect(shownSurfaces(s, false)).toEqual({ active: 'git', open: ['git'] })
})

test('surfaces read back from storage keep only what is valid', () => {
  expect(readSurfaces(null)).toEqual({ active: null, open: [] })
  expect(readSurfaces({ open: 'git' })).toEqual({ active: null, open: [] })
  expect(readSurfaces({ active: 'pr', open: ['git', 'pr', 'nope', 'pr'] })).toEqual({
    active: 'pr',
    open: ['git', 'pr'],
  })
  expect(readSurfaces({ active: 'gone', open: ['browser'] })).toEqual({
    active: 'browser',
    open: ['browser'],
  })
})

test('each view lives in its surface', () => {
  expect(surfaceOf('changes')).toBe('git')
  expect(surfaceOf('checks')).toBe('pr')
  expect(surfaceOf('report')).toBe('report')
  expect(surfaceOf('artifacts')).toBe('browser')
  expect(surfaceOf({ browser: 'a' })).toBe('browser')
})

test('an address bar opens what is typed: an address, a local server, else a search', () => {
  expect(addressFor('  ')).toBeNull()
  expect(addressFor('https://claude.ai/x')).toBe('https://claude.ai/x')
  expect(addressFor('HTTP://example.com')).toBe('HTTP://example.com')
  expect(addressFor('github.com/nbardavid')).toBe('https://github.com/nbardavid')
  expect(addressFor('localhost:3000/a')).toBe('http://localhost:3000/a')
  expect(addressFor('127.0.0.1:5173')).toBe('http://127.0.0.1:5173')
  expect(addressFor('example.dev:8080')).toBe('https://example.dev:8080')
  expect(addressFor('how to center a div')).toBe(
    'https://www.google.com/search?q=how%20to%20center%20a%20div'
  )
  expect(addressFor('README.md is')).toBe('https://www.google.com/search?q=README.md%20is')
})

// The page an agent works in.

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
