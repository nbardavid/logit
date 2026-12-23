// An agent at work in the right panel's Browser (logit's MCP `browser` and `point`): which
// page is its own, and when that page comes forward. The steps run in the page itself
// (src-tauri/src/drive.rs), on screen or not.
import { invoke } from '@tauri-apps/api/core'
import { useRef } from 'react'

import type { Artifact, Catalog } from '../model/catalog'
import type { Place } from './mentions'
import type { BrowserAsk } from './use-agent-asks'

import { isLocal, isWeb } from '../chat/agent-browser'
import { browserId, browserTabs } from './browser-tabs'

/** A place pointed at stays this long before the agent goes on, so two in a row both read. */
const READ_MS = 2600
const wait = async (ms: number) =>
  new Promise<void>((done) => {
    setTimeout(done, ms)
  })

export const originOf = (url: string) => (URL.canParse(url) ? new URL(url).origin : null)

/**
 * The page open in the workspace that an agent works in: the one at `url`, else its own on the
 * same server (`mine` the last it was on), never a page the user opened there. With no `url`,
 * the last it was on, else the newest local one, whoever opened it.
 */
export function pageFor(
  tabs: readonly Artifact[],
  chatId: string,
  mine: string | undefined,
  url: string | undefined
): string | null {
  const last = tabs.find((a) => a.url === mine)
  if (url === undefined) return (last ?? tabs.find((a) => isLocal(a.url)))?.url ?? null
  const same = (a: Artifact | undefined) => a !== undefined && originOf(a.url) === originOf(url)
  if (tabs.some((a) => a.url === url)) return url
  if (last && same(last)) return last.url
  return tabs.find((a) => chatId !== '' && a.chatId === chatId && same(a))?.url ?? null
}

interface Drove {
  steps: { ok: boolean; error?: string }[]
  away?: string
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
  /** Brings a page forward in its workspace's Browser. */
  showPage: (wsId: string, url: string) => void
}) {
  const latest = useRef(o)
  latest.current = o
  /** The page each chat's agent is on. */
  const pages = useRef(new Map<string, string>())
  /** Workspaces whose Browser came forward for an agent: after that, the user leads. */
  const came = useRef(new Set<string>())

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

  /** Shows a place now: the user's click, or the agent's `point`. */
  const show = async (wsId: string, chatId: string, { note, target, url }: Place) => {
    const page = await open(wsId, chatId, url)
    latest.current.showPage(wsId, page)
    came.current.add(wsId)
    const steps = target === undefined ? [] : [{ do: 'point', target, text: note ?? '' }]
    const { steps: done } = await drive(page, url, steps)
    const failed = done.find((s) => !s.ok)
    if (failed) throw new Error(failed.error ?? 'That could not be shown.')
  }

  const answer = async (ask: BrowserAsk): Promise<object> => {
    const { chatId, workspaceId: wsId } = ask
    const url = ask.url ?? undefined
    if (ask.op === 'point') {
      await show(wsId, chatId, { note: ask.note, target: ask.target, url })
      if (latest.current.workspaceId !== wsId) return { elsewhere: true }
      await wait(READ_MS)
      return {}
    }
    if (url !== undefined && !isLocal(url))
      throw new Error(
        'browser works in the pages of servers on this Mac (localhost): use another browser tool for the rest of the web.'
      )
    const page = await open(wsId, chatId, url)
    if (!came.current.has(wsId)) {
      came.current.add(wsId)
      latest.current.showPage(wsId, page)
    }
    const drove = await drive(page, url, ask.steps)
    // Only the user can sign in there.
    if (drove.away !== undefined) latest.current.showPage(wsId, page)
    return drove
  }
  const openPlace = (chat: { id: string; workspaceId: string }, place: Place) => {
    void show(chat.workspaceId, chat.id, place).catch(latest.current.onError)
  }
  return { answer, open: openPlace }
}
