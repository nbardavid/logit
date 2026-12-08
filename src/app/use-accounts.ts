import { invoke } from '@tauri-apps/api/core'
import { useSyncExternalStore } from 'react'

import type { Catalog } from '../model/catalog'
import type { QuotaCache } from '../model/quota'

import { type Account, chatAccount } from '../model/accounts'
import { currentCatalog } from './use-catalog'

// Shared between the window and Settings: the Claude accounts and what their quotas read.

let accounts: readonly Account[] = []
let quotas: QuotaCache = {}
const listeners = new Set<() => void>()
const notify = () => {
  for (const listener of listeners) listener()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The accounts, the default one first, read again from disk. */
export async function reloadAccounts() {
  // One read at a time: each spawns `claude auth status`, and the quotas and a chat's account
  // ask for it together at launch.
  reading ??= invoke<Account[]>('accounts_list')
    .catch(() => null)
    .then((list) => {
      reading = null
      if (list) {
        accounts = list
        notify()
      }
    })
  return reading
}
let reading: Promise<void> | null = null

/** An account removed: gone from the list at once, before `claude auth` says so. */
export function dropAccount(id: string) {
  accounts = accounts.filter((a) => a.id !== id)
  notify()
}

export const currentAccounts = () => accounts
export const currentQuotas = () => quotas

export function noteQuotas(next: QuotaCache) {
  quotas = next
  notify()
}

export function useAccounts(): readonly Account[] {
  return useSyncExternalStore(subscribe, () => accounts)
}

export function useAccountQuotas(): QuotaCache {
  return useSyncExternalStore(subscribe, () => quotas)
}

/**
 * The account a Claude of workspace `workspaceId` runs as, `chosen` the one picked for its chat.
 * The catalog is read from disk: a workspace just made is not in the window's copy yet when its
 * first prompt goes.
 */
export async function accountFor(workspaceId: string, chosen?: string): Promise<string> {
  if (accounts.length === 0) await reloadAccounts()
  const known = currentCatalog()
  const catalog = known.workspaces.some((w) => w.id === workspaceId)
    ? known
    : await invoke<Catalog>('catalog').catch(() => null)
  const projectId = catalog?.workspaces.find((w) => w.id === workspaceId)?.projectId
  const picked = catalog?.projects.find((p) => p.id === projectId)?.accounts
  return chatAccount(
    chosen,
    picked ?? [],
    accounts.map((a) => a.id),
    quotas
  )
}
