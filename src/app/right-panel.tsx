// The right panel: the git panel's lists, or a page (an artifact) at its own wider width. A
// workspace with a task page splits the area with its chat instead, whatever the tab. When it
// opens and on what is the rule's (beside.ts) or the user's.
import { type RefObject, useState } from 'react'

import { ErrorLine } from '@/components/ui/error-line'

import type { Grab } from '../chat/grab'
import type { useArtifacts } from './use-artifacts'
import type { BesideNow } from './use-beside'

import { isLocal } from '../chat/agent-browser'
import { isNew } from '../model/catalog'
import { browserId, isBrowser, pageCap, withPageTitles } from './browser-tabs'
import { BrowserView, PageFrame, PageStandIn, PausedPage } from './browser-view'
import { ChromePage } from './chrome-page'
import { GitPanel, type GitPanelProps, spinner } from './git-panel'
import { Slide, Splitter } from './splitter'
import {
  browserShown,
  nativePages,
  useBrowser,
  useCovered,
  usePageTitles,
  usePageUrls,
} from './use-browser'
import { useChromeReady } from './use-chrome-page'
import {
  GIT_WIDTH,
  gitWidthNow,
  type Layout,
  LIMITS,
  SIDE_WIDTH,
  sideWidthNow,
  splitWidth,
  splitWidthNow,
} from './use-layout'

type Owned = 'width' | 'artifacts' | 'view' | 'onView' | 'onVisit' | 'browser' | 'surfaces'

/** The sidebar's width as CSS, its hairline included; 0px while it is hidden. */
const sideCss = (layout: Layout) =>
  layout.sideOpen
    ? `(${layout.sideWidth === null ? SIDE_WIDTH : `${layout.sideWidth}px`} + 1px)`
    : '0px'

export function RightPanel({
  artifacts,
  beside,
  errors,
  layout,
  now,
  onGrab,
  panel,
  split,
  update,
}: {
  /** What the panel shows, and whether it is open. */
  now: BesideNow
  /** The chat's sheet, which moves with it. */
  beside: RefObject<HTMLElement | null>
  /** What broke in the pages, by page id: said over the page itself. */
  errors: Readonly<Record<string, string>>
  /** The workspace has a task page: its Report tab takes about half the area beside its chat. */
  split: boolean
  layout: Layout
  update: (patch: Partial<Layout>) => void
  artifacts: ReturnType<typeof useArtifacts>
  /** An element the user took in the Browser, for the chat. */
  onGrab: (grab: Grab) => void
  /** The workspace's git panel, or undefined with no workspace. */
  panel: Omit<GitPanelProps, Owned> | undefined
}) {
  // Held in state: the effects that lay the page over it run again once it mounts.
  const [placeholder, setPlaceholder] = useState<HTMLDivElement | null>(null)
  const [titles, setTitles] = useState<Record<string, string>>({})
  usePageTitles((id, title) => setTitles((t) => ({ ...t, [id]: title })))
  const [addresses, setAddresses] = useState<Record<string, string>>({})
  usePageUrls((id, url) => setAddresses((a) => (a[id] === url ? a : { ...a, [id]: url })))
  const tabs = withPageTitles(artifacts.tabs, titles)
  const { open, view } = now
  const shownPage = view === 'servers' ? null : view
  const page = isBrowser(shownPage) ? tabs.find((a) => a.url === shownPage.browser) : undefined

  // A page never leaves the chat less than its minimum, whatever was dragged or the window does.
  const side = layout.sideWidth === null ? SIDE_WIDTH : `${layout.sideWidth}px`
  const sideNow = layout.sideOpen ? (layout.sideWidth ?? sideWidthNow()) + 1 : 0
  // Report and a published page read wide, at one width the user sets; the other tabs stay
  // narrow. What comes by itself is all of that one width: one thing after another, the chat
  // beside it does not move.
  const wide = page !== undefined || (split && view === 'report') || now.itself
  const kind = wide ? 'split' : 'list'
  const wideWanted =
    layout.splitWidth === null ? splitWidth(sideCss(layout)) : `${layout.splitWidth}px`
  const narrowWanted = layout.gitWidth === null ? GIT_WIDTH : `${layout.gitWidth}px`
  const wanted = wide ? wideWanted : narrowWanted
  // The chat's 360px minimum, the splitters and the gaps around the sheets.
  const room = layout.sideOpen
    ? `calc(100vw - ${side} - 420px - 3 * var(--gap))`
    : 'calc(100vw - 419px - 3 * var(--gap))'
  const width = wide ? `min(${wanted}, ${room})` : wanted
  const cap = pageCap(window.innerWidth, sideNow)
  const [min, max] = wide ? [LIMITS.split[0], Math.min(LIMITS.split[1], cap)] : LIMITS.git
  const value = wide
    ? (layout.splitWidth ?? splitWidthNow(sideNow))
    : (layout.gitWidth ?? gitWidthNow())
  const patch = (w: number): Partial<Layout> => (wide ? { splitWidth: w } : { gitWidth: w })

  const [sliding, setSliding] = useState(false)
  const [dragging, setDragging] = useState(false)
  const covered = useCovered(placeholder)
  const settled = !sliding && !dragging
  const shown = browserShown({
    covered,
    mode: 'normal',
    panelOpen: open,
    sliding: !settled,
    view: shownPage,
  })
  const broke = page === undefined ? undefined : errors[browserId(page.url)]
  // This Mac's pages run in Chrome, drawn in the panel; the rest of the web in a native webview
  // laid over it.
  const ready = useChromeReady()
  const local = page !== undefined && isLocal(page.url)
  const inChrome = local && ready === true
  const native = local && ready !== false ? undefined : page?.url
  const loaded = useBrowser(native, placeholder, shown && native !== undefined)
  let cover = null
  /** The page whose next click takes an element for the chat. */
  const [armedFor, setArmedFor] = useState<string | null>(null)
  const grabbing = {
    armed: page !== undefined && armedFor === page.url,
    onArmed: (armed: boolean) => setArmedFor(armed && page ? page.url : null),
    onGrab,
  }
  if (inChrome)
    cover = <ChromePage key={page.url} url={page.url} shown={open} grabbing={grabbing} />
  else if (!nativePages && page)
    cover = isLocal(page.url) ? <PageFrame url={page.url} /> : <PageStandIn artifact={page} />
  else if (!loaded) cover = <div className="grid h-full place-items-center">{spinner}</div>
  else if (page) cover = <PausedPage artifact={page} />
  return (
    <Slide
      open={open}
      beside={beside}
      instant={now.arriving}
      side="right"
      width={`calc(${width} + var(--gap))`}
      widthKey={kind}
      onSliding={setSliding}
    >
      {panel && (
        <>
          <Splitter
            label={wide ? 'Resize the page' : 'Resize the git panel'}
            value={value}
            min={min}
            max={max}
            direction={-1}
            className="w-gap"
            onChange={(w) => update(patch(w))}
            onDragging={setDragging}
          />
          <GitPanel
            {...panel}
            width={width}
            artifacts={{ count: tabs.length, unread: tabs.some(isNew) }}
            view={view}
            onView={now.setView}
            onVisit={artifacts.visit}
            surfaces={{
              active: now.surfaces.active,
              close: now.closeTab,
              show: now.show,
              tabs: now.surfaces.open,
            }}
            browser={
              page && (
                <>
                  <BrowserView
                    artifact={page}
                    address={addresses[browserId(page.url)] ?? page.url}
                    list={tabs}
                    chatOf={artifacts.chatOf}
                    onPick={(url) => now.setView({ browser: url })}
                    onClose={artifacts.close}
                    placeholder={setPlaceholder}
                    cover={cover}
                    grab={inChrome ? grabbing : undefined}
                  />
                  {broke !== undefined && (
                    <div className="bg-critical-wash animate-in fade-in flex-none border-t px-3 py-2 duration-160">
                      <ErrorLine className="line-clamp-2">{broke}</ErrorLine>
                    </div>
                  )}
                </>
              )
            }
          />
        </>
      )}
    </Slide>
  )
}
