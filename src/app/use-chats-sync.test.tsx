import { afterAll, beforeEach, expect, test } from 'bun:test'
import { renderToString } from 'react-dom/server'

import type { ChatRecord } from '../model/catalog'

import { userLine } from '../chat/model'
import { useChats } from './use-chats'

// Two devices on one chat: a fake host both talk to, as `host.rs` does. The hook runs without a
// screen: its functions keep the chats in refs, and `live$` reads them.

type Args = Record<string, unknown>

class Host {
  history: Record<string, string[]> = {}
  /** Each running chat's lines since its Claude started, and who listens. */
  running = new Map<string, { lines: string[]; subs: ((line: string) => void)[] }>()
  calls: { cmd: string; args: Args }[] = []
  /** How long a prompt takes to reach it, in ms. */
  slow = 0
  say(id: string, line: object) {
    const chat = this.running.get(id)
    const text = JSON.stringify(line)
    chat?.lines.push(text)
    for (const sub of chat?.subs ?? []) sub(text)
  }
  sent(id: string, line: string) {
    this.say(id, { message: JSON.parse(line) as object, type: 'logit_sent' })
  }
  list() {
    return [...this.running.keys()].map((id) => ({
      alive: true,
      historyLen: 0,
      id,
      unread: false,
      waiting: false,
      working: false,
    }))
  }
  async invoke(cmd: string, args: Args) {
    this.calls.push({ args, cmd })
    const id = args.id as string
    if (cmd === 'chat_history') return this.history[args.sessionId as string] ?? []
    if (cmd === 'chat_open') {
      if (args.start !== null && !this.running.has(id))
        this.running.set(id, { lines: [], subs: [] })
      const emit = channelOf(args.onLine)
      const chat = this.running.get(id)
      for (const l of chat?.lines ?? []) emit(l)
      emit(chat ? '{"type":"logit_live"}' : '{"type":"logit_exit"}')
      chat?.subs.push(emit)
    }
    if (cmd === 'chat_send') {
      if (this.slow > 0) await tick(this.slow)
      this.sent(id, args.line as string)
    }
    return null
  }
}

const callbacks = new Map<number, (m: { index: number; message: string }) => void>()
function channelOf(channel: unknown) {
  const cb = callbacks.get((channel as { id: number }).id)
  let index = 0
  return (message: string) => cb?.({ index: index++, message })
}

let host = new Host()
const g = globalThis as { window?: unknown }
const before = g.window
beforeEach(() => {
  host = new Host()
  g.window = {
    __TAURI_INTERNALS__: {
      invoke: async (cmd: string, args: Args) => host.invoke(cmd, args),
      transformCallback: (cb: (m: { index: number; message: string }) => void) => {
        callbacks.set(callbacks.size + 1, cb)
        return callbacks.size
      },
    },
  }
})
afterAll(() => {
  g.window = before
})

const record = (id: string, sessionId: string | null = null): ChatRecord => ({
  createdAt: 1,
  effort: '',
  id,
  model: '',
  sessionId,
  title: 'New chat',
  workspaceId: 'w',
})
const row = (r: ChatRecord) => ({ cwd: '/w', record: r })

function device(starts = false) {
  const can = { start: starts }
  const records: ChatRecord[] = []
  const sentIn: string[] = []
  let chats!: ReturnType<typeof useChats>
  function Probe() {
    chats = useChats({
      accountOf: async () => 'default',
      canStart: (id) => can.start || host.running.has(id),
      modelOf: (_reported, current) => current,
      onArtifact: () => {},
      onAttention: () => {},
      onRecord: (r) => void records.push(r),
      onReport: () => {},
      onSent: (w) => void sentIn.push(w),
    })
    return null
  }
  renderToString(<Probe />)
  const words = (id: string) =>
    (chats.live$.get(id)?.turns ?? []).flatMap((t) =>
      t.blocks.map((b) => (b.kind === 'text' ? b.text : b.kind))
    )
  return { can, chats, records, sentIn, words }
}

const tick = async (ms = 40) => new Promise((r) => setTimeout(r, ms))
const reply = (text: string) => ({
  message: { content: [{ text, type: 'text' }], id: `m-${text}`, role: 'assistant' },
  type: 'assistant',
})
const said = (text: string) =>
  JSON.stringify({ message: { content: text, role: 'user' }, type: 'user', uuid: `t-${text}` })

test('a sleeping chat shows its transcript, sent as lines, and starts nothing', async () => {
  host.history.s = [said('hello')]
  const phone = device()
  phone.chats.sync([row(record('c', 's'))], [])
  phone.chats.view('c')
  await tick()
  expect(phone.words('c')).toEqual(['hello'])
  expect(host.calls.some((c) => c.cmd === 'chat_open')).toBe(false)
})

test('pictures sent to a sleeping chat stay in sight on a slow line, then show once', async () => {
  host.history.s = [said('hello')]
  const phone = device(true)
  phone.chats.sync([row(record('c', 's'))], [])
  await tick()
  host.slow = 100
  const sent = phone.chats.send('c', 'Look', [{ data: 'cG5n', mediaType: 'image/png' }])
  await tick(60)
  expect(phone.words('c')).toEqual(['hello', 'image', 'Look'])
  expect(phone.chats.live$.get('c')?.status).toBe('working')
  await sent
  await tick()
  expect(phone.words('c')).toEqual(['hello', 'image', 'Look'])
})

test('a prompt from one device shows once on both, and names the chat on the other', async () => {
  const [mac, phone] = [device(true), device()]
  mac.chats.restore([row(record('c'))], [])
  mac.chats.view('c')
  await tick()
  phone.chats.sync([row(record('c'))], host.list())
  phone.chats.view('c')
  await tick()
  await phone.chats.send('c', 'Fix the tabs')
  await tick()
  expect(phone.words('c')).toEqual(['Fix the tabs'])
  expect(mac.words('c')).toEqual(['Fix the tabs'])
  expect(mac.records.at(-1)?.title).toBe('Fix the tabs')
  expect(mac.sentIn).toEqual(['w'])
  expect(mac.chats.live$.get('c')?.status).toBe('working')
})

test('a model picked draws its note here, never its own echo as a prompt', async () => {
  const mac = device(true)
  mac.chats.restore([row(record('c'))], [])
  mac.chats.view('c')
  await tick()
  mac.chats.setModel('c', 'opus', 'Model → Opus')
  await tick()
  expect(mac.words('c')).toEqual(['note'])
})

test('a chat woken on the other device is followed: read whole, nothing doubled', async () => {
  host.history.s = [said('hello')]
  const phone = device()
  phone.chats.sync([row(record('c', 's'))], [])
  phone.chats.view('c')
  await tick()
  host.running.set('c', { lines: [], subs: [] })
  host.sent('c', userLine('again', null, 'u1'))
  host.say('c', reply('yes'))
  phone.chats.follow(host.list().map((h) => ({ ...h, historyLen: 1 })))
  await tick()
  expect(phone.words('c')).toEqual(['hello', 'again', 'yes'])
  host.say('c', reply('more'))
  await tick()
  expect(phone.words('c')).toEqual(['hello', 'again', 'yes', 'more'])
})

test('a chat opened, renamed or closed on the Mac changes in place', async () => {
  host.running.set('a', { lines: [JSON.stringify(reply('one'))], subs: [] })
  const phone = device()
  phone.chats.sync([row(record('a'))], host.list())
  phone.chats.view('a')
  await tick()
  phone.chats.sync([row({ ...record('a'), title: 'Tabs' }), row(record('b'))], host.list())
  expect(phone.words('a')).toEqual(['one'])
  phone.chats.sync([row(record('b'))], host.list())
  expect(phone.chats.live$.get('a')).toBeUndefined()
  expect(phone.chats.live$.get('b')).toBeDefined()
  expect(host.calls.some((c) => c.cmd === 'chat_stop')).toBe(false)
})

test('back from a cut line: what was missed is there, what showed never went blank', async () => {
  host.running.set('c', { lines: [JSON.stringify(reply('one'))], subs: [] })
  const phone = device()
  phone.chats.sync([row(record('c'))], host.list())
  phone.chats.view('c')
  await tick()
  host.running.set('c', { lines: [...(host.running.get('c')?.lines ?? [])], subs: [] })
  host.say('c', reply('two'))
  const seen: string[][] = []
  phone.chats.live$.watch('c', () => seen.push(phone.words('c')))
  phone.chats.resync(host.list())
  await tick()
  expect(phone.words('c')).toEqual(['one', 'two'])
  expect(seen.every((w) => w.length > 0)).toBe(true)
})

test('gone to sleep between the list and the join: read, not ended', async () => {
  host.history.s = [said('hello')]
  const phone = device()
  phone.chats.sync([row(record('c', 's'))], [])
  phone.chats.view('c')
  await tick()
  phone.can.start = true
  phone.chats.follow([
    { alive: true, historyLen: 1, id: 'c', unread: false, waiting: false, working: false },
  ])
  await tick()
  expect(phone.words('c')).toEqual(['hello'])
  expect(phone.chats.live$.get('c')?.status).toBe('idle')
})

test('a sleeping chat is read ahead, starts nothing, and opens as it already shows', async () => {
  host.history = { s: [said('hello')], t: [said('other')] }
  const mac = device(true)
  mac.chats.restore([row(record('c', 's')), row(record('d', 't'))], [], ['c', 'd'])
  await tick(1800)
  expect(mac.words('c')).toEqual(['hello'])
  expect(mac.words('d')).toEqual(['other'])
  expect(host.calls.some((c) => c.cmd === 'chat_open')).toBe(false)
  const drawn = mac.chats.live$.get('c')?.turns
  mac.chats.view('c')
  await tick()
  expect(host.calls.filter((c) => c.cmd === 'chat_open').length).toBe(1)
  expect(mac.chats.live$.get('c')?.turns).toBe(drawn)
})
