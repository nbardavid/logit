// The phone app (mobile.html, served by the relay at `/`): the desktop's hooks over the
// encrypted link to the Mac, drawn for a touch screen. `?preview` (vite dev only) answers
// from the desktop preview's fixtures instead (src/dev/mobile-preview.ts).
import { LucideProvider } from 'lucide-react'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import { freeAnimations } from '../lib/free-animations'
import '@fontsource/geist-mono/400.css'
import '@fontsource/geist-mono/500.css'
import '@fontsource/geist-mono/600.css'

import '../styles.css'
import './phone.css'
import { keepFresh } from './fresh'
import { type Feed, identityFrom, liveFeed } from './hub'
import { captureInstall } from './install'
import { codeStep } from './model'
import { loadIdentity, saveIdentity } from './pairing'
import { Phone, wantsInstall } from './phone'

const params = new URLSearchParams(location.search)
const preview = import.meta.env.DEV && params.has('preview')

/**
 * The app is a fixed box the size of what is visible: with the keyboard up, the visual
 * viewport shrinks and the composer stays right above it. `data-keyboard` drops the home
 * indicator's inset while it is up.
 */
function trackViewport() {
  const vv = window.visualViewport
  if (!vv) return
  const root = document.documentElement
  const apply = () => {
    root.style.setProperty('--vv-height', `${vv.height}px`)
    root.style.setProperty('--vv-top', `${vv.offsetTop}px`)
    root.toggleAttribute('data-keyboard', window.innerHeight - vv.height > 120)
  }
  vv.addEventListener('resize', apply)
  vv.addEventListener('scroll', apply)
  apply()
}

/** The service worker shows the Mac's pushes. Not in the preview. */
function registerWorker() {
  if (!('serviceWorker' in navigator)) return
  const url = import.meta.env.DEV ? '/src/mobile/sw.ts' : '/sw.js'
  void navigator.serviceWorker
    .register(url, { scope: '/', type: import.meta.env.DEV ? 'module' : 'classic' })
    .catch(() => {})
}

async function liveStart(): Promise<{ feed: Feed; install: boolean }> {
  let identity = await loadIdentity().catch(() => null)
  // Opened from the Mac's code (`/#p=…`): the code leaves the address, and pairs at once,
  // except in Safari on an iPhone, which shows the Home Screen steps and pairs nothing.
  const step = codeStep(location.hash, wantsInstall())
  if (step !== 'none') {
    const scanned = step === 'pair' ? await identityFrom(location.href) : null
    history.replaceState(null, '', location.pathname + location.search)
    if (scanned !== null) {
      await saveIdentity(scanned)
      identity = scanned
    }
  }
  const install = step === 'install'
  registerWorker()
  keepFresh()
  return { feed: liveFeed(identity), install }
}

async function start() {
  captureInstall()
  trackViewport()
  const { feed, install } = preview
    ? await (await import('../dev/mobile-preview')).previewStart(params)
    : await liveStart()
  const root = document.querySelector('#root')
  if (!root) return
  freeAnimations(Element.prototype)
  createRoot(root).render(
    <StrictMode>
      <LucideProvider strokeWidth={1.75}>
        <Phone feed={feed} install={install} />
      </LucideProvider>
    </StrictMode>
  )
}

void start()
