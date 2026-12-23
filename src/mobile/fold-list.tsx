// A list whose rows fold in where they arrive and fold away where they were: a workspace that
// starts, finishes, is parked or deleted on the Mac moves here without a jump.
import { type ReactNode, useEffect, useState } from 'react'

import { Fold } from '@/lib/presence'

import { withLeaving } from './model'

/** As long as `Fold` takes to close. */
const GONE = 320

export function FoldList({ rows }: { rows: readonly { id: string; node: ReactNode }[] }) {
  const ids = rows.map((r) => r.id)
  const [order, setOrder] = useState(ids)
  // The rows there at first show at once; only the later ones fold in.
  const [drawn, setDrawn] = useState(false)
  useEffect(() => setDrawn(true), [])

  const next = withLeaving(order, ids)
  if (next.join() !== order.join()) setOrder(next)

  const present = ids.join()
  useEffect(() => {
    const timer = setTimeout(() => {
      const here = new Set(present.split(','))
      setOrder((o) => (o.every((id) => here.has(id)) ? o : o.filter((id) => here.has(id))))
    }, GONE)
    return () => clearTimeout(timer)
  }, [present])

  const nodes = new Map(rows.map((r) => [r.id, r.node]))
  return next.map((id) => (
    <Fold key={id} enter={drawn}>
      {nodes.get(id) ?? null}
    </Fold>
  ))
}
