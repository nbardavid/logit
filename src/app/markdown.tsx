// The chat's Markdown. A text already written reads the same each time: what it was drawn as is
// kept, so a chat switched back to is not read again.
import type { ComponentProps } from 'react'

import ReactMarkdown from 'react-markdown'

type Drawn = ReturnType<typeof ReactMarkdown>
type Look = Pick<ComponentProps<typeof ReactMarkdown>, 'components' | 'remarkPlugins'>

/** Texts kept, the latest used last. */
const KEPT = 600

/** Draws a text with one look; `live`, while it is being written, keeps nothing. */
export function markdownWith(look: Look) {
  const kept = new Map<string, Drawn>()
  const draw = (text: string): Drawn => ReactMarkdown({ ...look, children: text })
  return function Markdown({ live = false, text }: { text: string; live?: boolean }) {
    if (live) return draw(text)
    const drawn = kept.get(text) ?? draw(text)
    kept.delete(text)
    kept.set(text, drawn)
    const [oldest] = kept.keys()
    if (kept.size > KEPT && oldest !== undefined) kept.delete(oldest)
    return drawn
  }
}
