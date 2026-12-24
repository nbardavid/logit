// Everything the right panel lives on, tied together: the workspace's pages (use-artifacts.ts),
// what broke, its servers, what shows and when (use-beside.ts), and the agent working in it.
import { invoke } from '@tauri-apps/api/core'
import { useRef } from 'react'

import type { Catalog, Workspace } from '../model/catalog'
import type { useCatalog } from './use-catalog'
import type { ChatTab } from './use-chats'
import type { useGit } from './use-git'
import type { Reports } from './use-reports'

import { browserId, isBrowser } from './browser-tabs'
import { useAgentBrowser } from './use-agent-browser'
import { useArtifacts } from './use-artifacts'
import { useBeside } from './use-beside'
import { usePageErrors } from './use-page-errors'
import { useServerRuns } from './use-servers'

/** A removed workspace's pages close with it. */
export function closePages(w: Workspace) {
  const ids = (w.artifacts ?? []).map((a) => browserId(a.url))
  void invoke('browser_close_many', { ids }).catch(() => {})
}

export function useRightPanel(o: {
  store: Pick<ReturnType<typeof useCatalog>, 'addArtifact' | 'closeArtifact' | 'seeArtifact'>
  catalog: Catalog
  workspaceId: string | undefined
  /** The tab on screen, and its chat if it is one. */
  tabId: string | undefined
  chat: ChatTab | undefined
  git: ReturnType<typeof useGit>
  reports: Reports
  hostReady: boolean
  /** The chat's page is on screen (not the diff's). */
  normal: boolean
  /** Something of the app's is over it (Settings, the composer, ⌘P). */
  covered: boolean
  onPageError: (error: unknown) => void
}) {
  const { catalog, git, reports, store, workspaceId } = o
  // `panel` comes after the pages it reads: opening one reaches it.
  const hold = useRef<(wsId: string) => void>(() => {})
  const artifacts = useArtifacts({
    addArtifact: store.addArtifact,
    catalog,
    closeArtifact: store.closeArtifact,
    hasReport: reports.has,
    onClosed: (url) => void invoke('browser_close', { id: browserId(url) }).catch(() => {}),
    onOpened: (wsId) => hold.current(wsId),
    seeArtifact: store.seeArtifact,
    workspaceId,
  })
  const { clear, errors } = usePageErrors()
  const { runs } = useServerRuns(o.hostReady)
  const panel = useBeside({
    ahead: git.branch?.ahead ?? 0,
    artifacts,
    chat: o.chat,
    covered: o.covered || !o.normal,
    errors,
    pr: git.pr,
    report: reports.entry?.report ?? null,
    run: workspaceId === undefined ? undefined : runs[workspaceId],
    tabId: o.tabId,
    workspaceId,
  })
  hold.current = panel.hold
  // What is really on screen is seen.
  const view = panel.open && o.normal ? panel.view : null
  const page = typeof view === 'object' && isBrowser(view) ? view.browser : null
  artifacts.watch(page)
  reports.watch(view === 'report')
  const agentBrowser = useAgentBrowser({
    addArtifact: store.addArtifact,
    catalog,
    onError: o.onPageError,
    onFine: clear,
    onScreen: page,
    showPage: artifacts.showPage,
    workspaceId,
  })
  return { agentBrowser, artifacts, errors, panel }
}
