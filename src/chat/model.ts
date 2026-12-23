// Claude Code's stream-json, folded into what a chat screen shows. Partial stream events
// draw text as it is written; the full messages that follow only fill in what streaming
// cannot give (a tool's parsed input, or a turn that was never streamed).

import { parseCommand } from './commands'
import { type ContextUsage, parseUsage, USAGE } from './context-usage'
import { isQuestionCall } from './questions'
import { addShellTurn, BASH_IN, BASH_OUT, unescapeRow, withShellOutput } from './shell'
import { isShown, SHOW_TOOL } from './shown'
import { type Task, withTaskEvent } from './tasks'

export { artifactUrl, newPublishes, type Published, publishedArtifacts } from './artifacts'
export { type ContextUsage, contextUsageLine, USAGE } from './context-usage'
export { addShellTurn, appNote, contextLine, shellContext, shellLine, shellsDone } from './shell'
export { STOP_TASK, stopTaskLine, type Task } from './tasks'
export { exitCode, numberedLines } from './tool-text'

export type Block =
  | { kind: 'text'; text: string }
  /** A user turn that is a `/` command. */
  | { kind: 'command'; name: string; args: string }
  /** What a local command printed, shown as a card rather than as Claude's answer. */
  | { kind: 'output'; text: string }
  /**
   * A `!` command the user ran in the worktree (Claude Code's bash mode): what it printed,
   * null while it runs.
   */
  | { kind: 'shell'; command: string; output: string | null; exitCode: number | null }
  /** A faint line of the app's own: a model or effort picked outside the composer. */
  | { kind: 'note'; text: string }
  | { kind: 'thinking'; text: string }
  /** An image the user pasted with a prompt: base64, as sent to Claude. */
  | ({ kind: 'image' } & Image)
  | {
      kind: 'tool'
      id: string
      name: string
      input: Record<string, unknown>
      json: string
      result?: { text: string; isError: boolean }
      /** The turn ended (stopped, failed, or the session closed) before its result came. */
      stopped?: boolean
    }

/** A pasted image, as Claude takes it: `image/png`, `image/jpeg`, `image/gif` or `image/webp`. */
export interface Image {
  mediaType: string
  data: string
}

/** How an exchange ended: its price and length, or `stopped` when Esc ended it. */
export interface TurnEnd {
  /** Claude Code's API-price estimate; 0 when free or unknown (a replayed transcript). */
  costUsd: number
  /** 0 when unknown. */
  durationMs: number
  stopped: boolean
}

export interface Turn {
  role: 'user' | 'assistant'
  id: string
  blocks: Block[]
  /** On the last turn of a finished exchange (the prompt itself, when nothing answered). */
  end?: TurnEnd
}

export interface Permission {
  requestId: string
  /** The tool call it asks about: its row stays open while the question waits. */
  toolUseId: string
  toolName: string
  input: Record<string, unknown>
  description: string | null
  suggestions: unknown[]
}

export interface SlashCommand {
  name: string
  description: string
  argumentHint: string
  aliases: string[]
  builtin: boolean
}

export interface ChatState {
  sessionId: string | null
  model: string | null
  status: 'starting' | 'idle' | 'working' | 'exited'
  /**
   * Esc was pressed: the turn is being stopped, until its result arrives; or, when Claude
   * was running nothing, until it acknowledges the stop.
   */
  stopping: boolean
  /** Claude Code is compacting the conversation (`status: compacting`), until it says done. */
  compacting: boolean
  turns: Turn[]
  /**
   * Prompts sent while Claude works: already written to it, shown above the composer until
   * Claude starts them (`command_lifecycle`). It takes every waiting prompt at once, at its
   * next tool call or next turn, so they join into one prompt; a slash command runs alone.
   */
  queued: Turn[]
  /** This Claude reports the prompts it starts (`command_lifecycle`; older ones do not). */
  tracks: boolean
  /** A prompt was started and its turn's result is not out yet. */
  running: boolean
  pending: Permission[]
  errors: string[]
  /** The commands this chat's Claude offers, from its `initialize` answer. */
  commands: SlashCommand[]
  /**
   * When the turn under way started (ms), for the live line's clock; null when this window
   * did not see it start (a chat reattached mid-turn).
   */
  startedAt: number | null
  /**
   * What each sub-agent said and did, by the id of the Agent (or Task) call that started it.
   * Kept from full messages only: a sub-agent's text arrives whole, never streamed.
   */
  agents: Record<string, Turn[]>
  /** How full the context window is, from the last answer's usage; null before any. */
  context: Context | null
  /** Claude Code's own breakdown of the context, as `get_context_usage` last answered. */
  usage: ContextUsage | null
  /** What runs on the side (sub-agents, background shells), by the call that started it. */
  tasks: Record<string, Task>
}

/** The context window: what the last request sent and got back, in tokens. */
export interface Context {
  /** Read from the prompt cache: the conversation so far, mostly. */
  cached: number
  /** Written to the cache, or sent uncached: what this turn added. */
  added: number
  /** The last answer. */
  output: number
  /** Its size, as Claude Code reports it at the end of a turn; null until then. */
  window: number | null
}

/** Every token the context holds now. */
export const contextUsed = (c: Context) => c.cached + c.added + c.output

/**
 * The window's size: as reported, else guessed from the model (`[1m]`) or from what it already
 * holds (past 200k, it can only be the 1M one).
 */
export function contextWindow(c: Context, model: string | null): number {
  if (c.window !== null && c.window > 0) return c.window
  return model?.includes('[1m]') === true || contextUsed(c) > 200_000 ? 1_000_000 : 200_000
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

/** The context after an answer whose `usage` is given (unchanged without one). */
function withUsage(state: ChatState, usage: unknown): ChatState {
  const u = obj(usage)
  const context: Context = {
    added: num(u.input_tokens) + num(u.cache_creation_input_tokens),
    cached: num(u.cache_read_input_tokens),
    output: num(u.output_tokens),
    window: state.context?.window ?? null,
  }
  // None, or all zeros (a local command's answer): nothing was sent, the context is unchanged.
  if (contextUsed(context) === 0) return state
  return { ...state, context }
}

/** Just compacted: the context it held is gone, its new size unknown until measured again. */
const compacted = (s: ChatState): ChatState => ({
  ...s,
  compacting: false,
  context: null,
  usage: null,
})

/** The window's size from a turn's `result` (`modelUsage`: the largest of its models'). */
function withWindow(state: ChatState, modelUsage: unknown): ChatState {
  const sizes = Object.values(obj(modelUsage)).map((u) => num(obj(u).contextWindow))
  const window = Math.max(0, ...sizes)
  if (window === 0 || state.context === null) return state
  return { ...state, context: { ...state.context, window } }
}

export const initialChat: ChatState = {
  agents: {},
  commands: [],
  compacting: false,
  context: null,
  errors: [],
  model: null,
  pending: [],
  queued: [],
  running: false,
  sessionId: null,
  startedAt: null,
  status: 'starting',
  stopping: false,
  tasks: {},
  tracks: false,
  turns: [],
  usage: null,
}

type Json = Record<string, unknown>

const obj = (v: unknown): Json => (typeof v === 'object' && v !== null ? (v as Json) : {})
const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** The `commands` of Claude Code's `initialize` answer. */
export function parseCommands(json: unknown): SlashCommand[] {
  if (!Array.isArray(json)) return []
  return json.flatMap((raw) => {
    const c = obj(raw)
    if (typeof c.name !== 'string' || c.name === '') return []
    const aliases = Array.isArray(c.aliases)
      ? c.aliases.filter((a): a is string => typeof a === 'string')
      : []
    return [
      {
        aliases,
        argumentHint: str(c.argumentHint),
        builtin: c.builtin === true,
        description: str(c.description),
        name: c.name,
      },
    ]
  })
}

/** What a tool's result keeps: past it, a long output (a big file, a log) is cut. */
export const RESULT_CHARS = 20_000

/** `more`: what the host already cut off a long result (`logitMore`, `chat_history`). */
export function resultText(content: unknown, more = 0): string {
  let text = typeof content === 'string' ? content : ''
  if (Array.isArray(content)) {
    text = content
      .map((part) => str(obj(part).text))
      .filter((t) => t !== '')
      .join('\n')
  }
  const left = more + Math.max(0, text.length - RESULT_CHARS)
  if (left === 0) return text
  return `${text.slice(0, RESULT_CHARS)}\n… ${left.toLocaleString('en')} more characters`
}

function blockOf(raw: unknown): Block | null {
  const b = obj(raw)
  if (b.type === 'text') return { kind: 'text', text: str(b.text) }
  if (b.type === 'thinking') return { kind: 'thinking', text: str(b.thinking) }
  if (b.type === 'tool_use') {
    return { id: str(b.id), input: obj(b.input), json: '', kind: 'tool', name: str(b.name) }
  }
  return null
}

function withTurn(state: ChatState, id: string, edit: (turn: Turn) => Turn): ChatState {
  // From the end, where the turn being written is; `with` copies natively (replays are long).
  const at = state.turns.findLastIndex((t) => t.id === id)
  const turn = state.turns[at]
  const turns = turn
    ? state.turns.with(at, edit(turn))
    : [...state.turns, edit({ blocks: [], id, role: 'assistant' })]
  return { ...state, turns }
}

function editTool(state: ChatState, toolId: string, edit: (b: Block & { kind: 'tool' }) => Block) {
  const own = (b: Block) => b.kind === 'tool' && b.id === toolId
  const at = state.turns.findLastIndex((t) => t.blocks.some(own))
  const turn = state.turns[at]
  if (!turn) return state
  const blocks = turn.blocks.map((b) => (b.kind === 'tool' && b.id === toolId ? edit(b) : b))
  return { ...state, turns: state.turns.with(at, { ...turn, blocks }) }
}

/** The assistant turn being streamed: the last one, named by `message_start`. */
function streaming(state: ChatState) {
  return state.turns.findLast((t) => t.role === 'assistant')
}

function onStreamEvent(state: ChatState, event: Json): ChatState {
  if (event.type === 'message_start') {
    const id = str(obj(event.message).id)
    return withTurn(state, id, (t) => t)
  }
  const turn = streaming(state)
  if (!turn) return state
  const index = typeof event.index === 'number' ? event.index : -1
  if (event.type === 'content_block_start') {
    const block = blockOf(event.content_block)
    if (!block) return state
    return withTurn(state, turn.id, (t) => {
      const blocks = [...t.blocks]
      blocks[index] = block
      return { ...t, blocks }
    })
  }
  if (event.type === 'content_block_delta') {
    const delta = obj(event.delta)
    return withTurn(state, turn.id, (t) => ({
      ...t,
      blocks: t.blocks.map((b, i) => {
        if (i !== index) return b
        if (b.kind === 'text' && delta.type === 'text_delta')
          return { ...b, text: b.text + str(delta.text) }
        if (b.kind === 'thinking' && delta.type === 'thinking_delta')
          return { ...b, text: b.text + str(delta.thinking) }
        if (b.kind === 'tool' && delta.type === 'input_json_delta')
          return { ...b, json: b.json + str(delta.partial_json) }
        return b
      }),
    }))
  }
  if (event.type === 'content_block_stop') {
    // Fallback for a tool whose full message never arrives: parse what was streamed.
    return withTurn(state, turn.id, (t) => ({
      ...t,
      blocks: t.blocks.map((b, i) => {
        if (i !== index || b.kind !== 'tool' || b.json === '' || Object.keys(b.input).length > 0)
          return b
        try {
          return { ...b, input: obj(JSON.parse(b.json)) }
        } catch {
          return b
        }
      }),
    }))
  }
  return state
}

function onAssistant(prior: ChatState, message: Json): ChatState {
  const state = withUsage(prior, message.usage)
  const id = str(message.id)
  const content = Array.isArray(message.content) ? message.content : []
  const known = state.turns.findLast((t) => t.id === id)
  if (!known) {
    const blocks = content.map(blockOf).filter((b): b is Block => b !== null)
    // A local command answers with a `<synthetic>` message: its output, not Claude speaking.
    const prev = state.turns.at(-1)
    if (message.model === '<synthetic>') {
      const text = blocks.map((b) => (b.kind === 'text' ? b.text : '')).join('\n\n')
      const next = { ...state, model: modelSet(text) ?? state.model }
      // A change picked outside the composer already says so in its note.
      if (prev?.blocks[0]?.kind === 'note') return next
      if (prev?.role === 'user' && prev.blocks[0]?.kind === 'command') {
        return withTurn(next, id, (t) => ({ ...t, blocks: [{ kind: 'output', text }] }))
      }
    }
    return withTurn(state, id, (t) => ({ ...t, blocks }))
  }
  let next = state
  for (const raw of content) {
    const block = blockOf(raw)
    if (block?.kind === 'tool')
      next = editTool(next, block.id, (b) => ({ ...b, input: block.input }))
  }
  return next
}

function onUser(state: ChatState, message: Json): ChatState {
  const said = promptText(message.content)
  if (BASH_OUT.test(said)) return withShellOutput(state, said)
  const content = Array.isArray(message.content) ? message.content : []
  let next = state
  for (const raw of content) {
    const part = obj(raw)
    if (part.type !== 'tool_result') continue
    const result = {
      isError: part.is_error === true,
      text: resultText(part.content, num(part.logitMore)),
    }
    next = editTool(next, str(part.tool_use_id), (b) => ({ ...b, result }))
  }
  return next
}

/** A sub-agent's transcript line: one per content block, like the session's, joined back. */
function replayAgentLine(state: ChatState, parent: string, m: Json): ChatState {
  if (m.type !== 'assistant') return onAgentLine(state, parent, m)
  const message = obj(m.message)
  const content = Array.isArray(message.content) ? message.content : []
  const blocks = content.map(blockOf).filter((b): b is Block => b !== null)
  const own: ChatState = { ...initialChat, turns: state.agents[parent] ?? [] }
  const next = withTurn(own, str(message.id), (t) => ({ ...t, blocks: [...t.blocks, ...blocks] }))
  return { ...state, agents: { ...state.agents, [parent]: next.turns } }
}

function onAgentLine(state: ChatState, parent: string, m: Json): ChatState {
  if (m.type !== 'assistant' && m.type !== 'user') return state
  const own: ChatState = { ...initialChat, turns: state.agents[parent] ?? [] }
  const message = obj(m.message)
  const next = m.type === 'assistant' ? onAssistant(own, message) : onUser(own, message)
  if (next.turns === own.turns) return state
  return { ...state, agents: { ...state.agents, [parent]: next.turns } }
}

/** Folds one line of Claude Code's stdout (or the host's `logit_*` lines) into the chat. */
export function reduceLine(state: ChatState, line: string, now = Date.now()): ChatState {
  let m: Json
  try {
    m = obj(JSON.parse(line))
  } catch {
    return state
  }
  // A sub-agent's traffic goes to its own chat, under the call that started it.
  if (typeof m.parent_tool_use_id === 'string') return onAgentLine(state, m.parent_tool_use_id, m)
  switch (m.type) {
    case 'system': {
      if (m.subtype === 'init') {
        return {
          ...state,
          model: str(m.model) || null,
          sessionId: str(m.session_id) || null,
          status: 'idle',
        }
      }
      if (m.subtype === 'status' && m.status === 'requesting')
        return { ...state, compacting: false, status: 'working' }
      if (m.subtype === 'status') return { ...state, compacting: m.status === 'compacting' }
      if (m.subtype === 'compact_boundary') return compacted(state)
      const tasks = withTaskEvent(state.tasks, m)
      if (tasks) return { ...state, tasks }
      return state
    }
    case 'control_response': {
      const response = obj(m.response)
      // A stop Claude acknowledged with nothing running: no result will end it, this does.
      // What was still queued is never answered: it reads as the last prompts.
      if (str(response.request_id).startsWith(STOP) && state.stopping && state.tracks) {
        if (state.running) return state
        let turns = state.turns
        for (const turn of state.queued) turns = joinPrompt(turns, turn)
        return { ...state, pending: [], queued: [], status: 'idle', stopping: false, turns }
      }
      const answer = obj(response.response)
      // Given back, it leaves the queue; already taken (maybe unsaid), it joins the transcript.
      if (str(response.request_id).startsWith(UNQUEUE)) {
        const turn = state.queued.find((t) => UNQUEUE + t.id === response.request_id)
        const queued = state.queued.filter((t) => t !== turn)
        if (answer.cancelled === true || !turn) return { ...state, queued }
        return { ...state, queued, turns: joinPrompt(state.turns, turn) }
      }
      if (str(response.request_id).startsWith(USAGE)) {
        const usage = parseUsage(answer)
        if (!usage) return state
        // Measured just now: the meter shows it until the next answer measures again.
        const context = { added: usage.total, cached: 0, output: 0, window: usage.max }
        return { ...state, context, usage }
      }
      // The answer to `initialize`: Claude is ready before its first turn says so.
      const next = Array.isArray(answer.commands)
        ? { ...state, commands: parseCommands(answer.commands) }
        : state
      return next.status === 'starting' ? { ...next, status: 'idle' } : next
    }
    case 'stream_event': {
      return onStreamEvent({ ...state, status: 'working' }, obj(m.event))
    }
    case 'assistant': {
      return onAssistant(state, obj(m.message))
    }
    case 'command_lifecycle': {
      const tracked = { ...state, tracks: true }
      if (m.state !== 'started') return tracked
      return takePrompt({ ...tracked, running: true }, str(m.command_uuid))
    }
    case 'user': {
      return onUser(state, obj(m.message))
    }
    case 'control_request': {
      const request = obj(m.request)
      if (request.subtype !== 'can_use_tool') return state
      const permission: Permission = {
        description: str(request.description) || null,
        input: obj(request.input),
        requestId: str(m.request_id),
        suggestions: Array.isArray(request.permission_suggestions)
          ? request.permission_suggestions
          : [],
        toolName: str(request.tool_name),
        toolUseId: str(request.tool_use_id),
      }
      return { ...state, pending: [...state.pending, permission] }
    }
    case 'result': {
      // What a `!` command added to the conversation: no turn ran, nothing ends.
      if (m.num_turns === 0 && state.status !== 'working') return state
      const end = {
        costUsd: typeof m.total_cost_usd === 'number' ? m.total_cost_usd : 0,
        durationMs: typeof m.duration_ms === 'number' ? m.duration_ms : 0,
        stopped: state.stopping,
      }
      // A turn the user stopped, or one cut short to take a prompt sent meanwhile
      // (`aborted_*`), ends as `error_during_execution`: asked for, not a failure.
      const aborted = str(m.terminal_reason).startsWith('aborted_')
      const failed = !state.stopping && !aborted && (m.subtype !== 'success' || m.is_error === true)
      // A turn that went through clears what failed before it (a limit hit, then lifted).
      const errors = failed ? [...state.errors, str(m.result) || str(m.subtype)] : []
      const ended = withEnd(stopTools(withWindow(state, m.modelUsage)), state.turns.length, end)
      if (!state.tracks && state.queued.length > 0) {
        // A Claude that never says when it takes them: its next turn, all together.
        let turns = ended.turns
        for (const turn of state.queued) turns = joinPrompt(turns, turn)
        return {
          ...ended,
          errors,
          pending: [],
          queued: [],
          running: false,
          startedAt: now,
          status: 'working',
          stopping: false,
          turns,
        }
      }
      // What is still queued is Claude's next turn: its start moves it into the transcript.
      // Its clock starts now.
      const next = state.queued.length > 0
      return {
        ...ended,
        errors,
        pending: [],
        running: false,
        startedAt: next ? now : null,
        status: next ? 'working' : 'idle',
        stopping: false,
      }
    }
    case 'logit_stderr': {
      return { ...state, errors: [...state.errors, str(m.text)].slice(-20) }
    }
    case 'logit_exit': {
      // What was queued was never answered: it reads as the last prompts.
      const turns = [...state.turns, ...state.queued]
      return {
        ...state,
        pending: [],
        queued: [],
        running: false,
        startedAt: null,
        status: 'exited',
        stopping: false,
        turns,
      }
    }
    case 'logit_sent': {
      // What a window (or the phone) wrote to Claude: its prompts and answers.
      const sent = obj(m.message)
      if (sent.type === 'control_response')
        return resolvePermission(state, str(obj(sent.response).request_id))
      // `shouldQuery: false`: what the app told Claude on the side, never a prompt.
      if (sent.type !== 'user' || sent.shouldQuery === false) return state
      if ([...state.turns, ...state.queued].some((t) => t.id === sent.uuid)) return state
      const { content } = obj(sent.message)
      const [text, images] = [promptText(content), imagesOf(content)]
      if (text === '' && images.length === 0) return state
      return sendTurn(state, text, str(sent.uuid) || `u${state.turns.length}`, images)
    }
    default: {
      return state
    }
  }
}

/** The turn is over: a tool call still without its result will never get one. */
function stopTools(state: ChatState): ChatState {
  const open = (b: Block) => b.kind === 'tool' && b.result === undefined && b.stopped !== true
  if (!state.turns.some((t) => t.blocks.some(open))) return state
  return {
    ...state,
    turns: state.turns.map((t) =>
      t.blocks.some(open)
        ? { ...t, blocks: t.blocks.map((b) => (open(b) ? { ...b, stopped: true } : b)) }
        : t
    ),
  }
}

const isNote = (turn: Turn | undefined) => turn?.blocks[0]?.kind === 'note'

/** Marks the exchange that ends before turn `upto` as over: on its last turn, notes aside. */
function withEnd(state: ChatState, upto: number, end: TurnEnd): ChatState {
  let at = Math.min(upto, state.turns.length) - 1
  while (at >= 0 && isNote(state.turns[at])) at--
  const turn = state.turns[at]
  return turn ? { ...state, turns: state.turns.with(at, { ...turn, end }) } : state
}

/** The model `/model` switched to, from what it printed ("Set model to Sonnet 5.5"). */
export function modelSet(text: string): string | null {
  const m = /^Set model to (.+)$/m.exec(text.replaceAll('*', ''))
  const name = m?.[1]?.replace(/\s*\(.*\)\s*$/, '').trim() ?? ''
  return name === '' ? null : name
}

// What Claude Code writes in the transcript when Esc stopped a turn.
const INTERRUPTED = /^\[Request interrupted by user/
// `logit-note`: what the app told Claude of the user's actions (`appNote`), never drawn.
const HARNESS_TEXT = /^<(command-|local-command-|system-reminder|bash-|logit-note)/
const COMMAND_NAME = /<command-name>\/?([^<]+)<\/command-name>/
const COMMAND_ARGS = /<command-args>([\s\S]*?)<\/command-args>/
const STDOUT = /<local-command-stdout>([\s\S]*?)<\/local-command-stdout>/
// oxlint-disable-next-line no-control-regex -- terminal colours in what a command printed
const ANSI = /\u001B\[[\d;]*m/g

/** How the transcript records a command and what it printed, as the chat shows them. */
function harnessTurn(state: ChatState, text: string, id: string): ChatState {
  const typed = BASH_IN.exec(text)?.[1]
  if (typed !== undefined) {
    const shell = addShellTurn(state, unescapeRow(typed).trim(), id)
    return BASH_OUT.test(text) ? withShellOutput(shell, text) : shell
  }
  if (BASH_OUT.test(text)) return withShellOutput(state, text)
  const name = COMMAND_NAME.exec(text)?.[1]
  if (name !== undefined) {
    const args = (COMMAND_ARGS.exec(text)?.[1] ?? '').trim()
    const turn: Turn = { blocks: [{ args, kind: 'command', name }], id, role: 'user' }
    return { ...state, turns: [...state.turns, turn] }
  }
  const out = (STDOUT.exec(text)?.[1] ?? '').replaceAll(ANSI, '').trim()
  if (out === '') return state
  const turn: Turn = { blocks: [{ kind: 'output', text: out }], id, role: 'assistant' }
  return { ...state, model: modelSet(out) ?? state.model, turns: [...state.turns, turn] }
}

/** The images of a user message's content (not those inside a tool's result). */
function imagesOf(content: unknown): Image[] {
  if (!Array.isArray(content)) return []
  return content.flatMap((raw) => {
    const part = obj(raw)
    const source = obj(part.source)
    if (part.type !== 'image' || source.type !== 'base64') return []
    return [{ data: str(source.data), mediaType: str(source.media_type) }]
  })
}

function promptText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((part) => (obj(part).type === 'text' ? str(obj(part).text) : ''))
    .filter((t) => t !== '')
    .join('\n')
}

/**
 * A chat rebuilt from the transcript Claude Code keeps on disk, for a tab reopened after a
 * restart: the prompts, the answers, the tool calls with their results. The transcript
 * writes one line per content block, so blocks of one message are joined back.
 */
export function replayTranscript(lines: readonly string[]): ChatState {
  let state = initialChat
  // The exchange being read: when its prompt was written, when its last line was, and
  // whether Esc stopped it. Each ends where the next prompt starts; its cost is unknown.
  let open = false
  let [start, last] = [Number.NaN, Number.NaN]
  let stopped = false
  const close = (s: ChatState, upto: number) => {
    const durationMs = Number.isNaN(last - start) ? 0 : Math.max(0, last - start)
    return open ? withEnd(s, upto, { costUsd: 0, durationMs, stopped }) : s
  }
  for (const line of lines) {
    let m: Json
    try {
      m = obj(JSON.parse(line))
    } catch {
      continue
    }
    if (typeof m.logitAgent === 'string') {
      state = replayAgentLine(state, m.logitAgent, m)
      continue
    }
    // The compaction's summary is Claude's memory, not a prompt anyone typed.
    if (m.isSidechain === true || m.isMeta === true || m.isCompactSummary === true) continue
    const message = obj(m.message)
    const uuid = str(m.uuid) || `u${state.turns.length}`
    const before = state.turns.length
    if (m.type === 'system' && m.subtype === 'local_command') {
      state = harnessTurn(state, str(m.content), uuid)
    } else if (m.type === 'system' && m.subtype === 'compact_boundary') {
      state = compacted(state)
    } else if (m.type === 'logit_note') {
      state = addNote(state, str(m.text), uuid)
    } else if (m.type === 'assistant') {
      const id = str(message.id)
      const content = Array.isArray(message.content) ? message.content : []
      const blocks = content.map(blockOf).filter((b): b is Block => b !== null)
      state = withTurn(withUsage(state, message.usage), id, (t) => ({
        ...t,
        blocks: [...t.blocks, ...blocks],
      }))
    } else if (m.type === 'user') {
      const text = promptText(message.content)
      if (INTERRUPTED.test(text)) stopped = true
      else if (HARNESS_TEXT.test(text)) state = harnessTurn(state, text, uuid)
      else {
        const images = imagesOf(message.content)
        if (text !== '' || images.length > 0) state = addUserTurn(state, text, uuid, images)
      }
      state = onUser(state, message)
    }
    const ts = Date.parse(str(m.timestamp))
    if (state.turns.length > before && state.turns.at(-1)?.role === 'user') {
      state = close(state, before)
      open = true
      start = ts
      stopped = false
    }
    if (!Number.isNaN(ts)) last = ts
  }
  // The process that wrote it is gone: what it left running was stopped.
  state = close(stopTools(state), state.turns.length)
  const agents = Object.fromEntries(
    Object.entries(state.agents).map(([id, turns]) => [id, stopTools({ ...state, turns }).turns])
  )
  state = { ...state, agents }
  // Shown at once, ready for a prompt: Claude resumes behind it (a prompt waits for it).
  return { ...state, sessionId: null, status: 'idle' }
}

/** The local echo of what the user sent, shown before Claude answers. */
export function addUserTurn(
  state: ChatState,
  text: string,
  id: string,
  images: readonly Image[] = []
): ChatState {
  const command = images.length === 0 ? parseCommand(text) : null
  const pictures = images.map((image): Block => ({ kind: 'image', ...image }))
  let blocks: Block[] = pictures
  if (command) blocks = [{ kind: 'command', ...command }]
  else if (text !== '') blocks = [...pictures, { kind: 'text', text }]
  return {
    ...state,
    status: 'working',
    turns: [...state.turns, { blocks, id, role: 'user' }],
  }
}

const isText = (t: Turn) => t.blocks.every((b) => b.kind === 'text')
const textOf = (t: Turn) => t.blocks.map((b) => (b.kind === 'text' ? b.text : '')).join('')

/**
 * Prompts Claude took together read as one: a text prompt joins the prompt just before it
 * when nothing answered that one yet. A command stays on its own, as Claude runs it.
 */
export function joinPrompt(turns: Turn[], turn: Turn): Turn[] {
  const last = turns.at(-1)
  if (last?.role !== 'user' || last.end || !isText(last) || !isText(turn)) return [...turns, turn]
  const text = `${textOf(last)}\n\n${textOf(turn)}`
  return [...turns.slice(0, -1), { ...last, blocks: [{ kind: 'text', text }] }]
}

/** Claude started a queued prompt (`command_lifecycle`, by uuid): it joins the transcript. */
function takePrompt(state: ChatState, uuid: string): ChatState {
  const turn = state.queued.find((t) => t.id === uuid)
  if (!turn) return state
  const queued = state.queued.filter((t) => t !== turn)
  return { ...state, queued, status: 'working', turns: joinPrompt(state.turns, turn) }
}

/** A prompt sent: in the transcript, or queued while Claude works on the one before. */
export function sendTurn(
  state: ChatState,
  text: string,
  id: string,
  images: readonly Image[] = []
): ChatState {
  // A new try clears the last error. `/model`, `/effort` may never say they started: unqueued.
  if (state.status !== 'working' || /^\/(model|effort)\b/.test(text))
    return { ...addUserTurn(state, text, id, images), errors: [] }
  const turn = addUserTurn(state, text, id, images).turns.at(-1) as Turn
  return { ...state, queued: [...state.queued, turn] }
}

/**
 * A model or effort picked outside the composer: one faint line, no bubble. Claude's own
 * answer to it (a `<synthetic>` output) is then dropped; a second change of the same kind
 * replaces the line.
 */
export function addNote(state: ChatState, text: string, id: string): ChatState {
  const kind = text.split(' → ')[0] ?? text
  const last = state.turns.at(-1)
  const block = last?.blocks[0]
  const turns =
    block?.kind === 'note' && block.text.startsWith(`${kind} → `)
      ? state.turns.slice(0, -1)
      : state.turns
  return {
    ...state,
    turns: [...turns, { blocks: [{ kind: 'note', text }], id, role: 'assistant' }],
  }
}

export function resolvePermission(state: ChatState, requestId: string): ChatState {
  return { ...state, pending: state.pending.filter((p) => p.requestId !== requestId) }
}

// Lines for Claude Code's stdin.

export const initializeLine = (requestId: string) =>
  JSON.stringify({
    request: { subtype: 'initialize' },
    request_id: requestId,
    type: 'control_request',
  })

/** The request ids of stops, so their acknowledgement is told from other answers. */
export const STOP = 'stop-'

export const interruptLine = (requestId: string) =>
  JSON.stringify({
    request: { subtype: 'interrupt' },
    request_id: requestId,
    type: 'control_request',
  })

/** Request ids that take back a queued prompt: the prefix, then the prompt's uuid. */
export const UNQUEUE = 'unqueue-'

/**
 * Takes back a prompt Claude has queued but not started; its answer says `cancelled`. Once
 * Claude started it (or folded it into the running turn) it stays.
 */
export const unqueueLine = (uuid: string) =>
  JSON.stringify({
    request: { message_uuid: uuid, subtype: 'cancel_async_message' },
    request_id: `${UNQUEUE}${uuid}`,
    type: 'control_request',
  })

/** `uuid` comes back on Claude's `command_lifecycle` events as it queues and starts it. */
export const userLine = (
  text: string,
  sessionId: string | null,
  uuid?: string,
  images: readonly Image[] = []
) =>
  JSON.stringify({
    message: {
      content: [
        ...images.map((i) => ({
          source: { data: i.data, media_type: i.mediaType, type: 'base64' },
          type: 'image',
        })),
        ...(text === '' ? [] : [{ text, type: 'text' }]),
      ],
      role: 'user',
    },
    parent_tool_use_id: null,
    session_id: sessionId ?? '',
    type: 'user',
    ...(uuid !== undefined && { uuid }),
  })

export { isQuestionCall, type Question, questionsOf } from './questions'

/**
 * The answer to a permission. AskUserQuestion's picks go back in its input, as `answers`
 * keyed by question text (several labels joined by ", "): Claude reads them from there.
 */
export function permissionLine(
  p: Permission,
  answer: 'allow' | 'always' | 'deny',
  answers?: Record<string, string>
) {
  const response =
    answer === 'deny'
      ? { behavior: 'deny', message: 'The user declined this action.' }
      : {
          behavior: 'allow',
          updatedInput: answers ? { ...p.input, answers } : p.input,
          ...(answer === 'always' ? { updatedPermissions: p.suggestions } : {}),
        }
  return JSON.stringify({
    response: { request_id: p.requestId, response, subtype: 'success' },
    type: 'control_response',
  })
}

/** One line saying what a tool call does, for its collapsed row. */
const rel = (path: string, cwd: string) =>
  path.startsWith(`${cwd}/`) ? path.slice(cwd.length + 1) : path

export function toolSummary(name: string, input: Record<string, unknown>, cwd: string): string {
  const pick = {
    AskUserQuestion: Array.isArray(input.questions) ? str(obj(input.questions[0]).question) : '',
    Bash: str(input.command),
    Edit: rel(str(input.file_path), cwd),
    Glob: str(input.pattern),
    Grep: str(input.pattern),
    MultiEdit: rel(str(input.file_path), cwd),
    NotebookEdit: rel(str(input.notebook_path), cwd),
    Read: rel(str(input.file_path), cwd),
    Task: str(input.description),
    WebFetch: str(input.url),
    WebSearch: str(input.query),
    Write: rel(str(input.file_path), cwd),
  }[name]
  if (pick !== undefined) return pick
  if (name === SHOW_TOOL && Array.isArray(input.blocks)) return plural(input.blocks.length, 'block')
  const first = Object.values(input).find((v) => typeof v === 'string')
  return typeof first === 'string' ? first : ''
}

// The transcript as it reads: exchanges, their tool calls folded into one row.

/** A block with a key that stays the same while it streams and once it is folded. */
export interface Keyed {
  key: string
  block: Block
}

export type Item =
  /** Shown as it is: the answer, a streaming message, a command's output, a note. */
  | ({ kind: 'block' } & Keyed)
  /** One row for a run of work. Its last `shown` blocks stay visible while it is folded. */
  | { kind: 'group'; key: string; blocks: Keyed[]; shown: number }

/** A prompt and every assistant turn up to the next one. */
export interface Exchange {
  key: string
  user: Turn | null
  /** Every assistant block, in order, for the footer's file chips. */
  blocks: Block[]
  items: Item[]
  end: TurnEnd | null
  live: boolean
  /** What its Copy copies: the answer, or what a command printed. */
  answer: string
}

const shownBlock = (b: Block) =>
  b.kind !== 'command' && (b.kind !== 'thinking' || b.text.trim() !== '')

/** A call that starts a sub-agent: shown as its own card, never folded into a group. */
const AGENT_TOOLS = new Set(['Agent', 'Task'])

export const isAgentCall = (b: Block): b is Block & { kind: 'tool' } =>
  b.kind === 'tool' && AGENT_TOOLS.has(b.name)

const FILE_TOOLS = new Set(['Edit', 'MultiEdit', 'NotebookEdit', 'Write'])

/** A call that writes a file: it shows as its own badge, never folded with the rest. */
export const isFileEdit = (b: Block): b is Block & { kind: 'tool' } =>
  b.kind === 'tool' && FILE_TOOLS.has(b.name)

/**
 * Agent calls, file writes, questions (a card, then its answer) and shown blocks stand apart
 * from the work.
 */
const standsApart = (b: Block) => isAgentCall(b) || isFileEdit(b) || isQuestionCall(b) || isShown(b)

/** A sub-agent, as its card and its own chat show it. */
export interface AgentRun {
  call: Block & { kind: 'tool' }
  /** Claude Code's task for it, once it said so: what stopping it takes. */
  task: Task | null
  /** What it was asked to do, in a few words (its call's `description`). */
  title: string
  /** Its kind (`subagent_type`), `Agent` when not given. */
  kind: string
  running: boolean
  /** Its own chat: the prompt it was given, then what it did. */
  chat: ChatState
}

/**
 * A call that runs a sub-agent: an `Agent` call, or a `SendMessage` that resumed one (Claude
 * Code then runs it as a task of that call, its lines under that call's id).
 */
const runsAgent = (state: Pick<ChatState, 'tasks'>, b: Block): b is Block & { kind: 'tool' } =>
  b.kind === 'tool' &&
  (AGENT_TOOLS.has(b.name) || (b.name === 'SendMessage' && b.id in state.tasks))

/** The sub-agent started by call `id`, or null when there is no such call. */
export function agentRun(state: ChatState, id: string): AgentRun | null {
  const blocks = state.turns.flatMap((t) => t.blocks)
  return agentRunIn(blocks, state, id)
}

/** `agentRun`, looking for the call among `blocks` only (an exchange's, say). */
export function agentRunIn(
  blocks: readonly Block[],
  state: Pick<ChatState, 'agents' | 'tasks'>,
  id: string
): AgentRun | null {
  const call = blocks.find((b): b is Block & { kind: 'tool' } => runsAgent(state, b) && b.id === id)
  if (!call) return null
  const resumed = call.name === 'SendMessage'
  // Claude Code's task events know best: a sub-agent outlives the turn that started it.
  const task = state.tasks[id]
  const running = task
    ? task.status === 'running'
    : call.result === undefined && call.stopped !== true
  const prompt: Turn = {
    blocks: [{ kind: 'text', text: str(resumed ? call.input.message : call.input.prompt) }],
    id: `${id}:prompt`,
    role: 'user',
  }
  const turns = [prompt, ...(state.agents[id] ?? [])]
  return {
    call,
    chat: { ...initialChat, startedAt: null, status: running ? 'working' : 'idle', turns },
    kind: str(call.input.subagent_type) || 'Agent',
    running,
    task: task ?? null,
    title: str(resumed ? call.input.summary : call.input.description) || 'Sub-agent',
  }
}

/** The sub-agents still at work, in the order they started. */
export function runningAgents(state: ChatState): AgentRun[] {
  // Looked up among the calls only: a long chat is walked once, not once per call.
  const calls = state.turns.flatMap((t) => t.blocks).filter((b) => runsAgent(state, b))
  return calls
    .map((b) => agentRunIn(calls, state, b.id))
    .filter((a): a is AgentRun => a?.running === true)
}

/** Folds an exchange's blocks: runs of work become groups; `apart` blocks stay out. */
function fold(blocks: Keyed[], apart: (k: Keyed, i: number) => boolean): Item[] {
  const items: Item[] = []
  let run: Keyed[] = []
  const flush = () => {
    const first = run[0]
    if (first) items.push({ blocks: run, key: `g:${first.key}`, kind: 'group', shown: 0 })
    run = []
  }
  for (const [i, k] of blocks.entries()) {
    if (
      apart(k, i) ||
      standsApart(k.block) ||
      k.block.kind === 'text' ||
      k.block.kind === 'output' ||
      k.block.kind === 'note'
    ) {
      flush()
      items.push({ kind: 'block', ...k })
    } else run.push(k)
  }
  flush()
  return items
}

/**
 * The collapse rule. Every message Claude writes stays in the thread; the work between two
 * messages (tools, thoughts) folds into one row. Live: the work folds as it goes (the live line says what the newest tool does), except
 * a tool whose permission is asked, and the message being written after it.
 */
function itemsOf(blocks: Keyed[], live: boolean, asked: ReadonlySet<string>): Item[] {
  if (!live) return fold(blocks, () => false)
  const tool = blocks.findLastIndex((k) => k.block.kind === 'tool')
  const newest = blocks[tool]
  const tail = blocks.slice(tool + 1).filter((k) => k.block.kind === 'text')
  const items = fold(blocks.slice(0, Math.max(tool, 0)), () => false)
  if (newest && standsApart(newest.block)) items.push({ kind: 'block', ...newest })
  else if (newest) {
    // The live line says what it does; a question about it shows it, to answer it.
    const shown = newest.block.kind === 'tool' && asked.has(newest.block.id) ? 1 : 0
    const group = items.at(-1)
    if (group?.kind === 'group')
      items[items.length - 1] = { ...group, blocks: [...group.blocks, newest], shown }
    else items.push({ blocks: [newest], key: `g:${newest.key}`, kind: 'group', shown })
  }
  return [...items, ...tail.map((k): Item => ({ kind: 'block', ...k }))]
}

/** A tool call still waiting: for its result, or for an answer to its permission. */
const openTool = (b: Block, asked: ReadonlySet<string>) =>
  b.kind === 'tool' && b.stopped !== true && (b.result === undefined || asked.has(b.id))

/**
 * The turns as exchanges. A note stands alone; `working` makes the last one live, and so
 * does a tool still waiting (on its result, or on `asked`: the tool ids of pending questions).
 */
export function exchanges(
  turns: readonly Turn[],
  working: boolean,
  asked: ReadonlySet<string> = new Set()
): Exchange[] {
  const runs: Turn[][] = []
  for (const [i, turn] of turns.entries()) {
    const run = runs.at(-1)
    if (run && turn.role !== 'user' && !isNote(turn) && !isNote(turns[i - 1])) run.push(turn)
    else runs.push([turn])
  }
  return runs.map((run, i) => {
    const first = run[0] as Turn
    const user = first.role === 'user' ? first : null
    const said = run.filter((t) => t.role === 'assistant')
    const keyed = said.flatMap((t) =>
      t.blocks.flatMap((block, at) => (shownBlock(block) ? [{ block, key: `${t.id}:${at}` }] : []))
    )
    const end = run.findLast((t) => t.end !== undefined)?.end ?? null
    const live =
      (working && i === runs.length - 1 && end === null) ||
      keyed.some((k) => openTool(k.block, asked))
    const texts = (kind: Block['kind']) =>
      keyed.flatMap((k) => (k.block.kind === kind && 'text' in k.block ? [k.block.text] : []))
    const answer = texts('text').at(-1) ?? texts('output').join('\n\n')
    return {
      answer: answer.trim(),
      blocks: keyed.map((k) => k.block),
      end,
      items: itemsOf(keyed, live, asked),
      key: first.id,
      live,
      user,
    }
  })
}

/** What a tool's row icon says it did. */
export type ToolKind = 'read' | 'bash' | 'edit' | 'web' | 'agent' | 'thinking'

export function toolKind(block: Block): ToolKind | null {
  if (block.kind === 'thinking') return 'thinking'
  if (block.kind !== 'tool') return null
  const kinds: Record<string, ToolKind> = {
    Agent: 'agent',
    Bash: 'bash',
    Edit: 'edit',
    Glob: 'read',
    Grep: 'read',
    LS: 'read',
    MultiEdit: 'edit',
    NotebookEdit: 'edit',
    Read: 'read',
    Task: 'agent',
    WebFetch: 'web',
    WebSearch: 'web',
    Write: 'edit',
  }
  return kinds[block.name] ?? null
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** What one kind of work adds to a group's sentence, from its calls. */
const CLAUSES: Record<string, (calls: Block[]) => string> = {
  agent: (c) => `ran ${plural(c.length, 'agent')}`,
  bash: (c) => `ran ${plural(c.length, 'command')}`,
  edit: (c) => `edited ${plural(distinctPaths(c), 'file')}`,
  other: (c) => `used ${plural(c.length, 'other tool')}`,
  read: (c) => `read ${plural(distinctPaths(c), 'file')}`,
  search: () => 'searched the code',
  web: () => 'searched the web',
}

const pathOf = (b: Block) =>
  b.kind === 'tool' ? str(b.input.file_path) || str(b.input.notebook_path) || b.id : ''
const distinctPaths = (calls: Block[]) => new Set(calls.map(pathOf)).size

/** The clause a tool call counts under: Glob and Grep search, Read reads. */
function clauseOf(b: Block): string {
  if (b.kind !== 'tool') return ''
  if (b.name === 'Glob' || b.name === 'Grep' || b.name === 'LS') return 'search'
  return toolKind(b) ?? 'other'
}

/**
 * A group row's label, as a sentence of what was done ("Read 6 files, ran 4 commands"), in
 * the order it was first done; its failures apart.
 */
export function groupSummary(blocks: readonly Block[]) {
  const tools = blocks.filter((b) => b.kind === 'tool')
  const byClause = new Map<string, Block[]>()
  for (const b of tools) {
    const clause = clauseOf(b)
    byClause.set(clause, [...(byClause.get(clause) ?? []), b])
  }
  const said = [...byClause].map(([clause, calls]) => CLAUSES[clause]?.(calls) ?? '')
  const messages = blocks.filter((b) => b.kind === 'text').length
  let label = said.join(', ')
  if (label === '') label = messages > 0 ? plural(messages, 'message') : 'Thought'
  return {
    failed: tools.filter((b) => b.result?.isError === true).length,
    label: label.charAt(0).toUpperCase() + label.slice(1),
  }
}

/** What a running tool is doing, for the live line: a verb, and what it acts on. */
const STEP: Record<string, string> = {
  Agent: 'Running an agent',
  Bash: 'Running',
  Edit: 'Editing',
  Glob: 'Searching for',
  Grep: 'Searching for',
  MultiEdit: 'Editing',
  NotebookEdit: 'Editing',
  Read: 'Reading',
  [SHOW_TOOL]: 'Showing',
  Task: 'Running an agent',
  WebFetch: 'Fetching',
  WebSearch: 'Searching the web for',
  Write: 'Writing',
}

/**
 * What Claude is doing now, for the live line under the transcript: the tool it runs and on
 * what ("Reading src/app.tsx"), or that it thinks, or works.
 */
export function liveStep(state: ChatState, cwd: string): { verb: string; target: string } {
  if (state.stopping) return { target: '', verb: 'Stopping' }
  if (state.compacting) return { target: '', verb: 'Compacting the conversation' }
  if (state.status === 'starting') return { target: '', verb: 'Starting Claude' }
  const last = state.turns.at(-1)
  const block = last?.role === 'assistant' ? last.blocks.at(-1) : undefined
  if (block?.kind === 'thinking') return { target: '', verb: 'Thinking' }
  if (block?.kind === 'tool' && block.result === undefined && block.stopped !== true) {
    const verb = STEP[block.name]
    if (verb === undefined) return { target: '', verb: `Using ${block.name}` }
    const target =
      block.name === 'Agent' || block.name === 'Task' || block.name === SHOW_TOOL
        ? ''
        : toolSummary(block.name, block.input, cwd)
    return { target: target.split('\n')[0] ?? '', verb }
  }
  return { target: '', verb: 'Working' }
}

export interface ChangedFile {
  /** Relative to the workspace when inside it. */
  path: string
  added: number
  removed: number
}

const lineCount = (v: unknown) => {
  const text = str(v)
  return text === '' ? 0 : text.replace(/\n$/, '').split('\n').length
}

/** The files an exchange's Edit, Write, MultiEdit and NotebookEdit calls changed, by path. */
export function changedFiles(blocks: readonly Block[], cwd: string): ChangedFile[] {
  const files = new Map<string, ChangedFile>()
  for (const b of blocks) {
    if (b.kind !== 'tool' || b.result?.isError === true) continue
    const { input, name } = b
    let counts: [number, number] | null = null
    if (name === 'Edit') counts = [lineCount(input.new_string), lineCount(input.old_string)]
    else if (name === 'Write') counts = [lineCount(input.content), 0]
    else if (name === 'NotebookEdit') counts = [lineCount(input.new_source), 0]
    else if (name === 'MultiEdit' && Array.isArray(input.edits)) {
      const edits = input.edits.map(obj)
      counts = [
        edits.reduce((n, e) => n + lineCount(e.new_string), 0),
        edits.reduce((n, e) => n + lineCount(e.old_string), 0),
      ]
    }
    const path = rel(str(input.file_path) || str(input.notebook_path), cwd)
    if (counts === null || path === '') continue
    const file = files.get(path) ?? { added: 0, path, removed: 0 }
    files.set(path, { ...file, added: file.added + counts[0], removed: file.removed + counts[1] })
  }
  return [...files.values()]
}

/** Every block of a chat, in order. */
export const blocksOf = (state: ChatState): Block[] => state.turns.flatMap((t) => t.blocks)

/** "12s", "2m 4s", "1h 3m". */
export function formatDuration(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${s % 60}s`
  return `${Math.floor(m / 60)}h ${m % 60}m`
}
