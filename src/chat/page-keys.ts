// The keyboard in a page drawn by Chrome (src-tauri/src/chrome.rs): what a key becomes there,
// and which combinations stay the app's.

export interface KeyPress {
  key: string
  code: string
  keyCode: number
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  repeat?: boolean
}

/** Chrome's own bits for the held keys. */
export const heldKeys = (e: Pick<KeyPress, 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>) =>
  (e.altKey ? 1 : 0) + (e.ctrlKey ? 2 : 0) + (e.metaKey ? 4 : 0) + (e.shiftKey ? 8 : 0)

/** What macOS makes of the editing keys: Chrome is told, it does not read them itself. */
const EDITING: Record<string, string> = {
  'alt+ArrowLeft': 'moveWordLeft',
  'alt+ArrowRight': 'moveWordRight',
  'alt+Backspace': 'deleteWordBackward',
  'alt+Delete': 'deleteWordForward',
  'ArrowDown': 'moveDown',
  'ArrowLeft': 'moveLeft',
  'ArrowRight': 'moveRight',
  'ArrowUp': 'moveUp',
  'Backspace': 'deleteBackward',
  'ctrl+a': 'moveToBeginningOfParagraph',
  'ctrl+d': 'deleteForward',
  'ctrl+e': 'moveToEndOfParagraph',
  'ctrl+k': 'deleteToEndOfParagraph',
  'Delete': 'deleteForward',
  'meta+a': 'selectAll',
  'meta+ArrowDown': 'moveToEndOfDocument',
  'meta+ArrowLeft': 'moveToLeftEndOfLine',
  'meta+ArrowRight': 'moveToRightEndOfLine',
  'meta+ArrowUp': 'moveToBeginningOfDocument',
  'meta+Backspace': 'deleteToBeginningOfLine',
  'meta+shift+z': 'redo',
  'meta+z': 'undo',
}

/** The editing command of a key, '' for none; ⇧ with an arrow selects on the way. */
function commandOf(e: KeyPress): string {
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key
  const held = `${e.altKey ? 'alt+' : ''}${e.ctrlKey ? 'ctrl+' : ''}${e.metaKey ? 'meta+' : ''}`
  const plain = EDITING[held + key]
  if (!e.shiftKey) return plain ?? ''
  if (key.startsWith('Arrow') && plain !== undefined) return `${plain}AndModifySelection`
  return EDITING[`${held}shift+${key}`] ?? (held === '' ? (plain ?? '') : '')
}

export type PageKey =
  /** The app's own shortcut, or a dead key being composed: left alone. */
  | { kind: 'leave' }
  /** ⌘V: the paste event that follows carries the words. */
  | { kind: 'paste' }
  | { kind: 'copy'; cut: boolean }
  | { kind: 'reload' }
  | { kind: 'key'; text: string; command: string; modifiers: number }

/** What a key pressed in the page does. */
export function pageKey(e: KeyPress): PageKey {
  // An accent on its way (`Dead`, 229): the words come once composed.
  if (e.key === 'Dead' || e.key === 'Process' || e.keyCode === 229) return { kind: 'leave' }
  const command = commandOf(e)
  if (e.metaKey) {
    const key = e.key.toLowerCase()
    if (!e.altKey && !e.ctrlKey && !e.shiftKey) {
      if (key === 'c' || key === 'x') return { cut: key === 'x', kind: 'copy' }
      if (key === 'v') return { kind: 'paste' }
      if (key === 'r') return { kind: 'reload' }
    }
    if (command === '' && key !== 'enter' && key !== 'meta') return { kind: 'leave' }
  } else if (e.ctrlKey && command === '' && e.key !== 'Control') return { kind: 'leave' }
  const typed = e.key.length === 1 && !e.metaKey && !e.ctrlKey
  // ⌥ made the character already: the page is told the character, not ⌥.
  const modifiers = heldKeys(typed ? { ...e, altKey: false } : e)
  const enter = e.key === 'Enter' ? '\r' : ''
  const text = typed ? e.key : enter
  return { command, kind: 'key', modifiers, text }
}
