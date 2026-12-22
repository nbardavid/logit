import { useMemo, useRef, useState } from 'react'

// What Claude shows with logit's `show` tool, drawn in the transcript where it called it: the
// report's blocks, in the chat's column. Its screens are paths in the worktree (`shots.ts`).
import { Presence } from '@/lib/presence'

import type { Block } from '../chat/model'

import { PrCards } from '../cards/pr-card'
import { shownBlocks, shownImages } from '../chat/shown'
import { prRef, type PrRef } from '../git/pr-link'
import { Blocks, type ReportBlock, type Zoom, ZoomedShot } from '../report/blocks'
import { useAnnotate } from './annotate'
import { useShots } from './shots'

/** A text block's links without the PRs whose cards stand under the blocks. */
function withoutCarded(blocks: ReportBlock[], cards: readonly PrRef[]): ReportBlock[] {
  const carded = new Set(cards.map((c) => c.key))
  return blocks.map((b) =>
    b.kind === 'text' && b.links !== undefined
      ? { ...b, links: b.links.filter((l) => !carded.has(prRef(l.url)?.key ?? '')) }
      : b
  )
}

export function ShownBlocks({
  block,
  cards,
  cwd,
}: {
  block: Block & { kind: 'tool' }
  /** The PR cards this chat places under these blocks (`chatPrCards`). */
  cards: readonly PrRef[]
  cwd: string
}) {
  const blocks = useMemo(() => shownBlocks(block.input), [block.input])
  const paths = useMemo(() => shownImages(blocks), [blocks])
  const shots = useShots(cwd, paths)
  const annotate = useAnnotate()

  const [zoom, setZoom] = useState<Zoom | null>(null)
  const from = useRef<HTMLButtonElement | null>(null)
  const close = () => {
    setZoom(null)
    requestAnimationFrame(() => from.current?.focus({ preventScroll: true }))
  }

  if (blocks.length === 0) return null
  return (
    <div className="@container/report flex flex-col gap-3 py-1">
      <Blocks
        blocks={withoutCarded(blocks, cards)}
        prCards={false}
        className="gap-5 @min-[520px]/report:gap-6"
        actions={{
          cwd,
          image: shots.image,
          imageFailed: shots.failed,
          onZoom: (z, button) => {
            from.current = button
            setZoom({
              ...z,
              files: z.steps,
              steps: z.steps.map((s) => ({
                ...s,
                after: shots.url(s.after),
                before: shots.url(s.before),
              })),
            })
          },
        }}
      />
      <PrCards links={cards} cwd={cwd} />
      <Presence>
        {zoom !== null && (
          <ZoomedShot zoom={zoom} onZoom={setZoom} onClose={close} onAnnotate={annotate} />
        )}
      </Presence>
    </div>
  )
}
