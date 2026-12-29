// The phone app's stages: on iOS in Safari put it on the Home Screen first (pairing happens in
// the installed app), pair (scan the Mac's code), then the list. Losing the pairing (the Mac
// removed this phone) goes back to Scan.
import { useEffect, useState, useSyncExternalStore } from 'react'

import type { Feed } from './hub'

import { forgetChats } from './kept-chats'
import { homeScreenFirst, isStandalone, keepCatalog } from './model'
import { AddToHome, Scan } from './scan'
import { Shell } from './shell'

/** In Safari on an iPhone: the Home Screen step comes before any pairing. */
export const wantsInstall = () =>
  homeScreenFirst(navigator.userAgent, navigator.maxTouchPoints, isStandalone())

export function Phone({ feed, install }: { feed: Feed; install: boolean }) {
  const status = useSyncExternalStore(feed.subscribe, feed.status)
  const [installing, setInstalling] = useState(install)
  // This phone was removed: nothing of that Mac's stays on it.
  useEffect(() => {
    if (status !== 'unpaired') return
    keepCatalog(null)
    void forgetChats()
  }, [status])
  if (installing) return <AddToHome />
  if (status === 'unpaired')
    return (
      <Scan
        onCode={async (url) => {
          if (wantsInstall()) setInstalling(true)
          else await feed.pair(url)
        }}
      />
    )
  return <Shell feed={feed} status={status} />
}
