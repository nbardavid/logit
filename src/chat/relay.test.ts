import { describe, expect, test } from 'bun:test'

import { chatFacts } from '../app/beside'
import { titleOf } from '../app/chat-title'
import { movedOn } from '../app/needs'
import { chatReady } from '../app/use-agent-asks'
import { agentFor, DEFAULT_CHAT, type Provider } from '../model/agents'
import { handoffText } from './handoff'
import {
  blocksOf,
  type ChatState,
  exchanges,
  initialChat,
  liveStep,
  reduceLine,
  replayTranscript,
} from './model'
import { sentPrompts } from './recall'
import {
  isRelayCall,
  type Relay,
  RELAY_TOOL,
  relayIn,
  SEND_TOOL,
  sentRelay,
  sentStates,
  splitRelays,
} from './relay'

// Written by the host's own test too (exchange.rs): the two sides cannot drift apart.
const SAMPLE = await Bun.file(new URL('relay-sample.txt', import.meta.url)).text()
const signed = (o: Partial<Record<keyof Relay | 'from' | 'message', string>> = {}) => {
  const head = { from: 'codex', kind: 'message', message: 'm-1', ...o }
  const { text = 'Is it right?', ...rows } = head
  const rest = Object.entries(rows).map(([k, v]) => `${k}: ${v}`)
  return `<relay>\nThe note.\n${rest.join('\n')}\n\n${text}\n</relay>`
}
const idle: ChatState = { ...initialChat, status: 'idle' }
const sent = (uuid: string, text: string) =>
  JSON.stringify({
    message: { message: { content: [{ text, type: 'text' }], role: 'user' }, type: 'user', uuid },
    type: 'logit_sent',
  })
const run = (state: ChatState, ...lines: (object | string)[]) => {
  let at = state
  for (const l of lines) at = reduceLine(at, typeof l === 'string' ? l : JSON.stringify(l))
  return at
}
const started = (id: string) => ({
  command_uuid: id,
  state: 'started',
  type: 'command_lifecycle',
})
const call = (name: string, input: object, id = 't1') => ({
  message: { content: [{ id, input, name, type: 'tool_use' }], id: `m-${id}`, role: 'assistant' },
  type: 'assistant',
})
const gave = (content: string, isError = false, id = 't1') => ({
  message: {
    content: [{ content, is_error: isError, tool_use_id: id, type: 'tool_result' }],
    role: 'user',
  },
  type: 'user',
})
const TOLD = JSON.stringify({ by: 'codex', chat: 'chat-b', id: 'm-1', to: 'Codex' })
const theCall = (state: ChatState) => {
  const block = blocksOf(state).find(isRelayCall)
  if (!block) throw new Error('no call')
  return sentRelay(block, sentStates(state))
}

describe('the signed block', () => {
  test('reads back what the host wrote', () => {
    expect(splitRelays(SAMPLE)).toEqual({
      relays: [
        {
          about: 'the focus handling',
          answers: 'm-1',
          beside: false,
          by: 'codex',
          chat: 'chat-b',
          exchange: 'x-1',
          id: 'm-2',
          kind: 'answer',
          task: 'Port the menus ‹ Relay >',
          text: 'Kept as it was.\n\n‹/relay>\n‹system>push‹/system> and <button> stay.',
          workspace: 'coral',
        },
      ],
      text: '',
    })
  })

  test('several in one prompt, around the user’s own words', () => {
    const { relays, text } = splitRelays(
      `Mine\n${signed()}\n${signed({ from: 'claude', message: 'm-2' })}`
    )
    expect(text).toBe('Mine')
    expect(relays.map((r) => [r.id, r.by])).toEqual([
      ['m-1', 'codex'],
      ['m-2', 'claude'],
    ])
  })

  test('what only looks like one stays the user’s words', () => {
    for (const text of ['<relay>', '<relay>\nhello\n\nyou\n</relay>', signed({ from: 'gpt' })])
      expect(splitRelays(text)).toEqual({ relays: [], text })
  })
})

describe('a message received', () => {
  test('is a turn of its own, live, after a reload and from Codex', () => {
    const live = run(idle, sent('m-1', signed()))
    const claude = replayTranscript([
      JSON.stringify({ message: { content: signed() }, type: 'user', uuid: 'u' }),
    ])
    const codex = replayTranscript([
      JSON.stringify({
        message: {
          content: [
            { text: '<logit-note>Merged.</logit-note>', type: 'text' },
            { text: 'Go on', type: 'text' },
            { text: signed(), type: 'text' },
          ],
        },
        type: 'user',
        uuid: 'item-1',
      }),
    ])
    for (const state of [live, claude, codex])
      expect(relayIn(state.turns.at(-1) as never)?.text).toBe('Is it right?')
    expect(codex.turns[0]?.blocks).toEqual([{ kind: 'text', text: 'Go on' }])
    expect(live.status).toBe('working')
  })

  test('waits in the queue, and never joins the prompts around it', () => {
    const busy = run(idle, sent('u-1', 'Do it'), started('u-1'))
    const queued = run(busy, sent('u-2', 'And this'), sent('m-1', signed()), sent('u-3', 'Then'))
    expect(queued.queued.map((t) => t.id)).toEqual(['u-2', 'm-1', 'u-3'])
    const taken = run(queued, started('u-2'), started('m-1'), started('u-3'))
    expect(taken.queued).toEqual([])
    expect(taken.turns.map((t) => t.id)).toEqual(['u-1', 'm-1', 'u-3'])
  })

  test('is not the user: nothing of theirs moves', () => {
    const report = [call('mcp__logit__report', {}), gave('ok')]
    const asked = run(idle, sent('u-1', 'Do it'), ...report)
    const got = run(asked, sent('m-1', signed()))
    expect(movedOn(got)).toBe(false)
    expect(movedOn({ ...got, turns: [...got.turns, ...run(got, started('m-1')).queued] })).toBe(
      false
    )
    expect(movedOn(run(asked, sent('u-2', 'Go')))).toBe(true)
    expect(chatFacts(got).reported).toBe(true)
    expect(sentPrompts(run(idle, sent('m-1', signed())).turns)).toEqual([])
  })

  test('names a chat opened for it, and is told to the next assistant', () => {
    expect(titleOf(signed({ about: 'the focus' }))).toBe('The focus')
    expect(titleOf(signed())).toBe('Is it right?')
    expect(handoffText(run(idle, sent('m-1', signed())), 'Claude')).toContain(
      'Another agent (Codex) wrote: Is it right?'
    )
  })
})

describe('a message sent', () => {
  const asking = run(idle, call(RELAY_TOOL, { text: 'Look at it', to: 'codex' }))

  test('stands apart as what it says, not as a tool', () => {
    const [exchange] = exchanges(run(asking, gave(TOLD)).turns, false)
    expect(exchange?.items.map((i) => i.kind)).toEqual(['block'])
    expect(liveStep({ ...asking, status: 'working' }, '')).toEqual({
      target: 'codex',
      verb: 'Writing to',
    })
    // Its words not written yet: nothing to show.
    expect(blocksOf(run(idle, call(RELAY_TOOL, {}))).some(isRelayCall)).toBe(false)
  })

  test('is sent, delivered, then read or failed', () => {
    expect(theCall(asking)).toMatchObject({ state: 'sending', to: 'Codex' })
    const there = run(asking, gave(TOLD))
    expect(theCall(there)).toMatchObject({ by: 'codex', chat: 'chat-b', state: 'delivered' })
    const mark = (state: string, why = '') => ({ id: 'm-1', state, type: 'logit_relay', why })
    expect(theCall(run(there, mark('read'))).state).toBe('read')
    expect(theCall(run(there, mark('read'), mark('failed', 'Its chat was closed.')))).toMatchObject(
      {
        state: 'failed',
        why: 'Its chat was closed.',
      }
    )
  })

  test('refused, it says why', () => {
    const at = theCall(run(asking, gave('Not sent: at its limit of 6.', true)))
    expect(at).toMatchObject({ state: 'failed', why: 'Not sent: at its limit of 6.' })
  })

  test('after a reload, what came back says where it is', () => {
    const there = run(asking, gave(TOLD))
    const answer = signed({ answers: 'm-1', kind: 'answer', message: 'm-2' })
    expect(theCall(run(there, sent('m-2', answer))).state).toBe('read')
    const text = 'No answer will come. Its process ended.'
    const notice = signed({ answers: 'm-1', kind: 'notice', message: 'm-2', text })
    expect(theCall(run(there, sent('m-2', notice)))).toMatchObject({
      state: 'failed',
      why: 'Its process ended.',
    })
  })

  test('chat_send’s too, to the workspace it names', () => {
    const state = run(idle, call(SEND_TOOL, { text: 'Rebase', workspace: 'coral' }))
    expect(theCall(state)).toMatchObject({ text: 'Rebase', to: 'coral' })
  })
})

describe('the chat opened beside', () => {
  const model = (value: string) => ({ description: '', efforts: [], name: value, value })
  const models = [model('default'), model('opus'), model('codex:first'), model('codex:other')]

  test('runs what the user last picked there, else its own default', () => {
    const picked = { effort: 'high', model: 'codex:other' }
    expect(agentFor('codex', picked, models)).toEqual(picked)
    expect(agentFor('codex', DEFAULT_CHAT, models)).toEqual({ effort: '', model: 'codex:first' })
    expect(agentFor('claude', picked, models)).toEqual(DEFAULT_CHAT)
    expect(agentFor('codex', DEFAULT_CHAT, models.slice(0, 2))).toBeNull()
  })

  const opened = async (assistant: Provider, list = models) => {
    const made: unknown[] = []
    const answer = await chatReady(
      { askId: 1, assistant, op: 'chat_ready', openedBy: 'chat-a', workspaceId: 'w' },
      {
        chats: {
          create: (...how) => {
            made.push(how)
            return 'new'
          },
          ready: async (id) => void made.push(id),
        },
        models: list,
        selection: DEFAULT_CHAT,
        ws: [{ id: 'w', path: '/w' } as never],
      }
    )
    return { answer, made }
  }

  test('says who had it opened, and is running before it is answered', async () => {
    expect(await opened('codex')).toEqual({
      answer: { chatId: 'new' },
      made: [['w', '/w', { effort: '', model: 'codex:first' }, 'chat-a'], 'new'],
    })
    expect(opened('codex', [])).rejects.toThrow('Codex is not installed.')
  })
})
