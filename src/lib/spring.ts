// SwiftUI's springs as CSS `linear()` curves: the same response and damping, sampled. The
// CSS side has `--glide` (styles.css).
export interface Spring {
  duration: number
  easing: string
}

export function spring(response: number, damping: number, steps = 48): Spring {
  const w0 = (2 * Math.PI) / response
  const decay = damping * w0
  const wd = w0 * Math.sqrt(Math.max(0, 1 - damping * damping))
  const at = (t: number) =>
    damping < 1
      ? 1 - Math.exp(-decay * t) * (Math.cos(wd * t) + (decay / wd) * Math.sin(wd * t))
      : 1 - Math.exp(-w0 * t) * (1 + w0 * t)
  let end = 0
  for (let t = 0; t < 2; t += 0.005) if (Math.abs(1 - at(t)) > 0.002) end = t
  const points = Array.from({ length: steps + 1 }, (_, i) =>
    (i === steps ? 1 : at((end * i) / steps)).toFixed(4)
  )
  return { duration: Math.round(end * 1000), easing: `linear(${points.join(', ')})` }
}

/** Heights and panels, with no give (`--glide`). */
const GLIDE_RESPONSE = 0.15
export const GLIDE = spring(GLIDE_RESPONSE, 1)
/** The same spring, for what works out its own frames. */
export const GLIDE_W = (2 * Math.PI) / GLIDE_RESPONSE
