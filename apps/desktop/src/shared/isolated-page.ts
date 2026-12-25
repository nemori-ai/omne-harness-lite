export const ISOLATED_SCHEME = 'omne-isolated'

export type IsolatedLook = Readonly<{ css: string; scheme: 'light' | 'dark'; lang: string }>

export type ToIsolated =
  | (Readonly<{ t: 'look' }> & IsolatedLook)
  | Readonly<{ t: 'module'; code: string }>
  | Readonly<{ t: 'begin'; most: number }>
  | Readonly<{ t: 'write'; text: string }>
  | Readonly<{ t: 'run' }>
  | Readonly<{ t: 'read'; ask: number }>
  | Readonly<{ t: 'step'; ask: number; step: IsolatedStep }>

/** What to do to one control inside: `control` is the name the page told it by, or its id. */
export type IsolatedStep = Readonly<{ control: string }> &
  (
    | Readonly<{ do: 'click' }>
    | Readonly<{ do: 'type'; text: string }>
    | Readonly<{ do: 'key'; key: string }>
  )

export type IsolatedControl = Readonly<{
  name: string
  role: string
  value: string
  x: number
  y: number
  w: number
  h: number
}>

/** What an isolated page tells the application; `byPerson` is written by its outer page, never by what runs inside. */
export type FromIsolated = Readonly<{ byPerson: boolean }> &
  (
    | Readonly<{ t: 'ready' }>
    | Readonly<{ t: 'size'; height: number }>
    | Readonly<{ t: 'fault'; text: string }>
    | Readonly<{ t: 'open'; url: string }>
    | Readonly<{ t: 'send'; value: unknown }>
    | (Readonly<{ t: 'held'; ask: number; did?: 'done' | 'missing' }> & IsolatedHeld)
  )

/** What is in an isolated page now, in its own words: its text, and its controls in the order drawn. */
export type IsolatedHeld = Readonly<{
  text: string
  controls: readonly IsolatedControl[]
  more: number
}>

const NAME = 'd-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}'
const LOCALHOST = new RegExp(`^${NAME}\\.localhost(?::\\d{1,5})?$`)

export const isIsolatedHost = (host: string): boolean => LOCALHOST.test(host)

// One host a page: the browser keeps each in a process of its own, away from the application and the others.
export function isolatedAddress(
  page: Readonly<{ protocol: string; port: string }>,
  id: string,
): string {
  if (page.protocol !== 'http:' && page.protocol !== 'https:')
    return `${ISOLATED_SCHEME}://d-${id}/`
  const port = page.port === '' ? '' : `:${page.port}`
  return `${page.protocol}//d-${id}.localhost${port}/`
}

const OUTER = '<!doctype html><meta charset=utf-8><body><script src="/outer.js"></script>'

const OUTER_SCRIPT = `
document.documentElement.style.cssText = document.body.style.cssText = 'margin:0;height:100%;background:transparent'
const inner = document.createElement('iframe')
inner.src = '/inner'
inner.style.cssText = 'display:block;width:100%;height:100%;border:0;background:transparent'
document.body.append(inner)
addEventListener('message', ({ source, data }) => {
  if (source === parent) {
    if (data.t === 'look') document.documentElement.style.colorScheme = data.scheme
    inner.contentWindow.postMessage(data, '*')
  } else if (source === inner.contentWindow && typeof data === 'object' && data !== null)
    parent.postMessage({ ...data, byPerson: navigator.userActivation.isActive }, '*')
})
`

const INNER = `<!doctype html><html><head><meta charset=utf-8><style>
html{overflow-x:auto;overflow-y:hidden}
html,body{margin:0;background:transparent}
main{display:flow-root}
</style><style id=look></style></head><body><main id=main></main><script>{
const main = document.getElementById('main')
const look = document.getElementById('look')
const say = message => parent.postMessage(message, '*')
const fault = reason => say({ t: 'fault', text: String(reason) })
let sink, root, tall, most = Infinity
let settled = Promise.resolve()
let running = Promise.resolve()
const measure = () => {
  const height = Math.ceil(main.getBoundingClientRect().height)
  if (height === tall) return
  tall = height
  document.documentElement.style.overflowY = height > most ? 'auto' : 'hidden'
  say({ t: 'size', height })
}
const sized = new ResizeObserver(measure)
// The browser says that a script is through only when it came from an address.
const loaded = script => new Promise(done => {
  const from = script.src || 'what a module imports'
  if (!script.src) script.src = URL.createObjectURL(new Blob([script.textContent], { type: 'text/javascript' }))
  script.onload = done
  script.onerror = () => {
    fault('could not load ' + from)
    done()
  }
})
const begin = () => {
  sink = document.implementation.createHTMLDocument('')
  sink.open()
  sink.write('<!doctype html><body><div id=root>')
  root = sink.getElementById('root')
  main.replaceChildren(root)
  tall = undefined
  sized.observe(main)
}
const run = async () => {
  const mine = root
  sink.close()
  await settled
  for (const still of [...mine.querySelectorAll('script')]) {
    if (mine !== root) return
    const script = document.createElement('script')
    for (const { name, value } of still.attributes) script.setAttribute(name, value)
    script.async = still.hasAttribute('async')
    script.textContent = still.textContent
    const waits = (script.src || script.type === 'module') && !script.async
    const done = waits ? loaded(script) : undefined
    still.replaceWith(script)
    await done
  }
  document.dispatchEvent(new Event('DOMContentLoaded', { bubbles: true }))
  dispatchEvent(new Event('load'))
}
const INPUTS = { range: 'slider', number: 'spinbutton', checkbox: 'checkbox', radio: 'radio', button: 'button', submit: 'button', reset: 'button', image: 'button' }
const TAGS = { A: 'link', SELECT: 'combobox', TEXTAREA: 'textbox' }
const ACTED = 'button,a[href],input,select,textarea,summary,[contenteditable],[tabindex],[onclick],' +
  ['button', 'link', 'slider', 'spinbutton', 'textbox', 'searchbox', 'combobox', 'checkbox', 'switch', 'radio', 'tab', 'option', 'menuitem']
    .map(role => '[role=' + role + ']').join()
const UNREAD = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'SELECT', 'TEXTAREA', 'NOSCRIPT'])
const one = text => String(text ?? '').replace(/\\s+/g, ' ').trim()
const under = function* (at) {
  for (const each of at.querySelectorAll('*')) {
    yield each
    if (each.shadowRoot) yield* under(each.shadowRoot)
  }
}
const shown = each => each.getClientRects().length > 0 && getComputedStyle(each).visibility === 'visible'
const labelText = label => {
  const copy = label.cloneNode(true)
  for (const part of copy.querySelectorAll('output,input,select,textarea,button')) part.remove()
  return one(copy.textContent)
}
const roleOf = each =>
  each.getAttribute('role') || (each.tagName === 'INPUT' ? INPUTS[each.type] || 'textbox' : TAGS[each.tagName]) ||
  (each.isContentEditable ? 'textbox' : 'button')
const nameOf = each => {
  const by = each.getAttribute('aria-labelledby')?.split(' ').map(id => each.getRootNode().getElementById(id)?.textContent).join(' ')
  const own = each.matches('input[type=button],input[type=submit],input[type=reset]') ? each.value
    : each.matches('input,select,textarea') || each.isContentEditable ? '' : each.textContent
  const said = [each.getAttribute('aria-label'), by, each.labels?.[0] && labelText(each.labels[0]), each.placeholder,
    own, each.title, each.name, each.id, roleOf(each)]
  return said.map(one).find(name => name !== '').slice(0, 80)
}
const valueOf = each => {
  if (each.matches('input[type=checkbox],input[type=radio]')) return each.checked ? 'on' : 'off'
  if (each.matches('input[type=password]')) return each.value && '(not shown)'
  if (each.matches('button,input[type=button],input[type=submit],input[type=reset]')) return state(each)
  if (each.matches('input,select,textarea')) return String(each.value)
  return each.isContentEditable ? one(each.textContent) : state(each)
}
const state = each => {
  const told = ['valuenow', 'checked', 'pressed', 'selected', 'expanded'].find(key => each.hasAttribute('aria-' + key))
  return told === undefined ? '' : each.getAttribute('aria-' + told)
}
const first = new WeakMap()
const controls = () => {
  const same = new Map()
  return [...under(main)].filter(each => each.matches(ACTED) && shown(each)).map(at => {
    const base = nameOf(at)
    const count = (same.get(base) ?? 0) + 1
    same.set(base, count)
    const name = count === 1 ? base : base + ' #' + count
    if (!first.has(at)) first.set(at, name)
    return { at, name }
  })
}
// A label may hold the value it shows, so a control is also known by the name it was first told by.
const named = control => {
  const all = controls()
  return (all.find(({ name }) => name === control) ?? all.find(({ at }) => first.get(at) === control || at.id === control))?.at
}
const textIn = () => {
  let said = ''
  const walk = at => {
    if (said.length > 2000) return
    if (at.nodeType === Node.TEXT_NODE) said += at.data
    if (at.nodeType !== Node.ELEMENT_NODE || UNREAD.has(at.tagName)) return
    const style = getComputedStyle(at)
    if (style.display === 'none' || style.visibility === 'hidden') return
    const apart = style.display === 'inline' ? '' : ' '
    said += apart
    const slotted = at.tagName === 'SLOT' ? at.assignedNodes() : []
    for (const each of slotted.length > 0 ? slotted : (at.shadowRoot ?? at).childNodes) walk(each)
    said += apart
  }
  walk(main)
  return one(said).slice(0, 600)
}
const answer = (ask, did) => {
  const all = controls()
  say({
    t: 'held', ask, did, text: textIn(), more: Math.max(0, all.length - 60),
    controls: all.slice(0, 60).map(({ at, name }) => {
      const { x, y, width: w, height: h } = at.getBoundingClientRect()
      const off = at.matches(':disabled,[aria-disabled=true]') ? ' disabled' : ''
      return { name, role: roleOf(at) + off, value: valueOf(at).slice(0, 120), x, y, w, h }
    }),
  })
}
const tell = (at, ...kinds) => {
  for (const kind of kinds) at.dispatchEvent(new Event(kind, { bubbles: true, composed: true }))
}
const BY = { ArrowUp: 'stepUp', ArrowRight: 'stepUp', ArrowDown: 'stepDown', ArrowLeft: 'stepDown' }
const act = {
  click(at) {
    if (at.click) at.click()
    else at.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true }))
  },
  type(at, { text }) {
    let value = text
    if (at.tagName === 'SELECT') {
      const wanted = [...at.options].find(option => option.value === text || one(option.label) === one(text))
      if (wanted === undefined) throw new Error('there is no option ' + JSON.stringify(text) + '; there are: ' + [...at.options].map(option => option.label).join(', '))
      value = wanted.value
    }
    // By the setter of the kind of element: a framework that keeps its own on the element would take the change for its own.
    if (at.matches('input,select,textarea')) Reflect.set(Object.getPrototypeOf(at), 'value', value, at)
    else at.textContent = text
    tell(at, 'input', 'change')
  },
  key(at, { key }) {
    const pressed = kind => at.dispatchEvent(new KeyboardEvent(kind, { key, bubbles: true, cancelable: true, composed: true }))
    if (pressed('keydown')) {
      if (BY[key] && at.matches('input[type=range],input[type=number]')) {
        at[BY[key]]()
        tell(at, 'input', 'change')
      } else if (key === 'Enter' && at.matches('input') && at.form) at.form.requestSubmit()
      else if ((key === 'Enter' || key === ' ') && at.matches('button,summary,a[href]')) at.click()
    }
    pressed('keyup')
  },
}
const told = {
  async read({ ask }) {
    await running
    answer(ask)
  },
  async step({ ask, step }) {
    await running
    const at = named(step.control)
    if (at === undefined) return answer(ask, 'missing')
    at.scrollIntoView({ block: 'nearest' })
    at.focus?.({ preventScroll: true })
    try {
      act[step.do](at, step)
    } catch (thrown) {
      fault(thrown)
    }
    await new Promise(done => setTimeout(done, 150))
    answer(ask, 'done')
  },
  look({ css, lang }) {
    look.textContent = css
    document.documentElement.lang = lang
  },
  module({ code }) {
    const script = document.createElement('script')
    script.type = 'module'
    script.async = false
    script.textContent = code
    const done = loaded(script)
    settled = settled.then(() => done)
    document.head.append(script)
  },
  begin(message) {
    most = message.most
    begin()
  },
  // Measured here too: a browser tells a page that is out of view of no change of size.
  write({ text }) {
    sink.write(text)
    measure()
  },
  run() {
    running = run().catch(fault)
  },
}
addEventListener('message', ({ source, data }) => {
  if (source === parent) told[data.t](data)
})
addEventListener('error', event => fault(event.message))
addEventListener('unhandledrejection', event => fault(event.reason))
addEventListener('click', event => {
  const link = event.composedPath().find(at => at instanceof Element && at.matches('a[href]'))
  if (link === undefined || event.defaultPrevented) return
  if (link.getAttribute('href').startsWith('#')) return
  event.preventDefault()
  say({ t: 'open', url: String(link.href) })
})
window.omne = Object.freeze({ send: value => say({ t: 'send', value }) })
say({ t: 'ready' })
}</script></body></html>`

const headers = (type: string, policy: readonly string[]): Readonly<Record<string, string>> => ({
  'content-type': `${type}; charset=utf-8`,
  'content-security-policy': policy.join('; '),
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
})

// The outer page frames nothing but its own host, so what runs inside cannot take its frame anywhere else.
const OUTER_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'unsafe-inline'",
  "frame-src 'self'",
]

const INNER_POLICY = [
  'sandbox allow-scripts',
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' blob: https:",
  "style-src 'unsafe-inline' https:",
  'img-src https: data: blob:',
  'media-src https: data: blob:',
  "font-src 'self' https: data:",
  'connect-src https: wss:',
  "form-action 'none'",
  "base-uri 'none'",
]

const FILES: ReadonlyMap<string, () => Response> = new Map([
  ['/', () => new Response(OUTER, { headers: headers('text/html', OUTER_POLICY) })],
  [
    '/outer.js',
    () => new Response(OUTER_SCRIPT, { headers: headers('text/javascript', OUTER_POLICY) }),
  ],
  ['/inner', () => new Response(INNER, { headers: headers('text/html', INNER_POLICY) })],
])

const FONT = /^\/assets\/[^/]+\.woff2$/

const refuse = (status: number, body: string): Response =>
  new Response(body, {
    status,
    headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' },
  })

export async function answerIsolated(
  method: string,
  path: string,
  font: (path: string) => Promise<Response>,
): Promise<Response> {
  if (method !== 'GET') return refuse(405, 'method not allowed')
  const file = FILES.get(path)
  if (file !== undefined) return file()
  if (!FONT.test(path)) return refuse(404, 'not found')
  const answer = await font(path)
  if (!answer.ok) return refuse(404, 'not found')
  return new Response(answer.body, {
    headers: {
      'content-type': 'font/woff2',
      // The inner page has no origin of its own, so its request for a typeface is always a foreign one.
      'access-control-allow-origin': '*',
      'cache-control': 'no-store',
    },
  })
}
