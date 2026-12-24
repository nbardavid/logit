import { expect, test } from 'bun:test'

import type { Report } from '../model/report'

import { settle } from './use-reports'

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
