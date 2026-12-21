import { randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

/** One sign-in strategy a real site uses, served on an origin of its own. */
export type SimKind = 's1' | 's2' | 's3'

export type SimSite = Readonly<{ kind: SimKind; origin: string; home: string }>

export type Sim = Readonly<{
  sites: Readonly<Record<SimKind, SimSite>>
  close(): Promise<void>
}>

const USER = 'sim-user'
const PASSWORD = 'sim-pass'

type Reply = Readonly<{
  status?: number
  headers?: Record<string, string | string[]>
  body: string
}>
type Route = (request: IncomingMessage, url: URL, body: string) => Reply

function page(title: string, body: string): Reply {
  return {
    headers: { 'content-type': 'text/html; charset=utf-8' },
    body: `<!doctype html><title>${title}</title>${body}`,
  }
}

function json(value: unknown, status = 200): Reply {
  return { status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) }
}

function cookies(request: IncomingMessage): Map<string, string> {
  return new Map(
    (request.headers.cookie ?? '')
      .split(';')
      .map(pair => pair.trim().split('='))
      .filter((pair): pair is [string, string] => pair.length === 2)
      .map(([name, value]) => [name, value]),
  )
}

const token = (): string => randomBytes(12).toString('hex')

/** The status line every home page shows; the matrix reads it. */
const STATUS_SCRIPT = (probe: string) => `<p id="status">STATUS:loading</p><script>
const say = text => { document.getElementById('status').textContent = 'STATUS:' + text; document.title = text }
${probe}
</script>`

const SIGN_IN_FORM = (action: string, extra = '') => `<h1>Sign in</h1>
<form id="f" method="post" action="${action}">${extra}
<label>Username <input name="user" autocomplete="username"></label>
<label>Password <input name="password" type="password" autocomplete="current-password"></label>
<button type="submit">Sign in</button></form>`

const valid = (form: URLSearchParams | Record<string, unknown>): boolean => {
  const get = (key: string) => (form instanceof URLSearchParams ? form.get(key) : form[key])
  return get('user') === USER && get('password') === PASSWORD
}

/** S1: a server session in an HttpOnly cookie, a CSRF token in the form. */
function s1(): Route {
  const sessions = new Set<string>()
  return (request, url, body) => {
    if (url.pathname === '/login' && request.method === 'POST') {
      const form = new URLSearchParams(body)
      if (form.get('csrf') !== cookies(request).get('csrf') || !valid(form))
        return page('refused', '<p>STATUS:refused</p>')
      const sid = token()
      sessions.add(sid)
      return {
        status: 303,
        headers: {
          location: '/',
          'set-cookie': `sid=${sid}; HttpOnly; Path=/; SameSite=Lax; Max-Age=86400`,
        },
        body: '',
      }
    }
    if (url.pathname === '/login') {
      const csrf = token()
      return {
        ...page(
          'Sign in',
          SIGN_IN_FORM('/login', `<input type="hidden" name="csrf" value="${csrf}">`),
        ),
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'set-cookie': `csrf=${csrf}; Path=/`,
        },
      }
    }
    const sid = cookies(request).get('sid')
    return sid !== undefined && sessions.has(sid)
      ? page('signed-in', `<p id="status">STATUS:signed-in</p>`)
      : page('signed-out', `<p id="status">STATUS:signed-out</p><a href="/login">Sign in</a>`)
  }
}

/** S2: a single-page app keeps a bearer token in localStorage and sends it in a header. */
function s2(): Route {
  const tokens = new Set<string>()
  return (request, url, body) => {
    if (url.pathname === '/api/login') {
      if (!valid(JSON.parse(body || '{}') as Record<string, unknown>))
        return json({ error: 'no' }, 401)
      const jwt = `jwt.${token()}`
      tokens.add(jwt)
      return json({ token: jwt })
    }
    if (url.pathname === '/api/me') {
      const bearer = /^Bearer (.+)$/u.exec(request.headers.authorization ?? '')?.[1]
      return bearer !== undefined && tokens.has(bearer) ? json({ user: USER }) : json({}, 401)
    }
    if (url.pathname === '/login')
      return page(
        'Sign in',
        `${SIGN_IN_FORM('#')}<script>
document.getElementById('f').addEventListener('submit', async event => {
  event.preventDefault()
  const form = new FormData(event.target)
  const answer = await fetch('/api/login', { method: 'POST', body: JSON.stringify({ user: form.get('user'), password: form.get('password') }) })
  if (answer.ok) { localStorage.setItem('jwt', (await answer.json()).token); location.href = '/' }
})</script>`,
      )
    return page(
      'loading',
      STATUS_SCRIPT(`const jwt = localStorage.getItem('jwt')
const x = new XMLHttpRequest(); x.open('GET', '/api/me', false)
if (jwt) x.setRequestHeader('authorization', 'Bearer ' + jwt)
x.send(); say(x.status === 200 ? 'signed-in' : 'signed-out')`),
    )
  }
}

/** S3: the session is bound to a device id the page keeps in localStorage. */
function s3(): Route {
  const sessions = new Map<string, string>()
  return (request, url, body) => {
    if (url.pathname === '/api/login') {
      const form = JSON.parse(body || '{}') as Record<string, unknown>
      if (!valid(form) || typeof form.device !== 'string') return json({ error: 'no' }, 401)
      const sid = token()
      sessions.set(sid, form.device)
      return {
        ...json({ ok: true }),
        headers: {
          'content-type': 'application/json',
          'set-cookie': `dsid=${sid}; HttpOnly; Path=/; Max-Age=86400`,
        },
      }
    }
    if (url.pathname === '/api/me') {
      const device = sessions.get(cookies(request).get('dsid') ?? '')
      if (device === undefined) return json({ state: 'signed-out' })
      return json({ state: device === request.headers['x-device'] ? 'signed-in' : 'reverify' })
    }
    const device = `<script>if (!localStorage.getItem('deviceId')) localStorage.setItem('deviceId', crypto.randomUUID())</script>`
    if (url.pathname === '/login')
      return page(
        'Sign in',
        `${device}${SIGN_IN_FORM('#')}<script>
document.getElementById('f').addEventListener('submit', async event => {
  event.preventDefault()
  const form = new FormData(event.target)
  const answer = await fetch('/api/login', { method: 'POST', body: JSON.stringify({ user: form.get('user'), password: form.get('password'), device: localStorage.getItem('deviceId') }) })
  if (answer.ok) location.href = '/'
})</script>`,
      )
    return page(
      'loading',
      `${device}${STATUS_SCRIPT(`const x = new XMLHttpRequest(); x.open('GET', '/api/me', false)
x.setRequestHeader('x-device', localStorage.getItem('deviceId')); x.send()
say(JSON.parse(x.responseText).state)`)}`,
    )
  }
}

const ROUTES: Readonly<Record<SimKind, () => Route>> = { s1, s2, s3 }

async function serveOne(
  route: Route,
): Promise<Readonly<{ origin: string; close(): Promise<void> }>> {
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const chunks: Buffer[] = []
    request.on('data', chunk => chunks.push(chunk as Buffer))
    request.on('end', () => {
      const reply = route(
        request,
        new URL(request.url ?? '/', 'http://sim'),
        Buffer.concat(chunks).toString('utf8'),
      )
      response.writeHead(reply.status ?? 200, reply.headers ?? {})
      response.end(reply.body)
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    origin: `http://127.0.0.1:${String(port)}`,
    close: () => new Promise(resolve => server.close(() => resolve())),
  }
}

/** The simulated sites, each on its own loopback origin; the credentials are `SIM_CREDENTIALS`. */
export async function serveSim(kinds: readonly SimKind[] = ['s1', 's2', 's3']): Promise<Sim> {
  const served = await Promise.all(
    kinds.map(async kind => [kind, await serveOne(ROUTES[kind]())] as const),
  )
  return {
    sites: Object.fromEntries(
      served.map(([kind, one]) => [kind, { kind, origin: one.origin, home: `${one.origin}/` }]),
    ) as Record<SimKind, SimSite>,
    close: async () => {
      await Promise.all(served.map(([, one]) => one.close()))
    },
  }
}

export const SIM_CREDENTIALS = { user: USER, password: PASSWORD } as const
