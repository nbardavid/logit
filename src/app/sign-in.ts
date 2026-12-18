import { invoke } from '@tauri-apps/api/core'
import { useEffect, useSyncExternalStore } from 'react'

import { DEFAULT_ACCOUNT } from '../model/accounts'
import { type Provider, providerOf } from '../model/agents'
import { accountFor, reloadAccounts } from './use-accounts'

// Signing an assistant in from the app (`login.rs`): its page opens in logit's own window.

/** What `assistant_sign_in` says when the user closed the window: nothing went wrong. */
export const CANCELLED = 'Sign-in was cancelled.'

/**
 * Signs `provider` in, in the sign-in window; a Claude chat signs in the account it runs as
 * (`workspaceId`, `chosen`). Settles once signed in, rejects with why not.
 */
export async function signIn(
  provider: Provider,
  chat?: { workspaceId: string; chosen?: string }
): Promise<void> {
  const account =
    provider === 'claude' && chat ? await accountFor(chat.workspaceId, chat.chosen) : null
  await invoke('assistant_sign_in', {
    account: account === DEFAULT_ACCOUNT ? null : account,
    provider,
  })
  if (provider === 'claude') void reloadAccounts()
  else void reloadCodexAccount()
}

/** Signs a chat's assistant in: the account it runs as, for Claude. */
export async function signInChat(record: {
  account?: string
  model: string
  workspaceId: string
}): Promise<void> {
  const { account, model, workspaceId } = record
  return signIn(providerOf(model), { chosen: account, workspaceId })
}

/** Who Codex is signed in as (`codex_account`); `installed` false without the Codex CLI. */
export interface CodexAccount {
  installed: boolean
  signedIn: boolean
  email: string
  plan: string
}

let codex: CodexAccount | null = null
let reading: Promise<void> | null = null
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export async function reloadCodexAccount() {
  reading ??= invoke<Omit<CodexAccount, 'installed'>>('codex_account')
    .then((read) => ({ ...read, installed: true }))
    .catch(() => ({ email: '', installed: false, plan: '', signedIn: false }))
    .then((next) => {
      reading = null
      codex = next
      for (const listener of listeners) listener()
    })
  return reading
}

/** Codex's account, read once when first shown; null until then. */
export function useCodexAccount(): CodexAccount | null {
  const account = useSyncExternalStore(subscribe, () => codex)
  useEffect(() => {
    if (codex === null) void reloadCodexAccount()
  }, [])
  return account
}
