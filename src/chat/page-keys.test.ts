import { expect, test } from 'bun:test'

import { type KeyPress, pageKey } from './page-keys'

const press = (key: string, more: Partial<KeyPress> = {}): KeyPress => ({
  altKey: false,
  code: '',
  ctrlKey: false,
  key,
  keyCode: 0,
  metaKey: false,
  shiftKey: false,
  ...more,
})

test('letters type, ⌥ characters type without ⌥', () => {
  expect(pageKey(press('a'))).toEqual({ command: '', kind: 'key', modifiers: 0, text: 'a' })
  expect(pageKey(press('[', { altKey: true }))).toMatchObject({ modifiers: 0, text: '[' })
  expect(pageKey(press('A', { shiftKey: true }))).toMatchObject({ modifiers: 8, text: 'A' })
  expect(pageKey(press('Enter'))).toMatchObject({ text: '\r' })
  expect(pageKey(press('Tab'))).toMatchObject({ kind: 'key', text: '' })
})

test('the editing keys of a Mac', () => {
  expect(pageKey(press('a', { metaKey: true }))).toMatchObject({ command: 'selectAll' })
  expect(pageKey(press('Z', { metaKey: true, shiftKey: true }))).toMatchObject({ command: 'redo' })
  expect(pageKey(press('Backspace', { altKey: true }))).toMatchObject({
    command: 'deleteWordBackward',
  })
  expect(pageKey(press('Backspace', { shiftKey: true }))).toMatchObject({
    command: 'deleteBackward',
  })
  expect(pageKey(press('ArrowLeft', { altKey: true, shiftKey: true }))).toMatchObject({
    command: 'moveWordLeftAndModifySelection',
  })
})

test('copy, cut, paste and reload', () => {
  expect(pageKey(press('c', { metaKey: true }))).toEqual({ cut: false, kind: 'copy' })
  expect(pageKey(press('x', { metaKey: true }))).toEqual({ cut: true, kind: 'copy' })
  expect(pageKey(press('v', { metaKey: true }))).toEqual({ kind: 'paste' })
  expect(pageKey(press('r', { metaKey: true }))).toEqual({ kind: 'reload' })
})

test("the app's shortcuts and dead keys are left alone", () => {
  for (const key of ['w', 't', 'n', 'p', '1', '0', 'g'])
    expect(pageKey(press(key, { metaKey: true }))).toEqual({ kind: 'leave' })
  expect(pageKey(press('ArrowUp', { altKey: true, metaKey: true }))).toEqual({ kind: 'leave' })
  expect(pageKey(press('Tab', { ctrlKey: true }))).toEqual({ kind: 'leave' })
  expect(pageKey(press('1', { ctrlKey: true }))).toEqual({ kind: 'leave' })
  expect(pageKey(press('Dead'))).toEqual({ kind: 'leave' })
})
