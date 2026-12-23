// What the phone can do, as the Mac's sidebar and composer do it: start a workspace, a chat
// in one, rename, park, ask for a PR, delete. The Mac's window does each (it owns the list),
// so it must be open; the phone says so when it isn't.
import { invoke } from '@tauri-apps/api/core'
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  ArrowUpIcon,
  GitPullRequestIcon,
  MessageSquarePlusIcon,
  PencilIcon,
  Trash2Icon,
} from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'

import { Fold, Swap } from '@/lib/presence'
import { cn } from '@/lib/utils'

import type { Project, Workspace } from '../model/catalog'

import { draftOf, keepDraft } from '../app/drafts'
import { Dot } from '../app/status-dot'
import { useModels } from '../app/use-models'
import { Sheet } from './panels'

export type PhoneAsk =
  | {
      op: 'workspace_create'
      projectId: string
      prompt: string
      base: string | null
      model: string | null
      effort: null
    }
  | { op: 'chat_new'; workspaceId: string; prompt?: string }
  | { op: 'workspace_rename'; workspaceId: string; name: string }
  | { op: 'workspace_pause'; workspaceId: string; paused: boolean }
  | { op: 'workspace_remove'; workspaceId: string; force: boolean }
  | { op: 'ask_for_pr'; workspaceId: string }

/** Has the Mac's window do `ask`; its error, in the phone's words. */
export async function phoneAsk<T = Record<string, unknown>>(ask: PhoneAsk): Promise<T> {
  try {
    return await invoke<T>('phone_ask', { ask })
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error)
    if (/window is closed|did not answer/.test(text))
      throw new Error('Open logit on your Mac to do this.', { cause: error })
    if (/not available on the phone/.test(text))
      throw new Error('Update logit on your Mac to do this.', { cause: error })
    throw new Error(text, { cause: error })
  }
}

function Failure({ text }: { text: string | null }) {
  return (
    <Fold>
      {text !== null && (
        <p className="text-critical-ink px-4 pb-2 text-[14px] leading-5" role="alert">
          {text}
        </p>
      )}
    </Fold>
  )
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

interface Branches {
  branches: string[]
  default: string | null
}

/** A project's branches and its default, for the base picker. */
function useBranches(path: string | undefined, online: boolean) {
  const [state, setState] = useState<{ path?: string; value: Branches | null }>({ value: null })
  useEffect(() => {
    if (path === undefined || !online) return
    let live = true
    invoke<Branches>('git_branches', { path }).then(
      (value) => live && setState({ path, value }),
      () => live && setState({ path, value: null })
    )
    return () => {
      live = false
    }
  }, [path, online])
  return state.path === path ? state.value : null
}

/** The composer's draft, kept like a chat's. */
const NEW = 'phone:new'

const field =
  'bg-well text-foreground h-11 w-full min-w-0 rounded-xl border px-3 text-[15px] outline-none focus:border-line-strong'

/**
 * The composer (⌘N): project, prompt, base branch, model. Create starts it on the Mac, named
 * from its prompt there, and opens it here.
 */
export function NewWorkspaceSheet({
  onClose,
  onCreated,
  online,
  open,
  projectId,
  projects,
}: {
  open: boolean
  online: boolean
  projects: readonly Project[]
  /** The project picked first: the one on screen. */
  projectId: string | undefined
  onClose: () => void
  onCreated: (path: string) => void
}) {
  const [project, setProject] = useState(projectId)
  const [prompt, setText] = useState(() => draftOf(NEW).text)
  const setPrompt = (text: string) => {
    setText(text)
    keepDraft(NEW, { images: [], text })
  }
  const [base, setBase] = useState<string | null>(null)
  const [model, setModel] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const { models } = useModels()

  // Each opening starts from the project on screen, the draft kept.
  useEffect(() => {
    if (open) {
      setProject((p) => p ?? projectId ?? projects[0]?.id)
      setFailed(null)
    }
  }, [open, projectId, projects])

  const chosen = projects.find((p) => p.id === project) ?? projects[0]
  const branches = useBranches(chosen?.path, online && open)
  const shownBase = base ?? branches?.default ?? ''

  const create = async () => {
    if (chosen === undefined || prompt.trim() === '' || busy) return
    setBusy(true)
    setFailed(null)
    try {
      const made = await phoneAsk<{ path: string }>({
        base: base ?? branches?.default ?? null,
        effort: null,
        model,
        op: 'workspace_create',
        projectId: chosen.id,
        prompt: prompt.trim(),
      })
      setPrompt('')
      setBase(null)
      onCreated(made.path)
    } catch (error) {
      setFailed(errorText(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet open={open} label="New workspace" onClose={onClose}>
      <div className="flex h-12 flex-none items-center px-4">
        <h2 className="text-foreground flex-1 text-[17px] font-semibold">New workspace</h2>
      </div>
      <div className="phone-scroll flex min-h-0 flex-col gap-3 px-4 pb-3">
        <div className="phone-scroll-x -mx-4 flex gap-2 overflow-x-auto px-4">
          {projects.map((p) => (
            <button
              key={p.id}
              type="button"
              className={cn(
                'h-9 flex-none rounded-full border px-3.5 text-[14px] transition-colors duration-120',
                p.id === chosen?.id
                  ? 'bg-foreground text-background border-transparent'
                  : 'text-ink-soft active:bg-active'
              )}
              onClick={() => {
                setProject(p.id)
                setBase(null)
              }}
            >
              {p.name}
            </button>
          ))}
        </div>
        <textarea
          aria-label="What to do"
          placeholder="What should Claude do?"
          rows={4}
          value={prompt}
          className="bg-well text-foreground focus:border-line-strong w-full resize-none rounded-xl border px-3 py-2.5 text-[16px] leading-6 outline-none"
          onChange={(e) => setPrompt(e.target.value)}
        />
        <div className="grid grid-cols-2 gap-2">
          <label className="flex min-w-0 flex-col gap-1">
            <span className="text-label text-[12px]">From</span>
            <select className={field} value={shownBase} onChange={(e) => setBase(e.target.value)}>
              {branches === null && <option value="">Default branch</option>}
              {branches?.branches.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </label>
          <label className="flex min-w-0 flex-col gap-1">
            <span className="text-label text-[12px]">Model</span>
            <select
              className={field}
              value={model ?? ''}
              onChange={(e) => setModel(e.target.value === '' ? null : e.target.value)}
            >
              <option value="">Last used</option>
              {models.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
      <Failure text={failed} />
      <div className="flex-none px-4 pt-1 pb-3">
        <button
          type="button"
          disabled={!online || busy || prompt.trim() === '' || chosen === undefined}
          className="bg-foreground text-background flex h-12 w-full items-center justify-center gap-2 rounded-xl text-[16px] font-semibold transition-opacity duration-120 disabled:opacity-35"
          onClick={() => void create()}
        >
          {busy ? (
            <Dot tone="working" />
          ) : (
            <ArrowUpIcon className="size-[18px]" strokeWidth={2.25} />
          )}
          {busy ? 'Starting…' : 'Start'}
        </button>
      </div>
    </Sheet>
  )
}

/**
 * A workspace's menu (its right-click on the Mac): new chat, rename, park, PR, delete. A name
 * or a park shows at once (`onChange`); what the Mac must answer first waits here.
 */
export function WorkspaceSheet({
  hasPr,
  onChange,
  onClose,
  onDone,
  online,
  title,
  ws: target,
}: {
  ws: Workspace | null
  /** What the list calls it. */
  title: string
  onChange: (id: string, change: { name: string } | { paused: boolean }) => void
  online: boolean
  /** It has a PR already: no "Ask for PR". */
  hasPr: boolean
  onClose: () => void
  /** Done on the Mac: `chatId` when a chat was made or asked. */
  onDone: (result: { chatId?: string; removed?: boolean }) => void
}) {
  const [renaming, setRenaming] = useState(false)
  const [name, setName] = useState('')
  const [armed, setArmed] = useState<'delete' | 'force' | null>(null)
  const [busy, setBusy] = useState<PhoneAsk['op'] | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const open = target !== null
  // Its last words stay while it slides away.
  const [ws, setWs] = useState(target)
  const [heading, setHeading] = useState(title)
  if (target !== null && ws !== target) setWs(target)
  if (target !== null && heading !== title) setHeading(title)
  const id = ws?.id

  // Each workspace's menu starts afresh.
  useEffect(() => {
    if (!open) return
    setRenaming(false)
    setArmed(null)
    setFailed(null)
  }, [id, open])

  const run = async (ask: PhoneAsk, result: (answer: { chatId?: string }) => void) => {
    if (busy !== null) return
    setBusy(ask.op)
    setFailed(null)
    try {
      result(await phoneAsk<{ chatId?: string }>(ask))
    } catch (error) {
      const text = errorText(error)
      // Uncommitted work: the second tap deletes it anyway, as the Mac asks twice.
      if (ask.op === 'workspace_remove' && !ask.force && /uncommitted|changes|dirty/i.test(text))
        setArmed('force')
      setFailed(text)
    } finally {
      setBusy(null)
    }
  }

  const paused = ws?.paused === true
  return (
    <Sheet open={open} label="Workspace actions" onClose={onClose}>
      {ws !== null && (
        <>
          <div className="flex h-12 flex-none items-center px-4">
            <h2 className="text-foreground min-w-0 flex-1 truncate text-[17px] font-semibold">
              {heading}
            </h2>
          </div>
          {renaming ? (
            <form
              className="flex gap-2 px-4 pb-3"
              onSubmit={(e) => {
                e.preventDefault()
                if (name.trim() === '' || name.trim() === ws.name) setRenaming(false)
                else onChange(ws.id, { name: name.trim() })
              }}
            >
              <input
                aria-label="Name"
                // oxlint-disable-next-line jsx-a11y/no-autofocus -- typed right after the tap
                autoFocus
                value={name}
                className={field}
                onChange={(e) => setName(e.target.value)}
              />
              <button
                type="submit"
                disabled={!online}
                className="bg-foreground text-background h-11 flex-none rounded-xl px-4 text-[15px] font-semibold disabled:opacity-35"
              >
                Save
              </button>
            </form>
          ) : (
            <div className="flex flex-col pb-2" aria-disabled={!online || undefined}>
              <Action
                icon={<MessageSquarePlusIcon />}
                label="New chat"
                busy={busy === 'chat_new'}
                disabled={!online || busy !== null}
                onClick={() =>
                  void run({ op: 'chat_new', workspaceId: ws.id }, (a) =>
                    onDone({ chatId: a.chatId })
                  )
                }
              />
              {!hasPr && (
                <Action
                  icon={<GitPullRequestIcon />}
                  label="Ask for PR"
                  busy={busy === 'ask_for_pr'}
                  disabled={!online || busy !== null}
                  onClick={() =>
                    void run({ op: 'ask_for_pr', workspaceId: ws.id }, (a) =>
                      onDone({ chatId: a.chatId })
                    )
                  }
                />
              )}
              <Action
                icon={<PencilIcon />}
                label="Rename"
                disabled={!online || busy !== null}
                onClick={() => {
                  setName(ws.name)
                  setRenaming(true)
                }}
              />
              <Action
                icon={paused ? <ArchiveRestoreIcon /> : <ArchiveIcon />}
                label={paused ? 'Unpark' : 'Park'}
                disabled={!online || busy !== null}
                onClick={() => onChange(ws.id, { paused: !paused })}
              />
              <Action
                icon={<Trash2Icon />}
                danger
                label={DELETE_LABEL[armed ?? 'idle']}
                busy={busy === 'workspace_remove'}
                disabled={!online || busy !== null}
                onClick={() => {
                  if (armed === null) {
                    setArmed('delete')
                    return
                  }
                  void run(
                    { force: armed === 'force', op: 'workspace_remove', workspaceId: ws.id },
                    () => onDone({ removed: true })
                  )
                }}
              />
            </div>
          )}
          <Failure text={failed} />
        </>
      )}
    </Sheet>
  )
}

const DELETE_LABEL = {
  delete: 'Tap again to delete',
  force: 'Delete with its changes',
  idle: 'Delete',
}

function Action({
  busy = false,
  danger = false,
  disabled,
  icon,
  label,
  onClick,
}: {
  icon: ReactNode
  label: string
  danger?: boolean
  /** The Mac is doing it. */
  busy?: boolean
  disabled: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      className={cn(
        'active:bg-active flex h-13 items-center gap-3.5 px-4 text-left text-[16px] transition-colors duration-120 disabled:opacity-40 [&_svg]:size-5 [&_svg]:stroke-[1.75]',
        danger ? 'text-critical-ink' : 'text-foreground'
      )}
      onClick={onClick}
    >
      <Swap on={busy} className="grid size-5 flex-none place-items-center">
        {busy ? <Dot tone="working" /> : icon}
      </Swap>
      <Swap on={label}>{label}</Swap>
    </button>
  )
}
