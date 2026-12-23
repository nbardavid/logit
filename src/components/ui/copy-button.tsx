import { CheckIcon, CopyIcon } from 'lucide-react'
import { useEffect, useState } from 'react'

import { cn } from '@/lib/utils'

import { IconButton } from './icon-button'
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip'

/** Copies, and says so for 1.2s: `copied` is true meanwhile. */
export function useCopy(): [copied: boolean, copy: (text: string) => void] {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1200)
    return () => clearTimeout(timer)
  }, [copied])
  return [copied, (text) => void navigator.clipboard.writeText(text).then(() => setCopied(true))]
}

/** The copy mark, a check for a moment once copied. */
export function CopyMark({ copied }: { copied: boolean }) {
  return (
    <span key={String(copied)} className="animate-in fade-in flex duration-120">
      {copied ? <CheckIcon /> : <CopyIcon />}
    </span>
  )
}

/** Copies on click and shows a check. `text` is read at the click. Its tip is a popup: it
 * lives in what scrolls (the chat, a pane). */
export function CopyButton({
  className,
  label,
  text,
}: {
  text: () => string
  label: string
  className?: string
}) {
  const [copied, copy] = useCopy()
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <IconButton
            data-ui
            label={copied ? 'Copied' : label}
            tip={false}
            className={cn(
              'flex-none transition-[color,background-color,opacity]',
              copied && 'text-foreground opacity-100',
              className
            )}
            onClick={() => copy(text())}
          />
        }
      >
        <CopyMark copied={copied} />
      </TooltipTrigger>
      <TooltipContent side="top">{copied ? 'Copied' : label}</TooltipContent>
    </Tooltip>
  )
}
