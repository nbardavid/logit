// Where an element is written, on a React development build: the files and lines of the JSX
// that made it, nearest first. React 19 keeps, per element, the stack of its creation; its
// lines are those of the served file, put back on the source's by its source map. What is not
// certain is left out: a file whose line is unknown comes alone, a guess never.

const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const numbers = (segment) => {
  const out = []
  let value = 0
  let shift = 0
  for (const c of segment) {
    const digit = DIGITS.indexOf(c)
    value += (digit & 31) << shift
    shift += 5
    if (digit & 32) continue
    out.push(value & 1 ? -(value >> 1) : value >> 1)
    value = shift = 0
  }
  return out
}

/** The source and line a served line and column come from (both count from 1). */
const original = (map, line, column) => {
  if (typeof map?.mappings !== 'string') return null
  const rows = map.mappings.split(';', line)
  let [source, row] = [0, 0]
  let found = null
  for (let i = 0; i < rows.length; i++) {
    let start = 0
    for (const segment of rows[i].split(',')) {
      const [by, inSource, inRow] = numbers(segment)
      if (by === undefined) continue
      start += by
      if (inSource === undefined) continue
      source += inSource
      row += inRow
      if (i === line - 1 && start < column) found = { line: row + 1, source: map.sources[source] }
    }
  }
  return typeof found?.source === 'string'
    ? { ...found, source: `${map.sourceRoot ?? ''}${found.source}` }
    : null
}

/** Our own code's frames in a stack: where, and React's own calls left out. */
const framesOf = (stack) => {
  const out = []
  for (const line of String(stack).split('\n')) {
    if (/react[-_]stack[-_]bottom[-_]frame/.test(line)) break
    const m = /^\s*at (?:.*? \()?([a-z][\w-]*:.+?):(\d+):(\d+)\)?$/.exec(line)
    if (m && !/\/node_modules\/|\/@vite\/|\/@react-refresh/.test(m[1]))
      out.push({ column: Number(m[3]), line: Number(m[2]), url: m[1] })
  }
  return out
}

/** A served or mapped address as a path in the project. */
const pathOf = (address) => {
  let path = address.replace(/^about:\/\/React\/[^/]+\//, '')
  if (/^https?:/.test(path)) path = new URL(path).pathname.replace(/^\/@fs(?=\/)/, 'file://')
  if (path.startsWith('file://')) path = path.slice(7)
  else path = path.replace(/^[a-z][\w-]*:\/\/[^/]*/, '').replace(/^\/+/, '')
  path = path.replace(/^\([^)]*\)\//, '').replace(/^(\.\/)+/, '')
  try {
    return decodeURI(path.replace(/\?.*$/, ''))
  } catch {
    return path
  }
}

const LARGEST = 12_000_000
const mapAt = async (url, read) => {
  const text = await (await read(url)).text()
  if (text.length > LARGEST) return null
  const named = [...text.matchAll(/[#@] ?sourceMappingURL=(\S+)/g)].at(-1)?.[1]
  if (!named) return null
  if (!named.startsWith('data:')) return (await read(new URL(named, url).href)).json()
  const bytes = Uint8Array.from(atob(named.slice(named.indexOf(',') + 1)), (c) => c.charCodeAt(0))
  return JSON.parse(new TextDecoder().decode(bytes))
}

/** The first place of ours in a stack: `{ file, line }`, `line` null when not known for sure. */
const placeOf = async (stack, read, maps) => {
  for (const { column, line, url } of framesOf(stack)) {
    if (/^https?:/.test(url)) {
      if (!maps.has(url)) maps.set(url, await mapAt(url, read).catch(() => null))
      const from = original(maps.get(url), line, column)
      if (from) {
        const file = from.source.startsWith('/')
          ? from.source
          : pathOf(new URL(from.source, url).href)
        if (/(^|\/)node_modules\//.test(file)) continue
        return { file, line: from.line }
      }
    }
    // Served as written, but compiled: the file is sure, not the line. A bundle is neither.
    const file = pathOf(url)
    if (/\.[jt]sx$/.test(file)) return { file, line: null }
  }
  return null
}

const calledIn = (made) => {
  const type = made?.type
  for (const t of [type, type?.render, type?.type]) {
    const name = t?.displayName || t?.name
    if (typeof name === 'string' && name !== '') return name
  }
  return typeof made?.name === 'string' ? made.name : null
}

/** `[{ file, line, in }]`: where the element is written, then the component it is in, up. */
const writtenAt = async (el, read) => {
  const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'))
  let made = key && el[key]
  const [out, maps] = [[], new Map()]
  for (let up = 0; made && up < 12 && out.length < 3; up++) {
    const owner = made._debugOwner ?? made.owner
    const [old, stack] = [made._debugSource, made._debugStack ?? made.debugStack]
    let place = null
    if (old?.fileName) place = { file: old.fileName, line: old.lineNumber ?? null }
    else if (stack) place = await placeOf(stack.stack ?? stack, read, maps)
    if (place && !/\/node_modules\//.test(place.file)) out.push({ ...place, in: calledIn(owner) })
    made = owner
  }
  return out
}
