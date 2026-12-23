// The images Claude looked at: what its tools' results gave it, as the chat shows them.
import type { Block, Image } from './model'

type Json = Record<string, unknown>
const obj = (v: unknown): Json => (typeof v === 'object' && v !== null ? (v as Json) : {})
const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** The images directly in a message's content, or in a tool result's. */
export function imagesOf(content: unknown): Image[] {
  if (!Array.isArray(content)) return []
  return content.flatMap((raw) => {
    const part = obj(raw)
    const source = obj(part.source)
    if (part.type !== 'image' || source.type !== 'base64') return []
    return [{ data: str(source.data), mediaType: str(source.media_type) }]
  })
}

/**
 * The images of a tool's result, each once: those the host moved to files (`logitSeen`, `seen:`
 * names it serves), then those still inside it, as URLs (a host older than the window).
 */
export function seenIn(named: unknown, inline: readonly Image[]): { images?: string[] } {
  const names = (Array.isArray(named) ? named : []).filter(
    (n): n is string => typeof n === 'string' && n !== ''
  )
  const urls = inline.map((i) => `data:${i.mediaType};base64,${i.data}`)
  const images = [...new Set([...names, ...urls])]
  return images.length === 0 ? {} : { images }
}

/** An image Claude looked at, and the call that gave it. */
export interface SeenImage {
  src: string
  /** What it is: the file it read, else the tool that took it. */
  caption: string
}

/** The images a run of work gave Claude, in order; one looked at twice shows once. */
export function seenImages(blocks: readonly Block[], cwd: string): SeenImage[] {
  const seen = new Map<string, SeenImage>()
  for (const b of blocks) {
    if (b.kind !== 'tool') continue
    for (const src of b.result?.images ?? []) {
      // The file read; else the tool's name, as its arguments (a format, a page) say nothing.
      const path = str(b.input.file_path)
      const tool = (b.name.split('__').at(-1) ?? b.name).replaceAll('_', ' ')
      const caption =
        path === '' ? tool.charAt(0).toUpperCase() + tool.slice(1) : path.replace(`${cwd}/`, '')
      if (!seen.has(src)) seen.set(src, { caption, src })
    }
  }
  return [...seen.values()]
}
