import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { ErrorLine } from '@/components/ui/error-line'

import { type Provider, PROVIDER_NAMES } from '../model/agents'
import { AssistantLogo } from './assistant-logo'
import { BrailleSpinner } from './braille-spinner'
import { useLoaderChoice } from './loader-choice'
import { CANCELLED } from './sign-in'

/**
 * A sign-in run from a button: pending while the sign-in window is open, the error it ended
 * with (none when the user closed the window).
 */
export function useSignIn(run: () => Promise<void>) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const start = () => {
    if (pending) return
    setPending(true)
    setError(null)
    run()
      .catch((error_: unknown) => {
        const why = error_ instanceof Error ? error_.message : String(error_)
        if (why !== CANCELLED) setError(why)
      })
      .finally(() => setPending(false))
  }
  return { error, pending, start }
}

/** Sign in, as a button: a loader while the window is open. */
export function SignInButton({
  label = 'Sign in',
  pending,
  size,
  start,
}: {
  pending: boolean
  start: () => void
  label?: string
  /** `xs` inside a popover's foot. */
  size?: 'xs'
}) {
  const loaders = useLoaderChoice()
  return (
    <Button variant="outline" size={size} disabled={pending} onClick={start}>
      {pending && <BrailleSpinner loader={loaders.working} />}
      {pending ? 'Signing in…' : label}
    </Button>
  )
}

/**
 * In a chat's transcript in place of the error, when its assistant is signed out: one line
 * and Sign in. Once signed in, the chat starts again and sends the prompt that failed.
 */
export function SignInCard({
  onSignIn,
  provider,
}: {
  provider: Provider
  onSignIn: () => Promise<void>
}) {
  const { error, pending, start } = useSignIn(onSignIn)
  const name = PROVIDER_NAMES[provider]
  return (
    <div className="bg-background flex flex-col gap-2 rounded-lg border px-3 py-2.5">
      <div className="flex items-center gap-3">
        <AssistantLogo provider={provider} className="size-4.5 flex-none" />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-sm font-medium">{name} is signed out</span>
          <span className="text-muted-foreground text-xs">
            {pending
              ? 'Finish in the sign-in window.'
              : 'Sign in again; your last message goes out once you are back.'}
          </span>
        </div>
        <SignInButton pending={pending} start={start} />
      </div>
      {error !== null && <ErrorLine>{error}</ErrorLine>}
    </div>
  )
}
