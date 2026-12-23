// Shows the user what an agent points at inside a page: dims the rest and says the agent's
// sentence beside it. The ring follows the thing as the page scrolls or moves; a click or Esc
// puts the page back. `find: null` only puts it back. Styles are set from script (a page's CSP
// blocks <style>), and their sizes undo the page's zoom.
const point = (find, note) => {
  const HOST = 'logit-point'
  const old = document.querySelector(HOST)
  if (find === null) {
    old?.dismiss?.()
    return { ok: true }
  }
  let target = locate(find).map(seenPart).find(Boolean)
  if (!target) return { ok: false, seen: seenWords().slice(0, 30) }
  old?.remove()

  const u = life()
  const make = (style) => {
    const el = document.createElement('div')
    Object.assign(el.style, style)
    return el
  }
  const host = document.createElement(HOST)
  Object.assign(host.style, {
    all: 'initial',
    inset: '0',
    pointerEvents: 'none',
    position: 'fixed',
    zIndex: '2147483647',
  })
  // The top layer, so nothing of the page (a dialog, a sticky bar) covers it.
  host.setAttribute('popover', 'manual')
  Object.assign(host.style, {
    background: 'none',
    border: '0',
    height: '100%',
    margin: '0',
    overflow: 'hidden',
    padding: '0',
    width: '100%',
  })
  const root = host.attachShadow({ mode: 'closed' })
  const ring = make({
    borderRadius: `${10 * u}px`,
    boxShadow: `0 0 0 ${2 * u}px #fff, 0 0 0 ${4.5 * u}px #1d1c1a, 0 0 0 9999px rgb(29 28 26 / 0.34)`,
    position: 'absolute',
  })
  const bubble = make({
    background: '#1d1c1a',
    borderRadius: `${10 * u}px`,
    boxShadow: `0 ${12 * u}px ${32 * u}px ${-12 * u}px rgb(29 28 26 / 0.5)`,
    color: '#fff',
    display: flat(note) === '' ? 'none' : 'block',
    font: `500 ${13 * u}px/${18 * u}px -apple-system, BlinkMacSystemFont, system-ui, sans-serif`,
    maxWidth: `${260 * u}px`,
    padding: `${8 * u}px ${12 * u}px`,
    position: 'absolute',
    width: 'max-content',
  })
  bubble.textContent = flat(note)
  root.append(ring, bubble)
  document.documentElement.append(host)
  host.showPopover?.()

  const PAD = 6 * u
  const EDGE = 8 * u
  const place = () => {
    const r = target.getBoundingClientRect()
    Object.assign(ring.style, {
      height: `${r.height + PAD * 2}px`,
      left: `${r.left - PAD}px`,
      top: `${r.top - PAD}px`,
      width: `${r.width + PAD * 2}px`,
    })
    const b = bubble.getBoundingClientRect()
    const below = r.bottom + PAD * 3
    const fits = below + b.height + EDGE < innerHeight
    const left = r.left + r.width / 2 - b.width / 2
    Object.assign(bubble.style, {
      left: `${Math.max(EDGE, Math.min(left, innerWidth - b.width - EDGE))}px`,
      top: `${fits ? below : Math.max(EDGE, r.top - PAD * 3 - b.height)}px`,
    })
  }
  let frame = 0
  let lost = 0
  const follow = () => {
    // The page drew it anew (a list refreshed): find it again, or let go after a moment.
    if (!target.isConnected) target = (lost++ % 10 === 0 && locate(find)[0]) || target
    if (target.isConnected) {
      lost = 0
      place()
    } else if (lost > 60) return dismiss()
    frame = requestAnimationFrame(follow)
  }
  const onKey = (e) => {
    if (e.key === 'Escape') dismiss()
  }
  function dismiss() {
    cancelAnimationFrame(frame)
    removeEventListener('pointerdown', dismiss, true)
    removeEventListener('keydown', onKey, true)
    if (calm) return host.remove()
    host.animate({ opacity: [1, 0] }, { duration: 160, easing: 'ease-out' }).onfinish = () =>
      host.remove()
  }
  host.dismiss = dismiss
  addEventListener('pointerdown', dismiss, true)
  addEventListener('keydown', onKey, true)

  const r = target.getBoundingClientRect()
  if (r.top < 80 || r.bottom > innerHeight - 80)
    target.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' })
  follow()
  if (!calm) {
    const ease = 'cubic-bezier(0.22, 1, 0.36, 1)'
    host.animate({ opacity: [0, 1] }, { duration: 240, easing: ease })
    ring.animate({ scale: ['1.25', '1'] }, { duration: 420, easing: ease })
    bubble.animate(
      { opacity: [0, 1], translate: [`0 ${6 * u}px`, '0 0'] },
      { delay: 160, duration: 260, easing: ease, fill: 'backwards' }
    )
  }
  return { ok: true }
}
