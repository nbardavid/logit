import { invoke } from '@tauri-apps/api/core'
import { openUrl } from '@tauri-apps/plugin-opener'
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpRightIcon,
  ChevronDownIcon,
  GlobeIcon,
  LaptopIcon,
  type LucideIcon,
  MonitorIcon,
  MoveHorizontalIcon,
  RotateCwIcon,
  SmartphoneIcon,
  SquareDashedMousePointerIcon,
  TabletIcon,
  XIcon,
} from 'lucide-react'
import {
  createElement,
  type CSSProperties,
  type ReactNode,
  type Ref,
  useEffect,
  useRef,
  useState,
} from 'react'

import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { Input } from '@/components/ui/input'
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from '@/components/ui/menu'
import { cn } from '@/lib/utils'

import type { Artifact } from '../model/catalog'

import { ArtifactList } from './artifact-list'
import { addressFor, browserId } from './browser-tabs'
import { type PageSize, usePageSize } from './use-browser'

/** The screens a page can be on (browser.rs `Size`), in the menu's order. */
const SIZES: { icon: LucideIcon; label: string; size: PageSize; screen?: [number, number] }[] = [
  { icon: LaptopIcon, label: 'Desktop', screen: [1240, 1000], size: 'desktop' },
  { icon: LaptopIcon, label: 'Wide desktop', screen: [1440, 900], size: 'wide' },
  { icon: MonitorIcon, label: 'Large desktop', screen: [1920, 1080], size: 'large' },
  { icon: TabletIcon, label: 'Tablet', screen: [820, 1180], size: 'tablet' },
  { icon: SmartphoneIcon, label: 'Phone', screen: [390, 844], size: 'phone' },
  { icon: MoveHorizontalIcon, label: 'Panel width', size: 'fit' },
]

/** The page's screen: the bar says which, the menu gives the others. */
function SizeMenu({ onSize, size }: { size: PageSize; onSize: (size: PageSize) => void }) {
  const now = SIZES.find((s) => s.size === size) ?? SIZES[0]
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button variant="ghost" size="sm" aria-label={`Screen: ${now?.label}`} className="px-2">
            {now && createElement(now.icon, { className: 'size-4' })}
            <span className="tabular-nums">{now?.screen?.[0] ?? 'Fit'}</span>
          </Button>
        }
      />
      <MenuContent align="end">
        <MenuRadioGroup value={size} onValueChange={(v) => onSize(v as PageSize)}>
          {SIZES.map(({ icon, label, screen, size: value }) => (
            <MenuRadioItem key={value} value={value} closeOnClick>
              {createElement(icon)}
              {label}
              {screen && (
                <span className="text-label ml-auto pl-6 text-xs tabular-nums">
                  {screen[0]} × {screen[1]}
                </span>
              )}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  )
}

/**
 * A page of the right panel: its address bar, then the placeholder the native webview is laid
 * over exactly (use-browser.ts keeps it there). `cover` draws inside the placeholder while the
 * page is not on it: loading, or the preview's stand-in.
 */
/** An address as the bar shows it while not typed in: no scheme, no lone trailing slash. */
const shortAddress = (url: string) => url.replace(/^https?:\/\//, '').replace(/^([^/]+)\/$/, '$1')

/**
 * The address bar: the page's address, quiet; focused, the whole address selected, ready to
 * type another (an address, a local server or a search). Enter goes, Esc puts it back.
 */
export function AddressField({
  address,
  onGo,
}: {
  /** Where the page is ('' with no page). */
  address: string
  onGo: (url: string) => void
}) {
  const [text, setText] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  return (
    <Input
      look="bare"
      ref={input}
      type="text"
      spellCheck={false}
      autoCapitalize="off"
      autoCorrect="off"
      aria-label="Address"
      placeholder="Type an address or search"
      className="w-full hover:bg-foreground/6 focus:bg-background focus:ring-border h-7 rounded-lg px-2.5 transition-colors duration-120 focus:ring-1"
      value={text ?? shortAddress(address)}
      onFocus={(e) => {
        setText(address)
        const el = e.currentTarget
        requestAnimationFrame(() => el.select())
      }}
      onBlur={() => setText(null)}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          input.current?.blur()
        }
        if (e.key !== 'Enter') return
        const url = addressFor(text ?? '')
        if (url === null) return
        onGo(url)
        input.current?.blur()
      }}
    />
  )
}

/** The Browser with no page: the address bar alone, ready to type. */
export function NoPage({ onGo }: { onGo: (url: string) => void }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="bg-chrome flex h-bar flex-none items-center border-y px-1.5">
        <AddressField address="" onGo={onGo} />
      </div>
      <div className="text-faint flex flex-col items-center gap-2 px-6 pt-16 text-center text-sm">
        <GlobeIcon className="text-label size-5" />
        Type an address, a local server or a search. Artifacts Claude publishes open here too.
      </div>
    </div>
  )
}

export function BrowserView({
  address,
  artifact,
  chatOf,
  cover,
  grab,
  list,
  onClose,
  onPick,
  placeholder,
}: {
  artifact: Artifact
  /** Where the page is now (it may have moved on from the artifact's own address). */
  address: string
  /** Every artifact of the workspace, newest first: the list the title opens. */
  list: Artifact[]
  /** The chat an artifact came from ('' when unknown). */
  chatOf: (a: Artifact) => string
  onPick: (url: string) => void
  onClose: (url: string) => void
  cover: ReactNode
  /** The next click takes an element for the agent; without it, the page offers none. */
  grab?: { armed: boolean; onArmed: (armed: boolean) => void }
  placeholder: Ref<HTMLDivElement>
}) {
  const id = browserId(artifact.url)
  // Choosing another artifact: the list takes the page's place (the page hides as its
  // placeholder goes), then the chosen page comes back.
  const [picking, setPicking] = useState(false)
  const size = usePageSize(artifact.url)
  useEffect(() => setPicking(false), [artifact.url])
  const tool = (label: string, icon: ReactNode, run: () => void) => (
    <IconButton label={label} tipSide="top" onClick={run}>
      {icon}
    </IconButton>
  )
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="bg-chrome flex h-bar flex-none items-center gap-0.5 border-y px-1.5">
        {tool('Back', <ArrowLeftIcon className="size-4" />, () => {
          void invoke('browser_back', { id }).catch(() => {})
        })}
        {tool('Forward', <ArrowRightIcon className="size-4" />, () => {
          void invoke('browser_forward', { id }).catch(() => {})
        })}
        {tool('Reload', <RotateCwIcon className="size-3.5" />, () => {
          void invoke('browser_reload', { id }).catch(() => {})
        })}
        <div className="min-w-0 flex-1 px-0.5">
          <AddressField
            address={address}
            onGo={(url) => void invoke('browser_navigate', { id, url }).catch(() => {})}
          />
        </div>
        {grab && (
          <IconButton
            aria-pressed={grab.armed}
            label="Point at an element"
            tip={grab.armed ? 'Click an element · Esc cancels' : 'Point at an element · ⌘-click'}
            tipSide="top"
            onClick={() => grab.onArmed(!grab.armed)}
          >
            <SquareDashedMousePointerIcon className="size-4" />
          </IconButton>
        )}
        <SizeMenu
          size={size}
          onSize={(to) => void invoke('browser_size', { id, size: to }).catch(() => {})}
        />
        <IconButton
          aria-expanded={picking}
          label={`${artifact.title || 'Artifact'}: choose another page`}
          tip="Pages"
          tipSide="top"
          onClick={() => setPicking((p) => !p)}
        >
          <ChevronDownIcon
            className={cn(
              'size-4 transition-transform duration-160 ease-out',
              picking && 'rotate-180'
            )}
          />
        </IconButton>
        {tool('Open in browser', <ArrowUpRightIcon className="size-4" />, () => {
          void openUrl(address).catch(() => {})
        })}
        {tool('Close this page', <XIcon className="size-4" />, () => onClose(artifact.url))}
      </div>
      {picking ? (
        <ArtifactList
          list={list}
          current={artifact.url}
          chatOf={chatOf}
          onCancel={() => setPicking(false)}
          onPick={(url) => {
            setPicking(false)
            onPick(url)
          }}
        />
      ) : (
        <div ref={placeholder} className="bg-chrome relative min-h-0 flex-1">
          {cover}
        </div>
      )}
    </div>
  )
}

/**
 * Under the page, seen only while it steps aside (a menu, ⌘P or a dialog over it, the panel
 * moving): its title and address, quiet, so the pause reads as one.
 */
export function PausedPage({ artifact }: { artifact: Artifact }) {
  return (
    <div className="animate-in fade-in flex h-full flex-col items-center justify-center gap-1 px-6 text-center duration-160">
      <span className="text-muted-foreground max-w-full truncate text-sm font-medium">
        {artifact.title || 'Artifact'}
      </span>
      <span className="text-label max-w-full truncate text-xs">
        {artifact.url.replace(/^https:\/\//, '')}
      </span>
    </div>
  )
}

/** The browser preview's page of a local server: a frame, so an agent's work in it shows. */
export function PageFrame({ url }: { url: string }) {
  const size = usePageSize(url)
  return (
    <div className="absolute inset-0 overflow-hidden" style={{ containerType: 'size' }}>
      <iframe
        title={url}
        src={url}
        data-page={browserId(url)}
        className="bg-background absolute top-0 left-0 origin-top-left"
        style={frameStyle(size)}
      />
    </div>
  )
}

/** A length over another, as the plain number `scale` takes. */
const over = (a: string, b: string) => `tan(atan2(${a}, ${b}))`

/** What browser.rs `Size::laid` does to a page, in CSS. */
function frameStyle(size: PageSize): CSSProperties {
  const screen = SIZES.find((s) => s.size === size)?.screen
  if (!screen) return { height: '100%', width: '100%' }
  const [width, height] = screen
  const around = size === 'tablet' || size === 'phone' ? 16 : 0
  const room = (side: string) => `${side} - ${around * 2}px`
  const zoom = `min(1, ${over(room('100cqw'), `${width}px`)}, ${over(room('100cqh'), `${height}px`)})`
  return {
    height,
    left: `calc((100cqw - ${width}px * ${zoom}) / 2)`,
    scale: zoom,
    top: `calc((100cqh - ${height}px * ${zoom}) / 2)`,
    width,
  }
}

/** The browser preview's stand-in for a page: its title and address. */
export function PageStandIn({ artifact }: { artifact: Artifact }) {
  return (
    <div className="grid h-full place-items-center p-6">
      <div className="bg-background flex max-w-80 flex-col gap-1 rounded-lg border px-4 py-3">
        <span className="truncate text-sm font-medium">{artifact.title || 'Artifact'}</span>
        <span className="text-faint truncate text-xs">{artifact.url}</span>
        <span className="text-label mt-1 text-xs">The page shows here in the app.</span>
      </div>
    </div>
  )
}
