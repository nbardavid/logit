import { FileImageIcon, SquareDashedMousePointerIcon, XIcon } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { Kbd } from '@/components/ui/kbd'

import type { Turn } from '../chat/model'

import { grabsOf } from '../chat/grab'
import { relayIn, writerOf } from '../chat/relay'
import { AssistantLogo } from './assistant-logo'
import { imagesIn, promptText } from './transcript'

/**
 * Prompts sent while Claude works: one line at the top of the composer until Claude takes
 * them. The text ones wait as one line, as Claude takes them together; a slash command
 * waits alone. Until Claude starts them they can be taken back: into the composer to edit
 * (↑ in an empty prompt, or Edit), or dropped (×). Another agent's message has a line of its own,
 * under its name; it can only be dropped.
 */
export function QueuedPrompts({
  onCancel,
  onEdit,
  turns,
}: {
  turns: Turn[]
  onEdit?: (turns: Turn[]) => void
  onCancel?: (turns: Turn[]) => void
}) {
  // A command runs alone, and another agent's message is its own.
  const alone = (t: Turn) => t.blocks[0]?.kind === 'command' || relayIn(t) !== null
  const texts = turns.filter((t) => !alone(t))
  const groups = [texts, ...turns.filter(alone).map((t) => [t])].filter((g) => g.length > 0)
  return groups.map((group) => {
    const images = group.reduce((n, t) => n + imagesIn(t).length, 0)
    const pointed = group.flatMap(grabsOf).length
    const words = group.filter((t) => t.blocks.some((b) => b.kind !== 'image')).map(promptText)
    const relay = group[0] ? relayIn(group[0]) : null
    const what = relay ? 'message' : 'prompt'
    return (
      <div
        key={group[0]?.id}
        className="text-muted-foreground animate-in fade-in slide-in-from-bottom-[4px] flex h-9 items-center gap-2.5 border-b px-4 text-sm duration-200 ease-out"
        aria-label={group.length > 1 ? `${group.length} queued prompts` : `Queued ${what}`}
        data-tip={group.length > 1 ? `Sent as one:\n${words.join('\n')}` : words.join('\n')}
        data-tip-side="top"
      >
        <span className="bg-muted text-faint flex-none rounded-sm px-1.5 text-2xs leading-4.5">
          {group.length > 1 ? `${group.length} queued` : 'Queued'}
        </span>
        {images > 0 && (
          <span className="text-faint flex flex-none items-center gap-1 text-xs">
            <FileImageIcon className="size-3.5" />
            {images}
          </span>
        )}
        {pointed > 0 && (
          <span className="text-faint flex flex-none items-center gap-1 text-xs">
            <SquareDashedMousePointerIcon className="size-3.5" />
            {pointed}
          </span>
        )}
        {relay && (
          <span className="text-foreground flex flex-none items-center gap-1.5">
            <AssistantLogo provider={relay.by} className="size-3.5" />
            {writerOf(relay)}
          </span>
        )}
        <span className="min-w-0 flex-1 truncate">{words.join(' · ')}</span>
        {onEdit && !relay && (
          <Button
            type="button"
            variant="quiet"
            size="xs"
            className="flex-none"
            aria-label="Edit the queued prompt"
            onClick={() => onEdit(group)}
          >
            Edit
            <Kbd className="pointer-coarse:hidden">↑</Kbd>
          </Button>
        )}
        {onCancel && (
          <IconButton
            className="-mr-1.5"
            label={`Cancel the queued ${what}`}
            tip="Cancel"
            tipSide="top"
            onClick={() => onCancel(group)}
          >
            <XIcon />
          </IconButton>
        )}
      </div>
    )
  })
}
