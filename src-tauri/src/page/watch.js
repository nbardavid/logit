// Runs before a page's own scripts, on this Mac's servers only: keeps what an agent asks for
// afterwards (console lines, requests) and what tells it the page has settled.
;(() => {
  const LOCAL = /^(localhost|.+\.localhost|127(\.\d+){3}|0\.0\.0\.0|\[::1\])$/
  const KEY = Symbol.for('logit')
  if (!LOCAL.test(location.hostname) || window[KEY]) return
  const state = {
    asked: [],
    driven: 0,
    log: [],
    moved: performance.now(),
    net: [],
    pending: 0,
    said: 0,
  }
  Object.defineProperty(window, KEY, { value: state })
  const keep = (list, item, max) => {
    list.push(item)
    if (list.length > max) list.shift()
  }

  const text = (v) => {
    if (v instanceof Error) return `${v.name}: ${v.message}`
    if (typeof v === 'string') return v
    try {
      return JSON.stringify(v) ?? String(v)
    } catch {
      return String(v)
    }
  }
  const words = (args) => {
    const rest = [...args]
    const first = typeof rest[0] === 'string' ? rest.shift() : ''
    const filled = first.replace(/%[sdifoOc]/g, (m) => {
      if (rest.length === 0) return m
      const v = rest.shift()
      return m === '%c' ? '' : text(v)
    })
    return [filled, ...rest.map(text)].join(' ').replace(/\s+/g, ' ').trim().slice(0, 400)
  }
  const say = (level, line) => keep(state.log, { level, line, n: ++state.said }, 60)
  for (const level of ['error', 'warn', 'info', 'log']) {
    const real = console[level]
    console[level] = function (...args) {
      try {
        say(level, words(args))
      } catch {
        // A page's own object that will not read: its line is lost, never its call.
      }
      return real.apply(this, args)
    }
  }
  addEventListener('error', (e) => {
    if (e instanceof ErrorEvent)
      say('error', `${e.message} (${(e.filename ?? '').split('/').pop()}:${e.lineno})`)
  })
  addEventListener('unhandledrejection', (e) => say('error', `Unhandled: ${text(e.reason)}`))

  const begin = (method, url) => {
    const at = performance.now()
    state.pending++
    let open = true
    return (status) => {
      if (!open) return
      open = false
      state.pending--
      state.moved = performance.now()
      const short = String(url).replace(`${location.origin}/`, '/').slice(0, 200)
      const ms = Math.round(performance.now() - at)
      keep(state.net, { method, ms, status, url: short }, 60)
      if (status === 'failed' || status >= 400) say('error', `${method} ${short} → ${status}`)
    }
  }
  const realFetch = window.fetch
  // For our own reads: neither counted nor listed.
  state.fetch = (url) => realFetch.call(window, url)
  window.fetch = function (...args) {
    const [input, init] = args
    const asked = input instanceof Request ? input : null
    const end = begin((init?.method ?? asked?.method ?? 'GET').toUpperCase(), asked?.url ?? input)
    const answer = realFetch.apply(this, args)
    answer.then(
      (r) => end(r.status),
      (e) => end(e?.name === 'AbortError' ? 'cancelled' : 'failed')
    )
    return answer
  }
  const { open, send } = XMLHttpRequest.prototype
  const calls = new WeakMap()
  XMLHttpRequest.prototype.open = function (...args) {
    calls.set(this, [String(args[0]).toUpperCase(), args[1]])
    return open.apply(this, args)
  }
  XMLHttpRequest.prototype.send = function (...args) {
    const end = begin(...(calls.get(this) ?? ['GET', '']))
    let cancelled = false
    this.addEventListener('abort', () => (cancelled = true))
    this.addEventListener('loadend', () => {
      if (cancelled) end('cancelled')
      else end(this.status === 0 ? 'failed' : this.status)
    })
    try {
      return send.apply(this, args)
    } catch (e) {
      end('failed')
      throw e
    }
  }

  // Our own marks sit beside <body>: only the page's changes count.
  new MutationObserver((records) => {
    if (records.some((r) => r.target !== document.documentElement)) state.moved = performance.now()
  }).observe(document, { characterData: true, childList: true, subtree: true })

  // WebKit shows none of these here. While an agent works, it answers them (`accept`).
  const ask = (kind, real, answer) =>
    function (message, given) {
      if (performance.now() > state.driven) return real.call(window, message, given)
      const yes = state.accept !== false
      keep(
        state.asked,
        `${kind} "${text(message ?? '').slice(0, 200)}" → ${yes ? 'OK' : 'Cancel'}`,
        5
      )
      return answer(yes, given)
    }
  window.confirm = ask('confirm', window.confirm, (yes) => yes)
  window.alert = ask('alert', window.alert, () => undefined)
  window.prompt = ask('prompt', window.prompt, (yes, given) => (yes ? (given ?? '') : null))
})()
