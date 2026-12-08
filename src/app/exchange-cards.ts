import { useRef } from 'react'

import type { Exchange } from '../chat/model'
import type { PrRef } from '../git/pr-link'

import { cardSpot, chatPrCards } from '../chat/pr-cards'

export /**
 * The chat's PR cards (`chatPrCards`), split by exchange. An exchange keeps the same map while
 * its cards stay the same, so its memoized view is not drawn again for them.
 */
function useExchangeCards(all: readonly Exchange[]): Map<string, Map<string, PrRef[]>> {
  const kept = useRef(new Map<string, { map: Map<string, PrRef[]>; sig: string }>())
  const next = new Map<string, { map: Map<string, PrRef[]>; sig: string }>()
  const spots = chatPrCards(all)
  for (const ex of all) {
    const map = new Map<string, PrRef[]>()
    for (const it of ex.items) {
      const refs = spots.get(cardSpot(ex.key, it.key))
      if (refs) map.set(cardSpot(ex.key, it.key), refs)
    }
    if (map.size === 0) continue
    const sig = JSON.stringify([...map])
    const old = kept.current.get(ex.key)
    next.set(ex.key, old?.sig === sig ? old : { map, sig })
  }
  kept.current = next
  return new Map([...next].map(([key, v]) => [key, v.map]))
}
