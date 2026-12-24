// An agent at work in the right panel's Browser (logit's MCP `browser` and `point`): which
// page is its own. The steps run in the page itself (src-tauri/src/drive.rs), on screen or not;
// what comes on screen is the rule's (beside.ts), or the user's click.
import { invoke } from '@tauri-apps/api/core'
import { useRef } from 'react'

import type { Catalog } from '../model/catalog'
import type { Place } from './mentions'
import type { BrowserAsk } from './use-agent-asks'

import { isLocal, isWeb } from '../chat/agent-browser'
import { browserId, browserTabs, pageFor } from './browser-tabs'

/** A place pointed at stays this long before the agent goes on, so two in a row both read. */
const READ_MS = 2600
const wait = async (ms: number) =>
  new Promise<void>((done) => {
    setTimeout(done, ms)
  })

interface Drove {
  steps: { ok: boolean; error?: string }[]
  /** What the page's own code let through meanwhile. */
  errors?: string[]
}

export function useAgentBrowser(o: {
  catalog: Catalog
  /** The workspace on screen. */
  workspaceId: string | undefined
  addArtifact: (
    wsId: string,
    url: string,
    title: string,
    chatId: string,
    live: boolean
  ) => Promise<void>
  /** A place the user clicked would not open. */
  onError: (error: unknown) => void
  /** The user opens a page in its workspace's Browser. */
  showPage: (wsId: string, url: string) => void
  /** The page on screen now, or null. */
  onScreen: string | null
  /** The agent went through a page without an error: one it had is fixed. */
  onFine: (url: string) => void
}) {
  const latest = useRef(o)
  latest.current = o
  /** The page each chat's agent is on. */
  const pages = useRef(new Map<string, string>())

  const open = async (wsId: string, chatId: string, url: string | undefined) => {
    const ws = latest.current.catalog.workspaces.find((w) => w.id === wsId)
    if (ws === undefined) throw new Error('That workspace is gone.')
    if (url !== undefined && !isWeb(url)) throw new Error(`Not a page's address: ${url}`)
    const known = pageFor(browserTabs(ws.artifacts), chatId, pages.current.get(chatId), url)
    const page = known ?? url
    if (page === undefined) throw new Error('No page is open: give its `url`.')
    if (known === null) await latest.current.addArtifact(wsId, page, '', chatId, true)
    pages.current.set(chatId, page)
    return page
  }
  const drive = async (page: string, to: string | undefined, steps: object[]) =>
    invoke<Drove>('browser_drive', { id: browserId(page), steps, to: to ?? null, url: page })

  /** Rings a place: the user's click brings its page forward, the agent's `point` does not. */
  const show = async (
    wsId: string,
    chatId: string,
    { note, target, url }: Place,
    clicked: boolean
  ) => {
    const page = await open(wsId, chatId, url)
    if (clicked) latest.current.showPage(wsId, page)
    const steps = target === undefined ? [] : [{ do: 'point', target, text: note ?? '' }]
    const { steps: done } = await drive(page, url, steps)
    const failed = done.find((s) => !s.ok)
    if (failed) throw new Error(failed.error ?? 'That could not be shown.')
    return page
  }

  const answer = async (ask: BrowserAsk): Promise<object> => {
    const { chatId, workspaceId: wsId } = ask
    const url = ask.url ?? undefined
    if (ask.op === 'point') {
      const page = await show(wsId, chatId, { note: ask.note, target: ask.target, url }, false)
      if (latest.current.onScreen !== page) return { elsewhere: true }
      await wait(READ_MS)
      return {}
    }
    if (url !== undefined && !isLocal(url))
      throw new Error(
        'browser works in the pages of servers on this Mac (localhost): use another browser tool for the rest of the web.'
      )
    const page = await open(wsId, chatId, url)
    const drove = await drive(page, url, ask.steps)
    const worked = ask.steps.some((s) => (s as { do?: string }).do !== 'read')
    if (worked && drove.steps.every((s) => s.ok) && (drove.errors?.length ?? 0) === 0)
      latest.current.onFine(page)
    return drove
  }
  const openPlace = (chat: { id: string; workspaceId: string }, place: Place) => {
    void show(chat.workspaceId, chat.id, place, true).catch(latest.current.onError)
  }
  return { answer, open: openPlace }
}
