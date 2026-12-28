/* oxlint-disable no-console, perfectionist/sort-objects -- a command that prints, its movements in reading order */
/**
 * `bun run motion`: does anything jump? The preview is built with its mock data and opened in
 * WebKit, the engine the app runs in; each movement below is played while the box of everything
 * on screen is read on every frame. One that goes from still to elsewhere in a single frame, then
 * is still again, jumped: the run fails and names it. A slide moves on every frame.
 *
 * It says nothing of late frames: how long one takes depends on what else the Mac is doing.
 * `bun run motion <url>` checks a preview already served (`…/?motion&show`); `--only <word>` plays
 * the movements whose name has it.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'vite'

/** What runs in the page. Typed loosely on purpose: it is sent there as text. */
function page(limit: number) {
  const sleep = async (ms: number) => new Promise((done) => setTimeout(done, ms))
  const frame = async () => new Promise<number>((done) => requestAnimationFrame(done))
  const all = <T extends HTMLElement>(css: string, root: ParentNode = document) => [
    ...root.querySelectorAll<T>(css),
  ]
  const seen = (el: Element) => {
    const b = el.getBoundingClientRect()
    const inside = b.bottom > 0 && b.top < innerHeight && b.right > 0 && b.left < innerWidth
    // Every open workspace stays in the page, unseen.
    const there = !el.closest('[inert]') && el.checkVisibility({ visibilityProperty: true })
    return b.width > 2 && b.height > 2 && inside && there
  }
  const text = (el: Element) =>
    `${el.getAttribute('aria-label') ?? ''}|${(el.textContent ?? '').trim()}`
  const button = (words: RegExp) => {
    const css = 'button,[role=tab],[role=menuitem],[role=radio]'
    const found = all(css).find((b) => seen(b) && words.test(text(b)))
    if (!found) throw new Error(`no button ${words}`)
    return found
  }
  const click = (el: Element) => {
    const b = el.getBoundingClientRect()
    const at = { clientX: b.left + b.width / 2, clientY: b.top + b.height / 2 }
    const how = { ...at, bubbles: true, button: 0, cancelable: true, isPrimary: true, pointerId: 1 }
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'])
      el.dispatchEvent(
        type.startsWith('pointer') ? new PointerEvent(type, how) : new MouseEvent(type, how)
      )
  }
  const key = (name: string, how: KeyboardEventInit = {}, el: Element | null = null) =>
    (el ?? document.activeElement ?? document.body).dispatchEvent(
      new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        code: name,
        key: name,
        ...how,
      })
    )
  const go = async (workspace: string) => {
    click(document.querySelector(`[data-workspace="${workspace}"]`) ?? document.body)
    await sleep(1200)
  }

  // ── What the host would say ──────────────────────────────────────────────────────────────
  const say = (event: unknown) =>
    (window as unknown as { motion: (chat: string, line: string) => void }).motion(
      'chat-one',
      JSON.stringify(event)
    )
  const model = 'claude-opus-5-5'
  const use = (id: string, name: string, input: unknown) => {
    say({ event: { message: { id: `m${id}` }, type: 'message_start' }, type: 'stream_event' })
    say({
      message: {
        content: [{ id, input, name, type: 'tool_use' }],
        id: `m${id}`,
        model,
        role: 'assistant',
      },
      type: 'assistant',
    })
  }
  const answered = (id: string, content: string) =>
    say({
      message: { content: [{ content, tool_use_id: id, type: 'tool_result' }], role: 'user' },
      type: 'user',
    })
  let written = 0
  const stream = async (words: string) => {
    written += 1
    const id = `w${written}`
    const event = (e: unknown) => say({ event: e, type: 'stream_event' })
    event({ message: { id }, type: 'message_start' })
    event({
      content_block: { text: '', type: 'text' },
      index: 0,
      type: 'content_block_start',
    })
    for (let i = 0; i < words.length; i += 24) {
      const delta = { text: words.slice(i, i + 24), type: 'text_delta' }
      event({ delta, index: 0, type: 'content_block_delta' })
      await sleep(40)
    }
    event({ index: 0, type: 'content_block_stop' })
    say({
      message: { content: [{ text: words, type: 'text' }], id, model, role: 'assistant' },
      type: 'assistant',
    })
  }

  // ── The measure ──────────────────────────────────────────────────────────────────────────
  type Place = { at: number; on: boolean; x: number; y: number }
  const drawn = (root: string) =>
    all(`${root} *`).filter(
      (el) =>
        el.matches('img,video,textarea,button,[data-flight],[data-effect]') ||
        [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.nodeValue?.trim() !== '')
    )
  /** Plays `act`, then says what jumped by more than `limit` px. */
  const watch = async (act: () => unknown, ms: number, root = 'body') => {
    const places = new Map<Element, Place[]>()
    let on = true
    let at = 0
    const look = async () => {
      while (on) {
        await frame()
        at += 1
        for (const el of drawn(root)) {
          const b = el.getBoundingClientRect()
          if (
            b.width <= 2 ||
            !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
          )
            continue
          const list = places.get(el) ?? []
          list.push({ at, on: seen(el), x: b.left, y: b.top })
          places.set(el, list)
        }
      }
    }
    const looking = look()
    await sleep(60)
    await act()
    await sleep(ms)
    on = false
    await looking
    const jumps: string[] = []
    for (const [el, list] of places)
      for (const axis of ['x', 'y'] as const) {
        const by = list.slice(1).map((p, i) => {
          const was = list[i]
          return was?.at === p.at - 1 ? p[axis] - was[axis] : 0
        })
        for (const [i, d] of by.entries()) {
          const beside = Math.max(Math.abs(by[i - 1] ?? 0), Math.abs(by[i + 1] ?? 0))
          if (Math.abs(d) <= limit || beside > Math.abs(d) * 0.2) continue
          // Out of the window at both ends, nobody saw it.
          if (!list[i]?.on && !list[i + 1]?.on) continue
          const name = text(el).replace(/^\|/, '').slice(0, 32)
          jumps.push(`${axis} ${d > 0 ? '+' : ''}${Math.round(d)} ${el.tagName} "${name}"`)
        }
      }
    return jumps
  }

  /** The last place `css` was drawn at while `act` plays: what flies is gone once it has landed. */
  const lastOf = async (css: string, act: () => unknown, ms: number) => {
    let last: DOMRect | undefined
    const until = performance.now() + ms
    act()
    while (performance.now() < until) {
      await frame()
      last = document.querySelector(css)?.getBoundingClientRect() ?? last
    }
    return last
  }

  // ── The movements ────────────────────────────────────────────────────────────────────────
  const prose =
    'What is drawn slides there, which is why it reads where things **stood** first.\n\n' +
    '1. One line\n2. Another line of the list\n\n'
  const field = () => all<HTMLTextAreaElement>('textarea').find(seen)
  const type = (words: string) => {
    const el = field()
    if (!el) throw new Error('no field')
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(el, words)
    el.dispatchEvent(new InputEvent('input', { bubbles: true }))
    return el
  }
  const pictures = () => all('button[aria-label*="view larger"]').filter(seen)

  const moves: Record<string, () => Promise<string[]>> = {
    'a prompt is sent': async () => {
      await go('ws-one')
      type('A short prompt')
      await sleep(300)
      const short = await watch(() => key('Enter', {}, field() ?? null), 1500)
      await sleep(4000)
      type('A long prompt, with words that wrap over several lines, '.repeat(6))
      await sleep(400)
      const long = await watch(() => key('Enter', {}, field() ?? null), 1500)
      return field()?.value === '' ? [...short, ...long] : ['it was not sent']
    },
    'an answer is written': async () => {
      await go('ws-one')
      const code = `\`\`\`ts\n${'const x = measure(1)\n'.repeat(10)}\`\`\`\n\n`
      return watch(async () => stream(prose + code + prose), 600)
    },
    'the reader scrolls up while an answer is written': async () => {
      await go('ws-one')
      const column = all('[data-column]').find(seen)
      let el = column?.parentElement
      while (el && getComputedStyle(el).overflowY !== 'auto') el = el.parentElement
      if (!el) return ['no chat']
      const writing = stream(prose.repeat(8))
      await sleep(600)
      const from = el.scrollTop
      for (let i = 0; i < 40; i++) {
        el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -6 }))
        el.scrollTop -= 6
        await frame()
      }
      const left = el.scrollTop
      await sleep(600)
      const wrong = left > from - 200 ? [`240px up, it went ${Math.round(from - left)}px`] : []
      if (Math.abs(el.scrollTop - left) > 1) wrong.push('it did not stay where it was left')
      await writing
      return wrong
    },
    'a tool runs, then the turn ends': async () => {
      await go('ws-one')
      return watch(async () => {
        use('t1', 'Bash', { command: 'ls -la' })
        await sleep(400)
        answered('t1', 'a\nb\nc')
        await sleep(400)
        use('t2', 'Edit', { file_path: '/x/y.ts', new_string: 'c\nd', old_string: 'a' })
        answered('t2', 'ok')
        await sleep(400)
        say({ duration_ms: 4000, subtype: 'success', total_cost_usd: 0.12, type: 'result' })
      }, 600)
    },
    'agents write to each other': async () => {
      await go('ws-one')
      return watch(async () => {
        use('r1', 'mcp__logit__relay', { text: 'Is the row right?', to: 'codex' })
        await sleep(400)
        answered('r1', JSON.stringify({ by: 'codex', chat: 'b', id: 'sent', to: 'Codex' }))
        await sleep(300)
        say({ id: 'sent', state: 'read', type: 'logit_relay' })
        await sleep(300)
        say({ duration_ms: 4000, subtype: 'success', total_cost_usd: 0.12, type: 'result' })
        await sleep(300)
        const content = `<relay>\nNote.\nfrom: codex\nbeside: yes\nmessage: back\nkind: answer\nanswers: sent\n\n${prose}\n</relay>`
        say({
          message: { message: { content, role: 'user' }, type: 'user', uuid: 'back' },
          type: 'logit_sent',
        })
        say({ command_uuid: 'back', state: 'started', type: 'command_lifecycle' })
      }, 900)
    },
    'Show all, then Show less': async () => {
      await go('ws-amber')
      const more = all('button').find((b) => (b.textContent ?? '').startsWith('Show all'))
      more?.scrollIntoView({ block: 'center' })
      await sleep(500)
      const opens = await watch(() => click(button(/Show all/)), 500)
      button(/Show less/).scrollIntoView({ block: 'center' })
      await sleep(400)
      return [...opens, ...(await watch(() => click(button(/Show less/)), 500))]
    },
    'a tab opens, then closes': async () => {
      await go('ws-one')
      // The pane slides in from the side, all of it: the bar is what is looked at.
      const bar = '[role=tablist]'
      const tabs = () => all('[role=tab]').filter(seen).length
      const before = tabs()
      const newTab = () => key('t', { code: 'KeyT', metaKey: true })
      const opens = await watch(newTab, 700, bar)
      if (tabs() !== before + 1) return ['the tab did not open']
      const closes = await watch(() => key('w', { code: 'KeyW', metaKey: true }), 700, bar)
      const fill = await lastOf('[data-effect]', newTab, 700)
      const tab = all('[role=tab][aria-selected=true]').find(seen)?.getBoundingClientRect()
      const off = fill && tab ? Math.abs(fill.width - tab.width) : 0
      const lands = off > 24 ? [`the pill lands ${Math.round(off)}px off its tab`] : []
      return [...lands, ...opens, ...closes]
    },
    'a picture is enlarged': async () => {
      // The mock pictures are small. A phone's screenshot is taller than any window.
      const phone = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="1170" height="2532"><rect width="1170" height="2532" fill="teal"/></svg>')}`
      const large = (src: string) => (src.startsWith('data:image/svg') ? phone : src)
      // React writes it both ways.
      // oxlint-disable-next-line typescript/unbound-method -- called on its element below
      const set = Element.prototype.setAttribute
      HTMLImageElement.prototype.setAttribute = function swap(name, value) {
        set.call(this, name, name === 'src' ? large(value) : value)
      }
      Object.defineProperty(HTMLImageElement.prototype, 'src', {
        get(this: HTMLImageElement) {
          return this.getAttribute('src') ?? ''
        },
        set(this: HTMLImageElement, src: string) {
          this.setAttribute('src', src)
        },
      })
      await go('ws-amber')
      click(button(/Show me the menu work/))
      await sleep(2500)
      const wrong: string[] = []
      for (const name of [/^After/, /^Before/]) {
        const tile = all('button[aria-label*="view larger"]').find(
          (b) => name.test(b.getAttribute('aria-label') ?? '') && b.querySelector('img') !== null
        )
        tile?.scrollIntoView({ block: 'center' })
        await sleep(600)
        if (!tile || pictures().length === 0) return ['no picture to enlarge']
        const inner = tile.querySelector('img') ?? tile
        const last = await lastOf('[data-flight]', () => click(inner), 1200)
        const big = document.querySelector('[data-slot=dialog-content] img')
        const there = big?.getBoundingClientRect()
        if (!last || !there) wrong.push(`${name}: it did not grow`)
        else {
          const off = Math.max(Math.abs(last.width - there.width), Math.abs(last.top - there.top))
          // A frame short of its end is a few pixels short of its place.
          if (off > limit) wrong.push(`${name}: it lands ${Math.round(off)}px off its place`)
        }
        key('Escape', {}, document.querySelector('[data-slot=dialog-content]'))
        await sleep(700)
      }
      return wrong
    },
    'surfaces open beside the chat': async () => {
      await go('ws-one')
      key('b', { altKey: true, code: 'KeyB', metaKey: true })
      await sleep(800)
      click(button(/^\|Git/))
      await sleep(800)
      const jumps: string[] = []
      for (const name of [/Pull request/, /Browser/])
        jumps.push(
          ...(await watch(async () => {
            click(button(/Open a surface/))
            await sleep(350)
            const row = all('[role=menu] [role=menuitem]').find((r) => name.test(text(r)))
            if (row) click(row)
          }, 900))
        )
      return jumps
    },
  }
  ;(window as unknown as { moves: typeof moves }).moves = moves
  return Object.keys(moves)
}

interface View {
  close: () => void
  evaluate: <T>(code: string) => Promise<T>
  navigate: (url: string) => Promise<void>
}
const WebView = (Bun as unknown as { WebView: new (o: object) => View }).WebView

/** Pixels in one frame that nobody sees; a line of text is 20. */
const LIMIT = 12
/** At once: more, and the Mac is late on every page. */
const PAGES = 3

async function serve(): Promise<{ stop: () => Promise<void>; url: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'logit-motion-'))
  await build({
    build: { emptyOutDir: true, outDir: dir, reportCompressedSize: false },
    // The mock data stands behind this flag.
    define: { 'import.meta.env.DEV': 'true' },
    logLevel: 'error',
  })
  const server = Bun.serve({
    fetch: async (request) => {
      const { pathname } = new URL(request.url)
      const file = Bun.file(join(dir, pathname === '/' ? 'index.html' : pathname))
      return (await file.exists()) ? new Response(file) : new Response(null, { status: 404 })
    },
    hostname: '127.0.0.1',
    port: 0,
  })
  return {
    stop: async () => {
      await server.stop(true)
      await rm(dir, { recursive: true })
    },
    url: `http://127.0.0.1:${server.port}/?motion&show`,
  }
}

async function open(url: string) {
  const view = new WebView({ height: 860, width: 1240 })
  await view.navigate(url)
  await Bun.sleep(1500)
  const names = await view.evaluate<string[]>(`(${page.toString()})(${LIMIT})`)
  return { names, view }
}

const args = process.argv.slice(2)
const only = args.includes('--only') ? (args[args.indexOf('--only') + 1] ?? '') : ''
const given = args.find((a) => a.startsWith('http'))
const site = given === undefined ? await serve() : { stop: async () => {}, url: given }

const first = await open(site.url)
first.view.close()
const left = first.names.filter((n) => n.includes(only))
let failed = 0
/** On a page of its own: a movement never starts on what the one before left. */
const play = async (name: string) => {
  const { view } = await open(site.url)
  const jumps = await view
    .evaluate<string[]>(`window.moves[${JSON.stringify(name)}]()`)
    .catch((error: unknown) => [String(error)])
  view.close()
  return jumps
}
const work = async () => {
  for (let name = left.shift(); name !== undefined; name = left.shift()) {
    // A slide whose frames came late looks like a jump, once. A jump does it again.
    const jumps = (await play(name)).length > 0 ? await play(name) : []
    if (jumps.length > 0) failed += 1
    console.log(`${jumps.length > 0 ? '✗' : '✓'} ${name}`)
    for (const jump of jumps.slice(0, 6)) console.log(`    ${jump}`)
    if (jumps.length > 6) console.log(`    and ${jumps.length - 6} more`)
  }
}
await Promise.all(Array.from({ length: PAGES }, work))
await site.stop()
if (failed > 0)
  console.log(`\n${failed} jump. A slide moves on every frame: see DESIGN.md › Motion.`)
process.exit(failed > 0 ? 1 : 0)
