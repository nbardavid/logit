// `?motion`: two workspaces for watching things move under a real load: a long past of prose,
// code, diffs, runs of tools and pictures, a page of screens, and `window.motion` to have the
// host say any line on cue (an answer streaming, a question, a card).
import {
  assistant,
  HOME,
  initAnswer,
  LIVE,
  result,
  sent,
  systemInit,
  toolResult,
  TREES,
} from './fixtures'
import { DEMO_NOTES } from './noted'

const MIN = 60_000

const PROSE = `The panel takes its **final width** at once and what is drawn slides there. That is why \`Slide\`
reads where things stood while rendering, before the page moves:

1. The layout lands, once.
2. Each thing is drawn back where it was.
3. It glides to its place, and nothing reflows on the way.

A neighbour that moves by itself is a defect, however small. See \`src/app/splitter.tsx\`.`

const CODE = `\n\n\`\`\`ts\n${Array.from(
  { length: 24 },
  (_, i) =>
    `export const step${i} = (from: Box, to: Box) => slide(from.left - to.left, ${i} * GAP, GLIDE)`
).join('\n')}\n\`\`\`\n\nAnd what it gives:`

const FILE = Array.from({ length: 60 }, (_, i) => `const line${i} = measure(${i})`).join('\n')

function turnLines(id: string, path: string, t: number) {
  const key = `${id}-${t}`
  const shots = Array.from({ length: 3 + (t % 4) }, (_, i) => `seen:a${3 + i * 2}.png`)
  return [
    sent(`u-${key}`, `Step ${t}: look at how the panel moves, then fix what jumps.`),
    assistant(`m-${key}`, [
      { text: PROSE, type: 'text' },
      ...shots.map((_, i) => ({
        id: `look-${key}-${i}`,
        input: { file_path: `${path}/shots/${i}.png` },
        name: 'Read',
        type: 'tool_use',
      })),
    ]),
    ...shots.map((src, i) =>
      JSON.stringify({
        message: {
          content: [
            { content: [], logitSeen: [src], tool_use_id: `look-${key}-${i}`, type: 'tool_result' },
          ],
          role: 'user',
        },
        type: 'user',
      })
    ),
    assistant(`m-${key}-b`, [
      { text: PROSE + CODE, type: 'text' },
      {
        id: `edit-${key}`,
        input: {
          file_path: `${path}/src/step-${t}.ts`,
          new_string: FILE.replaceAll('measure', 'reserve'),
          old_string: FILE,
        },
        name: 'Edit',
        type: 'tool_use',
      },
    ]),
    toolResult(`edit-${key}`, 'The file has been updated.'),
    ...(t % 5 === 4
      ? [
          assistant(`m-${key}-c`, [
            {
              id: `show-${key}`,
              input: { blocks: SCREENS },
              name: 'mcp__logit__show',
              type: 'tool_use',
            },
          ]),
          toolResult(`show-${key}`, 'Shown in the conversation (2 blocks).'),
        ]
      : []),
    assistant(`m-${key}-d`, [{ text: PROSE, type: 'text' }]),
    result(0.12, 42_000),
  ]
}

const SCREENS = [
  {
    kind: 'screens',
    steps: [
      { after: 'shots/menu-after.png', before: 'shots/menu-before.png', caption: 'Before, after' },
      { after: 'shots/menu-after.png', caption: 'The whole window' },
    ],
  },
  {
    kind: 'screens',
    steps: [{ after: 'shots/demo.mp4', caption: 'In action', notes: DEMO_NOTES }],
  },
]

export function motionFixture(now: number, turns = 40) {
  const ids = ['one', 'two']
  const at = (id: string) => `${TREES}/motion/${id}`
  return {
    chats: ids.flatMap((id, i) =>
      ['', '-b'].map((tab) => ({
        activeAt: now - i * MIN,
        createdAt: now - 60 * MIN,
        effort: '',
        id: `chat-${id}${tab}`,
        model: '',
        sessionId: null,
        title: tab === '' ? `Watch the panel move, ${id}` : `A second chat, ${id}`,
        workspaceId: `ws-${id}`,
      }))
    ),
    hosted: ids.flatMap((id) =>
      ['', '-b'].map((tab) => ({
        alive: true,
        historyLen: 0,
        id: `chat-${id}${tab}`,
        unread: false,
        waiting: false,
        working: false,
      }))
    ),
    lines: Object.fromEntries(
      ids.flatMap((id) =>
        ['', '-b'].map((tab) => [
          `chat-${id}${tab}`,
          [
            initAnswer(id + tab),
            systemInit(`session-${id}${tab}`, 'claude-opus-5-5'),
            ...Array.from({ length: turns }, (_, t) => turnLines(id + tab, at(id), t)).flat(),
            LIVE,
          ],
        ])
      )
    ),
    project: {
      id: 'p-motion',
      lastOpenedAt: now + 60 * MIN,
      name: 'motion',
      path: `${HOME}/dev/motion`,
    },
    workspaces: ids.map((id) => ({
      base: 'origin/main',
      branch: `logit/${id}`,
      createdAt: now - 60 * MIN,
      id: `ws-${id}`,
      name: `Motion ${id}`,
      path: at(id),
      projectId: 'p-motion',
      setup: null,
    })),
  }
}
