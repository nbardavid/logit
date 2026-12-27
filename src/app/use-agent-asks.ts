import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { useEffect, useRef } from 'react'

import type { Image } from '../chat/model'
import type { Workspace } from '../model/catalog'
import type { ChatTab } from './use-chats'

import { PR_PROMPT } from './prompts'
import { useHostStarted } from './use-host'

interface ChatFlags {
  model: string
  effort: string
}

/** An agent works in a page of the Browser, or points at something there. No `url`, the page
 * it is on. */
export type BrowserAsk = { chatId: string; workspaceId: string; url?: string | null } & (
  | { op: 'browser'; steps: object[] }
  | { op: 'point'; target: string; note: string }
)

/**
 * What a chat's agent asks of the window through logit's MCP server (relayed by the host):
 * a new workspace, as the composer makes one, a prompt for a chat it started, or the removal
 * of a workspace it made.
 */
export type AgentAsk = { askId: number } & (
  | {
      op: 'workspace_create'
      projectId: string
      prompt: string
      base: string | null
      model: string | null
      effort: string | null
      parentChat: string
      /** Its agent runs on a Boat sandbox. */
      boat?: boolean
      /** Asked from the phone: the Mac stays where it is. */
      fromPhone?: boolean
      /** The phone's pictures, sent with the prompt. */
      images?: Image[]
    }
  | { op: 'chat_send'; chatId: string; text: string }
  | { op: 'chat_stop'; chatId: string }
  | { op: 'workspace_remove'; workspaceId: string; force: boolean }
  | BrowserAsk
  // The phone's own (never an agent's): the sidebar's and the composer's actions.
  | { op: 'chat_new'; workspaceId: string; prompt?: string }
  | { op: 'workspace_rename'; workspaceId: string; name: string }
  | { op: 'workspace_pause'; workspaceId: string; paused: boolean }
  | { op: 'ask_for_pr'; workspaceId: string }
)

/** The chat and workspace asks: a prompt for a chat, its stop, or a workspace's removal. */
export async function followUp(
  ask: Extract<AgentAsk, { op: 'chat_send' | 'chat_stop' | 'workspace_remove' }>,
  chats: {
    chats: readonly ChatTab[]
    interrupt: (id: string) => void
    send: (id: string, text: string) => void
  },
  workspaces: readonly Workspace[],
  remove: (w: Workspace, force: boolean) => Promise<void>
): Promise<object> {
  if (ask.op === 'workspace_remove') {
    const w = workspaces.find((x) => x.id === ask.workspaceId)
    if (w === undefined) throw new Error('That workspace is already gone.')
    await remove(w, ask.force)
    return {}
  }
  if (!chats.chats.some((c) => c.record.id === ask.chatId)) throw new Error('That chat is closed.')
  if (ask.op === 'chat_stop') chats.interrupt(ask.chatId)
  else chats.send(ask.chatId, ask.text)
  return {}
}

type PhoneOnly = Extract<
  AgentAsk,
  { op: 'ask_for_pr' | 'chat_new' | 'workspace_pause' | 'workspace_rename' }
>

export const isPhoneAsk = (ask: AgentAsk): ask is PhoneOnly =>
  ask.op === 'ask_for_pr' ||
  ask.op === 'chat_new' ||
  ask.op === 'workspace_pause' ||
  ask.op === 'workspace_rename'

/** The phone's sidebar actions, done in the window without moving what the Mac shows. */
export async function phoneAsk(
  ask: PhoneOnly,
  o: {
    chats: {
      chats: readonly ChatTab[]
      create: (workspaceId: string, cwd: string, flags: ChatFlags) => string
      send: (id: string, text: string) => unknown
    }
    flags: ChatFlags
    store: {
      renameWorkspace: (id: string, name: string) => Promise<void>
      pauseWorkspace: (id: string, paused: boolean) => Promise<void>
    }
    ws: readonly Workspace[]
  }
): Promise<object> {
  const w = o.ws.find((x) => x.id === ask.workspaceId)
  if (w === undefined) throw new Error('That workspace is gone.')
  if (ask.op === 'workspace_rename') {
    await o.store.renameWorkspace(w.id, ask.name.trim())
    return {}
  }
  if (ask.op === 'workspace_pause') {
    await o.store.pauseWorkspace(w.id, ask.paused)
    return {}
  }
  const own = o.chats.chats.filter((c) => c.record.workspaceId === w.id)
  const existing = ask.op === 'ask_for_pr' ? own.at(-1)?.record.id : undefined
  const id = existing ?? o.chats.create(w.id, w.path, o.flags)
  const prompt = ask.op === 'ask_for_pr' ? PR_PROMPT : (ask.prompt ?? '')
  if (prompt.trim() !== '') void o.chats.send(id, prompt)
  return { chatId: id }
}

type Handle = (ask: AgentAsk) => Promise<object>

const NOT_READY: Handle = async () => {
  throw new Error('logit is still starting.')
}

/**
 * Runs each ask with the handler last put in the returned ref (set on every render, after
 * the app's early returns) and sends the host its answer, or its error.
 */
export function useAgentAsks(follow: Parameters<typeof useHostStarted>[0]) {
  useHostStarted(follow)
  const latest = useRef<Handle>(NOT_READY)
  useEffect(() => {
    const off = listen<AgentAsk>('host-ask', ({ payload }) => {
      void latest
        .current(payload)
        .catch((error: unknown) => ({
          error: error instanceof Error ? error.message : String(error),
        }))
        .then(async (result) => invoke('host_answer', { askId: payload.askId, result }))
        .catch(() => {})
    })
    return () => void off.then((f) => f())
  }, [])
  return latest
}
