import { expect, test } from 'bun:test'

import { freeAnimations } from './free-animations'

class Played extends EventTarget {
  timeline: object | null = {}
}

test('an animation loses its timeline once over, whoever started it', () => {
  const own = new Played()
  const styled = new Played()
  const proto = { animate: () => own, getAnimations: () => [styled] }
  freeAnimations(proto as never)
  const el = proto as unknown as Element

  expect(el.animate([], 100) as unknown).toBe(own)
  expect(el.getAnimations() as unknown[]).toEqual([styled])
  el.getAnimations()
  expect(own.timeline).not.toBeNull()
  own.dispatchEvent(new Event('finish'))
  styled.dispatchEvent(new Event('cancel'))
  expect(own.timeline).toBeNull()
  expect(styled.timeline).toBeNull()
})
