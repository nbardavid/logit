// What a chat shows of its agent's work in the right panel's Browser: logit's MCP `browser`
// and `point` tools, and the addresses of this Mac's servers it names.
import type { Block } from './model'

/** As Claude Code names them in the stream. */
export const BROWSER_TOOL = 'mcp__logit__browser'
export const POINT_TOOL = 'mcp__logit__point'

export const isWeb = (url: string) => /^https?:\/\//i.test(url)

/** A server on this Mac. */
export const isLocal = (url: string) =>
  /^https?:\/\/(localhost|[^/:]+\.localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?([/?#]|$)/i.test(
    url
  )

/** The local address an inline code of the chat is (`localhost:3000/pay`), or null. */
export function localAddress(text: string): string | null {
  const t = text.trim()
  if (/\s/.test(t)) return null
  if (isLocal(t)) return t
  return /^localhost:\d+([/?#]|$)/.test(t) ? `http://${t}` : null
}

/** An address in few words: no scheme, no lone trailing slash. */
export const shortUrl = (url: string) =>
  url.replace(/^https?:\/\//, '').replace(/^([^/]+)\/$/, '$1')

const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** A `point` call, in flight or gone through: its own line. Refused, a tool row like any. */
export const isPointCall = (b: Block): b is Block & { kind: 'tool' } =>
  b.kind === 'tool' &&
  b.name === POINT_TOOL &&
  b.result?.isError !== true &&
  str(b.input.target) !== ''

const REF = /^e\d+$/
/** A `browser` call in a line: the page, then what it did there ("localhost:3000/pay · click Pay"). */
export function browserSummary(input: Record<string, unknown>): string {
  const steps = Array.isArray(input.steps) ? input.steps : []
  const did = steps.map((raw) => {
    const step = (raw ?? {}) as Record<string, unknown>
    const kind = str(step.do)
    const target = str(step.target)
    // A ref means nothing to a person, nor does code.
    if (target !== '' && !REF.test(target)) return `${kind} ${target}`
    return /^(open|press|scroll|size|wait)$/.test(kind) ? `${kind} ${str(step.text)}`.trim() : kind
  })
  return [shortUrl(str(input.url)), ...did].filter(Boolean).join(' · ')
}

/** What a call to either is doing, and what on. */
export const PAGE_STEPS = { [BROWSER_TOOL]: 'Working in', [POINT_TOOL]: 'Pointing at' }
export function pageCall(name: string, input: Record<string, unknown>): string | undefined {
  if (name === BROWSER_TOOL) return browserSummary(input)
  return name === POINT_TOOL ? str(input.target) : undefined
}
