// A chat on the phone: its transcript, what it asks, and the prompt field over the keyboard.
import { ArrowUpIcon, SquareIcon } from 'lucide-react'
import { type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Fold, Swap } from '@/lib/presence'

import type { useChats } from '../app/use-chats'

import { draftOf, keepDraft } from '../app/drafts'
import { type CardHandle, numbersOf, QuestionCard } from '../app/question-card'
import { Dot } from '../app/status-dot'
import { Transcript } from '../app/transcript'
import { initialChat, type Permission, questionsOf, toolSummary } from '../chat/model'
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
          <span className="text-foreground text-[15px] font-medium">{permission.toolName}</span>
          <code className="text-foreground line-clamp-4 font-mono text-[13px] leading-[18px] whitespace-pre-wrap wrap-anywhere">
            {toolSummary(permission.toolName, permission.input, cwd) || permission.description}
          </code>
        </div>
      </div>
      <div className="flex gap-2">
        <Button
          variant="outline"
          className="h-10 flex-1 rounded-lg text-[15px]"
          disabled={disabled}
          onClick={() => onAnswer('deny')}
        >
          Deny
        </Button>
        {permission.suggestions.length > 0 && (
          <Button
            variant="secondary"
            className="h-10 flex-1 rounded-lg text-[15px]"
            disabled={disabled}
            onClick={() => onAnswer('always')}
          >
            Always allow
          </Button>
        )}
        <Button
          className="h-10 flex-1 rounded-lg text-[15px]"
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
  onSend,
  onStop,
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
  onSend: (text: string) => Promise<void>
  onAnswer: (
    permission: Permission,
    choice: 'allow' | 'always' | 'deny',
    answers?: Record<string, string>
  ) => void
  onStop: () => void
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

  // Its past is being read: a chat already talked in never shows as a new one.
  const reading = hasPast && state.turns.length === 0 && state.errors.length === 0

  return (
    <>
      <Transcript
        memory={chatId}
        cwd={cwd}
        place={place}
        state={state}
        blocked={false}
        reading={reading}
        intro="Claude Code, in this workspace’s folder on your Mac."
        question={questionCard}
      />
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
  onSend: (text: string) => Promise<void>
  onStop: () => void
}) {
  // Each chat keeps its own, as on the Mac: leaving the chat or the app loses nothing typed.
  const [draft, setText] = useState(() => draftOf(chatId).text)
  const setDraft = (next: string) => {
    setText(next)
    keepDraft(chatId, { images: [], text: next })
  }
  const [error, setError] = useState<string | null>(null)
  const field = useRef<HTMLTextAreaElement>(null)

  useLayoutEffect(() => {
    const el = field.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, Math.round(window.innerHeight / 3))}px`
  }, [draft])

  const text = draft.trim()
  const stop = working && text === '' && !question
  const submit = () => {
    if (away) return
    if (stop) {
      onStop()
      return
    }
    setError(null)
    if (question && card.current) {
      const numbers = numbersOf(text)
      if (text === '') card.current.submit()
      else if (numbers !== null) card.current.numbers(numbers)
      else card.current.type(text)
      setDraft('')
      return
    }
    if (text === '') return
    setDraft('')
    onSend(text).catch((error_: unknown) => {
      // Back in the field, unless something else was typed since.
      if (draftOf(chatId).text === '') setDraft(text)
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
          <p className="text-critical-ink px-1 pb-1.5 text-[13px]" role="alert">
            Couldn&rsquo;t send: {error}
          </p>
        )}
      </Fold>
      <div className="bg-background focus-within:border-line-strong flex items-end gap-2 rounded-[22px] border py-1 pr-1 pl-4 transition-[border-color] duration-120">
        <textarea
          ref={field}
          rows={1}
          value={draft}
          placeholder={placeholder}
          aria-label="Message"
          enterKeyHint="enter"
          className="placeholder:text-faint text-foreground min-h-[34px] flex-1 resize-none bg-transparent py-[7px] leading-5 outline-none select-text"
          onChange={(e) => setDraft(e.target.value)}
        />
        <Button
          size="icon"
          aria-label={stop ? 'Stop' : 'Send'}
          className="size-[34px] flex-none rounded-full disabled:opacity-30"
          disabled={away || (stop ? stopping : text === '' && !question)}
          onClick={submit}
        >
          <Swap on={stop} className="grid place-items-center">
            {stop ? (
              <SquareIcon className="size-3.5 fill-current" />
            ) : (
              <ArrowUpIcon className="size-[18px]" strokeWidth={2.25} />
            )}
          </Swap>
        </Button>
      </div>
    </div>
  )
}
