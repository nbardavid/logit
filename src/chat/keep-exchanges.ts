import type { Exchange, Item, Keyed } from './model'

const sameKeyed = (a: readonly Keyed[], b: readonly Keyed[]) =>
  a.length === b.length && a.every((k, i) => k.block === b[i]?.block && k.key === b[i]?.key)

const sameItem = (a: Item, b: Item | undefined) =>
  b !== undefined &&
  a.key === b.key &&
  (a.kind === 'block'
    ? b.kind === 'block' && a.block === b.block
    : b.kind === 'group' && a.shown === b.shown && sameKeyed(a.blocks, b.blocks))

/**
 * `next`, keeping each exchange of `prev` that did not change: the same object, so a memoized
 * view of it skips the frame. While Claude writes, only the live exchange is new.
 */
export function keepExchanges(prev: readonly Exchange[], next: Exchange[]): Exchange[] {
  const before = new Map(prev.map((e) => [e.key, e]))
  return next.map((e) => {
    const old = before.get(e.key)
    const same =
      old !== undefined &&
      old.user === e.user &&
      old.end === e.end &&
      old.live === e.live &&
      old.answer === e.answer &&
      old.blocks.length === e.blocks.length &&
      old.blocks.every((b, i) => b === e.blocks[i]) &&
      old.items.length === e.items.length &&
      old.items.every((it, i) => sameItem(it, e.items[i]))
    return same ? old : e
  })
}
