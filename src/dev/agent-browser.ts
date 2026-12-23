// `?browser`: an agent at work in the Browser. amber gets a chat, "Check the pay button", that
// starts on its own when it opens: it opens a page, reads it, clicks Pay and points at the
// button, then answers with the address to click. The page is src/dev/checkout.html in a
// frame; the steps are the app's own page scripts (src-tauri/src/page).
import { emit } from '@tauri-apps/api/event'

import actScript from '../../src-tauri/src/page/act.js?raw'
import findScript from '../../src-tauri/src/page/find.js?raw'
import pointScript from '../../src-tauri/src/page/point.js?raw'
import { BROWSER_TOOL, POINT_TOOL } from '../chat/agent-browser'
import { withGrabs } from '../chat/grab'
import {
  assistant,
  initAnswer,
  LIVE,
  result,
  sent,
  streamedReply,
  systemInit,
  toolResult,
} from './fixtures'

export const AGENT_CHAT = 'chat-browser'
const PAGE = `${location.origin}/src/dev/checkout.html`

type Frame = Window & { eval: (js: string) => unknown }
const wait = async (ms: number) => new Promise((done) => setTimeout(done, ms))

/** The frame that stands for a page, once it is on screen and loaded. */
async function frameOf(id: string): Promise<Frame> {
  for (let i = 0; i < 40; i++) {
    const frame = document.querySelector<HTMLIFrameElement>(`iframe[data-page="${id}"]`)
    const page = frame?.contentWindow as Frame | null | undefined
    if (page?.document.readyState === 'complete' && page.location.href !== 'about:blank')
      return page
    await wait(100)
  }
  throw new Error('the page did not finish loading')
}

/** How far the frame is drawn down, as drive.rs tells the page (the pointing note stays readable). */
function zoomOf(id: string): number {
  const frame = document.querySelector<HTMLIFrameElement>(`iframe[data-page="${id}"]`)
  return frame ? frame.getBoundingClientRect().width / frame.offsetWidth : 1
}

interface Step {
  do: string
  target?: string
  text?: string
}

/** `browser_drive`, as drive.rs answers it, for the steps a page runs itself. */
export async function driveFrame(id: string, steps: Step[]): Promise<object> {
  const page = await frameOf(id)
  const done: { ok: boolean }[] = []
  for (const step of steps) {
    const call =
      step.do === 'point'
        ? `point(${JSON.stringify(step.target)}, ${JSON.stringify(step.text)})`
        : `act(${JSON.stringify(step)})`
    const js = `(() => {\n${findScript}\npage.zoom = ${zoomOf(id)}\n${pointScript}\n${actScript}\nreturn ${call}\n})()`
    const answer = page.eval(js) as { ok: boolean }
    done.push(answer)
    if (!answer.ok) break
    await wait(400)
  }
  return {
    asked: [],
    errors: [],
    left: steps.length - done.length,
    opened: true,
    steps: done,
    title: page.document.title,
    url: page.location.href,
  }
}

interface Answer {
  error?: string
  steps?: { text?: string }[]
}
const answers = new Map<number, (result: Answer) => void>()

/** `host_answer`: what the window says back to an agent's ask. */
export const agentAnswered = (askId: number, answer: Answer) => answers.get(askId)?.(answer)

export const AGENT_RECORD = (now: number) => ({
  activeAt: now - 5_000,
  createdAt: now - 60_000,
  effort: 'high',
  id: AGENT_CHAT,
  model: 'opus',
  sessionId: 'session-browser',
  title: 'Check the pay button',
  workspaceId: 'ws-amber',
})

export const AGENT_HOSTED = {
  alive: true,
  historyLen: 0,
  id: AGENT_CHAT,
  unread: false,
  waiting: false,
  working: true,
}

/** What the host replays: grows as the agent works. */
export const AGENT_LINES = [
  initAnswer(AGENT_CHAT),
  systemInit('session-browser', 'claude-opus-5-5'),
  sent(
    'browser-1',
    withGrabs('Does this still take two clicks?', [
      {
        about: `page: ${PAGE}\ntarget: e4 or button\nhtml: <button type="button">Pay $48</button>`,
        kind: 'button',
        name: 'Pay $48',
      },
    ])
  ),
  LIVE,
]

let playing = false

/** Plays the agent once, each line through `say` (the chat's open channel). */
export async function playAgent(say: (line: string) => void, ended: () => void) {
  if (playing) return
  playing = true
  let n = 0
  const put = (line: string) => {
    AGENT_LINES.splice(-1, 0, line)
    say(line)
  }
  const tell = async (text: string) => {
    for (const line of streamedReply(`m-browser-say-${++n}`, text)) {
      put(line)
      await wait(28)
    }
  }
  /** A call of logit's MCP, asked of the window as the host does. */
  const ask = async (name: string, input: object, more: object) => {
    const id = `browser-tool-${++n}`
    put(assistant(`m-${id}`, [{ id, input, name, type: 'tool_use' }]))
    const askId = 9000 + n
    const answer = await new Promise<Answer>((done) => {
      answers.set(askId, done)
      void emit('host-ask', {
        askId,
        chatId: AGENT_CHAT,
        workspaceId: 'ws-amber',
        ...input,
        ...more,
      })
    })
    const said = answer.steps?.map((s, i) => `${i + 1}. ${s.text ?? ''}`).join('\n') ?? 'ok'
    put(toolResult(id, answer.error ?? said, answer.error !== undefined))
  }

  await wait(1400)
  await tell('Let me try it as a customer does.')
  await ask(BROWSER_TOOL, { steps: [{ do: 'read' }], url: PAGE }, { op: 'browser' })
  await wait(900)
  const steps = [{ do: 'click', target: 'Pay $48' }, { do: 'read' }]
  await ask(BROWSER_TOOL, { steps }, { op: 'browser' })
  await ask(
    POINT_TOOL,
    {
      note: 'It locks from the first click: one click, one payment.',
      target: 'Paying…',
      url: PAGE,
    },
    { op: 'point' }
  )
  await tell(
    `No: it locks and says "Paying…" from the first click. Try it on [the checkout](${PAGE}), or \`${PAGE}\`.`
  )
  put(result(0.0214, 12_000))
  ended()
}
