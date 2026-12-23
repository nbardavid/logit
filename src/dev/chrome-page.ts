// `?chrome` (with `?browser`): this Mac's pages as Chrome sends them (src-tauri/src/chrome.rs),
// a drawn page instead of a real one: what is clicked and typed shows in it, its Size field
// opens a native list. `?chrome=fail`: the page does not open.
import { emit } from '@tauri-apps/api/event'

import type { PageInput } from '../app/use-chrome-page'

const SCREENS: Record<string, [number, number]> = {
  desktop: [1240, 1000],
  large: [1920, 1080],
  phone: [390, 844],
  tablet: [820, 1180],
  wide: [1440, 900],
}
const OPTIONS = ['Small', 'Medium', 'Large']
const LIST = { height: 40, width: 220, x: 60, y: 260 }

interface Space {
  width: number
  height: number
  scale: number
}

const page = {
  at: [0, 0],
  frames: null as { onmessage: (picture: ArrayBuffer) => void } | null,
  id: '',
  picked: 1,
  scroll: 0,
  size: 'desktop',
  space: { height: 0, scale: 1, width: 0 } as Space,
  text: '',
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

async function draw() {
  const { h, height, w, width, x, y, zoom } = laid()
  await emit('browser-laid', { height, id: page.id, width, x, y, zoom })
  const scale = zoom * page.space.scale
  const canvas = new OffscreenCanvas(Math.ceil(w * scale), Math.ceil(h * scale))
  const c = canvas.getContext('2d')
  if (!c) return
  c.scale(scale, scale)
  c.fillStyle = '#fff'
  c.fillRect(0, 0, w + 2, h + 2)
  c.fillStyle = '#1c1b19'
  c.font = '600 28px system-ui'
  c.fillText('Checkout', 60, 90 - page.scroll)
  c.font = '16px system-ui'
  c.fillText(`Name: ${page.text}`, 60, 160)
  c.fillText(`${w} × ${h}`, 60, 200)
  c.strokeStyle = '#c9c5bd'
  c.strokeRect(LIST.x, LIST.y, LIST.width, LIST.height)
  c.fillText(OPTIONS[page.picked] ?? '', LIST.x + 12, LIST.y + 26)
  c.fillStyle = '#d5321f'
  c.fillRect((page.at[0] ?? 0) - 4, (page.at[1] ?? 0) - 4, 8, 8)
  const picture = await canvas.convertToBlob({ quality: 0.9, type: 'image/jpeg' })
  page.frames?.onmessage(await picture.arrayBuffer())
}

function take(input: PageInput) {
  if (input.kind === 'text') page.text += input.text
  if (input.kind === 'pick') page.picked = input.index
  if (input.kind === 'key' && input.down) {
    if (input.command === 'deleteBackward') page.text = page.text.slice(0, -1)
    else if (input.text !== '\r') page.text += input.text
  }
  if (input.kind !== 'mouse') return
  if (input.event === 'mouseWheel') page.scroll += input.dy ?? 0
  if (input.event !== 'mousePressed') return
  page.at = [input.x, input.y]
  const [x, y] = [input.x - LIST.x, input.y - LIST.y]
  if (x < 0 || y < 0 || x > LIST.width || y > LIST.height) return
  const options = OPTIONS.map((label) => ({ disabled: false, label }))
  void emit('browser-hint', {
    hint: { list: { ...LIST, options, picked: page.picked } },
    id: page.id,
  })
}

/** chrome.rs' commands; undefined for any other. */
export async function chromePage(cmd: string, args: Record<string, unknown>, fail: boolean) {
  if (cmd === 'page_show' && fail) throw new Error('Chrome did not answer')
  if (cmd === 'page_show' || cmd === 'page_space') {
    if (args.frames !== undefined) page.frames = args.frames as typeof page.frames
    page.id = args.id as string
    page.space = args.space as Space
  } else if (cmd === 'browser_size') page.size = args.size as string
  else if (cmd === 'page_input') for (const input of args.inputs as PageInput[]) take(input)
  if (page.frames) await draw()
}
