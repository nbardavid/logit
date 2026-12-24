// src-tauri/src/page/source.js, run as the page runs it.
import { describe, expect, test } from 'bun:test'

// @ts-ignore -- plain JS, read as text
import script from '../../src-tauri/src/page/source.js' with { type: 'text' }

type Read = (url: string) => Promise<Response>
interface Place {
  file: string
  line: number | null
  in?: string | null
}
// eslint-disable-next-line @typescript-eslint/no-implied-eval -- as the page evaluates it
const { framesOf, pathOf, writtenAt } = new Function(
  `${script as unknown as string}\nreturn { framesOf, pathOf, writtenAt }`
)() as {
  framesOf: (stack: string) => { url: string; line: number; column: number }[]
  pathOf: (address: string) => string
  writtenAt: (el: object, read: Read) => Promise<Place[]>
}

const AT = 'http://localhost:3000'
const stack = (frame: string) => ({
  stack: `Error: react-stack-top-frame\n    at exports.jsxDEV (${AT}/node_modules/.vite/deps/react.js?v=1:9:9)\n    at ${frame}\n    at Object.react_stack_bottom_frame (${AT}/x.js:1:1)\n    at late (${AT}/src/late.tsx:1:1)`,
})
// Served line 5 comes from line 2 of the source: `;;;;` then column 0 → row +1.
const map = btoa(JSON.stringify({ mappings: ';;;;AACA', sources: ['pay.tsx'], version: 3 }))
const served = `code\n//# sourceMappingURL=data:application/json;base64,${map}`
const read: Read = async () => new Response(served)
const Pay = () => null
const element = (made: object) => ({ __reactFiber$x: made })

describe('where an element is written', () => {
  test('the source’s line, through the map, and the component around', async () => {
    const made = { _debugOwner: { type: Pay }, _debugStack: stack(`Pay (${AT}/src/pay.tsx:5:20)`) }
    expect(await writtenAt(element(made), read)).toEqual([
      { file: 'src/pay.tsx', in: 'Pay', line: 2 },
    ])
  })
  test('no map: the file alone, never a line', async () => {
    const made = { _debugOwner: null, _debugStack: stack(`Pay (${AT}/src/pay.tsx?t=1:5:20)`) }
    const none: Read = async () => new Response('code')
    expect(await writtenAt(element(made), none)).toEqual([
      { file: 'src/pay.tsx', in: null, line: null },
    ])
  })
  test('a bundle, or no React: nothing', async () => {
    const none: Read = async () => new Response('code')
    const made = { _debugStack: stack(`a (${AT}/assets/index-3f2.js:1:90210)`) }
    expect(await writtenAt(element(made), none)).toEqual([])
    expect(await writtenAt(element({}), none)).toEqual([])
    expect(await writtenAt({}, none)).toEqual([])
  })
  test('an older React says it itself', async () => {
    const made = {
      _debugOwner: { type: Pay },
      _debugSource: { fileName: '/p/pay.jsx', lineNumber: 7 },
    }
    expect(await writtenAt(element(made), read)).toEqual([
      { file: '/p/pay.jsx', in: 'Pay', line: 7 },
    ])
  })
  test('React’s own frames are left out', () => {
    expect(framesOf(stack(`Pay (${AT}/src/pay.tsx:5:20)`).stack)).toHaveLength(1)
  })
  test('addresses as paths of the project', () => {
    expect(pathOf(`${AT}/@fs/Users/n/p/src/a.tsx?v=2`)).toBe('/Users/n/p/src/a.tsx')
    expect(pathOf('webpack-internal:///(app-pages-browser)/./app/page.tsx')).toBe('app/page.tsx')
  })
})
