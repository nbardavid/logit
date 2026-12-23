// A sound's shape: its loudest points, read once from the file, and the bars they draw.

/** Points kept per sound: more than the bars of the widest player. */
const POINTS = 200
/** Enough to draw a shape from; the sound itself plays from its file, untouched. */
const RATE = 8000

/** The loudest point of each of `count` equal parts of `samples`, 0–1 (the peak is 1). */
export function peaksOf(samples: ArrayLike<number>, count: number): number[] {
  const peaks = Array.from({ length: count }, (_, i) => {
    const from = Math.floor((i * samples.length) / count)
    const to = Math.max(from + 1, Math.floor(((i + 1) * samples.length) / count))
    let max = 0
    for (let j = from; j < to && j < samples.length; j++)
      max = Math.max(max, Math.abs(samples[j] ?? 0))
    return max
  })
  const top = Math.max(...peaks)
  return top === 0 ? peaks : peaks.map((p) => p / top)
}

/** Bars 2px wide about every 4px, the first and last on the edges of `width`, centred in `height`; with no peaks, a line of dots. */
export function barsPath(peaks: readonly number[] | null, width: number, height: number): string {
  const count = Math.floor((width + 2) / 4)
  if (count < 1) return ''
  const pitch = count === 1 ? 0 : (width - 2) / (count - 1)
  const bars = peaks === null ? Array.from({ length: count }, () => 0) : peaksOf(peaks, count)
  return bars
    .map((p, i) => {
      const h = Math.max(2, Math.round((p * height) / 2) * 2)
      return `M${Math.round(i * pitch)} ${(height - h) / 2}h2v${h}h-2z`
    })
    .join('')
}

/** Seconds as a player says them: 0:07, 12:30, 1:02:03. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const two = (n: number) => String(n).padStart(2, '0')
  const hours = Math.floor(s / 3600)
  const minutes = Math.floor(s / 60) % 60
  return hours > 0 ? `${hours}:${two(minutes)}:${two(s % 60)}` : `${minutes}:${two(s % 60)}`
}

// The shapes read so far, so a chat come back to draws them at once. A file may have been
// written again since: the player reads it anew behind.
const known = new Map<string, number[]>()
export const knownPeaks = (url: string) => known.get(url) ?? null

/** Reads a sound's peaks; null when they can't be had (it may still play). */
export async function readPeaks(url: string): Promise<number[] | null> {
  try {
    const bytes = await (await fetch(url)).arrayBuffer()
    const sound = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(bytes)
    const peaks = peaksOf(sound.getChannelData(0), POINTS)
    // A `data:` URL is the whole file: too heavy a key to keep.
    if (!url.startsWith('data:')) known.set(url, peaks)
    return peaks
  } catch {
    return null
  }
}
