// A message between two agents, in the chat of each: a plain bubble tinted by the assistant that
// wrote it, on the left when this chat's agent sent it, on the right (where prompts are) when it
// got it. It rises from its bottom corner once, as it arrives.
import { createContext, type ReactNode, useContext, useLayoutEffect, useRef } from 'react'

import { TextLink } from '@/components/ui/text-link'
import { still } from '@/lib/motion'
import { spring } from '@/lib/spring'
import { cn } from '@/lib/utils'

import { type Relay, type Relays, type SentRelay, writerOf } from '../chat/relay'
import { type Provider, PROVIDER_NAMES } from '../model/agents'
import { AssistantLogo } from './assistant-logo'
import { In, useEnter } from './enter'

/** What the bubbles of a chat read around them: who writes there, where its messages are. */
export interface RelayPlace {
  by: Provider
  known: Relays
}
export const RelayAt = createContext<RelayPlace>({ by: 'claude', known: {} })

/** Takes the user to a chat, by its id; null when it cannot (closed, or on the phone). */
export const OpenChat = createContext<(id: string) => (() => void) | null>(() => null)

/** The one spring with a small give: a message arriving (DESIGN.md › Motion). */
const ARRIVE = spring(0.42, 0.68)
const FADE_MS = 120
/** How far its top comes from, at most: a long message grows less, it never sweeps the chat. */
const GROWS_PX = 48

function useArrival(side: 'left' | 'right') {
  const enter = useEnter()
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!enter || !el) return
    const fade = el.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: FADE_MS,
      easing: 'ease-out',
    })
    if (still()) return () => fade.cancel()
    el.style.transformOrigin = side === 'left' ? '0% 100%' : '100% 100%'
    const from = Math.max(0.86, 1 - GROWS_PX / Math.max(1, el.offsetHeight))
    const rise = el.animate(
      [{ transform: `translateY(22px) scale(${from})` }, { transform: 'none' }],
      ARRIVE
    )
    return () => {
      fade.cancel()
      rise.cancel()
    }
  }, [enter, side])
  return ref
}

const GROUND: Record<Provider, string> = { claude: 'bg-relay-claude', codex: 'bg-relay-codex' }

function Bubble({
  by,
  children,
  foot,
  label,
  side,
}: {
  by: Provider
  children: ReactNode
  label: ReactNode
  side: 'left' | 'right'
  foot?: ReactNode
}) {
  const bubble = useArrival(side)
  return (
    <div
      className={cn(
        'flex max-w-[80%] min-w-0 flex-col gap-1.5',
        side === 'left' ? 'items-start self-start' : 'items-end self-end'
      )}
    >
      <In
        enter="animate-in fade-in duration-200 ease-out"
        className="text-faint flex max-w-full items-center gap-1.5 px-0.5 text-xs select-none"
      >
        <AssistantLogo provider={by} className="size-3.5 flex-none" />
        {label}
      </In>
      <div
        ref={bubble}
        className={cn(
          'text-ink-soft w-fit max-w-full rounded-lg px-3.5 py-2.5 text-base wrap-anywhere',
          GROUND[by]
        )}
      >
        {children}
      </div>
      {foot}
    </div>
  )
}

/** The other chat's name, a way there while it is open. */
function Name({
  chat,
  children,
  className,
}: {
  chat: string
  children: string
  className: string
}) {
  const open = useContext(OpenChat)(chat)
  if (open === null) return <span className={className}>{children}</span>
  return (
    <TextLink quiet className={className} onClick={open}>
      {children}
    </TextLink>
  )
}

/** What another agent wrote here. */
export function ReceivedRelay({ children, relay }: { relay: Relay; children: ReactNode }) {
  const name = PROVIDER_NAMES[relay.by]
  let rest = ''
  if (!relay.beside && relay.task !== '') rest = `, in ${relay.task}`
  else if (relay.about !== '') rest = `, about ${relay.about}`
  return (
    <Bubble
      by={relay.by}
      side="right"
      label={
        <span className="flex min-w-0" title={rest === '' ? undefined : writerOf(relay) + rest}>
          {!relay.beside && <span className="flex-none whitespace-pre">From </span>}
          <Name chat={relay.chat} className="flex-none">
            {name}
          </Name>
          <span className="min-w-0 truncate whitespace-pre">{rest}</span>
        </span>
      }
    >
      {children}
    </Bubble>
  )
}

/** What this chat's agent wrote to another, and where that is. */
export function SentBubble({ children, sent }: { sent: SentRelay; children: ReactNode }) {
  const { by } = useContext(RelayAt)
  const reader = sent.by === null ? sent.to : PROVIDER_NAMES[sent.by]
  const says: Record<SentRelay['state'], string> = {
    delivered: 'Delivered',
    failed: sent.why === '' ? 'Not answered' : sent.why,
    read: `Read by ${reader}`,
    sending: '',
  }
  const failed = sent.state === 'failed'
  return (
    <Bubble
      by={by}
      side="left"
      label={
        <span className="flex min-w-0">
          <span className="flex-none whitespace-pre">To </span>
          <Name chat={sent.chat} className="min-w-0 truncate">
            {sent.to}
          </Name>
        </span>
      }
      foot={
        // Its line is there from the start: nothing moves when it gets its words.
        <div
          className={cn(
            'mb-1.5 min-h-4 px-0.5 text-xs select-none',
            failed ? 'text-critical-ink' : 'text-faint'
          )}
          role="status"
        >
          {says[sent.state] !== '' && (
            <In
              key={sent.state}
              enter="animate-in fade-in slide-in-from-top-1 duration-200 ease-out"
            >
              {says[sent.state]}
            </In>
          )}
        </div>
      }
    >
      {children}
    </Bubble>
  )
}
