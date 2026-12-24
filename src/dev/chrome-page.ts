// `?chrome` (with `?browser`): this Mac's pages as Chrome sends them (src-tauri/src/chrome.rs),
// src/dev/checkout.html run in a frame out of sight and painted as pictures: what is clicked and
// typed shows in it, its Delivery field opens a native list, and an element can be taken with
// the app's own page scripts. `?chrome=fail`: the page does not open.
import { emit } from '@tauri-apps/api/event'

import type { PageInput } from '../app/use-chrome-page'

import findScript from '../../src-tauri/src/page/find.js?raw'
import grabScript from '../../src-tauri/src/page/grab.js?raw'
import sourceScript from '../../src-tauri/src/page/source.js?raw'

const SCREENS: Record<string, [number, number]> = {
  desktop: [1240, 1000],
  large: [1920, 1080],
  phone: [390, 844],
  tablet: [820, 1180],
  wide: [1440, 900],
}

interface Space {
  width: number
  height: number
  scale: number
}

type Grabber = Record<'over' | 'take' | 'off', (x: number, y: number, zoom: number) => void>
type Page = Window &
  typeof globalThis & { logitHint: (said: string) => void; eval: (js: string) => unknown }

const page = {
  frame: null as HTMLIFrameElement | null,
  frames: null as { onmessage: (picture: ArrayBuffer) => void } | null,
  id: '',
  /** The scripts' own marks (closed shadow roots), by host. */
  marks: new WeakMap<Element, ShadowRoot>(),
  size: 'desktop',
  space: { height: 0, scale: 1, width: 0 } as Space,
}

/** browser.rs `Size::laid`. */
function laid() {
  const { size, space } = page
  const [w, h] = SCREENS[size] ?? [space.width, space.height]
  const around = size === 'phone' || size === 'tablet' ? 16 : 0
  const zoom = Math.min(1, (space.width - around * 2) / w, (space.height - around * 2) / h)
  const [width, height] = [Math.round(w * zoom), Math.round(h * zoom)]
  const x = Math.round((space.width - width) / 2)
  const y = Math.round((space.height - height) / 2)
  return { h, height, w, width, x, y, zoom }
}

const hint = (said: object) => void emit('browser-hint', { hint: said, id: page.id })

async function open() {
  const frame = document.createElement('iframe')
  Object.assign(frame.style, { border: '0', left: '-9999px', position: 'fixed', top: '0' })
  frame.inert = true
  frame.src = '/src/dev/checkout.html'
  page.frame = frame
  await new Promise((done) => {
    frame.addEventListener('load', done, { once: true })
    document.body.append(frame)
  })
  const w = frame.contentWindow as Page
  w.logitHint = (said) => hint(JSON.parse(said) as object)
  // oxlint-disable-next-line typescript/unbound-method -- called on each host below
  const attach = w.Element.prototype.attachShadow
  w.Element.prototype.attachShadow = function keep(init) {
    const root = attach.call(this, init)
    page.marks.set(this, root)
    return root
  }
  w.eval(`(() => {\n${findScript}\n${sourceScript}\n${grabScript}\n})()`)
}

/** The page as a picture: its document, drawn by an SVG. */
async function paint(w: number, h: number, scale: number): Promise<Blob | null> {
  const doc = page.frame?.contentDocument
  if (!doc) return null
  const copy = doc.documentElement.cloneNode(true) as HTMLElement
  for (const el of copy.querySelectorAll('script, logit-grab')) el.remove()
  for (const style of copy.querySelectorAll('style'))
    style.textContent = (style.textContent ?? '').replace(':root', 'html')
  const fields = [...doc.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input,select')]
  for (const [i, el] of copy.querySelectorAll('input,select').entries()) {
    const value = fields[i]?.value ?? ''
    el.setAttribute('value', value)
    for (const o of el.querySelectorAll('option'))
      o.toggleAttribute('selected', o.textContent === value)
  }
  copy.style.cssText = `display:block;height:${h}px;overflow:hidden`
  for (const host of doc.querySelectorAll<HTMLElement>('logit-grab')) {
    const over = document.createElement('div')
    over.style.cssText = `position:absolute;inset:0;opacity:${getComputedStyle(host).opacity}`
    for (const mark of page.marks.get(host)?.children ?? []) over.append(mark.cloneNode(true))
    copy.append(over)
  }
  const html = new XMLSerializer().serializeToString(copy)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><foreignObject width="100%" height="100%">${html}</foreignObject></svg>`
  const image = new Image(w, h)
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
  await image.decode()
  const canvas = new OffscreenCanvas(Math.ceil(w * scale), Math.ceil(h * scale))
  const c = canvas.getContext('2d')
  c?.scale(scale, scale)
  // Past its last whole pixel, a picture without alpha turns black.
  c?.drawImage(image, 0, 0, w + 2 / scale, h + 2 / scale)
  return canvas.convertToBlob({ quality: 0.92, type: 'image/jpeg' })
}

async function draw() {
  const { h, height, w, width, x, y, zoom } = laid()
  if (page.frame) Object.assign(page.frame.style, { height: `${h}px`, width: `${w}px` })
  await emit('browser-laid', { height, id: page.id, width, x, y, zoom })
  const picture = await paint(w, h, zoom * page.space.scale)
  if (picture) page.frames?.onmessage(await picture.arrayBuffer())
}

let until = 0
let drawing = false
/** Pictures for as long as what an input started may move. */
async function follow() {
  until = Date.now() + 400
  if (drawing) return
  drawing = true
  while (Date.now() < until) {
    await draw()
    await new Promise((done) => requestAnimationFrame(done))
  }
  drawing = false
}

function take(input: PageInput) {
  const w = page.frame?.contentWindow as Page | null | undefined
  const doc = w?.document
  if (!w || !doc) return
  if (input.kind === 'grab') {
    const grabber = (w as unknown as Record<symbol, Grabber | undefined>)[Symbol.for('logit-grab')]
    grabber?.[input.event](input.x, input.y, laid().zoom)
    return
  }
  const field = doc.activeElement
  if (field instanceof w.HTMLInputElement) {
    if (input.kind === 'text') field.value += input.text
    if (input.kind === 'key' && input.down) {
      if (input.command === 'deleteBackward') field.value = field.value.slice(0, -1)
      else if (input.text !== '\r') field.value += input.text
    }
  }
  if (input.kind === 'pick' && field instanceof w.HTMLSelectElement)
    field.selectedIndex = input.index
  if (input.kind !== 'mouse') return
  if (input.event === 'mouseWheel') w.scrollBy(input.dx ?? 0, input.dy ?? 0)
  const el = doc.elementFromPoint(input.x, input.y)
  if (input.event === 'mouseMoved' && el) hint({ cursor: w.getComputedStyle(el).cursor })
  if (input.event !== 'mousePressed' || !(el instanceof w.HTMLElement)) return
  el.focus()
  el.click()
  if (!(el instanceof w.HTMLSelectElement)) return
  const { height, width, x, y } = el.getBoundingClientRect()
  const options = [...el.options].map((o) => ({ disabled: o.disabled, label: o.label }))
  hint({ list: { height, options, picked: el.selectedIndex, width, x, y } })
}

/** chrome.rs' commands; undefined for any other. */
export async function chromePage(cmd: string, args: Record<string, unknown>, fail: boolean) {
  if (cmd === 'page_show' && fail) throw new Error('Chrome did not answer')
  if (cmd === 'page_show' || cmd === 'page_space') {
    if (args.frames !== undefined) page.frames = args.frames as typeof page.frames
    page.id = args.id as string
    page.space = args.space as Space
    if (page.frame === null) await open()
  } else if (cmd === 'browser_size') page.size = args.size as string
  else if (cmd === 'page_input') for (const input of args.inputs as PageInput[]) take(input)
  if (page.frames) void follow()
}
