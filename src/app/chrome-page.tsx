import { type MouseEvent, type PointerEvent, useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from '@/components/ui/menu'
import { Textarea } from '@/components/ui/textarea'

import { heldKeys, pageKey } from '../chat/page-keys'
import { browserId } from './browser-tabs'
import { spinner } from './git-panel'
import { type PageInput, useChromePage } from './use-chrome-page'
import { type Grabbing, useGrab } from './use-grab'

const BUTTONS = ['left', 'middle', 'right', 'back', 'forward']

/**
 * A page of this Mac as Chrome draws it (src-tauri/src/chrome.rs): its picture, and over it
 * the user's own pointer and keyboard. It takes the keyboard only when clicked.
 */
export function ChromePage({
  grabbing,
  shown,
  url,
}: {
  url: string
  shown: boolean
  grabbing: Grabbing
}) {
  const [place, setPlace] = useState<HTMLDivElement | null>(null)
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null)
  const keys = useRef<HTMLTextAreaElement>(null)
  const composing = useRef(false)
  const page = useChromePage(url, place, canvas, shown)
  const { laid, list, send } = page

  /** Where the pointer is, in the page's own pixels. */
  const spot = (e: { clientX: number; clientY: number }) => {
    const box = canvas?.getBoundingClientRect()
    if (!box || !laid) return null
    return { x: (e.clientX - box.left) / laid.zoom, y: (e.clientY - box.top) / laid.zoom }
  }
  const grab = useGrab(browserId(url), spot, send, grabbing)

  const mouse = (e: MouseEvent | WheelEvent, event: (PageInput & { kind: 'mouse' })['event']) => {
    const at = spot(e)
    if (!at || !laid) return
    const held = e.buttons % 2 === 1 ? 'left' : 'none'
    const moving = event === 'mouseMoved' || event === 'mouseWheel'
    send({
      button: moving ? held : (BUTTONS[e.button] ?? 'none'),
      buttons: e.buttons,
      clicks: moving ? 0 : Math.max(1, e.detail),
      event,
      kind: 'mouse',
      modifiers: heldKeys(e),
      ...at,
      ...('deltaY' in e && { dx: e.deltaX / laid.zoom, dy: e.deltaY / laid.zoom }),
    })
  }

  // React's own wheel listener cannot keep the panel still.
  const wheel = useRef(mouse)
  wheel.current = mouse
  useEffect(() => {
    if (!canvas) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      wheel.current(e, 'mouseWheel')
    }
    canvas.addEventListener('wheel', onWheel, { passive: false })
    return () => canvas.removeEventListener('wheel', onWheel)
  }, [canvas])

  /** Words that came whole (an accent, dictation, the emoji picker). */
  const flush = () => {
    const field = keys.current
    if (!field || composing.current || field.value === '') return
    send({ kind: 'text', text: field.value })
    field.value = ''
  }
  const copy = (e: { preventDefault: () => void }, cut: boolean) => {
    e.preventDefault()
    send({ cut, kind: 'copy' })
  }

  return (
    <div ref={setPlace} className="absolute inset-0 overflow-hidden">
      <canvas
        ref={setCanvas}
        role="img"
        aria-label="The page"
        className="absolute"
        style={
          laid
            ? {
                cursor: grab.on || grabbing.armed ? 'crosshair' : page.cursor,
                height: laid.height,
                left: laid.x,
                top: laid.y,
                width: laid.width,
              }
            : { visibility: 'hidden' }
        }
        onPointerDown={(e: PointerEvent<HTMLCanvasElement>) =>
          e.currentTarget.setPointerCapture(e.pointerId)
        }
        onMouseDown={(e) => {
          e.preventDefault()
          if (grab.press(e)) return
          keys.current?.focus({ preventScroll: true })
          mouse(e, 'mousePressed')
        }}
        onMouseUp={(e) => void (grab.release(e) || mouse(e, 'mouseReleased'))}
        onMouseMove={(e) => void (grab.move(e) || mouse(e, 'mouseMoved'))}
        onMouseLeave={grab.leave}
        onContextMenu={(e) => e.preventDefault()}
      />
      <Textarea
        look="bare"
        ref={keys}
        aria-label="Type in the page"
        className="pointer-events-none absolute top-0 left-0 size-px resize-none opacity-0"
        tabIndex={-1}
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        onKeyDown={(e) => {
          const pressed = pageKey({
            ...keyOf(e),
            keyCode: e.nativeEvent.isComposing ? 229 : e.keyCode,
          })
          if (pressed.kind === 'leave') return
          e.stopPropagation()
          e.nativeEvent.stopImmediatePropagation()
          if (pressed.kind === 'paste') return
          e.preventDefault()
          if (pressed.kind === 'copy') send(pressed)
          else if (pressed.kind === 'reload') page.reload()
          else send({ ...pressed, ...keyOf(e), down: true, repeat: e.repeat })
        }}
        onKeyUp={(e) => {
          if (e.nativeEvent.isComposing || e.key === 'Dead') return
          send({
            ...keyOf(e),
            command: '',
            down: false,
            kind: 'key',
            modifiers: heldKeys(e),
            repeat: false,
            text: '',
          })
        }}
        onCompositionStart={() => (composing.current = true)}
        onCompositionEnd={() => {
          composing.current = false
          flush()
        }}
        onInput={flush}
        onCopy={(e) => copy(e, false)}
        onCut={(e) => copy(e, true)}
        onPaste={(e) => {
          e.preventDefault()
          const text = e.clipboardData.getData('text/plain')
          if (text !== '') send({ kind: 'text', text })
        }}
      />
      {!laid && page.error === null && (
        <div className="absolute inset-0 grid place-items-center">{spinner}</div>
      )}
      {page.error !== null && (
        <div className="bg-chrome absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
          <span className="text-muted-foreground text-sm">The page did not open.</span>
          <span className="text-label max-w-full truncate text-xs">{page.error}</span>
          <Button variant="outline" size="sm" onClick={page.retry}>
            Try again
          </Button>
        </div>
      )}
      {list && laid && (
        <Menu open onOpenChange={(open) => !open && page.closeList()}>
          <MenuTrigger
            aria-label="List"
            className="pointer-events-none absolute opacity-0"
            style={{
              height: list.height * laid.zoom,
              left: laid.x + list.x * laid.zoom,
              top: laid.y + list.y * laid.zoom,
              width: list.width * laid.zoom,
            }}
          />
          <MenuContent finalFocus={keys} className="max-h-[min(20rem,var(--available-height))]">
            <MenuRadioGroup
              value={list.picked}
              onValueChange={(index) => send({ index: Number(index), kind: 'pick' })}
            >
              {list.options.map((o, i) => (
                // oxlint-disable-next-line react/no-array-index-key -- its place is what it is
                <MenuRadioItem key={i} value={i} disabled={o.disabled} closeOnClick>
                  {o.label}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuContent>
        </Menu>
      )}
    </div>
  )
}

const keyOf = (e: {
  key: string
  code: string
  keyCode: number
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
}) => ({
  altKey: e.altKey,
  code: e.code,
  ctrlKey: e.ctrlKey,
  key: e.key,
  keyCode: e.keyCode,
  metaKey: e.metaKey,
  shiftKey: e.shiftKey,
})
