// Shared by what runs inside a page (act.js, point.js): what is on screen, what things are
// called, and how to find one by its ref (`e12`), its words or a CSS selector.
const LOGIT = Symbol.for('logit')
if (!window[LOGIT])
  Object.defineProperty(window, LOGIT, {
    value: { asked: [], log: [], moved: 0, net: [], pending: 0 },
  })
const page = window[LOGIT]
page.ids ??= new WeakMap()
page.refs ??= new Map()

const flat = (s) => (s ?? '').replace(/\s+/g, ' ').trim()
const cut = (s, max) => (s.length > max ? `${s.slice(0, max - 1)}…` : s)
const CONTROLS =
  'button,a[href],input:not([type=hidden]),select,textarea,summary,[contenteditable=""],[contenteditable=true],' +
  ['button', 'link', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'checkbox']
    .concat(['radio', 'switch', 'combobox', 'textbox', 'searchbox', 'slider', 'treeitem'])
    .map((role) => `[role=${role}]`)
    .join(',')
const FIELD = 'input,select,textarea'

/** Every element under `root`, open shadow roots included. */
const everything = (root, selector) => {
  const out = [...root.querySelectorAll(selector)]
  for (const el of root.querySelectorAll('*'))
    if (el.shadowRoot) out.push(...everything(el.shadowRoot, selector))
  return out
}

const shown = (el) => {
  const r = el.getBoundingClientRect()
  if (r.width < 2 || r.height < 2) return false
  if (el.checkVisibility)
    return el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  const s = getComputedStyle(el)
  return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05
}
/** The part a person sees: a styled checkbox hides its input, its label stands for it. */
const seenPart = (el) => (shown(el) ? el : ([...(el.labels ?? [])].find(shown) ?? null))

/** What is drawn at a point, open shadow roots included. */
const at = (x, y, doc = document) => {
  let el = doc.elementFromPoint(x, y)
  while (el?.shadowRoot) {
    const inner = el.shadowRoot.elementFromPoint(x, y)
    if (!inner || inner === el) break
    el = inner
  }
  return el
}

/** What a thing may be called, the way it is best named first; `read` gives an element's words. */
const namesOf = (el, read = (n) => n.innerText) => {
  const by = (el.getAttribute('aria-labelledby') ?? '')
    .split(/\s+/)
    .map((id) => (id === '' ? null : el.getRootNode().getElementById?.(id)))
    .map((n) => (n ? read(n) : ''))
    .join(' ')
  const button = el.localName === 'input' && /^(submit|button|reset)$/.test(el.type)
  return [
    by,
    el.getAttribute('aria-label'),
    ...[...(el.labels ?? [])].map((l) => read(l)),
    button ? el.value || el.type : null,
    el.matches(FIELD) ? null : read(el),
    el.getAttribute('placeholder'),
    el.getAttribute('alt'),
    el.getAttribute('title'),
    el.querySelector('img[alt]:not([alt=""])')?.alt,
    el.querySelector('svg title')?.textContent,
    el.matches(FIELD) ? el.name : null,
  ]
    .map(flat)
    .filter(Boolean)
}

const refOf = (el) => {
  let id = page.ids.get(el)
  if (id === undefined) {
    id = `e${(page.last = (page.last ?? 0) + 1)}`
    page.ids.set(el, id)
    page.refs.set(id, new WeakRef(el))
  }
  return id
}

/** The dialog in front, if one is open. */
const front = () =>
  everything(document, 'dialog[open],[aria-modal=true],[role=dialog],[role=alertdialog]')
    .filter(shown)
    .at(-1) ?? null

/** The smallest elements whose text holds `wanted`. */
const holding = (root, wanted) => {
  const out = []
  const visit = (el) => {
    if (/^(script|style|noscript|template|logit-.*)$/.test(el.localName)) return false
    const text = el.shadowRoot ? '' : flat(el.textContent).toLowerCase()
    if (!el.shadowRoot && !text.includes(wanted)) return false
    let inside = false
    for (const child of (el.shadowRoot ?? el).children) inside = visit(child) || inside
    if (!inside && !el.shadowRoot && shown(el)) out.push(el)
    return inside || !el.shadowRoot
  }
  visit(root)
  return out
}

/**
 * What `target` names, best first: a ref, a CSS selector, or words. Words match whole names
 * before parts of them, and controls before plain text; what sits in the dialog in front
 * before what is under it.
 */
const locate = (target) => {
  const asked = flat(target)
  if (asked === '' || !document.body) return []
  if (/^e\d+$/.test(asked) && page.refs.has(asked)) {
    const el = page.refs.get(asked).deref()
    return el?.isConnected ? [el] : []
  }
  const chosen = () => {
    try {
      return everything(document, asked).filter(seenPart)
    } catch {
      return []
    }
  }
  // "Details" is a word before it is a tag: only what reads as a selector goes first.
  if (/[#.[>:*]/.test(asked)) {
    const found = chosen()
    if (found.length > 0) return found
  }
  const wanted = asked.toLowerCase()
  const controls = everything(document, CONTROLS)
    .filter(seenPart)
    .map((el) => ({ el, names: namesOf(el).map((n) => n.toLowerCase()) }))
  const over = front()
  const first = (list) => {
    const inFront = over === null ? [] : list.filter((el) => over.contains(el))
    return inFront.length > 0 ? inFront : list
  }
  const exact = controls.filter((c) => c.names.includes(wanted)).map((c) => c.el)
  if (exact.length > 0) return first(exact)
  const texts = holding(document.body, wanted)
  const whole = texts.filter((el) => flat(el.innerText).toLowerCase() === wanted)
  if (whole.length > 0) return first(whole)
  const part = controls.filter((c) => c.names.some((n) => n.includes(wanted))).map((c) => c.el)
  if (part.length > 0) return first(part)
  return texts.length > 0 ? first(texts) : chosen()
}

/** The words the page shows, for a target that is not there. */
const seenWords = () => [
  ...new Set(
    everything(document, `${CONTROLS},h1,h2,h3`)
      .filter(shown)
      .map((el) => cut(namesOf(el)[0] ?? '', 60))
      .filter(Boolean)
  ),
]

const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
/** How much smaller than life the page is drawn: our own marks keep their size on screen. */
const life = () => 1 / (page.zoom || 1)

const mark = (style) => {
  const el = document.createElement('div')
  Object.assign(el.style, style)
  return el
}
/**
 * A sheet over the whole page for our own marks, in the top layer, so nothing of the page (a
 * dialog, a sticky bar) covers it; the pointer goes through. Styles are set from script: a
 * page's CSP blocks <style>.
 */
const sheet = (name, ...marks) => {
  const host = document.createElement(name)
  host.setAttribute('popover', 'manual')
  Object.assign(host.style, {
    all: 'initial',
    background: 'none',
    border: '0',
    height: '100%',
    inset: '0',
    margin: '0',
    overflow: 'hidden',
    padding: '0',
    pointerEvents: 'none',
    position: 'fixed',
    width: '100%',
    zIndex: '2147483647',
  })
  host.attachShadow({ mode: 'closed' }).append(...marks)
  document.documentElement.append(host)
  host.showPopover?.()
  return host
}
