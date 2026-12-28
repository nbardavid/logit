import { claudeSnapshot } from '../model/quota'

/** Settings › Accounts: the default one, then two added. */
export const ACCOUNTS = [
  { email: 'dev@example.com', id: 'default', plan: 'max_5x' },
  { email: 'work@example.com', id: 'a-work', plan: 'max_20x' },
  { email: 'side@example.com', id: 'a-side', plan: 'pro' },
]

/** An added account's quota, its session `percent` full. */
export function usage(percent: number) {
  const at = Date.now()
  const resets_at = new Date(at + 3_600_000).toISOString()
  return {
    fetchedAt: at,
    snapshot: claudeSnapshot({ five_hour: { resets_at, utilization: percent } }, at),
  }
}
