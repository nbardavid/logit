// The whole design system on one page, tokens then controls: `bun run web:dev`, then
// http://localhost:1420/?gallery. Dev only; nothing ships it.

import { CopyIcon, FolderIcon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import { type ReactNode, useState } from 'react'

import { cardClass, groupFoot, groupTitle, rowClass, rowHelp } from '@/app/settings-card'
import { Segmented, SelectMenu, Slider, Stepper, Switch } from '@/app/settings-controls'
import { Dot } from '@/app/status-dot'
import { Button } from '@/components/ui/button'
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxHint,
  ComboboxItem,
  ComboboxLabel,
  ComboboxList,
  ComboboxSearch,
  ComboboxTrigger,
  ComboboxValue,
} from '@/components/ui/combobox'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Kbd } from '@/components/ui/kbd'
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuGroup,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MenuShortcut,
  MenuTrigger,
} from '@/components/ui/menu'
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover'
import { Separator } from '@/components/ui/separator'
import { Textarea } from '@/components/ui/textarea'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'

// The type scale and the colour tokens (styles.css), to check a token change at a glance.
const TYPE = [
  ['text-2xs', '11 / 14 · badges'],
  ['text-xs', '12 / 16 · ages, hints, labels'],
  ['text-sm', '13 / 18 · chrome'],
  ['text-base', '14 / 22 · bubble, composer, titles'],
  ['text-md', '15 / 24 · a question, prose outside markdown'],
  ['text-title font-semibold', '18 / 26 · a report’s title'],
  ['text-lg', '20 / 28 · empty states'],
  ['text-mono font-mono', '12.5 / 20 · code'],
] as const
const TOUCH_TYPE = [
  ['text-touch-xs', '13 / 18 · meta'],
  ['text-touch', '15 / 20 · chrome'],
  ['text-touch-lg', '16 / 22 · rows, fields'],
  ['text-touch-title font-semibold', '22 / 28 · a screen’s title'],
] as const
const RADII = [
  ['rounded-sm', '4'],
  ['rounded-md', '6'],
  ['rounded-lg', '8'],
  ['rounded-folder', '11'],
  ['rounded-xl', '12'],
  ['rounded-touch', '22'],
] as const
const SHADOWS = [
  'shadow-hairline',
  'shadow-pill',
  'shadow-knob',
  'shadow-composer',
  'shadow-composer-focus',
  'shadow-popover',
  'shadow-sheet',
  'shadow-dialog',
]
const SWATCHES = [
  'bg-background',
  'bg-ground',
  'bg-ground-hover',
  'bg-chrome',
  'bg-bubble',
  'bg-hover',
  'bg-active',
  'bg-border',
  'bg-line-strong',
  'bg-tick',
  'bg-label',
  'bg-faint',
  'bg-muted-foreground',
  'bg-line-ink',
  'bg-ink-soft',
  'bg-foreground',
  'bg-good-wash',
  'bg-good',
  'bg-good-ink',
  'bg-critical-wash',
  'bg-critical',
  'bg-critical-ink',
  'bg-warn-wash',
  'bg-warn',
  'bg-warn-ink',
  'bg-merge',
  'bg-neutral',
  'bg-tan',
]

const BRANCHES = ['main', 'develop', 'release/0.2', 'feat/dark-mode', 'fix/resume-order']
const GROUPS = [{ items: BRANCHES.slice(0, 2), value: 'Recent' }]

function Row({ children, label }: { children: ReactNode; label: string }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-label text-xs font-medium">{label}</h2>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </section>
  )
}

/** Settings' controls, in the card they live in. */
function Controls() {
  const [on, setOn] = useState(true)
  const [blur, setBlur] = useState(40)
  const [size, setSize] = useState(13)
  const [scale, setScale] = useState('M')
  const [sound, setSound] = useState('Glass')
  return (
    <section className="max-w-xl">
      <h2 className={groupTitle}>Settings card</h2>
      <div className={cardClass}>
        <div className={rowClass}>
          <div>
            <div>Switch</div>
            <div className={rowHelp}>A row’s help, under its name.</div>
          </div>
          <Switch checked={on} label="Switch" onChange={setOn} />
        </div>
        <div className={rowClass}>
          Slider
          <Slider
            format={(v) => `${v}%`}
            label="Slider"
            max={100}
            min={0}
            step={1}
            value={blur}
            onCommit={setBlur}
          />
        </div>
        <div className={rowClass}>
          Stepper
          <Stepper label="Stepper" max={20} min={10} step={0.5} value={size} onChange={setSize} />
        </div>
        <div className={rowClass}>
          Segmented
          <Segmented label="Scale" options={['S', 'M', 'L']} value={scale} onChange={setScale} />
        </div>
        <div className={rowClass}>
          Select
          <SelectMenu
            label="Sound"
            options={['None', 'Glass', 'Ping']}
            value={sound}
            onChange={setSound}
          />
        </div>
      </div>
      <p className={groupFoot}>What the whole group means, said once.</p>
    </section>
  )
}

export function Gallery() {
  const [wrap, setWrap] = useState(true)
  return (
    <TooltipProvider>
      <main className="bg-background h-full overflow-auto p-8">
        <div className="flex max-w-3xl flex-col gap-6">
          <Row label="Type">
            <div className="flex flex-col gap-1">
              {TYPE.map(([size, use]) => (
                <span key={size} className={size}>
                  {size} — {use}
                </span>
              ))}
              <span className="md">.md — 15 / 24 · Claude’s answers</span>
            </div>
          </Row>
          <Row label="Colours">
            {SWATCHES.map((bg) => (
              <span key={bg} className="text-faint flex flex-col items-center gap-1 text-2xs">
                <span className={`${bg} border-border size-8 rounded-md border`} />
                {bg.slice(3)}
              </span>
            ))}
          </Row>
          <Row label="Phone type">
            <div className="flex flex-col gap-1">
              {TOUCH_TYPE.map(([size, use]) => (
                <span key={size} className={size}>
                  {size} — {use}
                </span>
              ))}
            </div>
          </Row>
          <Row label="Radii">
            {RADII.map(([radius, px]) => (
              <span key={radius} className="text-faint flex flex-col items-center gap-1 text-2xs">
                <span className={`${radius} bg-hover border-line-strong size-12 border`} />
                {radius.slice(8)} {px}
              </span>
            ))}
          </Row>
          <Row label="Shadows">
            <div className="grid grid-cols-4 gap-6 py-2">
              {SHADOWS.map((shadow) => (
                <span key={shadow} className="text-faint flex flex-col gap-3 text-2xs">
                  <span className={`${shadow} bg-background h-20 w-32 rounded-lg`} />
                  {shadow.slice(7)}
                </span>
              ))}
            </div>
          </Row>
          <Row label="Status">
            <Dot tone="working" />
            <Dot tone="waiting" />
            <Dot tone="done" />
            <Dot tone="failing" />
          </Row>
          <Row label="Button">
            <Button>Create</Button>
            <Button variant="secondary">Deny</Button>
            <Button variant="outline">Later</Button>
            <Button variant="ghost">Ghost</Button>
            <Button variant="destructive">Delete</Button>
            <Button variant="link">Link</Button>
            <Button disabled>Disabled</Button>
            <Button>
              Create
              <Kbd onInk>↩</Kbd>
            </Button>
            <Button variant="merge">Merge</Button>
            <Button variant="secondary">
              <PlusIcon />
              With an icon
            </Button>
            <Button size="xs" variant="secondary">
              XS
            </Button>
            <Button aria-label="Add" size="icon" variant="ghost">
              <PlusIcon />
            </Button>
            <Button aria-label="Add" size="icon-sm" variant="ghost">
              <PlusIcon />
            </Button>
          </Row>
          <Row label="Phone buttons">
            <Button size="touch" variant="secondary">
              touch
            </Button>
            <Button size="touch-lg">touch-lg</Button>
          </Row>
          <Row label="Input · Textarea · Kbd">
            <Input className="w-56" placeholder="Search branches" />
            <Input className="w-56" defaultValue="logit/amber" />
            <Kbd>⌘N</Kbd>
            <Kbd>⇧⌘T</Kbd>
          </Row>
          <Textarea className="w-[460px]" placeholder="What do you want to work on?" />
          <Controls />
          <Separator />
          <Row label="Tooltip · Menu · Context menu · Popover · Combobox · Dialog">
            <Tooltip>
              <TooltipTrigger render={<Button variant="outline" />}>Hover me</TooltipTrigger>
              <TooltipContent>Review the diff · ⌘G</TooltipContent>
            </Tooltip>
            <Menu>
              <MenuTrigger render={<Button variant="outline" />}>Menu</MenuTrigger>
              <MenuContent>
                <MenuGroup>
                  <MenuLabel>Workspace</MenuLabel>
                  <MenuItem>
                    <FolderIcon />
                    Show in Finder
                    <MenuShortcut>⌥⌘R</MenuShortcut>
                  </MenuItem>
                  <MenuItem>
                    <CopyIcon />
                    Copy path
                    <MenuShortcut>⌘C</MenuShortcut>
                  </MenuItem>
                  <MenuCheckboxItem checked={wrap} onCheckedChange={setWrap}>
                    Wrap lines
                  </MenuCheckboxItem>
                </MenuGroup>
                <MenuSeparator />
                <MenuItem variant="destructive">
                  <Trash2Icon />
                  Delete workspace…
                </MenuItem>
              </MenuContent>
            </Menu>
            <ContextMenu>
              <ContextMenuTrigger className="border-line-strong text-faint flex h-7 items-center rounded-lg border border-dashed px-2.5">
                Right-click here
              </ContextMenuTrigger>
              <ContextMenuContent>
                <ContextMenuItem>
                  <PencilIcon />
                  Rename
                </ContextMenuItem>
                <ContextMenuItem>
                  Close
                  <ContextMenuShortcut>⌘W</ContextMenuShortcut>
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem variant="destructive">Close project…</ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>
            <Popover>
              <PopoverTrigger render={<Button variant="outline" />}>Popover</PopoverTrigger>
              <PopoverContent>
                <PopoverHeader>
                  <PopoverTitle>Inbox</PopoverTitle>
                  <PopoverDescription>Write the release notes · teal · Done</PopoverDescription>
                </PopoverHeader>
              </PopoverContent>
            </Popover>
            <Combobox defaultValue="main" items={BRANCHES}>
              <ComboboxTrigger>
                <ComboboxValue />
              </ComboboxTrigger>
              <ComboboxContent>
                <ComboboxSearch placeholder="Search branches" />
                <ComboboxEmpty>No branch matches.</ComboboxEmpty>
                <ComboboxList>
                  {(branch: string) => (
                    <ComboboxItem key={branch} value={branch}>
                      {branch}
                      {branch === 'main' && <ComboboxHint>default</ComboboxHint>}
                    </ComboboxItem>
                  )}
                </ComboboxList>
              </ComboboxContent>
            </Combobox>
            <Combobox items={GROUPS}>
              <ComboboxTrigger>Grouped</ComboboxTrigger>
              <ComboboxContent>
                <ComboboxSearch placeholder="Search" />
                <ComboboxList>
                  {(group: { value: string; items: string[] }) => (
                    <ComboboxGroup key={group.value} items={group.items}>
                      <ComboboxLabel>{group.value}</ComboboxLabel>
                      {group.items.map((b) => (
                        <ComboboxItem key={b} value={b}>
                          {b}
                        </ComboboxItem>
                      ))}
                    </ComboboxGroup>
                  )}
                </ComboboxList>
              </ComboboxContent>
            </Combobox>
            <Dialog>
              <DialogTrigger render={<Button />}>Dialog</DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>New workspace</DialogTitle>
                  <DialogDescription>The composer is the app’s one dialog.</DialogDescription>
                </DialogHeader>
                <div className="px-4 py-3">
                  <Textarea placeholder="What do you want to work on?" />
                </div>
                <DialogFooter>
                  <Button>Create</Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </Row>
        </div>
      </main>
    </TooltipProvider>
  )
}
