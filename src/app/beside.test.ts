import { describe, expect, test } from 'bun:test'

import type { Block, ChatState, Permission, Turn } from '../chat/model'
import type { Artifact } from '../model/catalog'

import { BROWSER_TOOL, POINT_TOOL } from '../chat/agent-browser'
import { REPORT_TOOL } from '../chat/reports'
import {
  beside,
  type ChatFacts,
  chatFacts,
  type Facts,
  type Hands,
  type Moment,
  momentsOf,
} from './beside'

const PAGE = 'http://localhost:5173/pay'
const ART = 'https://claude.ai/code/artifact/abc-1'

// The chat's facts, read from its turns.

const user = (id: string, text = 'go'): Turn => ({
  blocks: [{ kind: 'text', text }],
  id,
  role: 'user',
})
const call = (
  id: string,
  name: string,
  input: Record<string, unknown> = {},
  text = 'ok'
): Block => ({
  id,
  input,
  json: '',
  kind: 'tool',
  name,
  result: { isError: false, text },
})
const agent = (blocks: Block[], end?: 'done' | 'stopped'): Turn => ({
  blocks,
  id: `a-${blocks.length}`,
  role: 'assistant',
  ...(end && { end: { costUsd: 0, durationMs: 0, stopped: end === 'stopped' } }),
})
const ask = (toolUseId: string): Permission => ({
  description: null,
  input: {},
  requestId: `req-${toolUseId}`,
  suggestions: [],
  toolName: 'AskUserQuestion',
  toolUseId,
})
const read = (
  turns: Turn[],
  more: Partial<Pick<ChatState, 'pending' | 'queued' | 'status'>> = {}
) => chatFacts({ pending: [], queued: [], status: 'idle', turns, ...more })

const point = (id: string, url?: string) =>
  call(id, POINT_TOOL, { target: 'Pay', ...(url !== undefined && { url }) })

describe('what the chat says', () => {
  test('a point in flight already shows; without an address, on the last page named', () => {
    const drove = call('t1', BROWSER_TOOL, { url: PAGE })
    const flying: Block = {
      id: 't2',
      input: { target: 'Pay' },
      json: '',
      kind: 'tool',
      name: POINT_TOOL,
    }
    const facts = read([user('u'), agent([drove, flying])], { status: 'working' })
    expect(facts).toMatchObject({
      shown: { kind: 'point', url: PAGE },
      since: 't1',
      worked: PAGE,
      working: true,
    })
  })

  test('a refused call shows nothing', () => {
    const failed: Block = {
      id: 't',
      input: { target: 'x', url: PAGE },
      json: '',
      kind: 'tool',
      name: POINT_TOOL,
      result: { isError: true, text: 'no' },
    }
    expect(read([user('u'), agent([failed], 'done')])).toMatchObject({ shown: null, worked: null })
  })

  test("the user's next message starts over, waiting its turn or not", () => {
    const before = [user('u'), agent([point('t', PAGE)], 'done')]
    expect(read(before).shown).not.toBeNull()
    expect(read([...before, user('u2')]).shown).toBeNull()
    expect(read(before, { queued: [user('u2')] })).toMatchObject({ finished: false, shown: null })
  })

  test('a note of the app or a `!` command is not a message', () => {
    const before = [user('u'), agent([point('t', PAGE)], 'done')]
    const note: Turn = { blocks: [{ kind: 'note', text: 'Model → Opus' }], id: 'n', role: 'user' }
    expect(read([...before, note]).shown).not.toBeNull()
  })

  test('an answer starts over too', () => {
    const turns = [user('u'), agent([point('t', PAGE), call('q', 'AskUserQuestion')])]
    expect(read(turns, { status: 'working' })).toMatchObject({ shown: null, since: null })
  })

  test('a question waiting is no work, and no end', () => {
    const q: Block = { id: 'q', input: {}, json: '', kind: 'tool', name: 'AskUserQuestion' }
    const facts = read([user('u'), agent([q])], { pending: [ask('q')], status: 'working' })
    expect(facts).toMatchObject({ finished: false, question: 'req-q', working: false })
  })

  test('stopped by the user, nothing is finished', () => {
    expect(read([user('u'), agent([], 'done')]).finished).toBe(true)
    expect(read([user('u'), agent([], 'stopped')]).finished).toBe(false)
  })

  test('the last thing shown counts: a page then the report, or the other way', () => {
    const report = call('r', REPORT_TOOL)
    const art = call('a', 'Artifact', {}, `Published: ${ART}`)
    expect(read([user('u'), agent([point('t', PAGE), report])]).shown).toEqual({ kind: 'report' })
    expect(read([user('u'), agent([report, art])]).shown).toEqual({ kind: 'artifact', url: ART })
  })
})

// What the facts bring.

const pages: Artifact[] = [
  { at: 2, chatId: 'c', title: '', url: PAGE },
  { at: 1, chatId: 'c', title: 'Notes', url: ART },
]
const quiet: ChatFacts = {
  finished: false,
  question: null,
  reported: false,
  shown: null,
  since: 't1',
  worked: null,
  working: false,
}
const text = [{ kind: 'text' as const, text: 'x' }]
const facts = (chat: Partial<ChatFacts> | null, more: Partial<Facts> = {}): Facts => ({
  brokenPage: null,
  chat: chat && { ...quiet, ...chat },
  chatId: 'c',
  merged: false,
  pages,
  readyPr: null,
  report: null,
  servers: [],
  ...more,
})
const POINTED = { shown: { kind: 'point' as const, url: PAGE } }
const FAILED = [{ detail: 'port 3000', name: 'web', port: 3000, status: 'failed' as const }]
const free: Hands = { arriving: false, busy: 'no', closed: [], holds: null, kept: null }
const page = { browser: PAGE }
const shows = (f: Facts, was: Moment | null = null, hands: Partial<Hands> = {}) =>
  beside(f, was, { ...free, ...hands })
/** What a moment is on screen as, to go on from. */
const up = (f: Facts) => {
  const { shown } = shows(f)
  if (shown === null) throw new Error('nothing came')
  return shown
}

describe('each moment', () => {
  test('the agent works: nothing, even in a page', () => {
    expect(shows(facts({ worked: PAGE, working: true })).shown).toBeNull()
  })

  test('it shows something: the page', () => {
    const f = facts({ ...POINTED, working: true })
    expect(shows(f).shown).toMatchObject({ view: page, why: 'show' })
  })

  test('it asks: the page pointed at, else its report, else the page worked in, else nothing', () => {
    const q = { question: 'r1' }
    const asking = { sections: { plan: text }, state: 'question' as const }
    expect(shows(facts({ ...q, ...POINTED })).shown).toMatchObject({ view: page, why: 'question' })
    expect(
      shows(facts({ ...q, reported: true, worked: PAGE }, { report: asking })).shown?.view
    ).toBe('report')
    expect(shows(facts({ ...q, worked: PAGE })).shown?.view).toEqual(page)
    expect(shows(facts(q)).shown).toBeNull()
    // A report from before the question, or with nothing to read, says nothing about it.
    expect(shows(facts(q, { report: asking })).shown).toBeNull()
    expect(
      shows(facts({ ...q, reported: true }, { report: { sections: {}, state: 'question' } })).shown
    ).toBeNull()
  })

  test('it finished: what it showed, its review, the page it worked in, its result', () => {
    const end = { finished: true }
    const review = { sections: { result: text }, state: 'review' as const }
    expect(shows(facts({ ...end, ...POINTED })).shown).toMatchObject({ view: page, why: 'result' })
    expect(
      shows(
        facts(
          { ...end, reported: true, shown: { kind: 'report' }, worked: PAGE },
          { report: review }
        )
      ).shown?.view
    ).toBe('report')
    expect(shows(facts({ ...end, worked: PAGE })).shown?.view).toEqual(page)
    expect(shows(facts({ ...end, shown: { kind: 'artifact', url: ART } })).shown?.view).toEqual({
      browser: ART,
    })
    expect(
      shows(facts({ ...end, reported: true }, { report: { ...review, state: 'done' } })).shown?.view
    ).toBe('report')
    // An answer in words: the chat is enough.
    expect(shows(facts(end, { report: review })).shown).toBeNull()
  })

  test('a page whose server is down is no result', () => {
    const servers = [{ detail: null, name: 'web', port: 5173, status: 'stopped' as const }]
    expect(shows(facts({ finished: true, worked: PAGE }, { servers })).shown).toBeNull()
  })

  test('a server or a page breaks: the error, until it is fixed', () => {
    const server = facts({}, { servers: FAILED })
    expect(shows(server).shown).toMatchObject({ view: 'servers', why: 'broken' })
    expect(shows(facts({}), up(server)).shown).toBeNull()
    const broke = facts({}, { brokenPage: { error: 'boom', url: PAGE } })
    expect(shows(broke).shown).toMatchObject({ view: page, why: 'broken' })
    expect(shows(facts({}), up(broke)).shown).toBeNull()
  })

  test('at work, the agent breaks things on its way: marked, and up at the end if still broken', () => {
    const busy = facts({ working: true }, { servers: FAILED })
    expect(shows(busy)).toMatchObject({ mark: { view: 'servers' }, shown: null })
    expect(shows(facts({}, { servers: FAILED })).shown?.view).toBe('servers')
    // Up already, it stays while the agent fixes it.
    expect(shows(busy, up(facts({}, { servers: FAILED }))).shown?.view).toBe('servers')
  })

  test('a server starting again keeps its error up, until it runs', () => {
    const was = up(facts({}, { servers: FAILED }))
    const at = (status: 'starting' | 'ready') =>
      facts({}, { servers: FAILED.map((s) => ({ ...s, detail: null, status })) })
    expect(shows(at('starting'), was).shown).toEqual(was)
    expect(shows(at('ready'), was).shown).toBeNull()
    // Never on its own: starting is not broken.
    expect(shows(at('starting')).shown).toBeNull()
  })

  test('the PR is ready: it stays until it is merged, on a terminal too', () => {
    const ready = facts(null, { readyPr: 12 })
    expect(shows(ready).shown).toEqual({ key: 'pr:12', view: 'checks', why: 'pr' })
    const was = up(ready)
    expect(shows(facts({ working: true }, { readyPr: 12 }), was).shown?.why).toBe('pr')
    expect(shows(facts({ working: true }, { readyPr: 12 })).shown).toBeNull()
    expect(shows(facts({}), was).shown).toBeNull()
  })
})

describe('the page stays while the work goes on', () => {
  const kept = up(facts({ finished: true, worked: PAGE }))
  const next = { since: null, working: true }

  test('the next message, or the answer, leaves it up', () => {
    expect(shows(facts(next), kept, { kept })).toEqual({ mark: null, shown: kept })
    expect(shows(facts(next), kept, { busy: 'chat', kept }).shown).toEqual(kept)
    const asked = up(facts({ question: 'q', ...POINTED }))
    expect(shows(facts(next), asked, { kept: asked }).shown).toEqual(asked)
    // Coming back to the workspace meanwhile too.
    expect(shows(facts(next), null, { arriving: true, kept }).shown).toEqual(kept)
  })

  test('the task page stays too, while there is one', () => {
    const report = { sections: { plan: text }, state: 'working' as const }
    const plan: Moment = { key: 'question:q', section: 'plan', view: 'report', why: 'question' }
    expect(shows(facts(next, { report }), plan, { kept: plan }).shown).toEqual(plan)
    expect(shows(facts(next), plan, { kept: plan }).shown).toBeNull()
  })

  test('something else to show takes its place; an error fixed gives it back', () => {
    const art = facts({ ...next, shown: { kind: 'artifact', url: ART } })
    expect(shows(art, kept, { kept }).shown?.view).toEqual({ browser: ART })
    const down = up(facts({}, { servers: FAILED }))
    expect(shows(facts({}), down, { kept }).shown).toEqual(kept)
  })

  test('something breaks at work: marked, the page still up', () => {
    const broke = facts(next, { servers: FAILED })
    expect(shows(broke, kept, { kept })).toMatchObject({
      mark: { view: 'servers' },
      shown: kept,
    })
  })

  test('its server restarting under the agent does not take it away', () => {
    const servers = [{ detail: null, name: 'web', port: 5173, status: 'starting' as const }]
    expect(shows(facts(next, { servers }), kept, { kept }).shown).toEqual(kept)
    expect(shows(facts({}, { servers }), kept, { kept }).shown).toBeNull()
  })

  test('closed, its page gone, or the PR merged: it goes', () => {
    expect(shows(facts(next), kept, { closed: [kept.key], kept })).toEqual({
      mark: null,
      shown: null,
    })
    expect(shows(facts(next, { pages: [] }), kept, { kept }).shown).toBeNull()
    expect(shows(facts({}, { merged: true }), kept, { kept }).shown).toBeNull()
  })

  test('a page merely worked in still does not come at work', () => {
    expect(shows(facts({ worked: PAGE, working: true })).shown).toBeNull()
  })
})

describe('two at once', () => {
  test('question, broken, PR, result, show: in that order', () => {
    const all = facts(
      { finished: true, ...POINTED },
      { brokenPage: { error: 'x', url: PAGE }, readyPr: 3, servers: FAILED }
    )
    expect(momentsOf(all).map((m) => m.why)).toEqual(['broken', 'broken', 'pr', 'result', 'show'])
    expect(
      shows(facts({ question: 'q', ...POINTED }, { readyPr: 3, servers: FAILED })).shown?.why
    ).toBe('question')
  })

  test('the first one over, the next takes its place', () => {
    const both = facts({ question: 'q', ...POINTED }, { readyPr: 3 })
    expect(shows(facts({}, { readyPr: 3 }), up(both)).shown?.why).toBe('pr')
  })

  test('at work on more, what the agent shows comes before the PR left up', () => {
    const was = up(facts({}, { readyPr: 3 }))
    expect(shows(facts({ ...POINTED, working: true }, { readyPr: 3 }), was).shown?.why).toBe('show')
  })

  test('the same page for another reason does not move, even while the user is busy', () => {
    const was = up(facts({ ...POINTED, working: true }))
    const next = facts({ ...POINTED, finished: true })
    expect(shows(next, was, { busy: 'panel' }).shown).toMatchObject({ view: page, why: 'result' })
  })
})

describe('manners', () => {
  const ready = facts({}, { readyPr: 3 })

  test('the user types or reads back: it waits, marked, then comes if still true', () => {
    const held = shows(ready, null, { busy: 'chat' })
    expect(held).toMatchObject({ mark: { why: 'pr' }, shown: null })
    expect(shows(ready).shown?.why).toBe('pr')
    expect(shows(facts({})).shown).toBeNull()
  })

  test('typing in the chat, what is over still goes; nothing takes its place yet', () => {
    const was = up(facts({ question: 'q', ...POINTED }))
    expect(shows(ready, was, { busy: 'chat' })).toMatchObject({ mark: { why: 'pr' }, shown: null })
  })

  test('at work in the panel, nothing goes nor changes under their hands', () => {
    const was = up(facts({ finished: true, worked: PAGE }))
    expect(shows(facts({}), was, { busy: 'panel' })).toEqual({ mark: null, shown: was })
    expect(shows(ready, was, { busy: 'panel' })).toMatchObject({ mark: { why: 'pr' }, shown: was })
  })

  test('something more important waits too while they are busy', () => {
    const was = up(facts({ ...POINTED, finished: true }))
    const next = facts({ ...POINTED, finished: true }, { readyPr: 3 })
    expect(shows(next, was, { busy: 'chat' })).toMatchObject({
      mark: { why: 'pr' },
      shown: { view: page },
    })
  })

  test('what the user opened stays; the rest is a mark', () => {
    const holds = { view: 'changes' as const }
    expect(shows(ready, null, { holds })).toMatchObject({ mark: { why: 'pr' }, shown: null })
    // What they already look at needs none.
    expect(shows(ready, null, { holds: { view: 'checks' } }).mark).toBeNull()
  })

  test('what they closed does not come back for the same reason', () => {
    expect(shows(ready, null, { closed: ['pr:3'] })).toMatchObject({
      mark: { why: 'pr' },
      shown: null,
    })
    expect(shows(facts({}, { readyPr: 4 }), null, { closed: ['pr:3'] }).shown?.key).toBe('pr:4')
  })

  test('closed by a click in the panel, it goes at once', () => {
    const was = momentsOf(ready)[0] ?? null
    expect(shows(ready, was, { busy: 'panel', closed: ['pr:3'] }).shown).toBeNull()
  })

  test('a page closed while the agent works does not come back as its result', () => {
    const f = facts({ ...POINTED, working: true })
    const closed = momentsOf(f).map((m) => m.key)
    expect(shows(facts({ ...POINTED, finished: true }), null, { closed }).shown).toBeNull()
    // The next message, another stretch: a page it shows then comes.
    expect(shows(facts({ ...POINTED, since: 't9' }), null, { closed }).shown).not.toBeNull()
  })

  test('arriving, it shows as it stands, busy or not', () => {
    expect(shows(ready, null, { arriving: true, busy: 'chat' }).shown?.why).toBe('pr')
  })
})
