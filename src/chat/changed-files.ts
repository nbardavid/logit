// The files an exchange changed, for its footer.
import type { Block } from './model'

type Json = Record<string, unknown>

const obj = (v: unknown): Json => (typeof v === 'object' && v !== null ? (v as Json) : {})
const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** A path as the workspace says it: relative when inside it. */
export const rel = (path: string, cwd: string) =>
  path.startsWith(`${cwd}/`) ? path.slice(cwd.length + 1) : path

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
