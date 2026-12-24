/**
 * `read`, worked out once per object: a state that did not change (never edited in place) gives
 * the answer it gave before. For what the window asks of every chat each time it draws.
 */
export function perObject<K extends object, V>(read: (of: K) => V): (of: K) => V {
  const known = new WeakMap<K, { value: V }>()
  return (of) => {
    const had = known.get(of)
    if (had) return had.value
    const value = read(of)
    known.set(of, { value })
    return value
  }
}
