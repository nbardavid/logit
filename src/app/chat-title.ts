import { grabLabel, splitGrabs } from '../chat/grab'
import { relayTitle } from '../chat/relay'

const TITLE_LENGTH = 40

export const oneLine = (text: string) => text.replaceAll(/\s+/g, ' ').trim()

/** A first prompt as a tab title: cut at a word before 40 characters, with an ellipsis. */
export function titleOf(text: string): string {
  const { grabs, text: words } = splitGrabs(relayTitle(text))
  const flat = oneLine(words) || grabs.map(grabLabel).join(', ')
  if (flat.length <= TITLE_LENGTH) return flat
  const cut = flat.slice(0, TITLE_LENGTH - 1)
  const word = cut.lastIndexOf(' ')
  return `${(word > TITLE_LENGTH / 2 ? cut.slice(0, word) : cut).replace(/[\s,.;:–—-]+$/, '')}…`
}
