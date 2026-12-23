// What the chat names opens beside it: a local server's address, a place the agent pointed at.
// Where nothing can open (the phone), it stays text.
import { openUrl } from '@tauri-apps/plugin-opener'
import { CrosshairIcon } from 'lucide-react'
import { createContext, type ReactNode, useContext } from 'react'

import { Pressable } from '@/components/ui/pressable'
import { TextLink } from '@/components/ui/text-link'

import type { Block } from '../chat/model'

import { isLocal, isWeb, localAddress, shortUrl } from '../chat/agent-browser'
import { LINE_ICON } from './tool-line'

/** A page of the Browser, and what to ring on it; no `url`, the one the agent is on. */
export interface Place {
  url?: string
  target?: string
  note?: string
}

/** Opens a place in the right panel's Browser; null where there is none. */
export const OpenPlace = createContext<((place: Place) => void) | null>(null)

/** An inline code: a local address is a link, anything else stays as it is. */
export function MentionCode({ children, className }: { children?: ReactNode; className?: string }) {
  const open = useContext(OpenPlace)
  // A fenced block ends with a line break: it is code to read, never an address.
  const inline = typeof children === 'string' && !children.includes('\n') ? children : ''
  const url = localAddress(inline)
  if (open === null || url === null) return <code className={className}>{children}</code>
  return (
    <TextLink data-ui="" className="inline" onClick={() => open({ url })}>
      <code>{children}</code>
    </TextLink>
  )
}

/** A link: a local server's page opens beside the chat, the web in the user's browser. */
export function MentionLink({ children, href }: { children?: ReactNode; href?: string }) {
  const open = useContext(OpenPlace)
  return (
    <a
      href={href}
      onClick={(e) => {
        e.preventDefault()
        if (href === undefined || !isWeb(href)) return
        if (open && isLocal(href)) open({ url: href })
        else void openUrl(href)
      }}
    >
      {children}
    </a>
  )
}

const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** A place the agent pointed at, where it did: a click shows it again. */
export function PointLine({ block }: { block: Block & { kind: 'tool' } }) {
  const open = useContext(OpenPlace)
  const [note, target, url] = [block.input.note, block.input.target, block.input.url].map(str)
  const where = url === '' || url === undefined ? '' : shortUrl(url)
  return (
    <Pressable
      look="line"
      disabled={open === null}
      onClick={() => open?.({ note, target, ...(where !== '' && { url }) })}
    >
      <CrosshairIcon className={LINE_ICON} />
      <span className="text-foreground truncate">{note === '' ? target : note}</span>
      <span className="text-faint min-w-0 shrink-[99] truncate text-xs">{where}</span>
    </Pressable>
  )
}
