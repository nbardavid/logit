// A chat on the phone: its transcript, what it asks, and the prompt field over the keyboard.
import { ArrowUpIcon, SquareIcon } from 'lucide-react'
import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import { Button } from '@/components/ui/button'
import { ErrorLine } from '@/components/ui/error-line'
import { IconButton } from '@/components/ui/icon-button'
import { Textarea } from '@/components/ui/textarea'
import { leaveField } from '@/lib/motion'
import { Fold, Swap } from '@/lib/presence'

import type { useChats } from '../app/use-chats'
import type { Annotated } from '../report/blocks'

import { AnnotateContext, annotateInto } from '../app/annotate'
import { addToDraft, type Draft, draftOf, joinDraft, keepDraft, takeAdditions } from '../app/drafts'
import { GrabChips } from '../app/grab-chips'
import { ImageStrip } from '../app/image-strip'
import { pasteImages } from '../app/pasted-images'
import { type CardHandle, numbersOf, QuestionCard } from '../app/question-card'
import { QueuedPrompts } from '../app/queued-prompts'
import { Dot } from '../app/status-dot'
import { Transcript } from '../app/transcript'
import { parseCommand } from '../chat/commands'
import { grabsOf, withGrabs } from '../chat/grab'
import {
  type Image,
  initialChat,
  type Permission,
  questionsOf,
  toolSummary,
  type Turn,
} from '../chat/model'
import { imagesOf, typedText } from '../chat/recall'
import { providerOf } from '../model/agents'
import { AttachButton } from './attach'
import { Quiet } from './panels'

/** Claude asks to use a tool: what it would run, then Deny, Always allow and Allow. */
function PermissionRow({
  cwd,
  disabled,
  onAnswer,
  permission,
}: {
  cwd: string
  permission: Permission
  disabled: boolean
  onAnswer: (choice: 'allow' | 'always' | 'deny') => void
}) {
  return (
    <div
      role="alertdialog"
      aria-label={`Allow ${permission.toolName}?`}
      className="flex flex-col gap-2.5 border-t px-4 pt-3 pb-1"
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <span className="grid h-5 w-3 flex-none place-items-center">
          <Dot tone="waiting" />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-foreground text-touch font-medium">{permission.toolName}</span>
          <code className="text-foreground line-clamp-4 font-mono text-touch-xs whitespace-pre-wrap wrap-anywhere">
            {toolSummary(permission.toolName, permission.input, cwd) || permission.description}
          </code>
        </div>
      </div>
      <div className="flex gap-2">
        <Button
          variant="outline"
          size="touch"
          className="flex-1"
          disabled={disabled}
          onClick={() => onAnswer('deny')}
        >
          Deny
        </Button>
        {permission.suggestions.length > 0 && (
          <Button
            variant="secondary"
            size="touch"
            className="flex-1"
            disabled={disabled}
            onClick={() => onAnswer('always')}
          >
            Always allow
          </Button>
        )}
        <Button
          size="touch"
          className="flex-1"
          disabled={disabled}
          onClick={() => onAnswer('allow')}
        >
          Allow
        </Button>
      </div>
    </div>
  )
}

export function ChatPane({
  away,
  chat,
  chatId,
  cwd,
  hasPast,
  onAnswer,
  onEarlier,
  onSend,
  onStop,
  onUnqueue,
  place,
}: {
  chat: ReturnType<typeof useChats>['chats'][number] | undefined
  chatId: string
  /** It was talked in before: its transcript is on the Mac, read or on its way. */
  hasPast: boolean
  cwd: string
  place: string
  /** The Mac can't be reached. */
  away: boolean
  onSend: (text: string, images: Image[]) => Promise<void>
  /** Takes back queued prompts (by id): true for each Claude let go of before starting it. */
  onUnqueue: (ids: string[]) => Promise<boolean[]>
  onAnswer: (
    permission: Permission,
    choice: 'allow' | 'always' | 'deny',
    answers?: Record<string, string>
  ) => void
  onStop: () => void
  /** Reads more of its past, above what is on screen. */
  onEarlier: () => Promise<void>
}) {
  const state = chat?.state ?? initialChat
  const permission = state.pending[0]
  const questions = permission ? questionsOf(permission) : null
  const working = state.status === 'working' || state.status === 'starting'
  const card = useRef<CardHandle | null>(null)
  const answer = useRef(onAnswer)
  answer.current = onAnswer
  const stopping = state.stopping
  const questionCard = useMemo(() => {
    const asked = permission ? questionsOf(permission) : null
    if (permission === undefined || asked === null) return null
    return (
      <QuestionCard
        key={permission.requestId}
        cwd={cwd}
        handle={card}
        permission={permission}
        questions={asked}
        disabled={stopping || away}
        onAnswer={(choice, answers) => answer.current(permission, choice, answers)}
      />
    )
  }, [permission, stopping, away, cwd])

  // Notes pinned on a picture go to the prompt field, as on the Mac.
  const asking = questions !== null
  const annotate = useCallback(
    (shots: Annotated[]) => void annotateInto(chatId, shots, asking),
    [chatId, asking]
  )
  const takeBack = async (turns: readonly Turn[], into: boolean) => {
    const kept = await onUnqueue(turns.map((t) => t.id))
    const back = turns.filter((_, i) => kept[i] === true)
    if (!into || back.length === 0) return
    addToDraft(chatId, {
      grabs: back.flatMap(grabsOf),
      images: back.flatMap(imagesOf),
      text: back
        .map(typedText)
        .filter((t) => t !== '')
        .join('\n\n'),
    })
  }

  // Its past is being read: a chat already talked in never shows as a new one.
  const reading = hasPast && state.turns.length === 0 && state.errors.length === 0

  return (
    <>
      <AnnotateContext value={annotate}>
        <Transcript
          memory={chatId}
          cwd={cwd}
          provider={providerOf(chat?.record.model ?? '')}
          place={place}
          state={state}
          blocked={false}
          reading={reading}
          intro="Claude Code, in this workspace’s folder on your Mac."
          question={questionCard}
          onEarlier={chat?.more === true && !away ? onEarlier : undefined}
        />
      </AnnotateContext>
      {reading && <Reading away={away} />}
      <div className="pb-safe bg-background">
        <Fold>
          {permission !== undefined && questions === null && (
            <PermissionRow
              cwd={cwd}
              permission={permission}
              disabled={stopping || away}
              onAnswer={(choice) => onAnswer(permission, choice)}
            />
          )}
        </Fold>
        {/* Sent while Claude works: they wait here until it takes them. */}
        <Fold className="flex flex-col">
          {state.queued.length > 0 && (
            <QueuedPrompts
              turns={state.queued}
              onEdit={away ? undefined : (turns) => void takeBack(turns, true)}
              onCancel={away ? undefined : (turns) => void takeBack(turns, false)}
            />
          )}
        </Fold>
        <Composer
          chatId={chatId}
          away={away}
          working={working}
          stopping={stopping}
          question={questions !== null}
          card={card}
          onSend={onSend}
          onStop={onStop}
        />
      </div>
    </>
  )
}

/** The transcript is on its way; said only when it takes a while, or cannot come. */
function Reading({ away }: { away: boolean }) {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 400)
    return () => clearTimeout(timer)
  }, [])
  if (!away && !slow) return null
  return (
    <div className="absolute inset-0 -z-0 flex pointer-events-none">
      <Quiet>
        {away ? 'This chat shows once your Mac is back.' : <Dot tone="working" label="Loading" />}
      </Quiet>
    </div>
  )
}

/**
 * The prompt field: 16px (iOS zooms into anything smaller), growing to a third of the screen.
 * Return makes a new line, the button sends; while Claude works and the field is empty, the
 * button stops it. While a question waits, the field answers it: empty sends the picks, a
 * number picks, words are a free answer.
 */
function Composer({
  away,
  card,
  chatId,
  onSend,
  onStop,
  question,
  stopping,
  working,
}: {
  chatId: string
  away: boolean
  working: boolean
  stopping: boolean
  question: boolean
  card: RefObject<CardHandle | null>
  onSend: (text: string, images: Image[]) => Promise<void>
  onStop: () => void
}) {
  // Each chat keeps its own, as on the Mac: leaving the chat or the app loses nothing typed.
  const [draft, setShown] = useState(() => draftOf(chatId))
  const setDraft = useCallback(
    (next: Draft) => {
      setShown(next)
      keepDraft(chatId, next)
    },
    [chatId]
  )
  // Pictures just read, notes on a screen, a prompt taken back: they join what is typed.
  useEffect(
    () => takeAdditions(chatId, (add) => setDraft(joinDraft(draftOf(chatId), add))),
    [chatId, setDraft]
  )
  const { images } = draft
  const grabs = draft.grabs ?? []
  const [error, setError] = useState<string | null>(null)
  const [unread, setUnread] = useState<string | null>(null)
  const field = useRef<HTMLTextAreaElement>(null)

  useLayoutEffect(() => {
    const el = field.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, Math.round(window.innerHeight / 3))}px`
  }, [draft.text])

  const text = draft.text.trim()
  const extras = images.length + grabs.length
  const stop = working && text === '' && extras === 0 && !question
  const submit = () => {
    if (away) return
    if (stop) {
      onStop()
      return
    }
    setError(null)
    setUnread(null)
    // Pictures never answer a question: they go as a prompt, as on the Mac.
    if (question && card.current && extras === 0) {
      const numbers = numbersOf(text)
      if (text === '') card.current.submit()
      else if (numbers !== null) card.current.numbers(numbers)
      else card.current.type(text)
      setDraft({ images: [], text: '' })
      return
    }
    if (text === '' && extras === 0) return
    // A command runs on its own: the pictures wait for the next prompt.
    const alone = parseCommand(text) !== null
    const sent: Draft = alone ? { images: [], text } : { grabs, images, text }
    if (extras === 0) leaveField('prompt', field.current)
    setDraft(alone ? { grabs, images, text: '' } : { images: [], text: '' })
    onSend(withGrabs(text, sent.grabs ?? []), sent.images).catch((error_: unknown) => {
      // Back in the field, before whatever was put there since.
      addToDraft(chatId, sent)
      setError(error_ instanceof Error ? error_.message : String(error_))
    })
  }

  let placeholder = 'Message Claude'
  if (question) placeholder = 'Or type an answer'
  else if (working) placeholder = 'Queue a message'

  return (
    <div className="px-3 pt-2">
      <Fold>
        {error !== null && (
          <ErrorLine touch className="px-1 pb-1.5">
            Couldn&rsquo;t send: {error}
          </ErrorLine>
        )}
      </Fold>
      <Fold>
        {unread !== null && (
          <ErrorLine touch className="px-1 pb-1.5">
            {unread}
          </ErrorLine>
        )}
      </Fold>
      <div className="bg-background focus-within:border-line-strong flex flex-col rounded-touch border transition-[border-color] duration-120">
        <Fold>
          {images.length > 0 && (
            <ImageStrip
              images={images}
              className="px-3 pt-3 pb-1"
              onRemove={(i) => setDraft({ ...draft, images: images.filter((_, j) => j !== i) })}
            />
          )}
        </Fold>
        <Fold>
          {grabs.length > 0 && (
            <GrabChips
              grabs={grabs}
              className="px-3 pt-3 pb-1"
              onRemove={(i) => setDraft({ ...draft, grabs: grabs.filter((_, j) => j !== i) })}
            />
          )}
        </Fold>
        <div className="flex items-end gap-1 p-1">
          <AttachButton
            onImages={(added) => addToDraft(chatId, { images: added, text: '' })}
            onFailed={setUnread}
          />
          <Textarea
            look="bare"
            ref={field}
            rows={1}
            value={draft.text}
            placeholder={placeholder}
            aria-label="Message"
            enterKeyHint="enter"
            className="min-h-[34px] py-[7px] text-touch-lg leading-5"
            onChange={(e) => setDraft({ ...draft, text: e.target.value })}
            onPaste={(e) =>
              pasteImages(e, (added) => addToDraft(chatId, { images: added, text: '' }))
            }
          />
          <IconButton
            size="icon-send"
            variant={stop ? 'default' : 'lit'}
            tip={false}
            label={stop ? 'Stop' : 'Send'}
            disabled={away || (stop ? stopping : text === '' && extras === 0 && !question)}
            onClick={submit}
          >
            <Swap on={stop} className="grid place-items-center">
              {stop ? <SquareIcon className="size-3.5 fill-current" /> : <ArrowUpIcon />}
            </Swap>
          </IconButton>
        </div>
      </div>
    </div>
  )
}
