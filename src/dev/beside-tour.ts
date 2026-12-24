// `?beside`: a fake agent goes through every moment that brings something beside the chat
// (src/app/beside.ts), at a natural pace, in a workspace of its own. The user's part plays by
// itself after a while (their messages, their answer, the merge), or sooner when whoever watches
// does it: type, scroll up or work in the panel to see it hold back.
import { emit } from '@tauri-apps/api/event'

import type { ServerRun } from '../app/use-servers'
import type { Catalog } from '../model/catalog'
import type { Report } from '../model/report'
import type { ReportBlock, ScreensBlock } from '../report/blocks/types'

import { browserId } from '../app/browser-tabs'
import { BROWSER_TOOL, POINT_TOOL } from '../chat/agent-browser'
import { REPORT_TOOL } from '../chat/reports'
import { askWindow } from './agent-browser'
import {
  assistant,
  GIT_BRANCH,
  GIT_STATUS,
  initAnswer,
  LIVE,
  PRS,
  result,
  sent,
  streamedReply,
  systemInit,
  toolResult,
  TREES,
} from './fixtures'
import { answeredText, stepsAt } from './reports'
import { setServerRun } from './servers'

export const TOUR_CHAT = 'chat-beside'
const WS = 'ws-beside'
const PATH = `${TREES}/mint`
const PAGE = `${location.origin}/src/dev/checkout.html`

/** How long the watcher has to do the user's part before it plays by itself. */
const READ = 5500

export function withTour(catalog: Catalog, now: number): Catalog {
  GIT_STATUS[PATH] = [
    { path: 'src/checkout/pay-button.tsx', staged: false, status: 'M', unstaged: true },
  ] as (typeof GIT_STATUS)[string]
  GIT_BRANCH[PATH] = {
    ahead: 0,
    behind: 0,
    branch: 'fix/double-charge',
    remote: true,
    upstream: true,
  }
  return {
    ...catalog,
    chats: [
      {
        activeAt: now,
        createdAt: now - 60_000,
        effort: 'high',
        id: TOUR_CHAT,
        model: 'opus',
        sessionId: 'session-beside',
        title: 'Charge once per order',
        workspaceId: WS,
      },
      ...catalog.chats,
    ],
    workspaces: [
      {
        base: 'origin/main',
        branch: 'fix/double-charge',
        createdAt: now - 60_000,
        id: WS,
        name: 'mint',
        path: PATH,
        projectId: 'p-logit',
        setup: null,
      },
      ...catalog.workspaces,
    ],
  }
}

export const TOUR_HOSTED = {
  alive: true,
  historyLen: 0,
  id: TOUR_CHAT,
  unread: false,
  waiting: false,
  working: true,
}

/** What the host replays: grows as it goes. */
export const TOUR_LINES = [
  initAnswer(TOUR_CHAT),
  systemInit('session-beside', 'claude-opus-5-5'),
  sent('tour-1', 'Two quick clicks on Pay charge the card twice. Can you fix it?'),
  LIVE,
]

const QUESTION = {
  header: 'Pay button',
  multiSelect: false,
  options: [
    {
      description: 'It greys out and turns: the wait is seen.',
      label: 'Lock the button (Recommended)',
    },
    { description: 'Nothing to press again, more room taken.', label: 'Show a paying screen' },
  ],
  question: 'What should the customer see while their card is charged?',
}

/** The checkout as a mockup: its button, or a screen in its place. */
function mockup(kind: 'today' | 'locked' | 'screen'): string {
  const button = { locked: 'Paying…', screen: '', today: 'Pay $48' }[kind]
  const fill = kind === 'locked' ? '#8ea0e4' : '#3454d1'
  const text = (x: number, y: number, s: string, more = '') =>
    `<text x="${x}" y="${y}" font-size="13" fill="#17202e" ${more}>${s}</text>`
  const body =
    kind === 'screen'
      ? `<circle cx="160" cy="98" r="15" fill="none" stroke="#dbe1ea" stroke-width="3"/><path d="M160 83a15 15 0 0 1 15 15" fill="none" stroke="#3454d1" stroke-width="3"/>${text(160, 142, 'Charging your card…', 'text-anchor="middle"')}`
      : `${text(28, 62, 'Ceramic mug, sand')}${text(292, 62, '$28', 'text-anchor="end"')}${text(28, 88, 'Coffee beans, 250 g')}${text(292, 88, '$14', 'text-anchor="end"')}${text(28, 122, 'Total', 'font-weight="600"')}${text(292, 122, '$48', 'text-anchor="end" font-weight="600"')}<rect x="16" y="152" width="288" height="36" rx="9" fill="${fill}"/><text x="160" y="175" font-size="13" font-weight="600" fill="#fff" text-anchor="middle">${button}</text>`
  return `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400" viewBox="0 0 320 200" font-family="-apple-system, system-ui, sans-serif"><rect width="320" height="200" fill="#f5f7fb"/>${text(16, 26, 'Checkout', 'font-weight="600"')}<rect x="16" y="38" width="288" height="102" rx="9" fill="#fff"/>${body}</svg>`
  )}`
}

const PLAN: ReportBlock[] = [
  {
    kind: 'screens',
    steps: [
      { after: mockup('locked'), before: mockup('today'), caption: 'Lock the button' },
      { after: mockup('screen'), before: mockup('today'), caption: 'Show a paying screen' },
    ],
  } satisfies ScreensBlock,
]
const STEPS = ['Find the double charge', 'Mockups', 'Fix', 'Try it', 'Pull request']

const wait = async (ms: number) => new Promise((done) => setTimeout(done, ms))

/** What the watcher did themselves: a message, or an answer. */
let theirs: ((said: string) => void) | null = null
/** Messages sent while the agent works: its next turn. */
const early: string[] = []
/** A message from the composer; true when the tour takes it. */
export function tourHears(said: string) {
  if (theirs === null) early.push(said)
  else theirs(said)
}

/** The watcher does it, or `play` does after `ms`; never while they write. */
async function user(ms: number, play: () => void): Promise<string | null> {
  const first = early.shift()
  if (first !== undefined) return first
  return new Promise((done) => {
    const finish = (said: string | null) => {
      clearInterval(clock)
      theirs = null
      done(said)
    }
    let left = ms
    const clock = setInterval(() => {
      const writing = [...document.querySelectorAll('textarea')].some((t) => t.value.trim() !== '')
      const reading = document.querySelector('[data-reading-back]') !== null
      if (!writing && !reading) left -= 250
      if (left > 0) return
      play()
      finish(null)
    }, 250)
    theirs = finish
  })
}

const onPage = (then: (page: Document) => void) => {
  const frame = document.querySelector<HTMLIFrameElement>(`iframe[data-page="${browserId(PAGE)}"]`)
  if (frame?.contentDocument) then(frame.contentDocument)
}
const pageSays = (broke: string | null) =>
  void emit('browser-hint', { hint: { broke }, id: browserId(PAGE) })

/** The project's one server, which serves the page. */
const server = (
  status: 'starting' | 'ready' | 'failed',
  detail: string | null = null
): ServerRun => ({
  apps: [
    {
      detail,
      name: 'web',
      optional: false,
      port: Number(location.port),
      status,
      term: `srv-${WS}-web`,
      url: location.origin,
    },
  ],
  cwd: PATH,
  prepareTerm: null,
  preparing: false,
  projectId: 'p-logit',
  slot: 1,
  workspaceId: WS,
})

let playing = false

/** Plays it once: the host's chats (the turn on or off) and pages, and the chat's channel. */
export async function playTour(
  chats: { id: string; working: boolean }[],
  reports: Record<string, Report>,
  say: (line: string) => void
) {
  if (playing) return
  playing = true
  let n = 0
  const working = (on: boolean) => {
    const hosted = chats.find((c) => c.id === TOUR_CHAT)
    if (hosted) hosted.working = on
  }
  const put = (line: string) => {
    TOUR_LINES.splice(-1, 0, line)
    say(line)
  }
  const tell = async (text: string) => {
    for (const line of streamedReply(`m-tour-${++n}`, text)) {
      put(line)
      await wait(38)
    }
  }
  const run = async (name: string, input: object, answer: string, ms = 900) => {
    const id = `tour-tool-${++n}`
    put(assistant(`m-${id}`, [{ id, input, name, type: 'tool_use' }]))
    await wait(ms)
    put(toolResult(id, answer))
  }
  const ask = async (name: string, input: object, op: 'browser' | 'point') => {
    const id = `tour-tool-${++n}`
    put(assistant(`m-${id}`, [{ id, input, name, type: 'tool_use' }]))
    const answer = await askWindow({ chatId: TOUR_CHAT, op, workspaceId: WS, ...input })
    const said = answer.steps?.map((s, i) => `${i + 1}. ${s.text ?? ''}`).join('\n') ?? 'ok'
    put(toolResult(id, answer.error ?? said, answer.error !== undefined))
  }
  const edit = async (from: string, to: string) => {
    await run(
      'Edit',
      { file_path: `${PATH}/src/checkout/pay-button.tsx`, new_string: to, old_string: from },
      'The file has been updated.'
    )
    await wait(700)
  }
  let page: Report = {
    at: Date.now(),
    chatId: TOUR_CHAT,
    sections: {
      progress: stepsAt(STEPS, 0),
      ticket: [{ kind: 'text', paragraphs: ['Two quick clicks on Pay charge the card twice.'] }],
      understood: [
        {
          kind: 'context',
          problem: 'The button stays live while the card is charged: a second click pays again.',
        },
      ],
    },
    state: 'working',
    summary: 'Two quick clicks on Pay charge the card twice.',
    title: 'Charge once per order',
    workspaceId: WS,
  }
  const report = async (at: number, change: Partial<Report>, sections: Report['sections'] = {}) => {
    page = {
      ...page,
      ...change,
      at: Date.now(),
      sections: { ...page.sections, progress: stepsAt(STEPS, at), ...sections },
    }
    reports[WS] = page
    await run(REPORT_TOOL, { state: page.state }, `Saved on the task’s page (${page.state}).`, 300)
  }
  const end = () => {
    put(result(0.031, 14_000))
    working(false)
  }
  /** The user's next message, then the turn it starts. */
  const message = async (text: string, ms = READ) => {
    const uuid = `tour-user-${++n}`
    await user(ms, () => put(sent(uuid, text)))
    working(true)
    await wait(900)
  }

  setServerRun(server('ready'))
  await wait(1200)

  // It works: nothing beside the chat, not even for the page it works in.
  await tell('Let me see what two clicks do today.')
  await run('Read', { file_path: `${PATH}/src/checkout/pay-button.tsx` }, 'const [paid, setPaid]…')
  await ask(BROWSER_TOOL, { steps: [{ do: 'read' }], url: PAGE }, 'browser')
  await wait(600)

  // It shows something: the page, on the right place.
  await tell(
    'Found it. Here is the button: nothing stops a second click while the card is charged.'
  )
  await ask(
    POINT_TOOL,
    { note: 'It stays live while the card is charged.', target: 'Pay $48', url: PAGE },
    'point'
  )
  await tell('I can stop that in two ways. Shall I draw them?')
  end()
  await message('Yes, show me both.')

  // It asks: what the question is about, the choices staying in the chat.
  await tell('Drawing both on your checkout.')
  await wait(1500)
  await report(1, { state: 'question', summary: QUESTION.question }, { plan: PLAN })
  const toolId = `tour-tool-${++n}`
  const requestId = 'perm-beside'
  put(
    assistant(`m-${toolId}`, [
      { id: toolId, input: { questions: [QUESTION] }, name: 'AskUserQuestion', type: 'tool_use' },
    ])
  )
  put(
    JSON.stringify({
      request: {
        input: { questions: [QUESTION] },
        permission_suggestions: [],
        subtype: 'can_use_tool',
        tool_name: 'AskUserQuestion',
        tool_use_id: toolId,
      },
      request_id: requestId,
      type: 'control_request',
    })
  )
  const picked =
    (await user(READ + 1500, () =>
      put(
        JSON.stringify({
          message: { response: { request_id: requestId }, type: 'control_response' },
          type: 'logit_sent',
        })
      )
    )) ?? 'Lock the button (Recommended)'
  put(toolResult(toolId, answeredText({ [QUESTION.question]: picked })))

  // It finishes: the page, open and ready to try.
  await wait(700)
  await tell('On it.')
  await report(2, { state: 'working', summary: 'Locking the button from the first click.' })
  await edit('<Button onClick={pay}>', '<Button disabled={paying} onClick={pay}>')
  await ask(
    BROWSER_TOOL,
    { steps: [{ do: 'click', target: 'Pay $48' }, { do: 'read' }], url: PAGE },
    'browser'
  )
  await wait(900)
  await tell('Done: the button locks from the first click, one payment per order. Try it.')
  end()
  await message('Perfect. Show the price in the customer’s currency too.', READ + 1000)

  // The page breaks: the error on the page itself.
  await edit('{total}', '{format(total, order.currency)}')
  await ask(BROWSER_TOOL, { steps: [{ do: 'read' }], url: PAGE }, 'browser')
  await tell('The price now follows the customer’s currency.')
  end()
  await wait(2200)
  onPage((d) => {
    const total = d.querySelector('.total span:last-child')
    if (total) total.textContent = 'NaN'
  })
  pageSays("TypeError: Cannot read properties of undefined (reading 'currency')")
  await message('The total says NaN.')
  await tell('An order without a currency. It falls back on the shop’s.')
  await edit('order.currency', 'order.currency ?? shop.currency')
  onPage((d) => {
    const total = d.querySelector('.total span:last-child')
    if (total) total.textContent = '$48'
  })
  await ask(
    BROWSER_TOOL,
    { steps: [{ do: 'click', target: 'Pay $48' }, { do: 'read' }], url: PAGE },
    'browser'
  )
  await run(
    'Bash',
    { command: 'bun test checkout', description: 'Run the checkout tests' },
    '24 pass',
    3000
  )
  await tell('Fixed, and an order without a currency has its test.')
  end()

  // A server breaks: its error; back up, the result again.
  await wait(3500)
  setServerRun(
    server(
      'failed',
      `exited (code 1):\nError: listen EADDRINUSE: address already in use :::${location.port}`
    )
  )
  await wait(4500)
  setServerRun(server('starting'))
  await wait(1800)
  setServerRun(server('ready'))
  await message('Good. Open the pull request.')

  // The pull request is ready: its Merge button.
  await tell('Opening it.')
  await run(
    'Bash',
    { command: 'gh pr create --fill', description: 'Open the pull request' },
    'https://github.com/nbardavid/logit/pull/134',
    1800
  )
  PRS[PATH] = {
    additions: 24,
    baseRefName: 'main',
    body: 'The pay button locks from the first click.',
    changedFiles: 2,
    deletions: 6,
    headRefName: 'fix/double-charge',
    isDraft: false,
    mergeable: 'MERGEABLE',
    mergeStateStatus: 'CLEAN',
    number: 134,
    state: 'OPEN',
    statusCheckRollup: [
      { conclusion: 'SUCCESS', name: 'lint', status: 'COMPLETED' },
      { conclusion: 'SUCCESS', name: 'test', status: 'COMPLETED' },
    ],
    title: 'Charge once per order',
    url: 'https://github.com/nbardavid/logit/pull/134',
  }
  await report(5, { state: 'ready', summary: 'One payment per order, in the pull request.' })
  await tell('The pull request is open and its checks pass.')
  end()
  // The merge is a click on the real button, then on its confirm.
  const merge = () =>
    [...document.querySelectorAll<HTMLButtonElement>('[data-beside] button')].find(
      (b) => b.textContent?.trim() === 'Merge'
    )
  for (let left = READ + 1500; left > 0 && PRS[PATH]?.state === 'OPEN'; left -= 250) await wait(250)
  if (PRS[PATH]?.state === 'OPEN') {
    merge()?.click()
    await wait(1600)
    if (PRS[PATH]?.state === 'OPEN') merge()?.click()
  }
}
