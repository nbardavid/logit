// The preview's phones for Settings › Mobile. `?mobile=none` (the default) has no relay,
// `?mobile=pairing` a relay and no phone: "Pair a phone" shows a code, and 8 s later a phone
// scans it ("Paired"); `?mobile=phones` a relay and two phones.

interface Phone {
  id: string
  name: string
  addedAt: number
  lastSeen: number | null
}
interface State {
  relay: string | null
  awake: boolean
  devices: Phone[]
}

export function mobileState(mode: string | null, now: number): State {
  if (mode === 'phones')
    return {
      awake: true,
      devices: [
        {
          addedAt: now - 9 * 86_400_000,
          id: 'ph-1',
          lastSeen: now - 12 * 60_000,
          name: 'iPhone 15',
        },
        { addedAt: now - 86_400_000, id: 'ph-2', lastSeen: null, name: 'Pixel 8' },
      ],
      relay: 'https://relay.example.com',
    }
  if (mode === 'pairing') return { awake: false, devices: [], relay: 'https://relay.example.com' }
  return { awake: false, devices: [], relay: null }
}

/** A square of dark modules that looks like a code; it scans as nothing. */
export function fakeQr(): string {
  const n = 29
  let rects = ''
  let seed = 7
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      const finder = (x < 8 || x >= n - 8) && y < 8 ? true : x < 8 && y >= n - 8
      const dark = finder
        ? x % 7 === 0 || y % 7 === 0 || (x % 7 > 1 && x % 7 < 5 && y % 7 > 1 && y % 7 < 5)
        : seed % 3 === 0
      if (dark) rects += `<rect x="${x + 2}" y="${y + 2}" width="1" height="1"/>`
    }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n + 4} ${n + 4}" shape-rendering="crispEdges" fill="#1a1a1a">${rects}</svg>`
}
