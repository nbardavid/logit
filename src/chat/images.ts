// The images pasted in a message.

/** As Claude takes it: `image/png`, `image/jpeg`, `image/gif` or `image/webp`. */
export interface Image {
  mediaType: string
  data: string
}

type Json = Record<string, unknown>
const obj = (v: unknown): Json => (typeof v === 'object' && v !== null ? (v as Json) : {})
const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** The images of a user message's content (not those inside a tool's result). */
export function imagesOf(content: unknown): Image[] {
  if (!Array.isArray(content)) return []
  return content.flatMap((raw) => {
    const part = obj(raw)
    const source = obj(part.source)
    if (part.type !== 'image' || source.type !== 'base64') return []
    return [{ data: str(source.data), mediaType: str(source.media_type) }]
  })
}
