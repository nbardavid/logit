// `?relay`: agents that write to each other. jade has a Claude chat and, beside it, the Codex one
// it wrote to; both have their half of an exchange, a message is on its way to coral, one could
// not go, and coral wrote here too. A prompt sent in the Claude chat plays an exchange live: it
// writes to Codex, which takes it (its chat fills) and answers. `?relay=queue`: Codex is in a
// turn, with a message of Claude's and one of the user's waiting. `?relay=long`: messages at their
// limits, both ways: over thirty lines, a list and code, three in a row, a long reason.
import { RELAY_TOOL, SEND_TOOL } from '../chat/relay'
import {
  assistant,
  initAnswer,
  LIVE,
  result,
  sent,
  streamedReply,
  systemInit,
  toolResult,
  TREES,
} from './fixtures'

export const RELAY_CHAT = 'chat-relay'
export const RELAY_CODEX = 'chat-relay-codex'
const WS = 'ws-jade'
const CODEX = 'codex:gpt-6.3-astra'

/** A message as the host signs it (exchange.rs `sign`). */
function signed(head: Record<string, string>, text: string) {
  const rows = Object.entries(head).map(([key, value]) => `${key}: ${value}`)
  return `<relay>\nFrom another agent, through logit.\n${rows.join('\n')}\n\n${text}\n</relay>`
}
const FROM_CLAUDE = {
  beside: 'yes',
  chat: RELAY_CHAT,
  from: 'claude',
  task: 'Keyboard menus',
  workspace: 'jade',
}
const FROM_CODEX = { ...FROM_CLAUDE, chat: RELAY_CODEX, from: 'codex' }

const ASK = `Can you check the focus handling in \`src/app/context-menu.tsx\`?

When a menu closes on **Esc**, the row under the pointer keeps its highlight. I think the restore runs before the exit ends, but I would like a second pair of eyes.`
const ANSWER = `You are right about the order. Two things:

1. \`restoreFocus\` runs on close, 90 ms before the popup is gone. Move it to \`onOpenChangeComplete\`.
2. The highlight is not focus at all: \`data-highlighted\` stays because the row unmounts late.

I changed nothing, both are in your file.`
const QUESTION = 'Does the sidebar row still need its own `onKeyDown`, now that the menu has one?'
const TO_CORAL = 'The menu now gives the focus back once it is closed. Rebase before your tests.'
const FROM_CORAL = 'I use the same menu in the agents tab. Is its API settled, or should I wait?'

const told = (id: string, to: string, chat: string, by: string) =>
  JSON.stringify({ by, chat, id, next: 'Its answer comes here by itself.', to })
const calls = (id: string, name: string, input: object) =>
  assistant(`m-${id}`, [{ id, input, name, type: 'tool_use' }])
const says = (id: string, text: string, model?: string) =>
  assistant(id, [{ text, type: 'text' }], model)
const started = (uuid: string) =>
  JSON.stringify({ command_uuid: uuid, state: 'started', type: 'command_lifecycle' })
const mark = (id: string, state: string, why = '') =>
  JSON.stringify({ id, state, type: 'logit_relay', why })

const CLAUDE_LINES = [
  initAnswer('relay'),
  systemInit('session-relay', 'claude-opus-5-5'),
  sent('u-relay-1', 'Fix the row that stays lit after Esc. Ask Codex what it thinks first.'),
  started('u-relay-1'),
  says('m-relay-1', 'The restore looks early to me. I am asking Codex to check it.'),
  calls('t-relay-1', RELAY_TOOL, { about: 'the focus handling', text: ASK, to: 'codex' }),
  toolResult('t-relay-1', told('r-1', 'Codex', RELAY_CODEX, 'codex')),
  mark('r-1', 'read'),
  says('m-relay-2', 'Meanwhile I am reading how the popup leaves.'),
  result(0.08, 21_000),
  sent(
    'r-2',
    signed(
      {
        ...FROM_CODEX,
        about: 'the focus handling',
        answers: 'r-1',
        kind: 'answer',
        message: 'r-2',
      },
      ANSWER
    )
  ),
  started('r-2'),
  says('m-relay-3', 'Codex agrees on the order and found the second cause. Both are fixed.'),
  calls('t-relay-2', SEND_TOOL, { text: TO_CORAL, workspace: 'coral' }),
  toolResult('t-relay-2', told('r-3', 'coral', 'chat-coral', 'claude')),
  calls('t-relay-3', RELAY_TOOL, { text: 'Can you hide the menu there too?', to: 'ochre' }),
  toolResult('t-relay-3', told('r-4', 'ochre', 'chat-ochre', 'claude')),
  mark('r-4', 'failed', 'Its chat was closed.'),
  says('m-relay-4', 'The row goes dark as soon as the menu closes. coral knows.'),
  result(0.11, 34_000),
  sent(
    'r-5',
    signed(
      {
        chat: 'chat-coral',
        from: 'claude',
        kind: 'message',
        message: 'r-5',
        task: 'Agents tab in the right panel',
        workspace: 'coral',
      },
      FROM_CORAL
    )
  ),
  started('r-5'),
  says('m-relay-5', 'It is settled: the three parts keep their names and props.'),
  result(0.02, 6000),
  LIVE,
]

const codexLines = (queue: boolean) => [
  initAnswer('relay-codex'),
  systemInit('session-relay-codex', CODEX),
  sent(
    'r-1',
    signed({ ...FROM_CLAUDE, about: 'the focus handling', kind: 'message', message: 'r-1' }, ASK)
  ),
  started('r-1'),
  says('m-codex-1', ANSWER, CODEX),
  result(0, 18_000),
  ...(queue
    ? [
        sent('u-codex-1', 'Write a test for it.'),
        started('u-codex-1'),
        says('m-codex-2', 'I am writing it beside the menu’s other tests.', CODEX),
        sent('r-6', signed({ ...FROM_CLAUDE, kind: 'message', message: 'r-6' }, QUESTION)),
        sent('u-codex-2', 'And one for the sidebar row.'),
      ]
    : []),
  LIVE,
]

const LONG = `Here is everything I found in the menus, file by file.\n\n${Array.from(
  { length: 12 },
  (_, i) =>
    `**${i + 1}. \`src/app/menus/part-${i + 1}.tsx\`**\nThe focus comes back before the exit ends, so the row under the pointer keeps its highlight.\nMoving the restore to the end of the exit fixes it.`
).join('\n\n')}\n\nTell me which of these you would leave alone.`
const CODED = `Two things to check:

- the restore waits for the end of the exit
- nothing else listens to \`onOpenChange\`

\`\`\`tsx
export function RowMenu({ row }: { row: Row }) {
  return <Menu onOpenChangeComplete={(open) => open || restoreFocus(row.element, { preventScroll: true, reason: 'menu-closed' })} />
}
\`\`\`

Then run the tests.`
const WHY =
  'Its turn failed: You have reached your usage limit. It resets at 6:40 pm (Europe/Paris). Upgrade your plan or wait for the reset to go on, or switch this project to another account in Settings, Accounts.'

/** `?relay=long`: Claude's side, then Codex's. */
const longLines = () => {
  const back = (id: string, answers: string, text: string) => [
    sent(id, signed({ ...FROM_CODEX, answers, kind: 'answer', message: id }, text)),
    started(id),
  ]
  const got = (id: string, text: string) => [
    sent(id, signed({ ...FROM_CLAUDE, kind: 'message', message: id }, text)),
    started(id),
  ]
  const wrote = (id: string, to: string, chat: string, by: string, text: string) => [
    calls(`t-${id}`, RELAY_TOOL, { text, to }),
    toolResult(`t-${id}`, told(id, to, chat, by)),
  ]
  const claude = [
    initAnswer('relay'),
    systemInit('session-relay', 'claude-opus-5-5'),
    sent('u-long', 'Ask everyone about the menus.'),
    started('u-long'),
    ...wrote('l-1', 'Codex', RELAY_CODEX, 'codex', LONG),
    says('m-long-1', 'And the change itself:'),
    ...wrote('l-2', 'Codex', RELAY_CODEX, 'codex', CODED),
    says('m-long-2', 'Now the others.'),
    ...wrote('l-3', 'coral', 'chat-coral', 'claude', 'Do you use the row menu?'),
    ...wrote('l-4', 'sage', 'chat-sage', 'claude', 'Same question for you.'),
    ...wrote('l-5', 'ochre', 'chat-ochre', 'claude', TO_CORAL),
    mark('l-1', 'read'),
    mark('l-2', 'read'),
    mark('l-5', 'failed', WHY),
    says('m-long-3', 'I go on while they read.'),
    result(0.08, 21_000),
    ...back('l-6', 'l-1', LONG),
    ...back('l-7', 'l-2', CODED),
    says('m-long-4', 'Both are in.'),
    result(0.08, 21_000),
    LIVE,
  ]
  const codex = [
    initAnswer('relay-codex'),
    systemInit('session-relay-codex', CODEX),
    ...got('l-1', LONG),
    ...got('l-2', CODED),
    ...got('l-8', QUESTION),
    says('m-codex-long', 'I am reading the three.', CODEX),
    result(0, 18_000),
    LIVE,
  ]
  return { [RELAY_CHAT]: claude, [RELAY_CODEX]: codex }
}

/** What waits behind Codex's turn, for the mock to let go of when dropped. */
export const RELAY_QUEUED = [
  { text: QUESTION, uuid: 'r-6' },
  { text: 'And one for the sidebar row.', uuid: 'u-codex-2' },
]

export function relayFixture(now: number, which: string | null) {
  const queue = which === 'queue'
  const chat = (id: string, title: string, model: string, openedBy?: string) => ({
    activeAt: now,
    createdAt: now - 60_000,
    effort: '',
    id,
    model,
    openedBy,
    sessionId: null,
    title,
    workspaceId: WS,
  })
  const hosted = (id: string, working: boolean) => ({
    alive: true,
    historyLen: 0,
    id,
    unread: false,
    waiting: false,
    working,
  })
  return {
    chats: [
      chat(RELAY_CHAT, 'Fix the row that stays lit', 'opus'),
      chat(RELAY_CODEX, 'The focus handling', CODEX, RELAY_CHAT),
    ],
    hosted: [hosted(RELAY_CHAT, false), hosted(RELAY_CODEX, queue)],
    lines:
      which === 'long'
        ? longLines()
        : { [RELAY_CHAT]: CLAUDE_LINES, [RELAY_CODEX]: codexLines(queue) },
    workspace: {
      base: 'origin/main',
      branch: 'fix/keyboard-menus',
      createdAt: now - 60_000,
      id: WS,
      name: 'Keyboard menus',
      path: `${TREES}/logit/jade`,
      projectId: 'p-logit',
      setup: null,
    },
  }
}

let played = 0
/** An exchange, live: each line, the chat it is for and when (ms from the prompt taken). */
export function relayPlay(): { at: number; chat: string; line: string }[] {
  const n = ++played
  const [ask, answer, call] = [`r-live-${n}`, `r-back-${n}`, `t-live-${n}`]
  const there = (at: number, line: string) => ({ at, chat: RELAY_CODEX, line })
  const here = (at: number, line: string) => ({ at, chat: RELAY_CHAT, line })
  const last = 'Codex says it can go. I am removing it.'
  return [
    ...streamedReply(`m-live-${n}`, 'I am asking Codex.', 4).map((l, i) => here(300 + i * 40, l)),
    here(900, calls(call, RELAY_TOOL, { text: QUESTION, to: 'codex' })),
    here(1300, toolResult(call, told(ask, 'Codex', RELAY_CODEX, 'codex'))),
    there(1300, sent(ask, signed({ ...FROM_CLAUDE, kind: 'message', message: ask }, QUESTION))),
    there(2300, started(ask)),
    here(2300, mark(ask, 'read')),
    here(2700, says(`m-on-${n}`, 'While it reads, I am running the tests.')),
    here(3000, result(0.01, 2500)),
    there(4200, says(`m-codex-live-${n}`, 'No: the menu takes every key it had.', CODEX)),
    there(4300, result(0, 2000)),
    here(
      4400,
      sent(
        answer,
        signed(
          { ...FROM_CODEX, answers: ask, kind: 'answer', message: answer },
          'No: the menu takes every key it had.'
        )
      )
    ),
    here(4500, started(answer)),
    ...streamedReply(`m-end-${n}`, last, 4).map((l, i) => here(5200 + i * 40, l)),
    here(5600, result(0.01, 1500)),
  ]
}
