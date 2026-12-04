// A new phone app on the relay reaches a phone that kept the old one open: when the app comes
// back to the front, it reads the relay's page and reloads if its entry script changed (each
// build hashes it). Never while something is typed, so no draft is lost.

/** The entry script a page loads, as its `src`, or null. */
export function entryScript(html: string): string | null {
  return /<script[^>]*type="module"[^>]*src="([^"]+)"/.exec(html)?.[1] ?? null
}

/** Whether the relay's page loads another build than the one running. */
export function isNewBuild(html: string, running: string | null): boolean {
  const next = entryScript(html)
  return next !== null && running !== null && next !== running
}

function running(): string | null {
  const script = document.querySelector<HTMLScriptElement>('script[type="module"][src]')
  return script === null ? null : script.getAttribute('src')
}

const typing = () =>
  [...document.querySelectorAll('textarea, input')].some(
    (field) => (field as HTMLInputElement).value.trim() !== ''
  )

export function keepFresh() {
  const check = async () => {
    if (document.visibilityState !== 'visible' || typing()) return
    try {
      const page = await fetch('/', { cache: 'no-store' })
      if (page.ok && isNewBuild(await page.text(), running())) location.reload()
    } catch {
      // Offline: the next return to the front tries again.
    }
  }
  document.addEventListener('visibilitychange', () => void check())
}
