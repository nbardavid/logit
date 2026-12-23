import { invoke } from '@tauri-apps/api/core'
import { useCallback, useEffect, useState } from 'react'

import {
  arrange,
  type Artifact,
  type BoatTarget,
  type Catalog,
  type ChatRecord,
  type Project,
  type Workspace,
} from '../model/catalog'
import { noteProjects } from './project-look'
import { reveal } from './reveal'
import { stopServers } from './use-servers'

export type CatalogStatus =
  | { kind: 'loading' }
  | { kind: 'ready' }
  | { kind: 'error'; message: string }

const SELECTION = 'logit.selection'
const EMPTY: Catalog = { chats: [], projects: [], workspaces: [] }

interface Selection {
  projectId: string | null
  workspaceId: string | null
}

function readSelection(): Selection {
  // A convenience: without it the app opens on the last opened project.
  try {
    return {
      projectId: null,
      workspaceId: null,
      ...JSON.parse(localStorage.getItem(SELECTION) ?? '{}'),
    }
  } catch {
    return { projectId: null, workspaceId: null }
  }
}

const NONE: ReadonlySet<string> = new Set()

// The window's latest copy, for code outside React (a chat's account) that would otherwise read
// the whole catalog from disk again.
let latest: Catalog = EMPTY
export const currentCatalog = () => latest

export const withWorkspace =
  (id: string, f: (w: Workspace) => Workspace) =>
  (c: Catalog): Catalog => ({
    ...c,
    workspaces: c.workspaces.map((w) => (w.id === id ? f(w) : w)),
  })
const withProject =
  (id: string, f: (p: Project) => Project) =>
  (c: Catalog): Catalog => ({
    ...c,
    projects: c.projects.map((p) => (p.id === id ? f(p) : p)),
  })
const withArtifact = (workspaceId: string, url: string, f: (a: Artifact) => Artifact) =>
  withWorkspace(workspaceId, (w) => ({
    ...w,
    artifacts: w.artifacts?.map((a) => (a.url === url ? f(a) : a)),
  }))

/**
 * Projects, worktrees and saved chats, as the store keeps them on disk; and what is selected.
 * A `leaving` workspace, being deleted in the background, is never the selection. `first` is
 * what shows until the store answers (the phone's last copy).
 */
export function useCatalog(leaving: ReadonlySet<string> = NONE, first: Catalog = EMPTY) {
  const [catalog, setCatalog] = useState<Catalog>(first)
  const [status, setStatus] = useState<CatalogStatus>({ kind: 'loading' })
  const [selection, setSelectionState] = useState<Selection>(readSelection)

  // Avatars, folders and Settings › Projects follow the projects as they are, order included.
  useEffect(() => noteProjects(catalog.projects), [catalog.projects])
  useEffect(() => {
    latest = catalog
  }, [catalog])

  const reload = useCallback(async () => {
    const next = await invoke<Catalog>('catalog')
    latest = next
    setCatalog(next)
    return next
  }, [])

  /**
   * A change shown at once, then kept: `settle` puts in what the store answered; a refusal
   * reads the catalog back (undoing the change on screen) and is thrown to the caller.
   */
  const optimistic = useCallback(
    async <T>(
      local: (c: Catalog) => Catalog,
      run: () => Promise<T>,
      settle?: (out: T) => (c: Catalog) => Catalog
    ) => {
      setCatalog(local)
      try {
        const out = await run()
        if (settle) setCatalog(settle(out))
        return out
      } catch (error) {
        void reload().catch(() => {})
        throw error
      }
    },
    [reload]
  )

  useEffect(() => {
    reload().then(
      () => {
        setStatus({ kind: 'ready' })
        // The window, hidden until now, shows once the app is drawn.
        reveal()
      },
      (error: unknown) => setStatus({ kind: 'error', message: String(error) })
    )
  }, [reload])

  // The order is the user's: the catalog keeps it as they last dragged it.
  const projects = catalog.projects

  // A selection that no longer exists falls back to the first project and its first worktree.
  const project = projects.find((p) => p.id === selection.projectId) ?? projects[0]
  const inProject = catalog.workspaces.filter(
    (w) => w.projectId === project?.id && !leaving.has(w.id)
  )
  const workspace = inProject.find((w) => w.id === selection.workspaceId) ?? inProject[0]

  const select = useCallback((projectId: string, workspaceId: string | null) => {
    const next = { projectId, workspaceId }
    setSelectionState(next)
    try {
      localStorage.setItem(SELECTION, JSON.stringify(next))
    } catch {
      // Remembered for the next launch only when storage allows it.
    }
  }, [])

  // Opening a project bumps it to the top of the pickers, as the TUI's recent list does.
  const projectId = project?.id
  useEffect(() => {
    if (projectId !== undefined) void invoke('project_open', { id: projectId }).catch(() => {})
  }, [projectId])

  const addProject = useCallback(
    async (path: string) => {
      const added = await invoke<Project>('project_add', { path })
      await reload()
      select(added.id, null)
      return added
    },
    [reload, select]
  )

  const removeProject = useCallback(
    async (id: string) => {
      // Its workspaces' dev servers stop with it (only what logit started there), in the
      // background: the project leaves the sidebar at once.
      for (const w of catalog.workspaces)
        if (w.projectId === id) void stopServers(w.id).catch(() => {})
      await optimistic(
        (c) => ({
          ...c,
          projects: c.projects.filter((p) => p.id !== id),
          workspaces: c.workspaces.filter((w) => w.projectId !== id),
        }),
        async () => invoke('project_remove', { id })
      )
      await reload()
    },
    [catalog.workspaces, optimistic, reload]
  )

  const createWorkspace = useCallback(
    async (
      projectId_: string,
      candidates: string[],
      base: string | null,
      // An agent's: it shows in the sidebar without taking the user there.
      parentChat: string | null = null,
      // Its first prompt: Claude names it (title and branch) in the background, as the TUI does.
      prompt = '',
      // Its Claude runs on a Boat sandbox (the project must have Boat on).
      boat = false,
      // The window goes to it (not for an agent's, nor the phone's).
      show = parentChat === null
    ) => {
      const created = await invoke<Workspace>('workspace_create', {
        base,
        boat,
        candidates,
        parentChat,
        projectId: projectId_,
      })
      await reload()
      if (show) select(projectId_, created.id)
      if (prompt.trim() !== '')
        invoke<Workspace | null>('workspace_autoname', { id: created.id, prompt })
          .then(async (named) => {
            if (named !== null) await reload()
          })
          .catch(() => {})
      return created
    },
    [reload, select]
  )

  const removeWorkspace = useCallback(
    async (id: string, force: boolean) => {
      // Its dev servers stop beside the removal, never before it: one slow to exit held the
      // delete for up to ten seconds.
      void stopServers(id).catch(() => {})
      await invoke('workspace_remove', { force, id })
      await reload()
    },
    [reload]
  )

  /** Settings › Projects: its name (empty gives the folder's back), tone and icon. */
  const updateProject = useCallback(
    async (id: string, look: { name: string; color: string; icon: string }) => {
      const shown = (v: string) => (v.trim() === '' ? undefined : v.trim())
      await optimistic(
        withProject(id, (p) => ({
          ...p,
          color: shown(look.color),
          icon: shown(look.icon),
          name: shown(look.name) ?? p.name,
        })),
        async () => invoke<Project>('project_update', { id, ...look }),
        (p) => withProject(id, () => p)
      )
    },
    [optimistic]
  )

  /** The Claude accounts its new chats run as; empty is the default one. */
  const setProjectAccounts = useCallback(
    async (id: string, accounts: string[]) => {
      await optimistic(
        withProject(id, (p) => ({ ...p, accounts })),
        async () => invoke<Project>('project_set_accounts', { accounts, id }),
        (p) => withProject(id, () => p)
      )
    },
    [optimistic]
  )

  /** Whether its workspaces may run on Boat, and the wallet that pays; null is off. */
  const setProjectBoat = useCallback(
    async (id: string, boat: BoatTarget | null) => {
      await optimistic(
        withProject(id, (p) => ({ ...p, boat })),
        async () => invoke<Project>('project_set_boat', { boat, id }),
        (p) => withProject(id, () => p)
      )
    },
    [optimistic]
  )

  /** Its display name; the branch and folder keep their colour. Empty gives the colour back. */
  const renameWorkspace = useCallback(
    async (id: string, name: string) => {
      // Empty gives the colour back, which the store knows: the old name shows until it answers.
      await optimistic(
        withWorkspace(id, (w) => (name.trim() === '' ? w : { ...w, name: name.trim() })),
        async () => invoke<Workspace>('workspace_rename', { id, name }),
        (w) => withWorkspace(id, () => w)
      )
    },
    [optimistic]
  )

  /** Put aside (muted in the sidebar) or taken back up. */
  const pauseWorkspace = useCallback(
    async (id: string, paused: boolean) => {
      // Put aside: its dev servers stop beside it; they start again when asked.
      if (paused) void stopServers(id).catch(() => {})
      await optimistic(
        withWorkspace(id, (w) => ({ ...w, paused })),
        async () => invoke<Workspace>('workspace_pause', { id, paused }),
        (w) => withWorkspace(id, () => w)
      )
    },
    [optimistic]
  )

  /** A paused workspace taken back up; any other is left as it is. */
  const unpause = useCallback(
    (id: string) => {
      if (catalog.workspaces.find((w) => w.id === id)?.paused !== true) return
      pauseWorkspace(id, false).catch(() => {
        // Stays muted; the menu's Resume still works.
      })
    },
    [catalog.workspaces, pauseWorkspace]
  )

  /** A publish seen in a chat; `live` (not replayed) also reopens a closed tab. */
  const addArtifact = useCallback(
    async (workspaceId: string, url: string, title: string, chatId: string, live: boolean) => {
      await invoke('artifact_add', { chatId, live, title, url, workspaceId })
      await reload()
    },
    [reload]
  )
  const closeArtifact = useCallback(
    async (workspaceId: string, url: string) => {
      await optimistic(
        withArtifact(workspaceId, url, (a) => ({ ...a, closed: true })),
        async () => invoke('artifact_close', { url, workspaceId })
      )
    },
    [optimistic]
  )
  const seeArtifact = useCallback(
    async (workspaceId: string, url: string) => {
      const at = Date.now()
      await optimistic(
        withArtifact(workspaceId, url, (a) => ({ ...a, seenAt: at })),
        async () => invoke('artifact_seen', { url, workspaceId })
      )
    },
    [optimistic]
  )

  /** Projects or one project's workspaces, dropped in a new order: shown at once, then kept. */
  const reorder = useCallback((ids: string[]) => {
    setCatalog((c) => ({
      ...c,
      projects: arrange(c.projects, ids),
      workspaces: arrange(c.workspaces, ids),
    }))
    void invoke('catalog_reorder', { ids }).catch(() => {})
  }, [])

  const saveChat = useCallback(
    (chat: ChatRecord) => void invoke('chat_save', { chat }).catch(() => {}),
    []
  )
  const forgetChat = useCallback(
    (id: string) => void invoke('chat_forget', { id }).catch(() => {}),
    []
  )

  return {
    addArtifact,
    addProject,
    catalog,
    closeArtifact,
    createWorkspace,
    forgetChat,
    optimistic,
    pauseWorkspace,
    project,
    projects,
    reload,
    removeProject,
    removeWorkspace,
    renameWorkspace,
    reorder,
    saveChat,
    seeArtifact,
    select,
    setProjectAccounts,
    setProjectBoat,
    status,
    unpause,
    updateProject,
    workspace,
  }
}
