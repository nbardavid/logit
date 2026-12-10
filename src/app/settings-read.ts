import { invoke } from '@tauri-apps/api/core'

import type { SettingValue } from '../settings/schema'

export interface SettingsRead {
  path: string
  settings: Record<string, SettingValue>
}

/** The last settings read, kept for the window's life: Settings opens on it, never empty. */
let last: SettingsRead | null = null

export const lastSettings = () => last
/** A setting changed in Settings: the next opening shows it. */
export const keepSetting = (id: string, value: SettingValue | null) => {
  if (last === null) return
  const settings = { ...last.settings }
  if (value === null) delete settings[id]
  else settings[id] = value
  last = { ...last, settings }
}

let reading: Promise<SettingsRead> | null = null

/** Reads settings.json, keeping what it read; callers at the same moment share one read. */
export const readSettings = async () => {
  reading ??= invoke<SettingsRead>('read_settings')
    .then((read) => {
      last = read
      return read
    })
    .finally(() => {
      reading = null
    })
  return reading
}
