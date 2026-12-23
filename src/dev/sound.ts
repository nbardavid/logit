// Half a minute of a made-up voice (tones in bursts, with breaths), as `shown_image` returns
// a sound: an 8-bit mono WAV, written here rather than kept in the repo.
const RATE = 8000
const SECONDS = 34

export function voice(): string {
  const n = RATE * SECONDS
  const bytes = new Uint8Array(44 + n)
  const view = new DataView(bytes.buffer)
  const text = (at: number, s: string) => bytes.set(new TextEncoder().encode(s), at)
  text(0, 'RIFF')
  view.setUint32(4, 36 + n, true)
  text(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, RATE, true)
  view.setUint32(28, RATE, true)
  view.setUint16(32, 1, true)
  view.setUint16(34, 8, true)
  text(36, 'data')
  view.setUint32(40, n, true)
  for (let i = 0; i < n; i++) {
    const t = i / RATE
    const words = Math.abs(Math.sin(t * 4.1) * Math.sin(t * 1.3 + 1))
    const phrase = Math.min(1, Math.max(0, Math.sin(t * 0.9) + 0.75))
    const tone = Math.sin(2 * Math.PI * (170 + 40 * Math.sin(t * 2.2)) * t)
    bytes[44 + i] = 128 + Math.round(90 * words * phrase * tone)
  }
  let raw = ''
  for (const b of bytes) raw += String.fromCharCode(b)
  return `data:audio/wav;base64,${btoa(raw)}`
}
