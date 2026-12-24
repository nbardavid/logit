// The design system, enforced. A component takes its sizes, corners, shadows, colours and
// timings from the tokens in styles.css (DESIGN.md › Tokens), and a screen is composed from the
// bases in components/ui (DESIGN.md › Components). When this fails: use what the line names;
// else extend it (the base, its line in DESIGN.md, the gallery, all together); only when neither
// can hold, add an exception below with its reason. Never write a second one of a base.

import { describe, expect, test } from 'bun:test'

type Rule = { name: string; pattern: RegExp; use: string }

const RULES: Rule[] = [
  {
    name: 'size, line height or tracking off the type scale',
    pattern: /(?<![\w-])(?:text-\[[\d.]+(?:px|r?em)\]|(?:leading|tracking|font)-\[[^\]]+\])/g,
    use: 'text-2xs … text-lg, or text-touch* on the phone',
  },
  {
    name: 'corner off the scale',
    pattern: /(?<![\w-])rounded(?:-[a-z]{1,2})?-(?:\[[^\]]+\]|xs|[234]xl)(?![\w-])/g,
    use: 'rounded-sm, md, lg, xl, full, folder, touch',
  },
  {
    name: 'shadow off the scale',
    pattern: /(?<![\w-])shadow-(?:\[[^\]]+\]|2xs|xs|sm|md|lg|xl|2xl)(?![\w-])/g,
    use: 'shadow-popover, dialog, sheet, pill, composer, knob, hairline',
  },
  {
    name: 'weight off the scale',
    pattern: /(?<![\w-])font-(?:thin|extralight|light|bold|extrabold|black)(?![\w-])/g,
    use: 'font-normal, medium, semibold',
  },
  {
    name: "colour that is not the app's",
    pattern:
      /#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{3})(?![\w-])|(?<![\w-])(?:rgba?|hsla?|oklch)\(|(?<![\w-])(?:text|bg|border|ring|fill|stroke|from|via|to)-(?:black|(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|pink|rose|slate|gray|zinc|stone)-\d+|white\/\d+)/gi,
    use: 'a colour token (text-faint, bg-hover…), white on a filled button, <Kbd onInk>',
  },
  {
    name: 'timing off the scale',
    pattern: /(?<![\w-])(?:duration-(?!(?:110|120|160|200|260)(?!\d))[^\s'"`]+|ease-\[[^\]]+\])/g,
    use: 'duration-110, 120, 160, 200 (260 on the phone); ease-out, in-out, settle, glide',
  },
  {
    name: 'icon stroke set by hand',
    pattern: /strokeWidth=\{[\d.]+\}/g,
    use: 'the LucideProvider stroke, one for the whole window',
  },
]

/** Files whose colours or shapes are their content, not chrome. */
const EXEMPT: Record<string, string> = {
  'app/assistant-logo.tsx': "the assistants' own logos",
  'app/cleanup-effect.ts': 'particles drawn on a canvas',
  'app/ground-picker.tsx': "a port of Yab's picker, kept to its measures",
  'app/ground.ts': "the ground's colour maths",
  'app/project-look.ts': "the project avatars' tones",
  'app/use-terminals.ts': "the terminal's theme",
  'mobile/scan.tsx': 'drawn over the camera, and the icon iOS shows',
  'model/names.ts': 'the workspace colours',
}

/** Single values that stay, by file, each for the reason given. */
const ALLOWED: Record<string, string[]> = {
  // A command's mark, spread 2px past its text without moving it.
  'app/chat-view.tsx': ['shadow-[0_0_0_2px_var(--command)]'],
  // Marks drawn at 8 to 12px, where the shared stroke goes thin (also primitives.tsx below).
  'app/launch-steps.tsx': ['strokeWidth={3}'],
  'app/question-card.tsx': ['strokeWidth={2}'],
  // The rainbow swatch that opens the free colour field.
  'app/settings-view.tsx': [
    '#3f8f8a',
    '#4a6fb0',
    '#6f9a4a',
    '#7a5aa8',
    '#b0508a',
    '#b8913a',
    '#c2554d',
  ],
  // A folder tinted from its project's own colour.
  'app/sidebar.tsx': [
    'rounded-[inherit]',
    'shadow-[inset_0_0_0_0.5px_color-mix(in_oklab,var(--folder)_18%,transparent)]',
  ],
  // A mask: only its opacity is read.
  'app/tab-bar.tsx': ['#000'],
  // The stroke itself, set once per window.
  'main.tsx': ['strokeWidth={1.5}'],
  'mobile/main.tsx': ['strokeWidth={1.75}'],
  // The veil behind the phone's panels and sheets.
  'mobile/panels.tsx': ['bg-black'],
  'report/blocks/primitives.tsx': ['strokeWidth={2.2}'],
}

/** What a screen never writes by hand: the base that already is it. */
const BASES: Rule[] = [
  {
    name: 'a button by hand',
    pattern: /<button\b/g,
    use: 'Button, IconButton, TextLink, or Pressable for a row, a tile, a picture, a chip',
  },
  {
    name: 'a field by hand',
    pattern: /<(?:input|textarea|select)\b/g,
    use: 'Input, Textarea (look="bare" inside a surface that is the field), SelectMenu, Slider, NativeSelect on the phone',
  },
  {
    name: 'an icon button by hand',
    pattern: /<Button\b(?:=>|[^>])*\bsize="icon[^>]*>/g,
    use: 'IconButton, which always has its name and its tip',
  },
  {
    name: 'a fold by hand',
    pattern: /grid-rows-\[0fr\]/g,
    use: 'Collapse, or Fold (lib/presence.tsx) for what comes and goes',
  },
  {
    name: 'a fold that jumps',
    pattern: /<(?:details|summary)\b/g,
    use: 'Collapse under a Pressable: its height slides, <details> opens in one frame',
  },
  {
    name: 'a chevron by hand',
    pattern: /<ChevronRightIcon\b(?:=>|[^>])*rotate[^>]*>/g,
    use: 'Chevron',
  },
  {
    name: 'a control by hand',
    pattern: /role="(?:radio|radiogroup|slider|spinbutton|switch|tab)"/g,
    use: 'RadioGroup and Radio, Segmented, Slider, Stepper, Switch, Tab',
  },
  {
    name: 'a trigger given its own look',
    pattern: /<\w+Trigger\b[^>]*className="[^"]*hover:/g,
    use: 'render={<Button />} or render={<IconButton />}, selectTrigger, pickerTrigger',
  },
  {
    name: 'a primitive taken straight from Base UI',
    pattern: /from '@base-ui\/react[^']*'/g,
    use: 'its wrapper in components/ui',
  },
]

/** Where a screen does write one, how many times, and why no base can hold it. */
const BY_HAND: { file: string; value: string; times: number; why: string }[] = [
  {
    file: 'app/agent-select.tsx',
    times: 1,
    value: '<input',
    why: "the intelligence slider: the system's range, unseen, over its own drawing",
  },
  {
    file: 'app/context-menu.tsx',
    times: 1,
    value: "from '@base-ui/react/menu'",
    why: 'opened at a point by a call, with no trigger, and asks twice in place',
  },
  {
    file: 'app/settings-view.tsx',
    times: 1,
    value: '<input',
    why: "the system's file picker, hidden behind a Button",
  },
  {
    file: 'app/settings-view.tsx',
    times: 1,
    value: 'role="tab"',
    why: "Settings' sections run down its side, as rows, not as a strip of tabs",
  },
]

/** The names the bases export: declaring one again elsewhere is a copy. */
const baseNames = async (): Promise<Set<string>> => {
  const sources = await Promise.all(
    baseFiles.map(async (f) => Bun.file(`${import.meta.dir}/${f}`).text())
  )
  return new Set(
    sources.flatMap((s) =>
      [...code(s).matchAll(/^(?:export )?(?:function|const) ([A-Z]\w+)/gm)].map((m) => m[1] ?? '')
    )
  )
}

/** Comments name old values freely. */
const code = (source: string): string =>
  source
    .replaceAll(/\/\*[\s\S]*?\*\//g, (c) => c.replaceAll(/[^\n]/g, ''))
    .replaceAll(/(^|\s)\/\/.*$/gm, '')

/** A Button's own look, set again where it is used: in its tag, or in a constant the tag names. */
const BUTTON = /<Button\b(?:=>|[^>])*>/g
const RESTYLED =
  /(?<![\w:/-])(?:h-(?!full)|size-|rounded|text-(?:2xs|xs|sm|base|md|lg|touch)\b)[\w.-]*/g
const lookOf = (tag: string, source: string): string => {
  const at = tag.indexOf('className=')
  if (at === -1) return ''
  const look = tag.slice(at)
  const names = look.match(/\b[A-Z][A-Z_]+\b/g) ?? []
  return [look, ...names.map((n) => source.match(`const ${n} =\\s*(.*)`)?.[1] ?? '')].join(' ')
}

const files = [...new Bun.Glob('**/*.{ts,tsx}').scanSync(import.meta.dir)]
  .filter((f) => !f.includes('.test.') && !f.startsWith('dev/'))
  .toSorted()
const isBase = (f: string) => f.startsWith('components/ui/')
const baseFiles = files.filter(isBase)

function offences(file: string, source: string): string[] {
  const text = code(source)
  const found = RULES.flatMap(({ name, pattern, use }) =>
    [...text.matchAll(pattern)]
      .filter(([value]) => !(ALLOWED[file] ?? []).includes(value))
      .map((m) => `${file}:${line(text, m.index)} ${m[0]} · ${name}; use ${use}`)
  )
  const restyled = [...text.matchAll(BUTTON)].flatMap((m) =>
    [...lookOf(m[0], text).matchAll(RESTYLED)].map(
      ([c]) => `${file}:${line(text, m.index)} ${c} · a Button restyled; use a variant or a size`
    )
  )
  return [...found, ...restyled]
}

/** What `file` writes by hand that a base is; `names` are the bases' own. */
function copies(file: string, source: string, names: ReadonlySet<string> = new Set()): string[] {
  if (isBase(file)) return []
  const text = code(source)
  const spare = new Map(
    BY_HAND.filter((e) => e.file === file).map((e) => [e.value, e.times] as const)
  )
  const written = BASES.flatMap(({ name, pattern, use }) =>
    [...text.matchAll(pattern)]
      .filter(([value]) => {
        const left = spare.get(value) ?? 0
        spare.set(value, left - 1)
        return left <= 0
      })
      .map((m) => `${file}:${line(text, m.index)} ${name}; use ${use}`)
  )
  const again = [...text.matchAll(/^(?:export )?(?:function|const) ([A-Z]\w+)/gm)]
    .filter((m) => names.has(m[1] ?? ''))
    .map(
      (m) => `${file}:${line(text, m.index)} ${m[1]} declared again; use the one in components/ui`
    )
  return [...written, ...again]
}

const line = (text: string, at: number): number => text.slice(0, at).split('\n').length

describe('design system', () => {
  test('every component takes its values from the tokens', async () => {
    const checked = files.filter((f) => EXEMPT[f] === undefined)
    const found = await Promise.all(
      checked.map(async (f) => offences(f, await Bun.file(`${import.meta.dir}/${f}`).text()))
    )
    expect(found.flat()).toEqual([])
  })

  test('every screen is composed from the bases', async () => {
    const names = await baseNames()
    const checked = files.filter((f) => EXEMPT[f] === undefined)
    const found = await Promise.all(
      checked.map(async (f) => copies(f, await Bun.file(`${import.meta.dir}/${f}`).text(), names))
    )
    expect(found.flat()).toEqual([])
  })

  // The list is closed: a base is written down and drawn, or it is not one.
  test('every base is in DESIGN.md and in the gallery', async () => {
    const [design, gallery] = await Promise.all([
      Bun.file(`${import.meta.dir}/../DESIGN.md`).text(),
      Bun.file(`${import.meta.dir}/dev/gallery.tsx`).text(),
    ])
    const name = (f: string) => f.replace('components/ui/', '').replace('.tsx', '')
    expect(baseFiles.map(name).filter((n) => !design.includes(`\`${n}.tsx\``))).toEqual([])
    expect(baseFiles.map(name).filter((n) => !gallery.includes(`components/ui/${n}'`))).toEqual([])
  })

  // Tailwind says nothing of a colour it does not know: the class draws nothing.
  test('every colour named exists in styles.css', async () => {
    const css = await Bun.file(`${import.meta.dir}/styles.css`).text()
    const known = new Set([...css.matchAll(/--color-([\w-]+):/g)].map((m) => m[1]))
    for (const word of ['black', 'white', 'none', 'transparent', 'current']) known.add(word)
    const found = await Promise.all(
      files.map(async (f) => {
        const text = code(await Bun.file(`${import.meta.dir}/${f}`).text())
        return [...text.matchAll(/(?<![\w-])(?:bg|fill|stroke)-([a-z][a-z-]*[a-z])(?=[\s'"`/])/g)]
          .filter((m) => !known.has(m[1]) && !/^(?:linear-|clip-|mode-)/.test(m[1] ?? ''))
          .map((m) => `${f}:${line(text, m.index)} ${m[0]}`)
      })
    )
    expect(found.flat()).toEqual([])
  })

  test('no exception outlives its file or its value', async () => {
    const named = [...Object.keys(EXEMPT), ...Object.keys(ALLOWED), ...BY_HAND.map((e) => e.file)]
    expect(named.filter((f) => !files.includes(f))).toEqual([])
    const unused = await Promise.all(
      Object.entries(ALLOWED).map(async ([f, values]) => {
        const text = code(await Bun.file(`${import.meta.dir}/${f}`).text())
        return values.filter((v) => !text.includes(v)).map((v) => `${f} ${v}`)
      })
    )
    expect(unused.flat()).toEqual([])
    const spare = await Promise.all(
      BY_HAND.map(async ({ file, times, value }) => {
        const text = code(await Bun.file(`${import.meta.dir}/${file}`).text())
        const left = times - (text.split(value).length - 1)
        return left > 0 ? [`${file} ${value}: ${left} fewer than allowed`] : []
      })
    )
    expect(spare.flat()).toEqual([])
  })

  test.each([
    'text-[13px]',
    'leading-[22px]',
    'rounded-2xl',
    'hover:rounded-[7px]',
    'shadow-md',
    'font-bold',
    'bg-[#fff]',
    'text-red-500',
    'text-white/60',
    'duration-150',
    'ease-[cubic-bezier(0.2,0,0,1)]',
  ])('refuses %s', (value) => {
    expect(offences('app/x.tsx', `<p className="flex ${value}" />`)).not.toEqual([])
  })

  test.each([
    '<Button onClick={() => go()} className="h-8 flex-none">Go</Button>',
    "const BIG = 'rounded-md'\n<Button className={cn(BIG, on && 'flex-none')}>Go</Button>",
  ])('refuses a Button given its own look: %s', (source) => {
    expect(offences('app/x.tsx', source)).toHaveLength(1)
  })

  test.each([
    '<button type="button">Go</button>',
    '<input value={v} />',
    '<select value={v} />',
    '<textarea value={v} />',
    '<Button variant="ghost" onClick={() => go()} size="icon-sm"><XIcon /></Button>',
    "<div className={cn('grid', open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]')} />",
    "<ChevronRightIcon className={cn('size-3', open && 'rotate-90')} />",
    '<span role="switch" />',
    '<MenuTrigger className="h-7 hover:bg-hover">Pick</MenuTrigger>',
    "import { Dialog } from '@base-ui/react/dialog'",
    'function IconButton() {}',
  ])('refuses a base written by hand: %s', (source) => {
    expect(copies('app/x.tsx', source, new Set(['IconButton']))).toHaveLength(1)
  })

  test('an exception covers what it counts, not one more', () => {
    expect(copies('app/agent-select.tsx', '<input />')).toEqual([])
    expect(copies('app/agent-select.tsx', '<input /><input />')).toHaveLength(1)
  })
})
