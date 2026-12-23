// One step of an agent's work inside a page of the Browser. Answers `{ok, text}` or
// `{ok: false, error}`, and never throws: what went wrong goes back to the agent in words.
const fail = (error) => ({ error, ok: false })
const done = (text = '') => ({ ok: true, text })
class Refused extends Error {}

const roleOf = (el) => {
  const role = el.getAttribute('role')
  if (role) return role
  if (el.localName === 'a') return 'link'
  if (el.localName === 'summary') return 'button'
  if (el.localName === 'input') {
    if (/^(submit|button|reset|image)$/.test(el.type)) return 'button'
    return /^(checkbox|radio|file|range|date)$/.test(el.type) ? el.type : 'input'
  }
  if (el.isContentEditable) return 'editor'
  return /^(button|select|textarea)$/.test(el.localName) ? el.localName : 'clickable'
}

const stateOf = (el) => {
  const aria = (name) => el.getAttribute(`aria-${name}`)
  const out = []
  if (el.disabled || aria('disabled') === 'true') out.push('disabled')
  if (/^(checkbox|radio)$/.test(el.type ?? '')) out.push(el.checked ? 'checked' : 'unchecked')
  else if (aria('checked') !== null) out.push(aria('checked') === 'true' ? 'checked' : 'unchecked')
  if (aria('pressed') === 'true') out.push('pressed')
  if (aria('selected') === 'true') out.push('selected')
  if (aria('current') !== null && aria('current') !== 'false') out.push('current')
  if (aria('expanded') !== null) out.push(aria('expanded') === 'true' ? 'open' : 'closed')
  if (aria('invalid') === 'true') out.push('invalid')
  return out
}

const describe = (el) => {
  const role = roleOf(el)
  const parts = [refOf(el), role, `"${cut(namesOf(el)[0] ?? '', 100)}"`]
  if (el.localName === 'select') parts.push(`= "${flat(el.selectedOptions[0]?.label)}"`)
  else if (/^(input|textarea|date|range)$/.test(role) && typeof el.value === 'string') {
    if (el.type === 'password') parts.push(el.value === '' ? '= ""' : '= (hidden)')
    else parts.push(`= "${cut(flat(el.value), 120)}"`)
  } else if (el.isContentEditable) parts.push(`= "${cut(flat(el.innerText), 300)}"`)
  if (el.localName === 'a' && el.href) {
    const to = el.href.replace(location.origin, '')
    parts.push(cut(to === '' ? '/' : to, 80))
  }
  return [...parts, ...stateOf(el)].join(' ')
}

const one = (target, what) => {
  if (flat(target) === '') throw new Refused(`${what} needs a \`target\``)
  const found = locate(target)
  if (found.length === 0) {
    const gone = /^e\d+$/.test(flat(target))
    const words = seenWords()
    const rest = words.length > 30 ? ' …' : ''
    throw new Refused(
      gone
        ? `${target} is no longer on the page: read it again`
        : `"${target}" is not on the page. It shows: ${words.slice(0, 30).join(' · ')}${rest}`
    )
  }
  return found
}

/** The one thing to act on: several the same are never guessed between. */
const single = (target, what, fits) => {
  const all = one(target, what)
  const found = fits ? all.filter(fits) : all
  if (found.length === 0)
    throw new Refused(`"${target}" is ${describe(all[0])}: ${what} needs a field`)
  if (found.length > 1) {
    const list = found.slice(0, 8).map((el) => {
      const row = el.closest('tr,li,[role=row],article,section,form,fieldset')
      const around = row && row !== el ? ` in "${cut(flat(row.innerText), 60)}"` : ''
      return `${describe(el)}${around}`
    })
    throw new Refused(`${found.length} things match "${target}", use a ref: ${list.join(' ; ')}`)
  }
  return found[0]
}

const inView = (el) => {
  const r = el.getBoundingClientRect()
  if (r.top < 0 || r.left < 0 || r.bottom > innerHeight || r.right > innerWidth)
    el.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' })
}

const at = (x, y) => {
  let el = document.elementFromPoint(x, y)
  while (el?.shadowRoot) {
    const inner = el.shadowRoot.elementFromPoint(x, y)
    if (!inner || inner === el) break
    el = inner
  }
  return el
}

/** Its middle on screen, refused when something lies over it. */
const middle = (el) => {
  inView(el)
  const boxes = [...el.getClientRects()].filter((r) => r.width > 1 && r.height > 1)
  const r = boxes[0] ?? el.getBoundingClientRect()
  const x = r.left + r.width / 2
  const y = r.top + r.height / 2
  const top = at(x, y)
  const own = (a) => {
    for (let n = a; n; n = n.parentNode ?? n.host) if (n === el) return true
    return a.contains(el)
  }
  if (top && !own(top)) {
    const name = cut(namesOf(top)[0] ?? '', 60)
    throw new Refused(
      `it is covered by <${top.localName}${top.id ? `#${top.id}` : ''}>${name ? ` "${name}"` : ''}`
    )
  }
  return { x, y }
}

/** A short ring on what the agent just used, for whoever is watching. */
const touch = (el) => {
  document.querySelector('logit-touch')?.remove()
  const r = el.getBoundingClientRect()
  const u = life()
  const ring = document.createElement('logit-touch')
  ring.setAttribute('popover', 'manual')
  Object.assign(ring.style, {
    all: 'initial',
    background: 'none',
    border: '0',
    borderRadius: `${8 * u}px`,
    boxShadow: `0 0 0 ${1.5 * u}px #fff, 0 0 0 ${3.5 * u}px #1d1c1a`,
    height: `${r.height + 6 * u}px`,
    inset: 'auto',
    left: `${r.left - 3 * u}px`,
    margin: '0',
    padding: '0',
    pointerEvents: 'none',
    position: 'fixed',
    top: `${r.top - 3 * u}px`,
    width: `${r.width + 6 * u}px`,
    zIndex: '2147483647',
  })
  document.documentElement.append(ring)
  ring.showPopover?.()
  ring.animate({ opacity: calm ? [1, 1] : [0, 1, 1, 0] }, { duration: 700 }).onfinish = () =>
    ring.remove()
}

const fire = (el, Type, name, init) =>
  el.dispatchEvent(
    new Type(name, { bubbles: true, cancelable: true, composed: true, view: window, ...init })
  )

/** Focus as a person's: a page that has not the keyboard changes focus without its events. */
const focusOn = (el) => {
  const before = document.activeElement
  if (before === el) return
  let heard = false
  const hear = () => (heard = true)
  el.addEventListener('focus', hear, { once: true })
  el.focus({ preventScroll: true })
  el.removeEventListener('focus', hear)
  if (heard || document.activeElement !== el) return
  if (before && before !== document.body) {
    fire(before, FocusEvent, 'blur', { bubbles: false, relatedTarget: el })
    fire(before, FocusEvent, 'focusout', { relatedTarget: el })
  }
  fire(el, FocusEvent, 'focus', { bubbles: false, relatedTarget: before })
  fire(el, FocusEvent, 'focusin', { relatedTarget: before })
}
const blurAll = () => {
  const el = document.activeElement
  if (!el || el === document.body) return
  let heard = false
  const hear = () => (heard = true)
  el.addEventListener('blur', hear, { once: true })
  el.blur()
  el.removeEventListener('blur', hear)
  if (heard) return
  fire(el, FocusEvent, 'blur', { bubbles: false })
  fire(el, FocusEvent, 'focusout', {})
}
const FOCUSABLE = `${CONTROLS},[tabindex]`

const mouse = ({ x, y }, more) => ({
  button: 0,
  clientX: x,
  clientY: y,
  detail: 1,
  isPrimary: true,
  pointerId: 1,
  pointerType: 'mouse',
  screenX: x,
  screenY: y,
  ...more,
})
const hoverOn = (el, spot) => {
  const still = mouse(spot, { button: -1, buttons: 0 })
  fire(el, PointerEvent, 'pointerover', still)
  fire(el, PointerEvent, 'pointerenter', { ...still, bubbles: false })
  fire(el, MouseEvent, 'mouseover', { ...still, button: 0 })
  fire(el, MouseEvent, 'mouseenter', { ...still, bubbles: false, button: 0 })
  fire(el, PointerEvent, 'pointermove', still)
  fire(el, MouseEvent, 'mousemove', { ...still, button: 0 })
}
const clickOn = (el, count) => {
  const spot = middle(el)
  touch(el)
  // The deepest thing under the pointer gets the events, as from a mouse.
  const top = at(spot.x, spot.y)
  const to = top && el.contains(top) ? top : el
  hoverOn(to, spot)
  for (let n = 1; n <= count; n++) {
    const down = mouse(spot, { buttons: 1, detail: n })
    const up = mouse(spot, { buttons: 0, detail: n })
    const heard = fire(to, PointerEvent, 'pointerdown', down)
    if (heard && fire(to, MouseEvent, 'mousedown', down)) {
      const near = to.closest(FOCUSABLE)
      if (near) focusOn(near)
      else blurAll()
    }
    // What the press opened or drew anew may have taken its place.
    const now = to.isConnected ? to : (at(spot.x, spot.y) ?? to)
    fire(now, PointerEvent, 'pointerup', up)
    if (heard) fire(now, MouseEvent, 'mouseup', up)
    fire(now, MouseEvent, 'click', up)
  }
  if (count === 2 && to.isConnected) fire(to, MouseEvent, 'dblclick', mouse(spot, { detail: 2 }))
}

const setValue = (el, value) => {
  const proto = {
    input: HTMLInputElement,
    select: HTMLSelectElement,
    textarea: HTMLTextAreaElement,
  }[el.localName].prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value)
}
const TYPED = /^(checkbox|radio|file|submit|button|reset|image|hidden)$/
const writes = (el) =>
  el.isContentEditable ||
  el.localName === 'textarea' ||
  (el.localName === 'input' && !TYPED.test(el.type))
const typeIn = (el, text) => {
  if (el.disabled || el.readOnly)
    throw new Refused(`it is ${el.disabled ? 'disabled' : 'read-only'}`)
  inView(el)
  touch(el)
  focusOn(el)
  if (el.isContentEditable) {
    getSelection().selectAllChildren(el)
    document.execCommand(text === '' ? 'delete' : 'insertText', false, text)
    return
  }
  setValue(el, text)
  fire(el, InputEvent, 'input', { cancelable: false, data: text, inputType: 'insertText' })
  fire(el, Event, 'change', { cancelable: false })
  if (el.value !== text) return `the field now reads "${cut(el.value, 100)}"`
}

const NAMES = { cmd: 'Meta', command: 'Meta', ctrl: 'Control', down: 'ArrowDown' }
Object.assign(NAMES, { esc: 'Escape', left: 'ArrowLeft', option: 'Alt', return: 'Enter' })
Object.assign(NAMES, { right: 'ArrowRight', space: ' ', up: 'ArrowUp' })
const CODES = { ' ': 32, 'ArrowDown': 40, 'ArrowLeft': 37, 'ArrowRight': 39, 'ArrowUp': 38 }
Object.assign(CODES, { Backspace: 8, Delete: 46, End: 35, Enter: 13, Escape: 27, Home: 36, Tab: 9 })
const press = (combo) => {
  const keys = (combo.length > 1 ? combo.split('+') : [combo]).map(
    (k) => NAMES[k.toLowerCase()] ?? k
  )
  const key = keys.pop()
  const held = (name) => keys.some((k) => k.toLowerCase() === name)
  const el = document.activeElement ?? document.body
  const code = CODES[key] ?? key.toUpperCase().charCodeAt(0)
  let named = key === ' ' ? 'Space' : key
  if (/^[a-z]$/i.test(key)) named = `Key${key.toUpperCase()}`
  if (/^\d$/.test(key)) named = `Digit${key}`
  const init = {
    altKey: held('alt'),
    code: named,
    ctrlKey: held('control'),
    key,
    keyCode: code,
    metaKey: held('meta'),
    shiftKey: held('shift'),
    which: code,
  }
  const plain = !init.metaKey && !init.ctrlKey && !init.altKey
  const goes = fire(el, KeyboardEvent, 'keydown', init)
  // A key an app handles does nothing more; any other does what the browser would.
  if (goes && plain) {
    const field = el.localName === 'input'
    if (key === 'Enter' && field) el.form?.requestSubmit()
    else if (key === 'Enter' && el.matches('button,a[href],summary')) el.click()
    else if (key === ' ' && el.matches('button,summary,input[type=checkbox],input[type=radio]'))
      el.click()
    else if (key === 'Tab') {
      const all = everything(document, FOCUSABLE).filter(
        (x) => x.tabIndex >= 0 && !x.disabled && shown(x)
      )
      const next = all[all.indexOf(el) + (init.shiftKey ? -1 : 1)]
      if (next) focusOn(next)
    } else if (key === 'Escape') document.querySelector('dialog:modal')?.close()
    else if (key === 'Backspace' && writes(el)) document.execCommand('delete')
    else if ((key.length === 1 || key === 'Enter') && writes(el))
      document.execCommand('insertText', false, key === 'Enter' ? '\n' : key)
  }
  fire(document.activeElement ?? el, KeyboardEvent, 'keyup', init)
  const now = document.activeElement
  return key === 'Tab' && now && now !== document.body ? `focus is on ${describe(now)}` : ''
}

const TICKS = 'input[type=checkbox],input[type=radio]'
/** The page as text: its words, and each control with the ref that names it from here on. */
const outline = (root) => {
  const lines = []
  let buf = ''
  const flush = () => {
    const line = flat(buf)
    if (line !== '' && line !== '-' && line !== lines.at(-1)) lines.push(line)
    buf = ''
  }
  const visit = (el, row) => {
    if (/^(script|style|noscript|template|head|logit-.*)$/.test(el.localName)) return
    if (el.matches(TICKS) && !shown(el) && seenPart(el) && el.ariaHidden !== 'true') {
      buf += ` [${describe(el)}] `
      return
    }
    const s = getComputedStyle(el)
    if (s.display === 'none' || Number(s.opacity) < 0.05) return
    const box = el.getBoundingClientRect()
    if (s.position === 'absolute' && box.width <= 1 && box.height <= 1 && !el.matches(FIELD)) return
    const block = !row && !s.display.startsWith('inline') && s.display !== 'contents'
    if (block) flush()
    else if (s.display !== 'inline') buf += ' '
    const parent = el.parentElement
    const hand =
      s.cursor === 'pointer' &&
      el.localName !== 'label' &&
      parent !== null &&
      getComputedStyle(parent).cursor !== 'pointer' &&
      !el.querySelector(CONTROLS)
    if (s.visibility === 'visible' && (el.matches(CONTROLS) || hand)) {
      if (el.matches('[role=combobox]') && el.querySelector(FIELD)) return into(el, row)
      buf += ` [${describe(el)}] `
      // A row that is itself a button still holds its own buttons.
      if (el.localName !== 'select')
        for (const inner of el.querySelectorAll(CONTROLS))
          if (shown(inner) && inner.parentElement?.closest(CONTROLS) === el)
            buf += ` [${describe(inner)}] `
      if (block) flush()
      return
    }
    if (/^h[1-6]$/.test(el.localName)) buf += `${'#'.repeat(Number(el.localName[1]))} `
    else if (el.localName === 'li' && block) buf += '- '
    else if (el.localName === 'img' && el.alt) buf += ` (image "${cut(flat(el.alt), 80)}") `
    else if (el.localName === 'iframe') buf += ` (frame ${cut(el.src, 80)}) `
    if (el.localName === 'tr' || el.getAttribute('role') === 'row') {
      flush()
      for (const [i, cell] of [...el.children].entries()) {
        if (i > 0) buf += ' | '
        visit(cell, true)
      }
      flush()
      return
    }
    into(el, row, s.visibility === 'visible')
    if (block) flush()
  }
  const into = (el, row, words = true) => {
    const nodes = el.localName === 'slot' ? el.assignedNodes() : []
    for (const n of nodes.length > 0 ? nodes : (el.shadowRoot ?? el).childNodes) {
      if (n.nodeType === Node.TEXT_NODE && words) buf += n.data
      else if (n.nodeType === Node.ELEMENT_NODE) visit(n, row)
    }
  }
  visit(root, false)
  flush()
  return lines
}

const read = ({ target, text, max }) => {
  const over = front()
  let roots = [document.body]
  if (flat(target) !== '') roots = [one(target, 'read')[0]]
  else if (over)
    roots = [
      over,
      ...everything(document, '[role=listbox],[role=menu],[role=alert],[role=status]').filter(
        (el) => shown(el) && !over.contains(el)
      ),
    ]
  let lines = roots.flatMap(outline)
  const wanted = flat(text).toLowerCase()
  if (wanted !== '') {
    const near = new Set()
    for (const [i, line] of lines.entries())
      if (line.toLowerCase().includes(wanted)) for (const n of [i - 1, i, i + 1]) near.add(n)
    lines = lines.filter((_, i) => near.has(i))
    if (lines.length === 0) return done(`nothing on the page says "${text}"`)
  }
  const room = Math.min(Math.max(Number(max) || 6000, 500), 20000)
  let size = 0
  const cutAt = lines.findIndex((line) => (size += line.length + 1) > room)
  const kept = cutAt < 0 ? lines : lines.slice(0, Math.max(cutAt, 1))
  const more = lines.length - kept.length
  const head = over && roots[0] === over ? ['(a dialog is open: this is what it shows)'] : []
  const tail =
    more > 0
      ? [`… ${more} more lines: read a \`target\`, look for a \`text\`, or raise \`max\``]
      : []
  return done([...head, ...kept.map((l) => cut(l, 1500)), ...tail].join('\n'))
}

const scroller = (el) => {
  for (let n = el; n; n = n.parentElement)
    if (n.scrollHeight > n.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(n).overflowY))
      return n
  return document.scrollingElement
}

const STEPS = {
  click: ({ double, target }) => {
    const el = single(target, 'click')
    if (el.disabled || el.getAttribute('aria-disabled') === 'true')
      throw new Refused(`${describe(el)}: a click does nothing`)
    clickOn(seenPart(el) ?? el, double === true ? 2 : 1)
    return done()
  },
  eval: ({ text }) => {
    // Its answer may come later: asked for with `answer`, once it is there.
    const run = async () => {
      try {
        return await (0, eval)(`(${text}\n)`)
      } catch (e) {
        if (!(e instanceof SyntaxError)) throw e
        return await (0, eval)(`(async () => {${text}\n})()`)
      }
    }
    const answer = { ready: false }
    page.answer = answer
    run().then(
      (v) => {
        let out
        try {
          out = typeof v === 'string' ? v : (JSON.stringify(v, null, 1) ?? String(v))
        } catch {
          out = String(v)
        }
        Object.assign(answer, { ready: true, result: done(cut(out, 4000)) })
      },
      (e) => Object.assign(answer, { ready: true, result: fail(String(e)) })
    )
    return { ok: true, wait: true }
  },
  hover: ({ target }) => {
    const el = single(target, 'hover')
    const spot = middle(el)
    touch(el)
    hoverOn(at(spot.x, spot.y) ?? el, spot)
    return done()
  },
  logs: ({ text }) => {
    const wanted = flat(text).toLowerCase()
    const fits = (line) => line.toLowerCase().includes(wanted)
    const log = page.log.map((l) => `${l.level}: ${l.line}`).filter(fits)
    const net = page.net.map((r) => `${r.method} ${r.url} → ${r.status} (${r.ms} ms)`).filter(fits)
    return done(
      [
        `Console:${log.length > 0 ? '' : ' nothing'}`,
        ...log.slice(-30),
        `Requests:${net.length > 0 ? '' : ' none'}`,
        ...net.slice(-30),
      ].join('\n')
    )
  },
  press: ({ target, text }) => {
    if (!text) throw new Refused('press needs a key in `text` ("Enter", "Cmd+K")')
    if (flat(target) !== '') focusOn(single(target, 'press'))
    return done(press(text))
  },
  read,
  scroll: ({ target, text }) => {
    const way = flat(text).toLowerCase()
    if (flat(target) !== '' && way === '') {
      one(target, 'scroll')[0].scrollIntoView({ behavior: 'instant', block: 'center' })
      return done()
    }
    const spot = at(innerWidth / 2, innerHeight / 2)
    const box = scroller(flat(target) === '' ? spot : one(target, 'scroll')[0])
    const step = {
      bottom: 1e9,
      down: box.clientHeight * 0.9,
      top: -1e9,
      up: box.clientHeight * -0.9,
    }
    if (!(way in step) && way !== '') throw new Refused('scroll goes up, down, top or bottom')
    box.scrollBy({ behavior: 'instant', top: step[way || 'down'] })
    const left = Math.round(box.scrollHeight - box.scrollTop - box.clientHeight)
    return done(left > 1 ? `${left}px more below` : 'at the bottom')
  },
  select: ({ target, text }) => {
    const el = single(target, 'select')
    if (el.localName !== 'select')
      throw new Refused(`${describe(el)} is not a native list: click it, then click the option`)
    const wanted = flat(text).toLowerCase()
    const options = [...el.options]
    const pick =
      options.find((o) => flat(o.label).toLowerCase() === wanted || o.value === text) ??
      options.find((o) => flat(o.label).toLowerCase().includes(wanted))
    if (!pick || wanted === '')
      throw new Refused(`it offers: ${options.map((o) => flat(o.label)).join(' · ')}`)
    touch(el)
    focusOn(el)
    setValue(el, pick.value)
    fire(el, Event, 'input', { cancelable: false })
    fire(el, Event, 'change', { cancelable: false })
    return done()
  },
  type: ({ submit, target, text }) => {
    const el =
      flat(target) === '' && writes(document.activeElement ?? document.body)
        ? document.activeElement
        : single(target, 'type', writes)
    const told = typeIn(el, text ?? '')
    if (submit === true) press('Enter')
    return done(told)
  },
  upload: ({ file, target }) => {
    const found = one(target, 'upload')
    const own = (el) => (el.matches('input[type=file]') ? el : el.querySelector('input[type=file]'))
    const any = everything(document, 'input[type=file]')
    const el = found.map(own).find(Boolean) ?? (any.length === 1 ? any[0] : null)
    if (!el) throw new Refused(`"${target}" takes no file`)
    const bytes = Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0))
    const held = new DataTransfer()
    held.items.add(new File([bytes], file.name, { type: file.type }))
    el.files = held.files
    fire(el, Event, 'input', { cancelable: false })
    fire(el, Event, 'change', { cancelable: false })
    return done()
  },
}

const LOCAL = /^(localhost|.+\.localhost|127(\.\d+){3}|0\.0\.0\.0|\[::1\])$/
const act = (step) => {
  if (!LOCAL.test(location.hostname)) return { away: location.href, ok: false }
  if (!document.body) return fail('the page is empty')
  // What was pointed at has been read once the agent goes on.
  if (!/^(read|logs|eval)$/.test(step.do)) {
    document.querySelector('logit-point')?.dismiss?.()
    // Settling starts now: what it sets off may take a moment to show.
    page.moved = performance.now()
  }
  page.driven = performance.now() + 5000
  page.accept = step.accept
  try {
    return STEPS[step.do](step)
  } catch (e) {
    return fail(e instanceof Refused ? e.message : `the page refused it: ${e}`)
  }
}

/** Whether the page has settled, where it is, and what went wrong since line `since`. */
const look = (since) => ({
  answer: page.answer?.ready ? page.answer.result : null,
  asked: page.asked.splice(0),
  errors: page.log.filter((l) => l.n > since && l.level === 'error').map((l) => l.line),
  height: innerHeight,
  leaving: page.leaving === true,
  pending: page.pending,
  quiet: performance.now() - page.moved,
  ready: document.readyState === 'complete' && document.body !== null,
  said: page.said ?? 0,
  title: document.title,
  url: location.href,
  width: innerWidth,
})
/** Leaves for `to` (null reloads): marked, so the page left is never taken for the new one. */
const leave = (to) => {
  const same = to !== null && to.split('#')[0] === location.href.split('#')[0]
  if (to === location.href) return { stays: true }
  if (!same) page.leaving = true
  if (to === null) location.reload()
  else location.assign(to)
  return { stays: same }
}
/** Whether `words` (or a selector) are on the page now. */
const has = (words) => {
  const wanted = flat(words).toLowerCase()
  if (flat(document.body?.innerText).toLowerCase().includes(wanted)) return true
  return document.body !== null && locate(words).length > 0
}
/** Where a thing is, to take its picture. */
const boxOf = (target) => {
  document.querySelector('logit-touch')?.remove()
  if (!target) return { height: innerHeight, ok: true, width: innerWidth, x: 0, y: 0 }
  try {
    const el = seenPart(one(target, 'screenshot')[0])
    inView(el)
    const r = el.getBoundingClientRect()
    const [x, y] = [Math.max(0, r.left - 8), Math.max(0, r.top - 8)]
    const right = Math.min(innerWidth, r.right + 8)
    return { height: Math.min(innerHeight, r.bottom + 8) - y, ok: true, width: right - x, x, y }
  } catch (e) {
    return fail(e.message)
  }
}
