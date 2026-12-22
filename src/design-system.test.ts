// The design system, enforced: a component takes its sizes, corners, shadows, colours and
// timings from the tokens in styles.css (DESIGN.md › Tokens). What this refuses is a value
// made up on the spot; add a token, or an exception below with its reason.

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
    pattern:
      /(?<![\w-])(?:duration-(?!(?:110|120|160|180|200|240|260|300)(?!\d))[^\s'"`]+|ease-\[[^\]]+\])/g,
    use: 'duration-110, 120, 160, 180, 200, 240, 260, 300; ease-out, in-out, settle, glide',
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
  // A folder tinted from its project's own colour; a row's two properties, two timings.
  'app/sidebar.tsx': [
    'rounded-[inherit]',
    'shadow-[inset_0_0_0_0.5px_color-mix(in_oklab,var(--folder)_18%,transparent)]',
    'duration-[120ms,250ms]',
    'ease-[ease,var(--ease-soft)]',
  ],
  // A mask: only its opacity is read.
  'app/tab-bar.tsx': ['#000'],
  // The stroke itself, set once per window.
  'main.tsx': ['strokeWidth={1.5}'],
  // The veil behind the phone's sheets.
  'mobile/actions.tsx': ['bg-black'],
  'mobile/main.tsx': ['strokeWidth={1.75}'],
  'mobile/workspace.tsx': ['bg-black'],
  'report/blocks/primitives.tsx': ['strokeWidth={2.2}'],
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
const BUTTON_ALLOWED: Record<string, string> = {
  'app/tab-bar.tsx': "a tab's 20px ×, inside a 28px tab",
  'mobile/workspace.tsx': "the phone's round send, as in Messages",
}

const files = [...new Bun.Glob('**/*.{ts,tsx}').scanSync(import.meta.dir)]
  .filter((f) => !f.includes('.test.') && !f.startsWith('dev/'))
  .toSorted()

function offences(file: string, source: string): string[] {
  const text = code(source)
  const found = RULES.flatMap(({ name, pattern, use }) =>
    [...text.matchAll(pattern)]
      .filter(([value]) => !(ALLOWED[file] ?? []).includes(value))
      .map((m) => `${file}:${line(text, m.index)} ${m[0]} · ${name}; use ${use}`)
  )
  if (BUTTON_ALLOWED[file] !== undefined) return found
  const restyled = [...text.matchAll(BUTTON)].flatMap((m) =>
    [...lookOf(m[0], text).matchAll(RESTYLED)].map(
      ([c]) => `${file}:${line(text, m.index)} ${c} · a Button restyled; use a variant or a size`
    )
  )
  return [...found, ...restyled]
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
    const named = [...Object.keys(EXEMPT), ...Object.keys(ALLOWED), ...Object.keys(BUTTON_ALLOWED)]
    expect(named.filter((f) => !files.includes(f))).toEqual([])
    const unused = await Promise.all(
      Object.entries(ALLOWED).map(async ([f, values]) => {
        const text = code(await Bun.file(`${import.meta.dir}/${f}`).text())
        return values.filter((v) => !text.includes(v)).map((v) => `${f} ${v}`)
      })
    )
    expect(unused.flat()).toEqual([])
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
})
