import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'

import { fitted, follower } from './motion'

const room = { height: 600, left: 100, top: 50, width: 1000 }

test('a picture enlarged lands whole and centred in its room', () => {
  expect(fitted({ height: 1000, width: 2000 }, room)).toEqual({
    height: 500,
    left: 100,
    top: 100,
    width: 1000,
  })
})

test('and never larger than itself', () => {
  expect(fitted({ height: 100, width: 200 }, room)).toEqual({
    height: 100,
    left: 500,
    top: 300,
    width: 200,
  })
})

describe('what is pushed glides', () => {
  let now = 0
  let queue: FrameRequestCallback[] = []
  let clock: { mockRestore: () => void }
  const box = () => ({ style: { translate: '' } }) as unknown as HTMLElement
  const at = (el: HTMLElement) => Number(/^0 (-?[\d.e-]+)px$/.exec(el.style.translate)?.[1] ?? 0)
  const step = () => {
    now += 1000 / 60
    const due = queue
    queue = []
    for (const run of due) run(now)
  }
  const real = {
    cancel: globalThis.cancelAnimationFrame,
    request: globalThis.requestAnimationFrame,
    window: globalThis.window,
  }
  beforeEach(() => {
    now = 0
    queue = []
    clock = spyOn(performance, 'now').mockImplementation(() => now)
    globalThis.requestAnimationFrame = (run) => queue.push(run)
    globalThis.cancelAnimationFrame = () => {
      queue = []
    }
    globalThis.window = { matchMedia: () => ({ matches: false }) } as unknown as typeof window
    globalThis.matchMedia = globalThis.window.matchMedia
  })
  afterEach(() => {
    clock.mockRestore()
    globalThis.requestAnimationFrame = real.request
    globalThis.cancelAnimationFrame = real.cancel
    globalThis.window = real.window
  })

  test('pushed again on the way, it never goes further than the push in a frame', () => {
    const el = box()
    const glide = follower(() => el)
    let top = 0
    let drawn = 0
    let most = 0
    for (let i = 0; i < 90; i++) {
      // A line of text every fifth frame: the page scrolls by it, at once.
      if (i % 5 === 0 && i < 40) {
        top -= 24
        glide.push(24, 800)
      }
      step()
      most = Math.max(most, Math.abs(top + at(el) - drawn))
      drawn = top + at(el)
    }
    expect(most).toBeLessThan(12)
    expect(el.style.translate).toBe('')
    expect(drawn).toBe(top)
  })

  test('what stands at the end stays there, and goes with the rest once it no longer does', () => {
    const [el, foot] = [box(), box()]
    let end = [foot]
    const glide = follower(
      () => el,
      () => end
    )
    glide.push(40, 800)
    step()
    expect(at(el)).toBeGreaterThan(0)
    expect(at(el) + at(foot)).toBe(0)
    end = []
    step()
    expect(foot.style.translate).toBe('')
  })

  test('further than it may go, it is there at once', () => {
    const el = box()
    follower(() => el).push(900, 800)
    expect(el.style.translate).toBe('')
  })
})
