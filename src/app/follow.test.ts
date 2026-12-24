import { expect, test } from 'bun:test'

import { type Hold, holdBottom, readScroll } from './follow'

/** A column whose scroll offset is held within its height, as the browser does. */
function column(scrollHeight: number, clientHeight: number, scrollTop: number) {
  let top = scrollTop
  return {
    clientHeight,
    scrollHeight,
    get scrollTop() {
      return Math.min(top, this.scrollHeight - this.clientHeight)
    },
    set scrollTop(to: number) {
      top = Math.min(to, this.scrollHeight - this.clientHeight)
    },
  }
}

const settle = (hold: Hold, el: ReturnType<typeof column>, hand = false) =>
  holdBottom(hold, el, hand, () => {
    el.scrollTop = el.scrollHeight
  })

test('a pinned column goes back to its bottom on any resize; an unpinned one stays put', () => {
  const el = column(1138, 516, 622)
  const hold = { pinned: true, top: 622 }
  // The window got shorter and the text longer: the reader did nothing.
  el.clientHeight = 216
  el.scrollHeight = 1208
  readScroll(hold, el, false)
  expect(hold.pinned).toBe(true)
  expect(settle(hold, el)).toBe(true)
  expect(el.scrollTop).toBe(992)
  // Taller again: the browser holds it at its bottom, which is no scroll up.
  el.clientHeight = 516
  readScroll(hold, el, false)
  expect(hold.pinned).toBe(true)

  hold.pinned = false
  el.scrollTop = 100
  hold.top = 100
  el.scrollHeight = 2000
  expect(settle(hold, el)).toBe(false)
  expect(el.scrollTop).toBe(100)
})

test('scrolling up while the answer is written leaves the bottom, however little', () => {
  const el = column(1000, 500, 500)
  const hold = { pinned: true, top: 500 }
  // The answer grows and the reader moves up 6px, before the scroll event is heard.
  el.scrollTop -= 6
  el.scrollHeight += 24
  expect(settle(hold, el, true)).toBe(false)
  expect(el.scrollTop).toBe(494)
  // Still near the bottom: it doesn't take the reader back.
  readScroll(hold, el, true)
  expect(hold.pinned).toBe(false)
})

test('scrolling back down to the bottom follows again', () => {
  const el = column(1000, 500, 300)
  const hold = { pinned: false, top: 300 }
  el.scrollTop = 400
  readScroll(hold, el, true)
  expect(hold.pinned).toBe(false)
  el.scrollTop = 460
  readScroll(hold, el, true)
  expect(hold.pinned).toBe(true)
})

test('the bounce past the bottom is not a scroll up', () => {
  const el = { clientHeight: 500, scrollHeight: 1000, scrollTop: 520 }
  const hold = { pinned: true, top: 500 }
  readScroll(hold, el, true)
  el.scrollTop = 510
  el.scrollHeight = 1010
  readScroll(hold, el, true)
  expect(hold.pinned).toBe(true)
})

test('a line that leaves as another comes moves the column up: not the reader', () => {
  const el = column(1000, 500, 500)
  const hold = { pinned: true, top: 500 }
  el.scrollTop = 464
  expect(settle(hold, el)).toBe(true)
  expect(el.scrollTop).toBe(500)
})
