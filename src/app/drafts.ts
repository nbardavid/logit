// Each chat's unsent prompt, its images and what was pointed at in the Browser: switching tabs
// or workspaces never loses them, and the text survives quitting too (images stay in memory: too
// big to keep; so does what was pointed at: the page has moved on by then). Other surfaces add to
// a chat's prompt here (notes on a screen, an element), whether its composer is on screen or not.
import type { Grab } from '../chat/grab'
import type { Image } from '../chat/model'

export interface Draft {
  text: string
  images: Image[]
  grabs?: Grab[]
}

const DRAFTS = 'logit.chat.drafts'

/** Unsent prompts saved by an earlier launch, by chat: their text only. */
function savedTexts(): Record<string, string> {
  try {
    const all: unknown = JSON.parse(localStorage.getItem(DRAFTS) ?? '{}')
    return typeof all === 'object' && all !== null ? (all as Record<string, string>) : {}
  } catch {
    return {}
  }
}

const drafts = new Map<string, Draft>(
  Object.entries(savedTexts()).map(([id, text]) => [id, { images: [], text }])
)

export const draftOf = (id: string): Draft => drafts.get(id) ?? { images: [], text: '' }

/** Whether some prompt holds images: they live in this page only, a reload would lose them. */
export const holdsImages = () => [...drafts.values()].some((d) => d.images.length > 0)

export function keepDraft(id: string, draft: Draft) {
  drafts.set(id, draft)
  const all = savedTexts()
  if (draft.text === '') delete all[id]
  else all[id] = draft.text
  try {
    localStorage.setItem(DRAFTS, JSON.stringify(all))
  } catch {
    // Only a convenience: the text then lives until the window closes.
  }
}

/**
 * What is added goes after what was written, except after a `/command` or a `!` shell line,
 * which would take it as its own: then it goes first, and the whole is a plain prompt.
 */
export function joinDraft(draft: Draft, add: Draft): Draft {
  const images = [...draft.images, ...add.images]
  const grabs = [...(draft.grabs ?? []), ...(add.grabs ?? [])]
  // Nothing in words: what is being written stays as it is.
  if (add.text === '') return { grabs, images, text: draft.text }
  const was = draft.text.trim()
  if (was === '') return { grabs, images, text: add.text }
  const parts = /^[!/]/.test(was) ? [add.text, was] : [draft.text.trimEnd(), add.text]
  return { grabs, images, text: parts.join('\n\n') }
}

/** The composers on screen, by chat: each takes what is added to its prompt itself. */
const composers = new Map<string, (add: Draft) => void>()

export function takeAdditions(id: string, take: (add: Draft) => void) {
  composers.set(id, take)
  return () => {
    if (composers.get(id) === take) composers.delete(id)
  }
}

export function addToDraft(id: string, add: Draft) {
  const take = composers.get(id)
  if (take) take(add)
  else keepDraft(id, joinDraft(draftOf(id), add))
}

/** An element taken in the Browser: a chip over the prompt, whose words stay as they are. */
export const addGrab = (id: string, grab: Grab) =>
  addToDraft(id, { grabs: [grab], images: [], text: '' })
