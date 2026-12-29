import type { Components } from 'react-markdown'

import { LightbulbIcon, PencilIcon } from 'lucide-react'
import {
  memo,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import remarkGfm from 'remark-gfm'

import { Button } from '@/components/ui/button'
import { Chevron } from '@/components/ui/chevron'
import { Collapse, Peek } from '@/components/ui/collapse'
import { CopyButton } from '@/components/ui/copy-button'
import { Pressable } from '@/components/ui/pressable'
import { Sent, Swap } from '@/lib/presence'
import { cn } from '@/lib/utils'

import type { PrRef } from '../git/pr-link'
import type { Provider } from '../model/agents'

import { PrCards } from '../cards/pr-card'
import { isPointCall } from '../chat/agent-browser'
import { grabLabel, grabsOf } from '../chat/grab'
import { keepExchanges } from '../chat/keep-exchanges'
import {
  agentRunIn,
  type Block,
  type ChangedFile,
  changedFiles,
  type ChatState,
  type Exchange,
  exchanges,
  exitCode,
  formatDuration,
  groupSummary,
  isAgentCall,
  isFileEdit,
  isQuestionCall,
  type Item,
  type Keyed,
  numberedLines,
  toolSummary,
  type Turn,
  type TurnEnd,
} from '../chat/model'
import { cardSpot } from '../chat/pr-cards'
import { isRelayCall, relayIn, type Relays, sentRelay, sentStates } from '../chat/relay'
import { seenImages } from '../chat/seen'
import { isShown } from '../chat/shown'
import { AgentCard } from './agents'
import { BrailleSpinner } from './braille-spinner'
import { EnterScope, In, useEnter } from './enter'
import { useExchangeCards } from './exchange-cards'
import { FileChip } from './file-chip'
import { type Hold, holdBottom, readScroll, useFollow, useHand } from './follow'
import { GrabChips } from './grab-chips'
import { HtmlBlock, htmlSource, Streaming } from './html-preview'
import { ImageStrip } from './image-strip'
import { LiveLine, SHIMMER } from './live-line'
import { useLoaderChoice } from './loader-choice'
import { markdownWith } from './markdown'
import { MentionCode, MentionLink, PointLine } from './mentions'
import { AskedRecord, askedText, QuestionBar, useInView } from './question-line'
import { ReceivedRelay, RelayAt, SentBubble } from './relay-bubble'
import { LatestButton, readingLine, useLeftSpot, useScrollMemory } from './scroll-memory'
import { SeenImages } from './seen-images'
import { ShownBlocks } from './shown-blocks'
import { useSmoothText } from './smooth-text'
import { Dot } from './status-dot'
import { LINE_ICON, ToolIcon, toolVerb } from './tool-line'
import { useWindow } from './use-window'

/** A fenced code block, with Copy at its top right on hover or focus; ```html shows its page. */
function CodeBlock({ children }: { children: ReactNode }) {
  const pre = useRef<HTMLPreElement>(null)
  const html = htmlSource(children)
  if (html !== null) {
    return (
      <HtmlBlock
        html={html}
        pre={<pre className="m-0">{children}</pre>}
        copy={<CopyButton label="Copy" text={() => html} />}
      />
    )
  }
  return (
    <div data-ui className="group/code relative mb-3 last:mb-0">
      <pre ref={pre} className="m-0">
        {children}
      </pre>
      <CopyButton
        label="Copy"
        className="bg-code absolute top-1.5 right-1.5 opacity-0 group-hover/code:opacity-100 focus-visible:opacity-100"
        text={() => pre.current?.textContent ?? ''}
      />
    </div>
  )
}

// Links open in the browser, never in this window; images are not fetched.
const MD: Components = {
  a: ({ children, href }) => <MentionLink href={href}>{children}</MentionLink>,
  code: ({ children, className }) => <MentionCode className={className}>{children}</MentionCode>,
  img: ({ alt }) => <span className="text-faint">[{alt ?? 'image'}]</span>,
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
}

// How a message or a block comes in: a short rise. (Written out whole: Tailwind only sees
// complete class names.)
export const ENTER = 'animate-in fade-in slide-in-from-bottom-[6px] duration-200 ease-out'
const Markdown = markdownWith({ components: MD, remarkPlugins: [remarkGfm] })

// A command's output past this many lines folds, with "Show all".
const OUTPUT_LINES = 12

// 20px lines: 12 of them, or (`/context`) its title and totals, the table on demand.
const FOLDED = 240
const COLLAPSED = 90

function OutputCard({ collapsed = false, text }: { text: string; collapsed?: boolean }) {
  const long = collapsed || text.split('\n').length > OUTPUT_LINES
  const [open, setOpen] = useState(false)
  return (
    <div className="bg-code text-ink-soft relative rounded-lg px-4 py-3">
      <Peek
        open={!long || open}
        peek={collapsed ? COLLAPSED : FOLDED}
        className="md text-sm leading-5"
      >
        <Markdown text={text} />
      </Peek>
      {long && (
        <Button
          type="button"
          variant="quiet"
          size="inline"
          className="mt-1.5"
          onClick={() => setOpen((o) => !o)}
        >
          {open ? 'Show less' : 'Show all'}
        </Button>
      )}
    </div>
  )
}

const TOOL_OUT =
  'my-1 max-h-[320px] overflow-auto rounded-lg bg-code px-3.5 py-3 font-mono text-xs leading-4.5 whitespace-pre-wrap wrap-anywhere'

/**
 * A quiet line of work (a tool, a thought), and what it unfolds under it: drawn from its first
 * opening on (a whole file, a long output), never before.
 */
function WorkLine({
  body,
  children,
  className,
}: {
  body: ReactNode
  children: ReactNode
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const [opened, setOpened] = useState(false)
  return (
    <div className="flex flex-col">
      <Pressable
        look="line"
        aria-expanded={open}
        className={cn('w-max', className)}
        onClick={() => {
          setOpened(true)
          setOpen((o) => !o)
        }}
      >
        {children}
      </Pressable>
      <Collapse open={open}>{opened && body}</Collapse>
    </div>
  )
}

/** What a file write changed, line by line: removed lines, then added ones, edit by edit. */
function diffOf(name: string, input: Record<string, unknown>) {
  const str = (v: unknown) => (typeof v === 'string' ? v : null)
  const lines = (text: string, added: boolean) =>
    text
      .replace(/\n$/, '')
      .split('\n')
      .map((t) => ({ added, text: t }))
  const pair = (e: Record<string, unknown>) => {
    const before = str(e.old_string)
    const after = str(e.new_string)
    return before === null || after === null ? [] : [...lines(before, false), ...lines(after, true)]
  }
  if (name === 'Edit') return pair(input)
  if (name === 'MultiEdit' && Array.isArray(input.edits))
    return input.edits.flatMap((e) =>
      typeof e === 'object' && e !== null ? pair(e as Record<string, unknown>) : []
    )
  const content = name === 'Write' ? str(input.content) : str(input.new_source)
  return content === null ? null : lines(content, true)
}

/**
 * A file Claude wrote, as a badge: its name and what changed. A click unfolds the diff under
 * it, drawn on the first opening only.
 */
const FileEditBadge = memo(function FileEditBadge({
  block,
  cwd,
}: {
  block: Block & { kind: 'tool' }
  cwd: string
}) {
  const [open, setOpen] = useState(false)
  const [opened, setOpened] = useState(false)
  const path = toolSummary(block.name, block.input, cwd)
  const slash = path.lastIndexOf('/')
  const counts = changedFiles([block], cwd)[0]
  const failed = block.result?.isError === true
  const writing = block.result === undefined && block.stopped !== true
  return (
    <div className="flex flex-col">
      <Pressable
        look="line"
        aria-expanded={open}
        className={cn('group/badge w-max', open && 'text-foreground')}
        onClick={() => {
          setOpened(true)
          setOpen((o) => !o)
        }}
      >
        <span className="grid size-3.5 flex-none place-items-center">
          <Swap on={writing} className="grid place-items-center">
            {writing ? <Dot tone="working" /> : <PencilIcon className={LINE_ICON} />}
          </Swap>
        </span>
        <span className={cn('truncate', failed && 'text-critical-ink')} title={path}>
          {path.slice(slash + 1)}
        </span>
        {failed && <span className="text-critical-ink swap-in text-xs">· failed</span>}
        {!failed && counts && (
          <span className="swap-in flex-none text-xs tabular-nums">
            {counts.added > 0 && <span className="text-good">+{counts.added}</span>}
            {counts.added > 0 && counts.removed > 0 && ' '}
            {counts.removed > 0 && <span className="text-critical">−{counts.removed}</span>}
          </span>
        )}
        <Chevron
          open={open}
          className={cn(
            'text-label opacity-0 group-hover/badge:opacity-100',
            open && 'opacity-100'
          )}
        />
      </Pressable>
      <Collapse open={open}>{opened && <ToolBody block={block} />}</Collapse>
    </div>
  )
})

function ToolBody({ block }: { block: Block & { kind: 'tool' } }) {
  const { input, name, result } = block
  const diff = diffOf(name, input)
  if (diff) {
    return (
      <pre className={TOOL_OUT}>
        {diff.map((line, i) => (
          // oxlint-disable-next-line react/no-array-index-key -- lines are positional
          <div key={i} className={line.added ? 'bg-good/9' : 'bg-critical/8'}>
            {line.added ? '+' : '−'} {line.text}
          </div>
        ))}
      </pre>
    )
  }
  const text = result?.text ?? ''
  const failed = result?.isError === true
  // Read: the file's lines on a narrow gutter, no input to repeat.
  const lines = name === 'Read' && !failed ? numberedLines(text) : null
  if (lines) {
    return (
      <pre className={cn(TOOL_OUT, 'grid grid-cols-[auto_1fr] gap-x-3')}>
        {lines.map((l) => (
          <div key={l.n} className="contents">
            <span className="text-faint text-right tabular-nums select-none">{l.n}</span>
            <span>{l.text}</span>
          </div>
        ))}
      </pre>
    )
  }
  const str = (v: unknown) => (typeof v === 'string' ? v : '')
  // What was asked, above what came back: the command, the pattern, or (an unknown tool) the
  // input as JSON. Read's path is already in the row.
  let asked: string | null = JSON.stringify(input, null, 2)
  if (name === 'Bash') asked = `$ ${str(input.command)}`
  else if (name === 'Grep' || name === 'Glob') {
    const where = str(input.path) || str(input.glob)
    asked = where === '' ? str(input.pattern) : `${str(input.pattern)}  in ${where}`
  } else if (name === 'Read') asked = result?.images ? str(input.file_path) : null
  const { body, code } = failed ? exitCode(text) : { body: text, code: null }
  return (
    <pre className={cn(TOOL_OUT, failed && 'bg-critical/5')}>
      {asked !== null && (
        <span className={cn(name !== 'Bash' && 'text-faint')}>
          {asked}
          {body !== '' && '\n\n'}
        </span>
      )}
      {body}
      {code !== null && <span className="text-critical">{`\nexit code ${code}`}</span>}
    </pre>
  )
}

const ToolRow = memo(function ToolRow({
  block,
  cwd,
}: {
  block: Block & { kind: 'tool' }
  cwd: string
}) {
  // Running, the line's icon is the working loader; done, the tool's own icon, which pops in
  // when it finishes on screen. Failed, the line says so in red.
  const [popping] = useState(block.result === undefined)
  const failed = block.result?.isError === true
  const stopped = block.result === undefined && block.stopped === true
  let mark = <Dot tone="working" />
  if (block.result || stopped)
    mark = (
      <ToolIcon
        name={block.name}
        className={cn(
          LINE_ICON,
          failed && 'text-critical',
          popping && 'animate-[pop_0.3s_var(--ease-soft)]'
        )}
      />
    )
  return (
    <WorkLine
      className={cn(failed && 'text-critical-ink hover:text-critical-ink')}
      body={<ToolBody block={block} />}
    >
      <span className="grid size-3.5 flex-none place-items-center">{mark}</span>
      <span className="flex-none">{toolVerb(block.name)}</span>
      <span className={cn('truncate font-mono text-xs', !failed && 'text-ink-soft')}>
        {toolSummary(block.name, block.input, cwd)}
      </span>
      {failed && <span className="swap-in flex-none text-xs">· failed</span>}
      {stopped && <span className="text-faint swap-in flex-none text-xs">· stopped</span>}
    </WorkLine>
  )
})

function Thought({ text }: { text: string }) {
  return (
    <WorkLine
      body={
        <div className="text-muted-foreground pt-0.5 pr-2 pb-1.5 pl-6 text-sm whitespace-pre-wrap">
          {text}
        </div>
      }
    >
      <LightbulbIcon className={LINE_ICON} />
      Thought
    </WorkLine>
  )
}

/** Claude's answer, revealed at a steady pace while it is being written. */
function AnswerText({ live, text }: { live: boolean; text: string }) {
  const shown = useSmoothText(text, live)
  return (
    <Streaming value={live || shown !== text}>
      {/* Its first line is there before its first word: the working line it follows left its place. */}
      <div className={cn('md', live && 'min-h-6')}>
        <Markdown text={shown} live={live || shown !== text} />
      </div>
    </Streaming>
  )
}

/** A block outside any group: Claude's answer (or what it is writing), a card, a note. */
const BlockView = memo(function BlockView({
  block,
  collapsed,
  live,
}: {
  block: Block
  live: boolean
  collapsed: boolean
}) {
  if (block.kind === 'text') return <AnswerText text={block.text} live={live} />
  if (block.kind === 'output') return <OutputCard text={block.text} collapsed={collapsed} />
  if (block.kind === 'note') return <div className="text-faint mt-1 text-xs">{block.text}</div>
  return null
})

/** A block folded into a group: a tool row, a thought, or an intermediate message. */
const FoldedBlock = memo(function FoldedBlock({ block, cwd }: { block: Block; cwd: string }) {
  if (block.kind === 'tool') return <ToolRow block={block} cwd={cwd} />
  if (block.kind === 'thinking') return <Thought text={block.text} />
  if (block.kind === 'text') {
    return (
      <div className="md text-muted-foreground py-1 pl-6 text-sm">
        <Markdown text={block.text} />
      </div>
    )
  }
  return null
})

/**
 * One grey row for a run of work; open, the run under it. Its last `shown` rows stay out, and
 * so do the images its tools gave Claude.
 */
function ToolGroup({ blocks, cwd, shown }: { blocks: Keyed[]; cwd: string; shown: number }) {
  const [open, setOpen] = useState(false)
  // Its rows are drawn from the first opening on (a long chat folds thousands of them).
  const [opened, setOpened] = useState(false)
  const { failed, label } = groupSummary(blocks.map((k) => k.block))
  const seen = useMemo(
    () =>
      seenImages(
        blocks.map((k) => k.block),
        cwd
      ),
    [blocks, cwd]
  )
  return (
    <div className="flex flex-col">
      <Pressable
        look="line"
        className="group/row w-max"
        aria-expanded={open}
        onClick={() => {
          setOpened(true)
          setOpen((o) => !o)
        }}
      >
        <Chevron open={open} className="text-faint group-hover/row:text-muted-foreground" />
        <span className="truncate">
          {label}
          {failed > 0 && <span className="text-critical-ink"> · {failed} failed</span>}
        </span>
      </Pressable>
      <div className="flex flex-col">
        {blocks.map((k, i) => {
          const out = i >= blocks.length - shown
          return (
            <Collapse key={k.key} open={open || out}>
              {(opened || out) && (
                <div>
                  <FoldedBlock block={k.block} cwd={cwd} />
                </div>
              )}
            </Collapse>
          )
        })}
      </div>
      {/* Folded or not, what Claude looked at stays in the conversation. */}
      <SeenImages images={seen} cwd={cwd} />
    </div>
  )
}

/** A prompt: the user's words in a bubble at the right of the column. */
const USER = `max-w-[80%] self-end rounded-lg bg-bubble px-3.5 py-2.5 text-base text-ink-soft whitespace-pre-wrap wrap-anywhere`

/** What a prompt says, as one line of text: the ruler's tooltip. */
export function promptText(turn: Turn): string {
  const first = turn.blocks[0]
  if (first?.kind === 'command') return `/${first.name}${first.args === '' ? '' : ` ${first.args}`}`
  if (first?.kind === 'relay') return first.relay.text
  const text = turn.blocks.map((b) => (b.kind === 'text' ? b.text : '')).join('')
  if (text !== '') return text
  const grabs = grabsOf(turn)
  if (grabs.length > 0) return grabs.map(grabLabel).join(', ')
  const images = imagesIn(turn).length
  if (images === 0) return text
  return images === 1 ? 'An image' : `${images} images`
}

export const imagesIn = (turn: Turn) =>
  turn.blocks.flatMap((b) => (b.kind === 'image' ? [{ data: b.data, mediaType: b.mediaType }] : []))

/** A prompt's images, over its bubble, at the bubble's right edge. */
const PromptImages = ({ turn }: { turn: Turn }) => (
  <ImageStrip images={imagesIn(turn)} className="max-w-[80%] justify-end self-end" />
)

/** A `!` command: what was typed, at the right like a prompt; what it printed, under it. */
function ShellTurn({ block }: { block: Extract<Block, { kind: 'shell' }> }) {
  const failed = block.exitCode !== null && block.exitCode !== 0
  const loaders = useLoaderChoice()
  const enter = useEnter()
  return (
    <div className="flex flex-col gap-2">
      <div className={cn(USER, 'text-mono font-mono', enter && ENTER)}>
        <span className="text-faint">!</span> {block.command}
      </div>
      {block.output === null ? (
        <div className="text-faint flex h-7 items-center gap-2.5 text-base">
          <BrailleSpinner loader={loaders.working} className="text-md" />
          <span className={SHIMMER}>Running…</span>
        </div>
      ) : (
        (block.output !== '' || failed) && (
          <div className={cn(TOOL_OUT, 'swap-in my-0', failed && 'text-critical-ink')}>
            {block.output}
            {failed && (
              <div className="text-critical-ink mt-1 opacity-80">exit {block.exitCode}</div>
            )}
          </div>
        )
      )}
    </div>
  )
}

/** What an agent wrote to another, whole, as it wrote it. */
const RelayText = ({ text }: { text: string }) => (
  <div className="md text-ink-soft">
    <Markdown text={text} />
  </div>
)

/** A call that wrote to another agent: what it said, and where that is. */
function SentCall({ block }: { block: Block & { kind: 'tool' } }) {
  const sent = sentRelay(block, useContext(RelayAt).known)
  return (
    <SentBubble sent={sent}>
      <RelayText text={sent.text} />
    </SentBubble>
  )
}

function UserTurn({ turn }: { turn: Turn }) {
  const enter = useEnter()
  const first = turn.blocks[0]
  if (first?.kind === 'shell') return <ShellTurn block={first} />
  if (first?.kind === 'relay') {
    return (
      <ReceivedRelay relay={first.relay}>
        <RelayText text={first.relay.text} />
      </ReceivedRelay>
    )
  }
  const pointed = <GrabChips grabs={grabsOf(turn)} className="max-w-[80%] justify-end self-end" />
  if (first?.kind === 'command') {
    return (
      <div className="flex flex-col gap-2">
        {pointed}
        <Sent enter={enter} className={cn(USER, 'text-mono font-mono')}>
          <span className="text-foreground font-semibold">/{first.name}</span>
          {first.args !== '' && ` ${first.args}`}
        </Sent>
      </div>
    )
  }
  // The ruler marks the images, the chips and the words as one prompt.
  return (
    <div className="flex flex-col gap-2">
      {turn.blocks.some((b) => b.kind === 'image') && <PromptImages turn={turn} />}
      {pointed}
      {(turn.blocks.some((b) => b.kind === 'text') || turn.blocks.length === 0) && (
        <Sent enter={enter} className={USER}>
          {promptText(turn)}
        </Sent>
      )}
    </div>
  )
}

// The footer shows this many file chips, then "+n files".
const CHIPS = 6

const cost = (usd: number) => (usd < 0.01 ? '<$0.01' : `$${usd.toFixed(2)}`)

/** Under a finished exchange: how long, how much, Copy, and the files it changed. */
function TurnFooter({
  answer,
  end,
  files,
  onOpenFile,
  worked,
}: {
  answer: string
  end: TurnEnd
  files: ChangedFile[]
  /** Claude worked (a message or a tool), so its length means something. */
  worked: boolean
  onOpenFile?: (path: string | null) => void
}) {
  const more = files.length - CHIPS
  const timed = worked && end.durationMs > 0
  // A command's card alone (no time, no cost, no file): a lone Copy would only be noise.
  if (!end.stopped && !timed && end.costUsd <= 0 && files.length === 0) return null
  return (
    <div className="text-faint -mt-1 flex min-h-7 flex-wrap items-center gap-2 text-xs">
      {end.stopped ? (
        <span>Stopped</span>
      ) : (
        <>
          {timed && <span className="tabular-nums">{formatDuration(end.durationMs)}</span>}
          {end.costUsd > 0 && <span className="tabular-nums">{cost(end.costUsd)}</span>}
        </>
      )}
      {answer !== '' && <CopyButton label="Copy answer" text={() => answer} />}
      {files.slice(0, CHIPS).map((file) => (
        <FileChip key={file.path} file={file} onOpen={() => onOpenFile?.(file.path)} />
      ))}
      {more > 0 && (
        <Pressable
          look="chip"
          className="text-muted-foreground hover:text-foreground text-xs"
          onClick={() => onOpenFile?.(null)}
        >
          +{more} files
        </Pressable>
      )}
    </div>
  )
}

/** Where the sub-agents of a chat stand: what `agentRunIn` reads besides the call. */
type Crew = Pick<ChatState, 'agents' | 'tasks'>
const NO_CARDS = new Map<string, PrRef[]>()

/** Memoized: while Claude writes, every exchange but the live one keeps its frame. */
const ExchangeView = memo(function ExchangeView({
  cards,
  crew,
  cwd,
  exchange,
  onOpenAgent,
  onOpenFile,
}: {
  exchange: Exchange
  /** This exchange's PR cards, by where they go (`chatPrCards`). */
  cards: Map<string, PrRef[]>
  cwd: string
  /** The chat's sub-agents, given only to an exchange that started one. */
  crew: Crew | null
  onOpenAgent?: (id: string) => void
  onOpenFile?: (path: string | null) => void
}) {
  const { answer, blocks, end, items, live, user } = exchange
  // What `/context` printed: its card starts folded to the totals.
  const first = user?.blocks[0]
  const collapsed = first?.kind === 'command' && first.name === 'context'
  const lastBlock = blocks.at(-1)
  const worked = items.some((i) => i.kind === 'group' || i.block.kind === 'text')
  const footer = !live && end !== null && (items.length > 0 || end.stopped)
  const item = (it: Item) => {
    const run =
      it.kind === 'block' && isAgentCall(it.block) && crew
        ? agentRunIn(blocks, crew, it.block.id)
        : null
    if (run && onOpenAgent)
      return (
        <In key={it.key} enter={ENTER}>
          <AgentCard run={run} cwd={cwd} onOpen={onOpenAgent} />
        </In>
      )
    if (it.kind === 'block' && isQuestionCall(it.block)) {
      // Still asked: its card is the transcript's last item.
      if (it.block.result === undefined && it.block.stopped !== true) return null
      return (
        <In key={it.key} enter={ENTER}>
          <AskedRecord block={it.block} />
        </In>
      )
    }
    if (it.kind === 'block' && isShown(it.block))
      return (
        <In key={it.key} enter={ENTER}>
          <ShownBlocks
            block={it.block}
            cwd={cwd}
            cards={cards.get(cardSpot(exchange.key, it.key)) ?? []}
          />
        </In>
      )
    // It comes in by itself (`useArrival`), from its own corner.
    if (it.kind === 'block' && isRelayCall(it.block))
      return <SentCall key={it.key} block={it.block} />
    if (it.kind === 'block' && isPointCall(it.block))
      return (
        <In key={it.key} enter={ENTER}>
          <PointLine block={it.block} />
        </In>
      )
    if (it.kind === 'block' && isFileEdit(it.block))
      return (
        <In key={it.key} enter={ENTER}>
          <FileEditBadge block={it.block} cwd={cwd} />
        </In>
      )
    return it.kind === 'group' ? (
      <In key={it.key} enter={ENTER}>
        <ToolGroup blocks={it.blocks} cwd={cwd} shown={it.shown} />
      </In>
    ) : (
      <In key={it.key} enter={ENTER}>
        <BlockView block={it.block} live={live && it.block === lastBlock} collapsed={collapsed} />
        {/* Its PRs, live, once it is written: they rise in under it. */}
        {cards.has(cardSpot(exchange.key, it.key)) && (
          <In className="mt-3" enter={ENTER}>
            <PrCards links={cards.get(cardSpot(exchange.key, it.key)) ?? []} cwd={cwd} />
          </In>
        )}
      </In>
    )
  }
  return (
    <>
      {user && <UserTurn turn={user} />}
      {(items.length > 0 || footer) && (
        <div className="flex min-w-0 flex-col gap-3">
          {items.map(item)}
          {footer && (
            <TurnFooter
              answer={answer}
              end={end}
              files={changedFiles(blocks, cwd)}
              worked={worked}
              onOpenFile={onOpenFile}
            />
          )}
        </div>
      )}
    </>
  )
})

const smooth = (): ScrollBehavior =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'

interface Props {
  /** Remembers where the chat was scrolled, under this key (its id), for when it comes back. */
  memory?: string
  cwd: string
  /** The assistant this chat runs: whose hand the messages it sends to others are in. */
  provider?: Provider
  state: ChatState
  /** An old background host holds the chats: the transcript shows, nothing runs. */
  blocked: boolean
  /** Under the empty chat's question, in place of how the chat works. */
  intro?: ReactNode
  /** Its transcript is being read back: nothing shows yet, not the empty chat's question. */
  reading?: boolean
  /** The workspace's name; its folder's by default. */
  place?: string
  /** A footer's file chip: git mode on that file (relative path), or on all (`null`). */
  onOpenFile?: (path: string | null) => void
  /** A sub-agent's chat, watched: nothing here can be stopped. */
  watch?: boolean
  /** A sub-agent's card: its own chat. Without it, agent calls show as plain tool rows. */
  onOpenAgent?: (id: string) => void
  /** There is more before the first turn, not read yet: reads it. */
  onEarlier?: () => Promise<void>
  /** The question Claude waits on (its card), drawn as the transcript's last item. */
  question?: ReactNode
  /** In the last error's place: what fixes it (a sign-in), when the chat knows. */
  notice?: ReactNode
}

/**
 * An exchange of the column. Off screen, one that `rests` is neither laid out nor painted: a long
 * chat scrolls as lightly as a short one. It is drawn once first, so its real height holds its
 * place: a guessed one would throw the chat about as the reader scrolls up to it.
 */
function ExchangeBox(p: { id: string; rests: boolean; children: ReactNode }) {
  const [measured, setMeasured] = useState(false)
  useEffect(() => {
    // The browser notes the height at the end of a frame: the second one has it.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setMeasured(true))
    })
    return () => cancelAnimationFrame(frame)
  }, [])
  return (
    <div
      data-exchange={p.id}
      className={cn(
        '-mx-px flex flex-col gap-6 px-px [contain-intrinsic-size:auto_480px]',
        p.rests && measured && '[content-visibility:auto]'
      )}
    >
      {p.children}
    </div>
  )
}

/** The top of what was read of a chat: scrolled up to (`reach`) or clicked, more comes in above. */
function Earlier({
  onEarlier,
  reach,
  scroller,
}: {
  onEarlier: () => Promise<void>
  reach: boolean
  scroller: RefObject<HTMLElement | null>
}) {
  const mark = useRef<HTMLDivElement>(null)
  const [reading, setReading] = useState(false)
  const read = useRef(() => {})
  read.current = () => {
    if (reading) return
    setReading(true)
    void onEarlier()
      .catch(() => {})
      .finally(() => setReading(false))
  }
  useEffect(() => {
    if (!reach || mark.current === null) return
    const observer = new IntersectionObserver(
      ([entry]) => entry?.isIntersecting === true && read.current(),
      { root: scroller.current, rootMargin: '600px 0px 0px 0px' }
    )
    observer.observe(mark.current)
    return () => observer.disconnect()
  }, [reach, scroller])
  return (
    // In the column's top padding, as tall as the sentinel that takes its place: nothing moves.
    <div ref={mark} className="relative h-px flex-none">
      <div className="absolute inset-x-0 -top-7 grid h-9 place-items-center">
        {reading ? (
          <Dot tone="working" label="Loading" />
        ) : (
          <Button variant="quiet" size="touch" onClick={() => read.current()}>
            Earlier messages
          </Button>
        )}
      </div>
    </div>
  )
}

/**
 * The chat's scrolling column: the exchanges, what is running, the last error. Memoized: a
 * long chat must not redraw on every key typed in the composer.
 */
export const Transcript = memo(function Transcript({
  blocked,
  cwd,
  intro,
  memory,
  notice,
  onEarlier,
  onOpenAgent,
  onOpenFile,
  place,
  provider = 'claude',
  question,
  reading = false,
  state,
  watch = false,
}: Props) {
  const scroller = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  // Where it was left, if it was left scrolled up: it opens there again.
  const left = useLeftSpot(memory)
  // Follow the conversation unless the user scrolled up to read (the ref, for the layout
  // effect; the state, for the ↓ button).
  const hold = useRef<Hold>({ pinned: left === null, top: 0 })
  // The column's size at the last scroll event: tells a move from a resize's.
  const size = useRef({ clientHeight: 0, scrollHeight: 0 })
  const [following, setFollowing] = useState(left === null)
  const [line] = useState(() => readingLine(() => scroller.current))
  const working = state.status === 'working' || state.status === 'starting'
  const permission = state.pending[0]

  // Sending follows the conversation again (not the prompt it opened on); another agent's message,
  // or older ones read in above, never pull down someone reading back.
  const sent = state.turns.findLast((t) => t.role === 'user' && relayIn(t) === null)?.id
  const sentBefore = useRef(sent)
  useLayoutEffect(() => {
    if (sentBefore.current === sent) return
    sentBefore.current = sent
    hold.current = { pinned: true, top: scroller.current?.scrollTop ?? 0 }
    setFollowing(true)
  }, [sent])

  // "Stopping…" and the error count too: they appear below the last exchange; a question or a
  // queued prompt over the composer shrinks the column.
  const follow = useFollow(scroller, content)
  const { toBottom } = follow
  const hand = useHand(scroller)
  const drawn = useRef(0)
  const turns = state.turns.length
  useLayoutEffect(() => {
    const el = scroller.current
    if (el)
      holdBottom(hold.current, el, hand(), () => toBottom(drawn.current === 0 ? 'still' : 'glide'))
    drawn.current = turns
  }, [
    hand,
    toBottom,
    turns,
    sent,
    state.turns,
    state.pending,
    state.queued,
    state.stopping,
    state.status,
    state.errors,
  ])
  useEffect(() => {
    const el = scroller.current
    const inner = content.current
    if (!el || !inner) return
    // A composer that grows, a shorter window, a block that unfolds: still at the bottom, or on
    // the line being read.
    const observer = new ResizeObserver(() => {
      if (!holdBottom(hold.current, el, hand(), () => toBottom('along'))) line.restore(true)
    })
    observer.observe(el)
    observer.observe(inner)
    return () => {
      observer.disconnect()
      line.stop()
    }
  }, [hand, line, toBottom])

  const last = state.turns.at(-1)
  const streamingText = last?.role === 'assistant' && last.blocks.at(-1)?.kind === 'text'
  const name = place ?? cwd.split('/').pop() ?? cwd
  const empty = state.turns.length === 0 && !blocked && !reading
  // Unchanged exchanges keep their object, so only the live one draws again.
  const kept = useRef<Exchange[]>([])
  const all = keepExchanges(
    kept.current,
    exchanges(state.turns, working, new Set(state.pending.map((p) => p.toolUseId)))
  )
  kept.current = all
  const { first, sentinel } = useWindow(
    scroller,
    all.length,
    left?.first,
    all.map((e) => e.key)
  )

  // Back where it was left; what Claude wrote while the reader was up turns ↓ into "N new".
  const { fresh, keep } = useScrollMemory({
    first,
    following,
    left,
    memory,
    restored: (el) => {
      hold.current.top = el.scrollTop
      size.current = { clientHeight: el.clientHeight, scrollHeight: el.scrollHeight }
    },
    scroller,
    turns: state.turns,
  })
  const cards = useExchangeCards(all)
  const crew = useMemo<Crew>(
    () => ({ agents: state.agents, tasks: state.tasks }),
    [state.agents, state.tasks]
  )

  // The same object while nothing changed in it: a word streamed in redraws no bubble.
  const known = useRef<Relays>({})
  const states = sentStates(state)
  if (JSON.stringify(states) !== JSON.stringify(known.current)) known.current = states
  const relays = known.current
  const relayAt = useMemo(() => ({ by: provider, known: relays }), [provider, relays])

  const toLatest = () => {
    const el = scroller.current
    if (!el) return
    hold.current = { pinned: true, top: el.scrollTop }
    setFollowing(true)
    el.scrollTo({ behavior: smooth(), top: el.scrollHeight })
  }

  // The question's card, scrolled out of view, leaves one slim line above the composer.
  const asking = question !== undefined && question !== null
  const tail = useRef<HTMLDivElement>(null)
  const inView = useInView(tail, scroller, asking)
  const away = asking && !inView
  const askedLine = askedText(permission)
  // Answered, the card folds away while what was picked goes up to its one-line record.
  const lastQuestion = useRef<ReactNode>(null)
  if (asking) lastQuestion.current = question
  const [, cleared] = useState(0)
  useEffect(() => {
    if (asking || lastQuestion.current === null) return
    const t = setTimeout(() => {
      lastQuestion.current = null
      cleared((n) => n + 1)
    }, 340)
    return () => clearTimeout(t)
  }, [asking])
  const tailQuestion = asking ? question : lastQuestion.current

  return (
    // What was there when the chat came back shows at once; only what arrives rises in.
    <EnterScope quiet={first}>
      <div className="@container relative flex min-h-0 flex-1 flex-col" data-rides>
        {/* Everything in the chat reads as text (I-beam, selectable); its buttons keep the hand. */}
        <div
          // No anchoring of the browser's own: `useWindow` keeps the place as a page comes in above.
          className="min-h-0 flex-1 cursor-text [overflow-anchor:none] overflow-auto select-text"
          ref={scroller}
          // Scrolled up, the user is reading back: nothing opens beside them (use-busy.ts).
          data-reading-back={following ? undefined : ''}
          onScroll={(e) => {
            const el = e.currentTarget
            const { clientHeight, scrollHeight } = size.current
            const same = el.clientHeight === clientHeight && el.scrollHeight === scrollHeight
            // No size changed: whatever moved it up, it was the reader.
            readScroll(hold.current, el, same || hand())
            // Held and moved by a size (a composer that shrinks), it is `toBottom`'s to glide.
            if (same || !hold.current.pinned) follow.at(el.scrollTop)
            size.current = { clientHeight: el.clientHeight, scrollHeight: el.scrollHeight }
            setFollowing(hold.current.pinned)
            keep()
            // At the bottom, no line is being read: nothing to measure.
            if (hold.current.pinned) line.restore(false)
            else line.mark()
          }}
        >
          {/* Clipped to its own height: gliding, it adds nothing to scroll to. */}
          <div className="flex min-h-full flex-col overflow-clip">
            <div
              ref={content}
              data-column
              className={cn(
                'mx-auto flex w-full max-w-[728px] flex-col gap-6 px-6 pt-8 pb-8 select-text',
                empty && 'flex-1'
              )}
            >
              {empty && (
                // The question sits at 30% of the pane.
                <div className="flex flex-1 flex-col items-center text-center">
                  <span className="flex-[3_3_0]" />
                  <span className="text-foreground text-lg text-balance">
                    What are we doing in {name}?
                  </span>
                  <span className="text-faint mt-1.5 text-base text-balance">
                    {intro ?? 'Claude Code, in this workspace’s folder. Enter sends, Esc stops.'}
                  </span>
                  <span className="flex-[7_7_0]" />
                </div>
              )}
              {first === 0 && onEarlier !== undefined && !empty && (
                <Earlier scroller={scroller} reach={!following} onEarlier={onEarlier} />
              )}
              {first > 0 && <div ref={sentinel} className="h-px flex-none" aria-hidden />}
              <RelayAt value={relayAt}>
                {all.slice(first).map((exchange, i, drawn) => (
                  // The last ones are always drawn: they are the ones that change.
                  <ExchangeBox key={exchange.key} id={exchange.key} rests={i < drawn.length - 3}>
                    <ExchangeView
                      exchange={exchange}
                      cards={cards.get(exchange.key) ?? NO_CARDS}
                      cwd={cwd}
                      crew={exchange.blocks.some(isAgentCall) ? crew : null}
                      onOpenAgent={onOpenAgent}
                      onOpenFile={onOpenFile}
                    />
                  </ExchangeBox>
                ))}
              </RelayAt>
              {((working && !streamingText && permission === undefined) || state.stopping) && (
                // On its own ground: a row that lands comes out from behind it.
                <div data-tail className="bg-background">
                  <In enter="animate-in fade-in duration-160 ease-out">
                    <LiveLine cwd={cwd} state={state} watch={watch} />
                  </In>
                </div>
              )}
              {notice !== undefined && <In enter={ENTER}>{notice}</In>}
              {notice === undefined && state.errors.length > 0 && (
                <In
                  key={state.errors.length}
                  enter={ENTER}
                  className="bg-critical-wash text-critical-ink rounded-lg px-3 py-2.5 text-sm leading-5 whitespace-pre-wrap"
                >
                  {state.errors.at(-1)}
                </In>
              )}
              {tailQuestion !== null && (
                // The column's gap folds with it (-mt-6 / pt-6): nothing jumps once it is gone.
                <Collapse
                  ref={tail}
                  data-tail
                  glide
                  open={asking}
                  className="-mx-6 -mt-6"
                  inner="px-6"
                >
                  <div className="flex flex-col pt-6">{tailQuestion}</div>
                </Collapse>
              )}
            </div>
          </div>
        </div>
        <LatestButton
          fresh={fresh}
          hidden={following || away}
          faded={following}
          onClick={toLatest}
        />
        {asking && <QuestionBar line={askedLine} away={away} onShow={toLatest} />}
      </div>
    </EnterScope>
  )
})
