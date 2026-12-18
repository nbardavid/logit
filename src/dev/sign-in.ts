// The browser preview's sign-ins (`assistant_sign_in`, `codex_account`): `?signed-out` starts
// with Claude's login expired and Codex signed out; a sign-in takes as long as a person would.

const flags = new URLSearchParams(location.search)

const signedOut = { claude: flags.has('signed-out'), codex: flags.has('signed-out') }

/** What Claude Code prints when its login can no longer be renewed. */
const EXPIRED =
  'Failed to authenticate: this login reached its time limit and cannot be renewed. Run `claude auth login` to sign in again, or use `claude setup-token` and set CLAUDE_CODE_OAUTH_TOKEN for unattended jobs'

/** A prompt's answer while signed out: Claude's line, then the failed turn; null when signed in. */
export function signedOutReply(codex: boolean): string[] | null {
  if (!(codex ? signedOut.codex : signedOut.claude)) return null
  const text = codex ? 'Codex is not signed in.' : EXPIRED
  const id = `m-${crypto.randomUUID()}`
  const said = JSON.stringify({
    message: { content: [{ text, type: 'text' }], id, model: '<synthetic>', role: 'assistant' },
    type: 'assistant',
  })
  const failed = JSON.stringify({
    duration_ms: 900,
    is_error: true,
    num_turns: 1,
    result: text,
    subtype: 'success',
    total_cost_usd: 0,
    type: 'result',
  })
  return codex ? [failed] : [said, failed]
}

export async function mockSignIn(provider: string): Promise<null> {
  await new Promise((resolve) => setTimeout(resolve, 1500))
  if (flags.has('sign-in-fail')) throw new Error('Sign-in did not finish.')
  if (provider === 'codex') signedOut.codex = false
  else signedOut.claude = false
  return null
}

export function codexAccount() {
  if (flags.has('no-codex')) throw new Error('codex: No such file or directory')
  return signedOut.codex
    ? { email: '', plan: '', signedIn: false }
    : { email: 'you@example.com', plan: 'plus', signedIn: true }
}

export function codexSignOut(): null {
  signedOut.codex = true
  return null
}
