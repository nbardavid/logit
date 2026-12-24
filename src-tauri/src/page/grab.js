// The user points, the agent knows at what: rings the element under the pointer with its name,
// and tells the panel about the one taken. Driven by the panel alone (chrome.rs `Input::Grab`):
// the page itself gets neither the pointer nor the click meanwhile.
const hint = window.logitHint
const [NAME_MAX, HTML_MAX] = [60, 600]

/** The words in an element, as read on screen: nothing typed in a field, whatever its kind. */
const wordsIn = (el) => {
  let [out, seen] = ['', 0]
  const visit = (n) => {
    if (out.length > 400 || ++seen > 3000) return
    if (n.nodeType === 3) out += n.data
    if (n.nodeType !== 1 || n.isContentEditable) return
    if (n.matches('script,style,noscript,template,iframe,input,textarea,select,[role=textbox]'))
      return
    if (n.checkVisibility && !n.checkVisibility({ visibilityProperty: true })) return
    const apart = getComputedStyle(n).display.startsWith('inline') ? '' : ' '
    out += apart
    const inside = n.localName === 'slot' ? n.assignedNodes({ flatten: true }) : []
    for (const child of inside.length > 0 ? inside : (n.shadowRoot ?? n).childNodes) visit(child)
    out += apart
  }
  visit(el)
  return flat(out)
}

const BUTTONS = /^(submit|button|reset|image)$/
/** What was typed in the page's fields; `secret`, what must not leave it in any shape. */
const typedIn = (doc) =>
  [...new Set([document, doc])]
    .flatMap((d) => everything(d, 'input,textarea'))
    .filter((f) => f.value.length > 2 && !/^(checkbox|radio|hidden)$/.test(f.type))
    .filter((f) => !BUTTONS.test(f.type))
    .map((f) => ({
      secret: f.type === 'password' || /password|one-time-code|cc-/.test(f.autocomplete),
      value: f.value,
    }))

const ROLES = {
  checkbox: 'checkbox',
  combobox: 'menu',
  menuitemcheckbox: 'menu item',
  menuitemradio: 'menu item',
  img: 'image',
  listbox: 'list',
  menuitem: 'menu item',
  searchbox: 'field',
  textbox: 'field',
  treeitem: 'item',
}
const PLAIN = /^(button|link|tab|option|radio|switch|slider|heading|dialog|menu|list|row|cell)$/
const TAGS = [
  ['a[href]', 'link'],
  ['button,summary', 'button'],
  ['select', 'menu'],
  ['textarea,[contenteditable=""],[contenteditable=true]', 'field'],
  ['h1,h2,h3,h4,h5,h6', 'heading'],
  ['img,picture,svg,canvas', 'image'],
  ['video', 'video'],
  ['iframe', 'frame'],
  ['form', 'form'],
  ['table', 'table'],
  ['tr', 'row'],
  ['td,th', 'cell'],
  ['li', 'item'],
  ['ul,ol', 'list'],
  ['nav,header,footer,aside', 'bar'],
  ['html,body', 'page'],
]
/** What a person would call it: never a tag nor a class. */
const kindOf = (el) => {
  if (el.localName === 'label' && el.control && !shown(el.control)) return kindOf(el.control)
  const role = el.getAttribute('role')
  if (ROLES[role]) return ROLES[role]
  if (PLAIN.test(role)) return role
  if (el.localName === 'input') {
    if (BUTTONS.test(el.type)) return 'button'
    if (el.type === 'range') return 'slider'
    return /^(checkbox|radio)$/.test(el.type) ? el.type : 'field'
  }
  const known = TAGS.find(([tag]) => el.matches(tag))
  if (known) return known[1]
  return el.childElementCount === 0 && wordsIn(el) !== '' ? 'text' : 'block'
}
const nameOf = (el) => {
  const kind = kindOf(el)
  if (kind === 'page') return flat(el.ownerDocument.title)
  // A block says a whole paragraph: its heading names it.
  const heading =
    kind === 'block' || kind === 'form' ? el.querySelector('h1,h2,h3,h4,legend') : null
  return (heading && wordsIn(heading)) || namesOf(el, wordsIn)[0] || ''
}

const hiddenControl = (el) => el.localName === 'label' && el.control && !shown(el.control)
/** What a person means there: the button, not the icon or the word inside it. */
const meant = (el) => {
  const svg = el.closest('svg')
  const start = svg && svg.getBoundingClientRect().height <= 64 ? svg : el
  for (let n = start; n; n = n.parentElement ?? n.getRootNode().host) {
    if (!n.matches(CONTROLS) && !hiddenControl(n)) continue
    // A whole card that is a link holds things of its own.
    return n === start || n.getBoundingClientRect().height <= 96 ? n : start
  }
  return start
}

/** How far a frame of this site is from the page's corner. */
const frameAt = (el) => {
  let [x, y] = [0, 0]
  for (let w = el.ownerDocument.defaultView; w && w !== window; w = w.parent) {
    const r = w.frameElement.getBoundingClientRect()
    x += r.left + w.frameElement.clientLeft
    y += r.top + w.frameElement.clientTop
  }
  return { x, y }
}
/** What is at a point, inside this site's own frames too; another site's is the frame itself. */
const under = (x, y) => {
  let el = at(x, y)
  while (el?.localName === 'iframe' && el.contentDocument?.body) {
    const by = frameAt(el.contentDocument.body)
    const inner = at(x - by.x, y - by.y, el.contentDocument)
    if (!inner) break
    el = inner
  }
  return el && !el.localName.startsWith('logit-') ? meant(el) : null
}

/** A piece of its HTML, enough to search the code for: never a field's value. */
const htmlOf = (el, typed) => {
  let out = ''
  const attributes = (n) =>
    [...n.attributes]
      .filter(({ name }) => !/value|^on|^(nonce|srcset|sizes|integrity|d|points)$/i.test(name))
      .filter(({ name, value }) => name === 'class' || !typed.some((t) => value.includes(t.value)))
      .map(({ name, value }) => {
        const said = flat(value.startsWith('data:') ? 'data:…' : value).replace(/"/g, '&quot;')
        return said === '' ? ` ${name}` : ` ${name}="${cut(said, name === 'class' ? 240 : 100)}"`
      })
      .join('')
  const visit = (n) => {
    if (out.length > HTML_MAX) return
    if (n.nodeType === 3) out += cut(n.data.replace(/\s+/g, ' '), 120).replace(/</g, '&lt;')
    if (n.nodeType !== 1 || /^(script|style|template|noscript)$/.test(n.localName)) return
    out += `<${n.localName}${attributes(n)}>`
    if (/^(input|img|br|hr)$/.test(n.localName)) return
    if (n.isContentEditable || n.matches('textarea,svg,iframe,select,[role=textbox]')) out += '…'
    else for (const child of n.childNodes) visit(child)
    out += `</${n.localName}>`
  }
  visit(el)
  return cut(flat(out), HTML_MAX)
}

/** A selector that finds it again, short: from the nearest thing with a name of its own. */
const selectorOf = (el) => {
  const root = el.getRootNode()
  const only = (selector) => {
    const found = root.querySelectorAll(selector)
    return found.length === 1 && found[0] === el
  }
  const own = (n) => {
    // An id made up at each load finds nothing the next time.
    if (/^[A-Za-z][\w-]*$/.test(n.id) && !/\d{3}|^(radix|base-ui|headlessui)-/.test(n.id))
      return `#${n.id}`
    const test = ['data-testid', 'data-test', 'data-cy', 'name'].find((a) => n.getAttribute(a))
    return test ? `${n.localName}[${test}="${CSS.escape(n.getAttribute(test))}"]` : null
  }
  let path = ''
  for (let n = el; n; n = n.parentElement) {
    const same = [...(n.parentElement?.children ?? [])].filter((c) => c.localName === n.localName)
    const nth = same.length > 1 ? `:nth-of-type(${same.indexOf(n) + 1})` : ''
    const step = own(n) ?? `${CSS.escape(n.localName)}${nth}`
    path = path === '' ? step : `${step} > ${path}`
    // A lone tag would read as words: `locate`.
    if (only(path)) return /[#.[>:*]/.test(path) ? path : `:is(${path})`
  }
  return null
}

const lookOf = (el) => {
  const s = getComputedStyle(el)
  const r = el.getBoundingClientRect()
  const none = /^(0px|normal|none|rgba\(0, 0, 0, 0\))$/
  const said = [
    ['font', `${s.fontWeight} ${s.fontSize}/${s.lineHeight}`],
    ['padding', s.padding],
    ['gap', s.gap],
    ['radius', s.borderRadius],
    ['color', s.color],
    ['background', s.backgroundColor],
  ].filter(([, value]) => value && !none.test(value))
  return [
    `${Math.round(r.width)} × ${Math.round(r.height)}px`,
    ...said.map(([what, value]) => `${what} ${value}`),
  ].join(', ')
}

const describe = (el) => {
  const typed = typedIn(el.ownerDocument)
  const inFrame = el.ownerDocument !== document
  // A field shown as plain text again: what was typed in it still stays here.
  const clean = (words) =>
    typed.filter((t) => t.secret).reduce((s, t) => s.replaceAll(t.value, '•••'), words ?? '')
  return {
    frame: inFrame ? clean(el.ownerDocument.location.href) : null,
    html: clean(htmlOf(el, typed)),
    kind: kindOf(el),
    look: lookOf(el),
    name: clean(cut(nameOf(el), NAME_MAX)),
    page: clean(location.href),
    // The `browser` tool works in the page, not in its frames.
    ref: inFrame ? null : refOf(el),
    selector: clean(selectorOf(el)) || null,
  }
}

const DARK = '#1d1c1a'
let ringed = null
/** The ring and its name, on whatever is under the pointer while the page scrolls or changes. */
const ringAt = (u) => {
  const ring = mark({
    borderRadius: `${6 * u}px`,
    boxShadow: `0 0 0 ${1 * u}px #fff, 0 0 0 ${3 * u}px ${DARK}, 0 0 0 ${4 * u}px #fff`,
    position: 'absolute',
  })
  const said = mark({
    background: DARK,
    borderRadius: `${6 * u}px`,
    color: '#fff',
    font: `500 ${12 * u}px/${16 * u}px -apple-system, BlinkMacSystemFont, system-ui, sans-serif`,
    maxWidth: `${240 * u}px`,
    overflow: 'hidden',
    padding: `${4 * u}px ${8 * u}px`,
    position: 'absolute',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    width: 'max-content',
  })
  const host = sheet('logit-grab', ring, said)
  const [EDGE, GAP, PAD] = [8 * u, 10 * u, 2 * u]
  let [frame, now] = [0, null]
  const it = {
    host,
    off: () => {
      cancelAnimationFrame(frame)
      if (calm) return host.remove()
      host.animate({ opacity: [1, 0] }, { duration: 120, easing: 'ease-out' }).onfinish = () =>
        host.remove()
    },
    ring,
    x: 0,
    y: 0,
  }
  it.follow = () => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(it.follow)
    const el = under(it.x, it.y)
    host.style.opacity = el ? '1' : '0'
    if (!el) return
    if (el !== now) {
      const [kind, name] = [kindOf(el), cut(nameOf(el), NAME_MAX)]
      const faint = document.createElement('span')
      faint.style.opacity = name === '' ? '1' : '0.64'
      faint.textContent = name === '' ? kind[0].toUpperCase() + kind.slice(1) : ` ${kind}`
      said.replaceChildren(name, faint)
      now = el
    }
    const by = frameAt(el)
    const r = el.getBoundingClientRect()
    // What runs past the screen keeps its ring in sight.
    const left = Math.max(r.left + by.x - PAD, 4 * u)
    const top = Math.max(r.top + by.y - PAD, 4 * u)
    const right = Math.min(r.right + by.x + PAD, innerWidth - 4 * u)
    const bottom = Math.min(r.bottom + by.y + PAD, innerHeight - 4 * u)
    Object.assign(ring.style, {
      height: `${bottom - top}px`,
      left: `${left}px`,
      top: `${top}px`,
      width: `${right - left}px`,
    })
    const [w, h] = [said.offsetWidth, said.offsetHeight]
    let y = bottom + GAP
    if (y + h + EDGE > innerHeight) y = top - GAP - h
    if (y < EDGE) y = top + GAP
    Object.assign(said.style, {
      left: `${Math.max(EDGE, Math.min(left, innerWidth - w - EDGE))}px`,
      top: `${y}px`,
    })
  }
  if (!calm) host.animate({ opacity: [0, 1] }, { duration: 120, easing: 'ease-out' })
  return it
}

let told = Promise.resolve()
const wait = async (ms) => new Promise((done) => setTimeout(done, ms))
const grab = {
  off: () => {
    ringed?.off()
    ringed = null
  },
  over: (x, y, zoom) => {
    page.zoom = zoom
    if (!ringed?.host.isConnected) ringed = ringAt(life())
    Object.assign(ringed, { x, y })
    ringed.follow()
  },
  take: (x, y, zoom) => {
    grab.over(x, y, zoom)
    const el = under(x, y)
    if (!el) return
    if (!calm) ringed.ring.animate({ scale: ['1.04', '1'] }, { duration: 200, easing: 'ease-out' })
    const about = describe(el)
    const read = page.fetch ?? fetch
    const code = Promise.race([writtenAt(el, read), wait(1500)]).catch(() => null)
    // In the order they were taken, whatever each one's file took to read.
    told = told.then(async () => hint(JSON.stringify({ grab: { ...about, code: await code } })))
  },
}
Object.defineProperty(window, Symbol.for('logit-grab'), { value: grab })
