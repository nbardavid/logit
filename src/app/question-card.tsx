import { PencilIcon } from 'lucide-react'
import { type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { Pressable } from '@/components/ui/pressable'
import { leaveWords } from '@/lib/motion'
import { Presence } from '@/lib/presence'
import { cn } from '@/lib/utils'

import type { Permission, Question } from '../chat/model'

import { type Zoom, ZoomedShot } from '../report/blocks'
import { Media } from '../report/blocks/media'
import { Placeholder } from '../report/blocks/screens'
import { useAnnotate } from './annotate'
import { CompareOptions } from './compare-options'
import { useEnter } from './enter'
import { overlayShown } from './overlay'
import { useShots } from './shots'

/** What a question's picks send back: the labels (", " between), then what was typed. */
export function answerOf(q: Question, picked: string[], other: string): string {
  const typed = other.trim()
  if (!q.multiSelect) return typed || (picked[0] ?? '')
  return [...picked, ...(typed ? [typed] : [])].join(', ')
}

/** Claude marks its pick with "(Recommended)" (or "(recommandé)") at the end of a label. */
export function splitRecommended(label: string): { text: string; recommended: boolean } {
  const m = /\s*\((recommended|recommandé)\)\s*$/i.exec(label)
  return m
    ? { recommended: true, text: label.slice(0, m.index) }
    : { recommended: false, text: label }
}

/*
 * DESIGN.md › Option rows. One grouped list, a hairline between rows:
 *
 *   [1]  Label, 14/22 ink, wraps                         Recommended
 *        Description, 13/18 muted, wraps under the label
 */
const ROW =
  'group/opt grid w-full grid-cols-[20px_minmax(0,1fr)_auto] items-start gap-x-3 px-3.5 py-2.5 text-left transition-colors duration-120 ease-out select-none not-disabled:hover:bg-hover not-disabled:active:bg-active disabled:cursor-default'

/** Over a tile, the whole row is what picks; its picture, what enlarges. */
const TILE =
  'bg-background flex min-w-0 flex-col divide-y divide-border overflow-hidden rounded-lg border transition-[border-color] duration-160 ease-out'

/** The option's number key: a small cap that inks once picked. */
const KEY =
  'mt-px grid size-5 place-items-center rounded-sm border text-xs font-medium tabular-nums transition-colors duration-160 ease-out [&_svg]:size-3'
const KEY_REST =
  'border-border bg-background text-faint group-not-disabled/opt:group-hover/opt:border-line-strong group-not-disabled/opt:group-hover/opt:text-foreground'
const KEY_ON = 'border-foreground bg-foreground text-background'

function OptionRow({
  checked,
  description,
  keycap,
  label,
  mark,
  multi,
  onPick,
  tile = false,
}: {
  checked: boolean
  multi: boolean
  keycap: ReactNode
  label: string
  description: string
  mark?: ReactNode
  tile?: boolean
  onPick: () => void
}) {
  return (
    <Pressable
      role={multi ? 'checkbox' : 'radio'}
      aria-checked={checked}
      className={cn(ROW, tile && 'flex-1 content-start', checked && 'bg-chrome')}
      onClick={onPick}
    >
      <span aria-hidden className={cn(KEY, checked ? KEY_ON : KEY_REST)}>
        {keycap}
      </span>
      <span data-label className="text-foreground min-w-0 text-base text-pretty break-words">
        {label}
      </span>
      {(tile ? undefined : mark) ?? <span />}
      {tile && mark !== undefined && <span className="col-span-2 col-start-2">{mark}</span>}
      {description !== '' && (
        <span className="text-muted-foreground col-span-2 col-start-2 min-w-0 text-sm text-pretty break-words">
          {description}
        </span>
      )}
    </Pressable>
  )
}

/** An option's picture, at the top of its tile: a click shows it larger, never picks it. */
function OptionPicture({
  label,
  onOpen,
  shots,
  src,
  whole = false,
}: {
  src: string
  label: string
  /** Never cropped, as tall as the comparison leaves it (`--tall`). */
  whole?: boolean
  shots: ReturnType<typeof useShots>
  onOpen: (from: HTMLButtonElement) => void
}) {
  const shot = shots.image(src)
  if (shot.state !== 'ready')
    return (
      <div className="p-2">
        <Placeholder shot={shot} src={src} />
      </div>
    )
  return (
    <Pressable
      look="picture"
      aria-label={`${label}: view larger`}
      onClick={(e) => onOpen(e.currentTarget)}
    >
      <Media
        src={shot.url}
        alt={label}
        onError={() => shots.failed(src)}
        className={cn(
          'animate-in fade-in block w-full duration-160',
          whole
            ? 'bg-chrome object-contain @min-[560px]/compare:max-h-(--tall)'
            : 'aspect-[16/10] object-cover object-top'
        )}
      />
    </Pressable>
  )
}

/**
 * Which option a digit picks: in the question holding the focus (`focused`, -1 for none),
 * else the first one not answered yet, else the first. Null when it has no such option.
 */
export function digitTarget(
  questions: readonly Question[],
  answers: readonly string[],
  focused: number,
  n: number
): { question: number; label: string } | null {
  const open = answers.indexOf('')
  const i = Math.max(focused === -1 ? open : focused, 0)
  const label = questions[i]?.options[n - 1]?.label
  return label === undefined ? null : { label, question: i }
}

/**
 * The question a free answer goes to: the one holding the focus, else the first not answered
 * yet, else the last.
 */
export function freeTarget(answers: readonly string[], focused: number): number {
  if (focused !== -1) return focused
  const open = answers.indexOf('')
  return open === -1 ? answers.length - 1 : open
}

/** Whether a bare digit picks, in a chat: never from a field (the composer types it). */
export function digitPicks(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return true
  return !(
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target.isContentEditable
  )
}

/** A composer line that is only option numbers ("2", "1 3", "1, 3"): those numbers. */
export function numbersOf(line: string): number[] | null {
  const text = line.trim()
  if (!/^[1-9](\s*[,\s]\s*[1-9])*$/.test(text)) return null
  return [...text.matchAll(/[1-9]/g)].map((m) => Number(m[0]))
}

/** What the composer reaches into the card with. */
export interface CardHandle {
  /** A digit typed outside the card: picks that option, without sending. */
  digit: (n: number) => void
  /** Option numbers sent from the composer: picked, then sent once every question has one. */
  numbers: (ns: number[]) => void
  /** Sends what is picked, if every question has an answer. */
  submit: () => void
  /** A free answer from the composer: a picked row of its own, then sent once complete. */
  type: (text: string) => void
}

/**
 * AskUserQuestion: Claude waits on a pick. One single-choice question answers on click;
 * otherwise the picks go with Send (⌘↩). Skip (⌘⌫) declines and Claude goes on without. In a
 * chat, the question reads in the text column, its options one grouped list, then a hint line
 * with Skip (and Send when picks wait for it); 1–9 pick from anywhere but a field, and the
 * composer is the free answer: Enter alone sends the picks, a
 * number ("2", "1 3") picks and sends, and words are a free answer (a row of its own until
 * the other questions are answered).
 *
 * Options with a picture stand side by side as tiles. A picture opens them all side by side
 * over the window, where they are compared and picked; there, one opens alone, larger, and
 * takes notes. Looking closer never answers.
 */
export function QuestionCard({
  cwd,
  disabled,
  handle,
  onAnswer,
  permission,
  questions,
}: {
  permission: Permission
  questions: Question[]
  /** The workspace's folder, where the options' pictures are. */
  cwd: string
  disabled: boolean
  onAnswer: (choice: 'allow' | 'deny', answers?: Record<string, string>) => void
  /** Set to pick, send or answer from outside the card. */
  handle?: RefObject<CardHandle | null>
}) {
  const [picked, setPicked] = useState<string[][]>(() => questions.map(() => []))
  const [other, setOther] = useState<string[]>(() => questions.map(() => ''))
  const answersWith = (picks: string[][], typed: string[]) =>
    Object.fromEntries(
      questions.map((q, i) => [q.question, answerOf(q, picks[i] ?? [], typed[i] ?? '')])
    )
  const answers = answersWith(picked, other)
  const complete = Object.values(answers).every((a) => a !== '')
  const instant = questions.length === 1 && questions[0]?.multiSelect === false

  const send = (picks: Record<string, string>) => {
    // What was picked goes on to its line in the chat, under the card that folds.
    const reply = questions.length === 1 ? Object.values(picks)[0] : undefined
    const label = [...(card.current?.querySelectorAll('[data-label]') ?? [])].find(
      (el) => el.textContent === splitRecommended(reply ?? '').text
    )
    leaveWords('answer', label)
    onAnswer('allow', picks)
  }
  const submit = () => {
    if (complete && !disabled) send(answers)
  }
  /** `fromKey`: a digit only selects, so a stray one never answers for the user. */
  const pick = (i: number, q: Question, label: string, fromKey = false) => {
    if (disabled) return
    if (instant && !fromKey) {
      // The pick inks at once, while the answer goes.
      setPicked([[label]])
      send({ [q.question]: label })
      return
    }
    setPicked((all) =>
      all.map((p, j) => {
        if (j !== i) return p
        if (!q.multiSelect) return [label]
        return p.includes(label) ? p.filter((l) => l !== label) : [...p, label]
      })
    )
    // A single choice is the option or the typed answer, not both.
    if (!q.multiSelect) setOther((all) => all.map((o, j) => (j === i ? '' : o)))
  }

  // ⌘↩ and ⌘⌫ from anywhere in the chat, as on a permission; ⌘⌫ in a field edits it.
  const card = useRef<HTMLDivElement>(null)
  const focusedQuestion = () => {
    const holder = document.activeElement?.closest('fieldset')
    const fields = [...(card.current?.querySelectorAll('fieldset') ?? [])]
    return holder ? fields.indexOf(holder) : -1
  }
  /** A digit picks in the question holding the focus, else the first unanswered. */
  const digit = (n: number) => {
    const target = digitTarget(questions, Object.values(answers), focusedQuestion(), n)
    const q = target === null ? undefined : questions[target.question]
    if (target !== null && q !== undefined) pick(target.question, q, target.label, true)
  }
  const type = (text: string) => {
    if (disabled) return
    const i = freeTarget(Object.values(answers), focusedQuestion())
    const q = questions[i]
    if (q === undefined) return
    const typed = other.map((o, j) => (j === i ? text : o))
    const picks = q.multiSelect ? picked : picked.map((p, j) => (j === i ? [] : p))
    const next = answersWith(picks, typed)
    if (Object.values(next).every((a) => a !== '')) send(next)
    else {
      setOther(typed)
      setPicked(picks)
    }
  }
  const numbers = (ns: number[]) => {
    if (disabled) return
    const target = digitTarget(questions, Object.values(answers), focusedQuestion(), ns[0] ?? 0)
    const q = target === null ? undefined : questions[target.question]
    if (target === null || q === undefined) return
    const i = target.question
    // A single choice takes the last number; several choices take them all (once each).
    const labels = q.multiSelect ? [...new Set(ns)] : ns.slice(-1)
    const picks = picked.map((p, j) =>
      j === i
        ? labels.flatMap((n) => {
            const label = q.options[n - 1]?.label
            return label === undefined ? [] : [label]
          })
        : p
    )
    const typed = other.map((o, j) => (j === i ? '' : o))
    const next = answersWith(picks, typed)
    if (Object.values(next).every((a) => a !== '')) send(next)
    else {
      setPicked(picks)
      setOther(typed)
    }
  }
  if (handle !== undefined) handle.current = { digit, numbers, submit, type }
  const keys = useRef({ digit, disabled, onAnswer, submit })
  keys.current = { digit, disabled, onAnswer, submit }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Answered and folding away (`inert`), it takes no more keys.
      if (e.defaultPrevented || keys.current.disabled || card.current?.closest('[inert]')) return
      const typing =
        e.target instanceof HTMLInputElement && card.current?.contains(e.target) === true
      const plain = !e.metaKey && !e.ctrlKey && !e.altKey
      if (plain && /^[1-9]$/.test(e.key)) {
        if (overlayShown() || !digitPicks(e.target)) return
        e.preventDefault()
        keys.current.digit(Number(e.key))
        return
      }
      if (!e.metaKey) return
      if (e.key === 'Enter' && !e.shiftKey) keys.current.submit()
      else if (e.key === 'Backspace' && !typing) keys.current.onAnswer('deny')
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const pictures = useMemo(
    () => questions.flatMap((q) => q.options.flatMap((o) => o.image ?? [])),
    [questions]
  )
  const shots = useShots(cwd, pictures)
  const annotate = useAnnotate()
  const [zoom, setZoom] = useState<{ question: number; labels: string[]; zoom: Zoom } | null>(null)
  const from = useRef<HTMLButtonElement | null>(null)
  /** The question whose pictures are side by side, and the option they were opened from. */
  const [comparing, setComparing] = useState<{ question: number; start: number } | null>(null)
  const openPicture = (i: number, q: Question, label: string) => {
    const seen = q.options.filter((o) => o.image !== undefined)
    const caption = (o: (typeof seen)[number]) => splitRecommended(o.label).text
    setZoom({
      labels: seen.map((o) => o.label),
      question: i,
      zoom: {
        files: seen.map((o) => ({ after: o.image, caption: caption(o) })),
        side: 'after',
        step: seen.findIndex((o) => o.label === label),
        steps: seen.map((o) => ({ after: shots.url(o.image), caption: caption(o) })),
      },
    })
  }
  const compared = comparing === null ? undefined : questions[comparing.question]
  const refocus = () => requestAnimationFrame(() => from.current?.focus({ preventScroll: true }))
  const closeCompare = () => {
    setComparing(null)
    refocus()
  }
  const closePicture = () => {
    setZoom(null)
    if (comparing === null) refocus()
  }

  const enter = useEnter()
  const several = questions.length > 1
  const done = Object.values(answers).filter((a) => a !== '').length
  const clearOther = (i: number) => setOther((all) => all.map((o, j) => (j === i ? '' : o)))

  let hint = 'Pick one, or type your own answer below'
  if (disabled) hint = 'Claude is stopping…'
  else if (several) hint = `${done} of ${questions.length} answered`
  else if (!instant) hint = 'Pick any, or type your own answer below'

  // Under the list: what to do, Skip as a quiet text action and, when the picks wait for it,
  // Send. The composer is the only free answer: the card has no field of its own.
  const foot = (
    <div className="flex min-h-8 min-w-0 items-center gap-3 pl-0.5">
      <span className="text-faint min-w-0 flex-1 truncate text-xs" aria-live="polite">
        {hint}
      </span>
      <Button
        type="button"
        variant="quiet"
        size="sm"
        className={cn('flex-none', instant && '-mr-2')}
        disabled={disabled}
        aria-keyshortcuts="Meta+Backspace"
        onClick={() => onAnswer('deny')}
      >
        Skip
        <Kbd className="@max-[420px]:hidden">⌘⌫</Kbd>
      </Button>
      {!instant && (
        <Button
          variant="lit"
          className="flex-none"
          aria-keyshortcuts="Meta+Enter"
          disabled={disabled || !complete}
          onClick={submit}
        >
          Send
          <Kbd onInk className="@max-[420px]:hidden">
            ⌘↩
          </Kbd>
        </Button>
      )}
    </div>
  )

  /** An option's row; under its picture (`tile`), "Recommended" goes below the label. */
  const row = (
    i: number,
    q: Question,
    n: number,
    { after, tile = false }: { tile?: boolean; after?: () => void } = {}
  ) => {
    const o = q.options[n]
    if (o === undefined) return null
    const { recommended, text } = splitRecommended(o.label)
    return (
      <OptionRow
        key={o.label}
        checked={picked[i]?.includes(o.label) === true}
        multi={q.multiSelect}
        keycap={n < 9 ? n + 1 : ''}
        label={text}
        description={o.description}
        tile={tile}
        mark={
          recommended ? (
            <span className="text-faint text-xs leading-5.5 whitespace-nowrap">Recommended</span>
          ) : undefined
        }
        onPick={() => {
          pick(i, q, o.label)
          after?.()
        }}
      />
    )
  }

  return (
    <div
      ref={card}
      className={cn(
        '@container flex flex-col transition-opacity duration-160 ease-out',
        disabled && 'opacity-60',
        'gap-2.5',
        // It rises with the transcript; one already there when the chat came back draws still.
        enter && 'animate-in fade-in slide-in-from-bottom-[6px] duration-200 ease-out'
      )}
      aria-disabled={disabled || undefined}
      role="alertdialog"
      aria-label={questions.length === 1 ? questions[0]?.question : 'Claude asks'}
      data-question
      data-request={permission.requestId}
    >
      <div className="flex flex-col gap-5">
        {questions.map((q, i) => {
          const eyebrow = [q.header, q.multiSelect ? 'Pick any' : ''].filter((s) => s !== '')
          const typed = other[i] ?? ''
          return (
            <fieldset
              key={q.question}
              className="flex min-w-0 flex-col gap-2.5"
              disabled={disabled}
            >
              <legend className="contents">
                <span className="flex min-w-0 flex-col gap-0.5">
                  {eyebrow.length > 0 && (
                    <span className="text-faint text-xs font-medium">{eyebrow.join(' · ')}</span>
                  )}
                  <span className="text-foreground text-md font-medium text-pretty break-words select-text">
                    {q.question}
                  </span>
                </span>
              </legend>
              {q.options.some((o) => o.image !== undefined) && (
                <div
                  className={cn(
                    'grid gap-2.5 @min-[340px]:grid-cols-2',
                    q.options.filter((o) => o.image !== undefined).length === 3 &&
                      '@min-[600px]:grid-cols-3'
                  )}
                >
                  {q.options.map(
                    (o, n) =>
                      o.image !== undefined && (
                        <div
                          key={o.label}
                          className={cn(
                            TILE,
                            picked[i]?.includes(o.label) === true && 'border-foreground'
                          )}
                        >
                          <OptionPicture
                            src={o.image}
                            label={splitRecommended(o.label).text}
                            shots={shots}
                            onOpen={(button) => {
                              from.current = button
                              // One picture has nothing to be compared with.
                              if (q.options.filter((p) => p.image !== undefined).length > 1)
                                setComparing({ question: i, start: n })
                              else openPicture(i, q, o.label)
                            }}
                          />
                          {row(i, q, n, { tile: true })}
                        </div>
                      )
                  )}
                </div>
              )}
              {(typed !== '' || q.options.some((o) => o.image === undefined)) && (
                <div className="divide-border bg-background flex flex-col divide-y overflow-hidden rounded-lg border">
                  {q.options.map((o, n) => o.image === undefined && row(i, q, n))}
                  {/* A free answer written while other questions wait: picked, as an option is. */}
                  {typed !== '' && (
                    <div className="animate-in fade-in slide-in-from-top-[2px] duration-200 ease-out">
                      <OptionRow
                        checked
                        multi={q.multiSelect}
                        keycap={<PencilIcon strokeWidth={2} />}
                        label={typed}
                        description="Your own answer · click to take it back"
                        onPick={() => clearOther(i)}
                      />
                    </div>
                  )}
                </div>
              )}
            </fieldset>
          )
        })}
      </div>
      {foot}
      <Presence>
        {/* One picture larger takes its place, and gives it back. */}
        {comparing !== null && compared !== undefined && zoom === null && (
          <CompareOptions
            question={compared}
            start={comparing.start}
            row={(n) =>
              row(comparing.question, compared, n, {
                after: compared.multiSelect ? undefined : closeCompare,
              })
            }
            picture={(n) => {
              const o = compared.options[n]
              return (
                o?.image !== undefined && (
                  <OptionPicture
                    src={o.image}
                    label={splitRecommended(o.label).text}
                    shots={shots}
                    whole
                    onOpen={() => {
                      setComparing({ ...comparing, start: n })
                      openPicture(comparing.question, compared, o.label)
                    }}
                  />
                )
              )
            }}
            onClose={closeCompare}
          />
        )}
      </Presence>
      <Presence>
        {zoom !== null && (
          <ZoomedShot
            zoom={zoom.zoom}
            onZoom={(z) => setZoom({ ...zoom, zoom: z })}
            onClose={closePicture}
            onAnnotate={annotate}
            onPick={
              disabled
                ? undefined
                : (step) => {
                    const q = questions[zoom.question]
                    const label = zoom.labels[step]
                    if (q === undefined || label === undefined) return
                    // Picked already (a multi-select): it stays so, never taken back here.
                    if (picked[zoom.question]?.includes(label) !== true)
                      pick(zoom.question, q, label)
                    if (!q.multiSelect) setComparing(null)
                  }
            }
          />
        )}
      </Presence>
    </div>
  )
}
