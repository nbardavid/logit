// Clips that say what they show, for the preview: a real one filmed by logit's `browser` tool in
// this very preview, and the shapes a set of notes may take.
import type { ClipNote, ReportBlock } from '../report/blocks/types'

import film from './demo.mp4?url'

export const DEMO = film

export const DEMO_NOTES: ClipNote[] = [
  { at: 0, text: 'Claude needs an answer, so it asks in the chat.' },
  { at: 1.53, text: 'Each answer has a picture that opens larger.' },
  { at: 2.92, text: 'The arrows go from one answer to the next.' },
  { at: 4.31, text: 'Enter picks the one on screen, and Claude goes on.' },
  { at: 6.53, text: '⌘0 goes to the next task that needs you.' },
  { at: 8.29, text: 'New work starts from one box.' },
  { at: 10.11, text: 'Esc closes it: nothing is lost.' },
]

const LONG =
  'Each answer has a picture: click it to see them all side by side, go through them with the arrows, then pick one.'

const clip = (caption: string, notes?: ClipNote[]): ReportBlock => ({
  kind: 'screens',
  steps: [{ after: DEMO, caption, ...(notes && { notes }) }],
  title: 'In action',
})

export const NOTED = clip('Answering Claude, then the next task', DEMO_NOTES)

/** Each shape a clip's notes may take: `?blocks`. */
export const NOTED_VARIANTS: { label: string; blocks: ReportBlock[] }[] = [
  { blocks: [NOTED], label: 'A clip with notes: it plays once, and tells what it shows' },
  { blocks: [clip('The same, without notes')], label: 'Without notes: a silent loop, as before' },
  {
    blocks: [clip('A question', [{ at: 0, text: 'You answer Claude without leaving the chat.' }])],
    label: 'One note',
  },
  {
    blocks: [
      clip(
        'Every step',
        Array.from({ length: 20 }, (_, i) => ({ at: i * 0.6, text: `Step ${i + 1} of the demo.` }))
      ),
    ],
    label: 'Many notes, each longer to read than its moment',
  },
  {
    blocks: [
      clip('A question', [
        { at: 0, text: 'Claude asks.' },
        { at: 1.54, text: LONG },
        { at: 6.75, text: 'You move on.' },
      ]),
    ],
    label: 'A very long note: the others keep its height',
  },
]
