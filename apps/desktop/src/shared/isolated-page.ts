/** Where the desktop application serves isolated pages; a browser gets them under `*.localhost` instead. */
export const ISOLATED_SCHEME = 'omne-isolated'

export type IsolatedLook = Readonly<{ css: string; scheme: 'light' | 'dark'; lang: string }>

/** What the application tells an isolated page. */
export type ToIsolated =
  | (Readonly<{ t: 'look' }> & IsolatedLook)
  | Readonly<{ t: 'module'; code: string }>
  | Readonly<{ t: 'begin'; most: number }>
  | Readonly<{ t: 'write'; text: string }>
  | Readonly<{ t: 'run' }>

/** What an isolated page tells the application; `byPerson` is written by its outer page, never by what runs inside. */
export type FromIsolated = Readonly<{ byPerson: boolean }> &
  (
    | Readonly<{ t: 'ready' }>
    | Readonly<{ t: 'size'; height: number }>
    | Readonly<{ t: 'fault'; text: string }>
    | Readonly<{ t: 'open'; url: string }>
    | Readonly<{ t: 'send'; value: unknown }>
  )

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
const measure = () => {
  const height = Math.ceil(main.getBoundingClientRect().height)
  if (height === tall) return
  tall = height
  document.documentElement.style.overflowY = height > most ? 'auto' : 'hidden'
  say({ t: 'size', height })
}
const sized = new ResizeObserver(measure)
const loaded = script => new Promise(done => {
  script.onload = done
  script.onerror = () => {
    if (script.src) fault('could not load ' + script.src)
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
const told = {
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
  run,
}
addEventListener('message', ({ source, data }) => {
  if (source === parent) told[data.t](data)
})
addEventListener('error', event => fault(event.message))
addEventListener('unhandledrejection', event => fault(event.reason))
addEventListener('click', event => {
  const link = event.target instanceof Element ? event.target.closest('a[href]') : null
  if (link === null || event.defaultPrevented) return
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
  "script-src 'unsafe-inline' 'unsafe-eval' https:",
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

/** What the host of an isolated page answers: its two pages, and the typefaces of the application; nothing else. */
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
