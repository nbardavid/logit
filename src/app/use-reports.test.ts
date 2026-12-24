import { expect, test } from 'bun:test'

import type { Report } from '../model/report'

import { lacksImages, samePage, settle } from './use-reports'

const report = (at: number): Report => ({
  at,
  chatId: 'c',
  sections: {},
  state: 'ready',
  summary: '',
  title: 't',
  workspaceId: 'w',
})

test('a read that answers clears the error and the loading', () => {
  expect(settle(report(1))).toEqual({ error: null, loading: false, report: report(1) })
  expect(settle(null).report).toBe(null)
})

test('a page read again and not written since stays the same object', () => {
  const page = report(1)
  expect(samePage(page, report(1))).toBe(page)
  expect(samePage(page, report(2))?.at).toBe(2)
  expect(samePage(page, null)).toBe(null)
})

test('a page listed without its images waits for its own read', () => {
  const screens = (step: object) => ({ plan: [{ kind: 'screens', steps: [step] }] })
  expect(lacksImages(screens({ caption: 'Today' }))).toBe(true)
  expect(lacksImages(screens({ after: 'shot://localhost/?path=a.png', caption: '' }))).toBe(false)
  expect(lacksImages({ left: ['merge'] })).toBe(false)
  const bare = { ...report(1), sections: screens({ caption: 'Today' }) } as Report
  const whole = report(1)
  expect(samePage(bare, whole)).toBe(whole)
})
