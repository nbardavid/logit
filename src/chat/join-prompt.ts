// Prompts sent one after the other while Claude worked, taken together.
import type { Block, Turn } from './model'

import { grabsOf } from './grab'

const isText = (t: Turn) => t.blocks.every((b) => b.kind === 'text' || b.kind === 'grabs')
const textOf = (t: Turn) => t.blocks.map((b) => (b.kind === 'text' ? b.text : '')).join('')

/**
 * Prompts Claude took together read as one: a text prompt joins the prompt just before it
 * when nothing answered that one yet. A command stays on its own, as Claude runs it.
 */
export function joinPrompt(turns: Turn[], turn: Turn): Turn[] {
  const last = turns.at(-1)
  if (last?.role !== 'user' || last.end || !isText(last) || !isText(turn)) return [...turns, turn]
  const text = [textOf(last), textOf(turn)].filter((t) => t !== '').join('\n\n')
  const grabs = [...grabsOf(last), ...grabsOf(turn)]
  const blocks: Block[] = text === '' ? [] : [{ kind: 'text', text }]
  if (grabs.length > 0) blocks.push({ grabs, kind: 'grabs' })
  return [...turns.slice(0, -1), { ...last, blocks }]
}
