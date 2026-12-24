// The whole design system on one page, tokens then controls: `bun run web:dev`, then
// http://localhost:1420/?gallery. Dev only; nothing ships it.

import { CopyIcon, FolderIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import { type ReactNode, useState } from 'react'

import { cardClass, groupFoot, groupTitle, rowClass, rowHelp } from '@/app/settings-card'
import { Dot } from '@/app/status-dot'
import { Button } from '@/components/ui/button'
import { Chevron } from '@/components/ui/chevron'
import { Collapse, Peek } from '@/components/ui/collapse'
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
import { CopyButton } from '@/components/ui/copy-button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { ErrorLine } from '@/components/ui/error-line'
import { IconButton } from '@/components/ui/icon-button'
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
import { NativeSelect } from '@/components/ui/native-select'
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover'
import { Pressable } from '@/components/ui/pressable'
import { Radio, RadioGroup } from '@/components/ui/radio-group'
import { NoMatch, SearchRow } from '@/components/ui/search-row'
import { SectionLabel } from '@/components/ui/section-label'
import { Segmented } from '@/components/ui/segmented'
import { SelectMenu } from '@/components/ui/select-menu'
import { SeekBar, Slider } from '@/components/ui/slider'
import { Stepper } from '@/components/ui/stepper'
import { Switch } from '@/components/ui/switch'
import { Tab, TabClose, tabFrame } from '@/components/ui/tab'
import { TextLink } from '@/components/ui/text-link'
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
  'bg-lacquer',
  'bg-lit',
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
  const [at, setAt] = useState(12)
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
          Seek bar
          <div className="w-40">
            <SeekBar
              format={(v) => `${Math.round(v)} s`}
              label="Seek bar"
              max={30}
              value={at}
              onSeek={setAt}
            >
              <div className="bg-active absolute inset-0 rounded-sm" />
            </SeekBar>
          </div>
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

/** What a list, a line of text and a panel are made of. */
function Lists() {
  const [open, setOpen] = useState(true)
  const [side, setSide] = useState<'after' | 'before'>('after')
  const [tab, setTab] = useState('Chat')
  const [query, setQuery] = useState('zzz')
  const [pick, setPick] = useState('haiku')
  return (
    <>
      <Row label="Tab · Segmented · Radio group">
        <div role="tablist" className="flex gap-1">
          {['Chat', 'Terminal'].map((name) => (
            <div key={name} className={tabFrame(tab === name)}>
              <Tab active={tab === name} onClick={() => setTab(name)}>
                {name}
              </Tab>
              <TabClose label={name} onClose={() => {}} />
            </div>
          ))}
        </div>
        <Segmented
          label="Side"
          options={[
            { label: 'Before', value: 'before' },
            { label: 'After', value: 'after' },
          ]}
          value={side}
          onChange={setSide}
        />
        <RadioGroup label="Model" className="flex gap-1">
          {['haiku', 'opus'].map((name) => (
            <Radio
              key={name}
              checked={pick === name}
              className="aria-checked:bg-active rounded-md px-2 py-1 text-sm"
              onClick={() => setPick(name)}
            >
              {name}
            </Radio>
          ))}
        </RadioGroup>
      </Row>
      <Row label="Pressable: row · option · line · chip · touch-row">
        <div className="flex w-72 flex-col rounded-lg border p-1">
          <SectionLabel
            count={2}
            action={
              <Button variant="quiet" size="inline">
                Stage all
              </Button>
            }
          >
            Changes
          </SectionLabel>
          <Pressable look="row">
            <FolderIcon className="text-faint size-3.5" />A row
          </Pressable>
          <Pressable look="option" data-hot>
            An option, the arrows on it
          </Pressable>
          <Pressable look="touch-row">A phone’s row</Pressable>
        </div>
        <Pressable look="chip" className="text-sm">
          <FolderIcon className="text-faint size-3.5" />
          sidebar.tsx
        </Pressable>
        <span className="text-sm">
          Opened by <TextLink>a link</TextLink>, or <TextLink quiet>a quiet one</TextLink>.
        </span>
      </Row>
      <Row label="Collapse · Peek · Chevron">
        <div className="w-72">
          <Pressable look="line" aria-expanded={open} onClick={() => setOpen(!open)}>
            <Chevron open={open} />
            Parked
          </Pressable>
          <Collapse open={open} inner="text-muted-foreground pl-6 text-sm">
            What folds under it.
          </Collapse>
          <Peek open={open} peek={40} className="text-muted-foreground mt-2 text-sm">
            Something long, cut on a fade until it is asked for whole: a command’s output, a table
            of numbers, a page of notes that nobody reads twice but everyone wants to have at hand.
          </Peek>
        </div>
      </Row>
      <Row label="Search row · No match · Error line">
        <div className="w-72 rounded-lg border">
          <SearchRow>
            <Input
              look="bare"
              aria-label="Search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </SearchRow>
          <NoMatch query={query} />
        </div>
        <ErrorLine>Couldn’t reach GitHub.</ErrorLine>
      </Row>
      <Row label="The phone’s fields">
        <Input look="touch" className="w-56" defaultValue="logit" aria-label="Name" />
        <NativeSelect className="w-56" aria-label="From">
          <option>main</option>
        </NativeSelect>
      </Row>
    </>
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
            <Button variant="lit">Send</Button>
            <Button variant="lit" disabled>
              Send
            </Button>
            <Button>Create</Button>
            <Button variant="secondary">Deny</Button>
            <Button variant="outline">Later</Button>
            <Button variant="ghost">Ghost</Button>
            <Button variant="destructive">Delete</Button>
            <Button variant="quiet">Quiet</Button>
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
          </Row>
          <Row label="Icon button: 32 · 28 · 24 · 20 · round 20, and copy">
            {(['icon-lg', 'icon', 'icon-sm', 'icon-xs', 'icon-dot'] as const).map((size) => (
              <IconButton key={size} label="Add" size={size}>
                <PlusIcon />
              </IconButton>
            ))}
            <CopyButton label="Copy" text={() => 'logit'} />
          </Row>
          <Row label="Phone buttons">
            <Button size="touch" variant="secondary">
              touch
            </Button>
            <Button size="touch-field">touch-field</Button>
            <Button size="touch-lg">touch-lg</Button>
            <IconButton label="Menu" size="icon-touch" variant="touch" tip={false}>
              <PlusIcon />
            </IconButton>
            <IconButton label="Send" size="icon-send" variant="default" tip={false}>
              <PlusIcon />
            </IconButton>
          </Row>
          <Lists />
          <Row label="Input · Textarea · Kbd">
            <Input className="w-56" placeholder="Search branches" />
            <Input className="w-56" defaultValue="logit/amber" />
            <Kbd>⌘N</Kbd>
            <Kbd>⇧⌘T</Kbd>
          </Row>
          <Textarea className="w-[460px]" placeholder="What do you want to work on?" />
          <Controls />
          <Row label="Tooltip · Menu · Popover · Combobox · Dialog">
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
