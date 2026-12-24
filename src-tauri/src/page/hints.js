// Runs before a page's own scripts, in Chrome only (chrome.rs): tells the panel what a page
// without a window of its own cannot show there, the pointer's shape and a native list's menu,
// and an error its own code let through (null as it loads: whatever broke before is over).
;(() => {
  if (window !== window.top || typeof window.logitHint !== 'function') return
  const send = window.logitHint
  const hint = (value) => send(JSON.stringify(value))

  hint({ broke: null })
  addEventListener('error', (e) => {
    if (!(e instanceof ErrorEvent) || /^Script error|ResizeObserver loop/.test(e.message)) return
    hint({ broke: e.message.replace(/^Uncaught /, '').slice(0, 300) })
  })

  let cursor = ''
  const FIELD = 'textarea, [contenteditable=""], [contenteditable=true], input'
  const PRESSED = /^(button|submit|reset|checkbox|radio|range|color|file|image)$/
  addEventListener(
    'mousemove',
    (e) => {
      const el = e.composedPath()[0]
      if (!e.isTrusted || !(el instanceof Element)) return
      let now = getComputedStyle(el).cursor
      if (now === 'auto')
        now = el.matches(FIELD) && !PRESSED.test(el.type ?? '') ? 'text' : 'default'
      if (now !== cursor) hint({ cursor: (cursor = now) })
    },
    { capture: true, passive: true }
  )

  let list = null
  const open = (e) => {
    const el = e.composedPath()[0]
    const select = el instanceof Element ? el.closest('select') : null
    if (!e.isTrusted || !select || select.multiple || select.size > 1 || select.disabled) return
    if (e.type === 'keydown' && !/^( |Enter|ArrowDown|ArrowUp)$/.test(e.key)) return
    e.preventDefault()
    select.focus()
    list = select
    const { height, width, x, y } = select.getBoundingClientRect()
    const options = [...select.options].slice(0, 500).map((o) => ({
      disabled: o.disabled || o.parentElement?.disabled === true,
      label: o.label.slice(0, 200),
    }))
    hint({ list: { height, options, picked: select.selectedIndex, width, x, y } })
  }
  addEventListener('mousedown', open, true)
  addEventListener('keydown', open, true)
  Object.defineProperty(window, Symbol.for('logit-pick'), {
    value: (index) => {
      const select = list
      list = null
      if (!select?.isConnected || select.selectedIndex === index) return
      select.selectedIndex = index
      select.dispatchEvent(new Event('input', { bubbles: true, composed: true }))
      select.dispatchEvent(new Event('change', { bubbles: true }))
    },
  })
})()
