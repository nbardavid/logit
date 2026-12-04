import { AccountsPane } from './accounts-pane'
import { MobilePane } from './mobile-pane'

/** The settings panes that are only a pane (no project, no wiring), by id. */
export function SimplePane({ id }: { id: string }) {
  if (id === 'accounts') return <AccountsPane />
  if (id === 'mobile') return <MobilePane />
  return null
}
