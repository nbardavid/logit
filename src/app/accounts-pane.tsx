import { invoke } from '@tauri-apps/api/core'
import { PlusIcon } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

import { type Account, DEFAULT_ACCOUNT, fullness, quotaOf } from '../model/accounts'
import { AssistantLogo } from './assistant-logo'
import { BrailleSpinner } from './braille-spinner'
import { useLoaderChoice } from './loader-choice'
import { Switch } from './settings-controls'
import { reloadCodexAccount, signIn, useCodexAccount } from './sign-in'
import { SignInButton, useSignIn } from './sign-in-card'
import { dropAccount, reloadAccounts, useAccountQuotas, useAccounts } from './use-accounts'

const groupTitle = 'text-label mb-2 px-1 text-xs font-medium'
const cardClass = 'bg-background divide-y overflow-hidden rounded-lg border'
const rowClass = 'flex min-h-11 items-center justify-between gap-6 px-4 py-2.5'
const groupFoot = 'text-faint mt-2 px-1 text-xs'
const fieldError = 'text-critical-ink text-xs wrap-anywhere'

/** Who an account is, in one line: its email, else that nobody is signed in. */
export function accountName(account: Account): string {
  return account.email === '' ? 'Not signed in' : account.email
}

/** Its plan and how full its fullest quota window is: `max_5x · 42% used`. */
function AccountUse({ account }: { account: Account }) {
  const full = fullness(quotaOf(useAccountQuotas(), account.id))
  const used =
    full !== null && full >= 100 ? 'quota full' : full !== null && `${Math.round(full)}% used`
  const parts = [account.plan, used].filter((p): p is string => typeof p === 'string' && p !== '')
  return (
    <span
      className={cn(
        'text-xs',
        full !== null && full >= 100 ? 'text-warn-ink' : 'text-muted-foreground'
      )}
    >
      {parts.join(' · ')}
    </span>
  )
}

function AccountLabel({ account }: { account: Account }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="truncate text-sm">
        {accountName(account)}
        {account.id === DEFAULT_ACCOUNT && <span className="text-faint ml-2 text-xs">Default</span>}
      </span>
      <AccountUse account={account} />
    </div>
  )
}

/** Remove, asked twice: the second click signs the account out of this Mac. */
function RemoveAccount({ account }: { account: Account }) {
  const [armed, setArmed] = useState(false)
  return (
    <Button
      variant="ghost"
      size="sm"
      className={cn(armed && 'text-critical-ink hover:text-critical-ink')}
      onBlur={() => setArmed(false)}
      onMouseLeave={() => setArmed(false)}
      onClick={() => {
        if (!armed) return setArmed(true)
        dropAccount(account.id)
        void invoke('account_remove', { id: account.id }).finally(() => void reloadAccounts())
      }}
    >
      <span key={String(armed)} className="animate-in fade-in duration-120 ease-out">
        {armed ? 'Sign out?' : 'Remove'}
      </span>
    </Button>
  )
}

/** An account nobody is signed in to (its login expired): Sign in, in the sign-in window. */
function SignInAgain({ account }: { account: Account }) {
  const { error, pending, start } = useSignIn(async () =>
    invoke('assistant_sign_in', {
      account: account.id === DEFAULT_ACCOUNT ? null : account.id,
      provider: 'claude',
    }).then(async () => reloadAccounts())
  )
  return (
    <div className="flex flex-col items-end gap-1">
      <SignInButton pending={pending} start={start} />
      {error !== null && <span className={fieldError}>{error}</span>}
    </div>
  )
}

/** Sign out of Codex, asked twice. */
function CodexSignOut() {
  const [armed, setArmed] = useState(false)
  return (
    <Button
      variant="ghost"
      size="sm"
      className={cn(armed && 'text-critical-ink hover:text-critical-ink')}
      onBlur={() => setArmed(false)}
      onMouseLeave={() => setArmed(false)}
      onClick={() => {
        if (!armed) return setArmed(true)
        void invoke('codex_sign_out').finally(() => void reloadCodexAccount())
      }}
    >
      <span key={String(armed)} className="animate-in fade-in duration-120 ease-out">
        {armed ? 'Sign out?' : 'Sign out'}
      </span>
    </Button>
  )
}

/** Settings › Accounts › Codex: who it is signed in as, Sign in or Sign out. */
function CodexAccountGroup() {
  const account = useCodexAccount()
  const { error, pending, start } = useSignIn(async () => signIn('codex'))
  let who = 'Reading…'
  if (account?.installed === false) who = 'Not installed on this Mac'
  else if (account?.signedIn === false) who = 'Not signed in'
  else if (account) who = account.email === '' ? 'Signed in' : account.email
  return (
    <section className="mt-8">
      <h2 className={groupTitle}>Codex</h2>
      <div className={cardClass}>
        <div className={rowClass}>
          <div className="flex min-w-0 items-center gap-3">
            <AssistantLogo provider="codex" className="size-[18px] flex-none" />
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="truncate text-sm">{who}</span>
              {account?.plan !== undefined && account.plan !== '' && (
                <span className="text-muted-foreground text-xs">{account.plan}</span>
              )}
            </div>
          </div>
          {account?.installed === true &&
            (account.signedIn ? (
              <CodexSignOut />
            ) : (
              <SignInButton pending={pending} start={start} />
            ))}
        </div>
      </div>
      {error !== null && <div className={cn(fieldError, 'mt-2 px-1')}>{error}</div>}
      <p className={groupFoot}>
        Codex chats run with your own Codex settings and its ChatGPT sign-in.
      </p>
    </section>
  )
}

/** Settings › Accounts: the Claude accounts chats can run as, adding one, and Codex's. */
export function AccountsPane() {
  const accounts = useAccounts()
  const loaders = useLoaderChoice()
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const add = () => {
    setAdding(true)
    setError(null)
    invoke<Account>('account_add')
      .then(() => reloadAccounts())
      .catch((error_: unknown) => setError(String(error_)))
      .finally(() => setAdding(false))
  }
  return (
    <section>
      <h2 className={groupTitle}>Claude accounts</h2>
      <div className={cardClass}>
        {accounts.map((account) => (
          <div key={account.id} className={rowClass}>
            <AccountLabel account={account} />
            <div className="flex items-center gap-1">
              {account.email === '' && <SignInAgain account={account} />}
              {account.id !== DEFAULT_ACCOUNT && <RemoveAccount account={account} />}
            </div>
          </div>
        ))}
        <div className={rowClass}>
          <span className="text-muted-foreground text-sm">
            {adding ? 'Finish in the sign-in window…' : 'Another Claude subscription'}
          </span>
          <Button variant="outline" size="sm" disabled={adding} onClick={add}>
            {adding ? <BrailleSpinner loader={loaders.working} /> : <PlusIcon />}
            Add account
          </Button>
        </div>
      </div>
      {error !== null && <div className={cn(fieldError, 'mt-2 px-1')}>{error}</div>}
      <p className={groupFoot}>
        Every account shares your Claude Code settings, skills, plugins and history; only who is
        signed in changes. Pick a project&apos;s accounts in its own settings.
      </p>
      <CodexAccountGroup />
    </section>
  )
}

/** Settings › a project: which accounts its new chats run as. */
export function ProjectAccounts({
  onChange,
  picked,
}: {
  picked: string[]
  onChange: (accounts: string[]) => void
}) {
  const accounts = useAccounts()
  const known = picked.filter((id) => accounts.some((a) => a.id === id))
  // Nothing picked runs on the default account: its switch reads on.
  const on = (id: string) => (known.length === 0 ? id === DEFAULT_ACCOUNT : known.includes(id))
  const toggle = (id: string, value: boolean) => {
    const current = known.length === 0 ? [DEFAULT_ACCOUNT] : known
    const next = value ? [...current, id] : current.filter((a) => a !== id)
    // Back to the default account alone is the same as picking nothing.
    onChange(next.length === 1 && next[0] === DEFAULT_ACCOUNT ? [] : next)
  }
  if (accounts.length < 2) return null
  return (
    <section>
      <h2 className={groupTitle}>Claude accounts</h2>
      <div className={cardClass}>
        {accounts.map((account) => (
          <div key={account.id} className={rowClass}>
            <AccountLabel account={account} />
            <Switch
              checked={on(account.id)}
              label={accountName(account)}
              onChange={(value) => {
                // The last one stays on: a project always runs somewhere.
                if (!value && known.length <= 1 && on(account.id)) return
                toggle(account.id, value)
              }}
            />
          </div>
        ))}
      </div>
      <p className={groupFoot}>
        Each new chat runs on the picked account with the most quota left. A running chat keeps its
        account.
      </p>
    </section>
  )
}
