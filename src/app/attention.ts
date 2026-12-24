// How a chat that finished or asks something gets heard: a sound (the aimux TUI's three,
// played by the window itself) and, with the window in the back, a system notification.
// Everything here fails quietly; a sound that cannot play is a silent one.
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from '@tauri-apps/plugin-notification'

import bell from '../assets/sounds/bell.wav'
import ding from '../assets/sounds/ding.wav'
import plane from '../assets/sounds/plane.wav'
import { effectiveValue, rowById, type SettingValue } from '../settings/schema'
import { readSettings } from './settings-read'

const FILES: Record<string, string> = { Bell: bell, Ding: ding, Plane: plane }

/** No more than one sound in this window, however many chats finish at once. */
const THROTTLE_MS = 700

/** Whether enough time has passed since the last sound. */
export function shouldPlayNow(now: number, previous: number): boolean {
  return now - previous >= THROTTLE_MS
}

let lastPlayedAt = Number.NEGATIVE_INFINITY

// Through Web Audio: an `<audio>` element holds the window for a tenth of a second as it starts,
// right when the chat's end is drawn.
const RATE = 44_100
let player: AudioContext | null = null
let playing: AudioBufferSourceNode | null = null
const decoded = new Map<string, Promise<AudioBuffer>>()
const decode = async (file: string) => {
  const known = decoded.get(file)
  if (known) return known
  const sound = fetch(file)
    .then(async (r) => r.arrayBuffer())
    .then(async (bytes) => new OfflineAudioContext(2, 1, RATE).decodeAudioData(bytes))
  decoded.set(file, sound)
  sound.catch(() => decoded.delete(file))
  return sound
}

async function play(file: string, volume: number) {
  const sound = await decode(file)
  // Cut the previous one rather than layer on top of it.
  playing?.stop()
  player ??= new AudioContext()
  const context = player
  const source = context.createBufferSource()
  const gain = context.createGain()
  source.buffer = sound
  gain.gain.value = volume
  source.connect(gain).connect(context.destination)
  playing = source
  source.addEventListener('ended', () => {
    if (playing !== source) return
    playing = null
    // Silent, it lets go of the Mac's sound output.
    void context.suspend()
  })
  await context.resume()
  source.start()
}

/** Plays `sound` (Plane, Bell, Ding; anything else is silence) at `volume` percent. */
export function playSound(sound: string, volume: number): void {
  const file = FILES[sound]
  const now = Date.now()
  if (file === undefined || !shouldPlayNow(now, lastPlayedAt)) return
  lastPlayedAt = now
  void play(file, Math.min(100, Math.max(0, volume)) / 100).catch(() => {})
}

/** Plays the sound and volume `settings` hold (Settings › Notifications). */
export function playSettingsSound(settings: Record<string, SettingValue | undefined>): void {
  const value = (id: string) => effectiveValue(rowById(id), settings[id])
  playSound(String(value('notifications.sound')), Number(value('notifications.volume')))
}

/** Plays the chosen sound, read fresh so a change in Settings applies at once. */
export async function playChosenSound(): Promise<void> {
  try {
    const { settings } = await readSettings()
    playSettingsSound(settings)
  } catch {
    // Unreadable settings: stay quiet.
  }
}

/** A system notification, once macOS allows them. */
export async function notify(body: string): Promise<void> {
  const granted = (await isPermissionGranted()) || (await requestPermission()) === 'granted'
  if (granted) sendNotification({ body, title: 'logit' })
}
