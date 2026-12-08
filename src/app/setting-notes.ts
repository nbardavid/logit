import { noteGroundSetting } from './ground-store'
import { noteLoaderSetting } from './loader-choice'
import { noteTerminalSetting } from './terminal-font'
import { noteWallpaperSetting } from './wallpaper'

/** A setting changed in Settings: whatever the window draws from it follows at once. */
export function noteSetting(id: string, value: unknown) {
  noteLoaderSetting(id, value)
  noteWallpaperSetting(id, value)
  noteTerminalSetting(id, value)
  noteGroundSetting(id, value)
}
