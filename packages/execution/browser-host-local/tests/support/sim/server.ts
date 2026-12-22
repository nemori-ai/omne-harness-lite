import { createHmac, randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

// The sites speak plain http on this machine, where an engine keeps no cookie marked Secure: none is sent here.
export type SimKind = 's1' | 's2' | 's3' | 's4' | 's5' | 's6' | 's7' | 's8'

export type SimSite = Readonly<{ kind: SimKind | 'idp'; origin: string; home: string }>

export type Sim = Readonly<{
  sites: Readonly<Record<SimKind, SimSite>>
  idp: SimSite
  close(): Promise<void>
}>

const USER = 'sim-user'
const PASSWORD = 'sim-pass'
const JWT_SECRET = 'sim-jwt-secret'
const COOKIE_MAX_AGE = 86_400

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

function json(value: unknown, status = 200, headers: Record<string, string> = {}): Reply {
  return {
    status,
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(value),
  }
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

const valid = (form: URLSearchParams | Record<string, unknown>): boolean => {
  const get = (key: string) => (form instanceof URLSearchParams ? form.get(key) : form[key])
  return get('user') === USER && get('password') === PASSWORD
}

const STATUS_BODY = `<p id="status">STATUS:loading</p><p id="idb">IDB:loading</p><p id="session">SESSION:loading</p>`

const IDB_WRITE = `const idbWrite = () => new Promise(resolve => {
  try {
    const request = indexedDB.open('sim-idb', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('probe')
    request.onerror = () => resolve()
    request.onsuccess = () => {
      const tx = request.result.transaction('probe', 'readwrite')
      tx.objectStore('probe').put('kept', 'k')
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    }
  } catch { resolve() }
})`

function statusScript(probe: string, onArrival = ''): string {
  return `<script>
const say = (state, extra = '') => {
  document.getElementById('status').textContent = 'STATUS:' + state
  document.title = state
  document.getElementById('session').textContent = 'SESSION:' + (sessionStorage.getItem('short') ? 'present' : 'empty')
}
const idbCheck = () => new Promise(resolve => {
  try {
    const request = indexedDB.open('sim-idb')
    request.onupgradeneeded = () => { try { request.result.createObjectStore('probe') } catch {} }
    request.onerror = () => resolve(false)
    request.onsuccess = () => {
      const db = request.result
      if (!db.objectStoreNames.contains('probe')) { resolve(false); return }
      const get = db.transaction('probe').objectStore('probe').get('k')
      get.onsuccess = () => resolve(get.result === 'kept')
      get.onerror = () => resolve(false)
    }
  } catch { resolve(false) }
})
${IDB_WRITE}
const arrival = async () => {
  if (!location.search.includes('just=1')) return
  await idbWrite()
  ${onArrival}
  history.replaceState(null, '', '/')
}
const report = async state => {
  document.getElementById('idb').textContent = 'IDB:' + ((await idbCheck()) ? 'present' : 'empty')
  say(state)
}
const run = async () => {
  await arrival()
  ${probe}
}
run()
</script>`
}

const SIGN_IN_FORM = (action: string, extra = '') => `<h1>Sign in</h1>
<form id="f" method="post" action="${action}">${extra}
<label>Username <input name="user" autocomplete="username"></label>
<label>Password <input name="password" type="password" autocomplete="current-password"></label>
<button type="submit">Sign in</button></form>`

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
          location: '/?just=1',
          'set-cookie': `sid1=${sid}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${String(COOKIE_MAX_AGE)}`,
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
    if (url.pathname === '/api/me') {
      const sid = cookies(request).get('sid1')
      return json({ state: sid !== undefined && sessions.has(sid) ? 'signed-in' : 'signed-out' })
    }
    return page(
      'loading',
      `${STATUS_BODY}${statusScript(`fetch('/api/me', {credentials: 'include'}).then(r => r.json()).then(b => report(b.state))`)}`,
    )
  }
}

function jwtFor(user: string): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const head = encode({ alg: 'HS256', typ: 'JWT' })
  const payload = encode({ sub: user, exp: Math.floor(Date.now() / 1000) + COOKIE_MAX_AGE })
  const signature = createHmac('sha256', JWT_SECRET)
    .update(`${head}.${payload}`)
    .digest('base64url')
  return `${head}.${payload}.${signature}`
}

function verifyJwt(raw: string): boolean {
  const parts = raw.split('.')
  if (parts.length !== 3) return false
  const [head, payload, signature] = parts
  const expected = createHmac('sha256', JWT_SECRET).update(`${head}.${payload}`).digest('base64url')
  if (signature !== expected) return false
  try {
    const claims = JSON.parse(Buffer.from(payload ?? '', 'base64url').toString('utf8')) as {
      sub?: unknown
      exp?: unknown
    }
    return claims.sub === USER && typeof claims.exp === 'number' && claims.exp * 1000 > Date.now()
  } catch {
    return false
  }
}

function s2(): Route {
  return (request, url, body) => {
    if (url.pathname === '/api/login') {
      if (!valid(JSON.parse(body || '{}') as Record<string, unknown>))
        return json({ error: 'no' }, 401)
      return json({ token: jwtFor(USER) })
    }
    if (url.pathname === '/api/me') {
      const bearer = /^Bearer (.+)$/u.exec(request.headers.authorization ?? '')?.[1]
      return json({ state: bearer !== undefined && verifyJwt(bearer) ? 'signed-in' : 'signed-out' })
    }
    if (url.pathname === '/login')
      return page(
        'Sign in',
        `${SIGN_IN_FORM('#')}<script>
document.getElementById('f').addEventListener('submit', async event => {
  event.preventDefault()
  const form = new FormData(event.target)
  const answer = await fetch('/api/login', { method: 'POST', body: JSON.stringify({ user: form.get('user'), password: form.get('password') }) })
  if (answer.ok) { localStorage.setItem('jwt', (await answer.json()).token); location.href = '/?just=1' }
})</script>`,
      )
    return page(
      'loading',
      `${STATUS_BODY}${statusScript(`const jwt = localStorage.getItem('jwt')
fetch('/api/me', { headers: jwt ? { authorization: 'Bearer ' + jwt } : {} }).then(r => r.json()).then(b => report(b.state))`)}`,
    )
  }
}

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
          'set-cookie': `dsid=${sid}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${String(COOKIE_MAX_AGE)}`,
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
  if (answer.ok) location.href = '/?just=1'
})</script>`,
      )
    return page(
      'loading',
      `${device}${STATUS_BODY}${statusScript(`fetch('/api/me', { headers: { 'x-device': localStorage.getItem('deviceId') ?? '' } }).then(r => r.json()).then(b => report(b.state))`)}`,
    )
  }
}

type Shared = { readonly codes: Map<string, string> }

function s4(idpOrigin: string, shared: Shared): Route {
  const sessions = new Set<string>()
  return (request, url, body) => {
    const siteOrigin = `http://${request.headers.host ?? '127.0.0.1'}`
    if (url.pathname === '/api/oauth/token' && request.method === 'POST') {
      const { code } = JSON.parse(body || '{}') as { code?: string }
      if (code === undefined || shared.codes.get(code) !== 'site') return json({ ok: false }, 400)
      shared.codes.delete(code)
      const sid = token()
      sessions.add(sid)
      return json({ ok: true }, 200, {
        'set-cookie': `sid4=${sid}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${String(COOKIE_MAX_AGE)}`,
      })
    }
    if (url.pathname === '/callback') {
      const code = url.searchParams.get('code') ?? ''
      return page(
        'callback',
        `<script>
const code = ${JSON.stringify(code)}
if (window.opener) {
  window.opener.postMessage({ code, state: ${JSON.stringify(url.searchParams.get('state') ?? '')} }, ${JSON.stringify(siteOrigin)})
  window.close()
} else {
  fetch('/api/oauth/token', { method: 'POST', body: JSON.stringify({ code }) }).then(answer => { if (answer.ok) location.href = '/?just=1' })
}
</script>`,
      )
    }
    if (url.pathname === '/api/me')
      return json({
        state: sessions.has(cookies(request).get('sid4') ?? '') ? 'signed-in' : 'signed-out',
      })
    if (url.pathname === '/login') {
      const redirect = encodeURIComponent(`${siteOrigin}/callback`)
      return page(
        'Sign in',
        `<button id="go">Sign in with IdP</button><script>
window.addEventListener('message', async event => {
  if (event.origin !== location.origin || !event.data || !event.data.code) return
  if (event.data.state !== 'sim-state') return
  const answer = await fetch('/api/oauth/token', { method: 'POST', body: JSON.stringify({ code: event.data.code }) })
  if (answer.ok) location.href = '/?just=1'
})
document.getElementById('go').onclick = () => window.open(${JSON.stringify(`${idpOrigin}/authorize?client_id=sim&redirect_uri=${redirect}&state=sim-state`)}, 'idp', 'width=420,height=520')
</script>`,
      )
    }
    return page(
      'loading',
      `${STATUS_BODY}${statusScript(`fetch('/api/me', {credentials: 'include'}).then(r => r.json()).then(b => report(b.state))`)}`,
    )
  }
}

function s5(idpOrigin: string): Route {
  const embed = (write: boolean) =>
    `<iframe id="idp" src="${idpOrigin}/embed" style="position:fixed;left:0;top:0;width:360px;height:180px;border:0"></iframe>
<script>
const idp = document.getElementById('idp')
window.addEventListener('message', async event => {
  if (event.origin !== ${JSON.stringify(idpOrigin)} || !event.data || !event.data.state) return
  if (event.data.state === 'signed-in' && ${JSON.stringify(write)}) await idbWrite()
  document.getElementById('status').textContent = 'STATUS:' + event.data.state
  document.getElementById('session').textContent = 'SESSION:empty'
  document.getElementById('note').textContent = 'ACCESS:' + (event.data.access ? 'granted' : 'denied')
  document.getElementById('idb').textContent = 'IDB:' + ((await idbCheck()) ? 'present' : 'empty')
})
const idbCheck = () => new Promise(resolve => {
  try {
    const request = indexedDB.open('sim-idb')
    request.onupgradeneeded = () => { try { request.result.createObjectStore('probe') } catch {} }
    request.onerror = () => resolve(false)
    request.onsuccess = () => {
      const db = request.result
      if (!db.objectStoreNames.contains('probe')) { resolve(false); return }
      const get = db.transaction('probe').objectStore('probe').get('k')
      get.onsuccess = () => resolve(get.result === 'kept')
      get.onerror = () => resolve(false)
    }
  } catch { resolve(false) }
})
idp.addEventListener('load', () => idp.contentWindow.postMessage({ probe: true }, ${JSON.stringify(idpOrigin)}))
setInterval(() => idp.contentWindow.postMessage({ probe: true }, ${JSON.stringify(idpOrigin)}), 250)
${IDB_WRITE}
</script>`
  const form = `<div style="margin-top:200px"><h1>Sign in</h1>
<label>Username <input id="user" name="user" autocomplete="username"></label>
<label>Password <input id="password" name="password" type="password" autocomplete="current-password"></label>
<button id="signin">Sign in</button><p id="note"></p></div>
<script>
document.getElementById('signin').onclick = async () => {
  const answer = await fetch(${JSON.stringify(`${idpOrigin}/api/login`)}, {
    method: 'POST',
    credentials: 'include',
    body: JSON.stringify({ user: document.getElementById('user').value, password: document.getElementById('password').value }),
  })
  if (answer.ok) idp.contentWindow.postMessage({ probe: true }, ${JSON.stringify(idpOrigin)})
  else document.getElementById('note').textContent = 'STATUS:refused'
}
</script>`
  return (request, url) => {
    if (url.pathname === '/api/me')
      return json({
        state: cookies(request).get('embedded') === 'yes' ? 'signed-in' : 'signed-out',
      })
    if (url.pathname === '/login') return page('Sign in', `${STATUS_BODY}${form}${embed(true)}`)
    return page('loading', `${STATUS_BODY}<p id="note"></p>${embed(false)}`)
  }
}

function idpRoute(shared: Shared): Route {
  const sessions = new Set<string>()
  return (request, url, body) => {
    if (url.pathname === '/authorize' && request.method === 'POST') {
      const form = new URLSearchParams(body)
      const redirect = form.get('redirect_uri') ?? ''
      const state = form.get('state') ?? ''
      if (!valid(form) || !redirect.startsWith('http://')) return page('refused', '<p>refused</p>')
      const code = token()
      shared.codes.set(code, 'site')
      const idpSid = token()
      return {
        status: 303,
        headers: {
          location: `${redirect}?code=${code}&state=${encodeURIComponent(state)}`,
          'set-cookie': [
            `idp_sid=${idpSid}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${String(COOKIE_MAX_AGE)}`,
            `idp_auth=${idpSid}; Path=/; SameSite=Lax; Max-Age=${String(COOKIE_MAX_AGE)}`,
          ],
        },
        body: '',
      }
    }
    if (url.pathname === '/authorize') {
      const hidden = `<input type="hidden" name="redirect_uri" value="${url.searchParams.get('redirect_uri') ?? ''}"><input type="hidden" name="state" value="${url.searchParams.get('state') ?? ''}">`
      return page('IdP sign in', SIGN_IN_FORM('/authorize', hidden))
    }
    if (url.pathname === '/api/me')
      return json({
        state: sessions.has(cookies(request).get('idp_sid') ?? '') ? 'signed-in' : 'signed-out',
      })
    if (url.pathname === '/api/login' && request.method === 'POST') {
      const form = JSON.parse(body || '{}') as Record<string, unknown>
      if (!valid(form)) return json({ ok: false }, 401)
      const sid = token()
      sessions.add(sid)
      return json({ ok: true }, 200, {
        'set-cookie': `idp_sid=${sid}; HttpOnly; Path=/; SameSite=None; Max-Age=${String(COOKIE_MAX_AGE)}`,
      })
    }
    if (url.pathname === '/embed') {
      return page(
        'Embedded IdP',
        `<button id="access" style="display:block;width:200px;height:40px">Enable storage access</button><p id="state">STATUS:signed-out</p><script>
let access = false
const report = async () => {
  const body = await fetch('/api/me', { credentials: 'include' }).then(r => r.json())
  document.getElementById('state').textContent = 'STATUS:' + body.state
  parent.postMessage({ state: body.state, access }, '*')
}
document.getElementById('access').onclick = () => {
  document.requestStorageAccess().then(() => { access = true; report() }, () => {
    document.getElementById('state').textContent = 'STATUS:storage-denied'
  })
}
window.addEventListener('message', event => { if (event.data && event.data.probe) report() })
report()
</script>`,
      )
    }
    return page('IdP', '<p>idp</p>')
  }
}

function s6(): Route {
  const codes = new Map<string, boolean>()
  const sessions = new Set<string>()
  let latest = ''
  return (request, url, body) => {
    if (url.pathname === '/api/qr/latest') return json({ code: latest })
    if (url.pathname === '/api/qr/status') {
      const code = url.searchParams.get('id') ?? ''
      if (codes.get(code) !== true) return json({ state: 'waiting' })
      const sid = token()
      sessions.add(sid)
      codes.delete(code)
      return json({ state: 'signed-in' }, 200, {
        'set-cookie': `sid6=${sid}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${String(COOKIE_MAX_AGE)}`,
      })
    }
    if (url.pathname === '/api/qr/confirm' && request.method === 'POST') {
      const { code } = JSON.parse(body || '{}') as { code?: string }
      if (code === undefined || !codes.has(code)) return json({ ok: false }, 400)
      codes.set(code, true)
      return json({ ok: true })
    }
    if (url.pathname === '/phone') {
      const code = url.searchParams.get('code') ?? ''
      return page(
        'Phone confirm',
        `<button id="confirm">Confirm sign-in</button><p id="done"></p><script>
document.getElementById('confirm').onclick = async () => {
  const answer = await fetch('/api/qr/confirm', { method: 'POST', body: JSON.stringify({ code: ${JSON.stringify(code)} }) })
  document.getElementById('done').textContent = answer.ok ? 'STATUS:confirmed' : 'STATUS:refused'
}
</script>`,
      )
    }
    if (url.pathname === '/api/me')
      return json({
        state: sessions.has(cookies(request).get('sid6') ?? '') ? 'signed-in' : 'signed-out',
      })
    if (url.pathname === '/login') {
      const code = token()
      latest = code
      codes.set(code, false)
      return page(
        'Sign in',
        `<p id="qr">QR:${code}</p>${STATUS_BODY}<script>
const code = ${JSON.stringify(code)}
setInterval(() => fetch('/api/qr/status?id=' + code, { credentials: 'include' }).then(r => r.json()).then(async body => {
  if (body.state === 'signed-in') { location.href = '/?just=1' }
}), 300)
</script>`,
      )
    }
    return page(
      'loading',
      `${STATUS_BODY}${statusScript(`fetch('/api/me', {credentials: 'include'}).then(r => r.json()).then(b => report(b.state))`)}`,
    )
  }
}

function s7(): Route {
  const codes = new Map<string, string>()
  const sessions = new Set<string>()
  let latest = ''
  return (request, url, body) => {
    if (url.pathname === '/api/sms/start' && request.method === 'POST') {
      const { phone } = JSON.parse(body || '{}') as { phone?: string }
      if (typeof phone !== 'string' || phone.trim().length === 0) return json({ ok: false }, 400)
      latest = String(Math.floor(100000 + Math.random() * 900000))
      codes.set(phone, latest)
      return json({ ok: true })
    }
    if (url.pathname === '/api/sms/verify' && request.method === 'POST') {
      const { phone, code } = JSON.parse(body || '{}') as { phone?: string; code?: string }
      if (typeof phone !== 'string' || codes.get(phone) !== code) return json({ ok: false }, 400)
      codes.delete(phone)
      const sid = token()
      sessions.add(sid)
      return json({ ok: true }, 200, {
        'set-cookie': `sid7=${sid}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${String(COOKIE_MAX_AGE)}`,
      })
    }
    if (url.pathname === '/debug/sms') return page('SMS', `<p id="code">SMS:${latest}</p>`)
    if (url.pathname === '/api/me')
      return json({
        state: sessions.has(cookies(request).get('sid7') ?? '') ? 'signed-in' : 'signed-out',
      })
    if (url.pathname === '/login')
      return page(
        'Sign in',
        `<label>Phone <input id="phone" name="phone"></label><button id="send">Send code</button>
<label>Code <input id="code" name="code"></label><button id="verify">Verify</button><p id="status">STATUS:loading</p><script>
document.getElementById('send').onclick = async () => {
  const answer = await fetch('/api/sms/start', { method: 'POST', body: JSON.stringify({ phone: document.getElementById('phone').value }) })
  document.getElementById('status').textContent = answer.ok ? 'STATUS:code-sent' : 'STATUS:refused'
}
document.getElementById('verify').onclick = async () => {
  const answer = await fetch('/api/sms/verify', { method: 'POST', body: JSON.stringify({ phone: document.getElementById('phone').value, code: document.getElementById('code').value }) })
  if (answer.ok) location.href = '/?just=1'
  else document.getElementById('status').textContent = 'STATUS:refused'
}
</script>`,
      )
    return page(
      'loading',
      `${STATUS_BODY}${statusScript(`fetch('/api/me', {credentials: 'include'}).then(r => r.json()).then(b => report(b.state))`)}`,
    )
  }
}

function s8(): Route {
  const sessions = new Set<string>()
  return (request, url, body) => {
    if (url.pathname === '/login' && request.method === 'POST') {
      const form = new URLSearchParams(body)
      if (!valid(form)) return page('refused', '<p>STATUS:refused</p>')
      const sid = token()
      sessions.add(sid)
      return {
        status: 303,
        headers: {
          location: '/?just=1',
          'set-cookie': `long=${sid}; HttpOnly; Path=/; SameSite=None; Max-Age=2592000`,
        },
        body: '',
      }
    }
    if (url.pathname === '/login') return page('Sign in', SIGN_IN_FORM('/login'))
    if (url.pathname === '/api/me')
      return json({
        state: sessions.has(cookies(request).get('long') ?? '') ? 'signed-in' : 'signed-out',
      })
    return page(
      'loading',
      `${STATUS_BODY}${statusScript(`fetch('/api/me', {credentials: 'include'}).then(r => r.json()).then(b => report(b.state))`, `if (location.search.includes('just=1')) sessionStorage.setItem('short', 'short-token')`)}`,
    )
  }
}

async function serveOne(
  route: Route,
  host = '127.0.0.1',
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
  await new Promise<void>(resolve => server.listen(0, host, resolve))
  const { port } = server.address() as AddressInfo
  const name = host === '::' ? 'localhost' : host
  return {
    origin: `http://${name}:${String(port)}`,
    close: () => new Promise(resolve => server.close(() => resolve())),
  }
}

export async function serveSim(
  kinds: readonly SimKind[] = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'],
): Promise<Sim> {
  const shared: Shared = { codes: new Map() }
  const idp = await serveOne(idpRoute(shared), '::')
  const idpSite: SimSite = { kind: 'idp', origin: idp.origin, home: `${idp.origin}/` }
  const served = await Promise.all(
    kinds.map(async kind => {
      const started = await serveOne(routeFor(kind, shared, idp.origin))
      const site: SimSite = { kind, origin: started.origin, home: `${started.origin}/` }
      return [kind, { site, close: started.close }] as const
    }),
  )
  const sites = Object.fromEntries(served.map(([kind, one]) => [kind, one.site])) as Record<
    SimKind,
    SimSite
  >
  return {
    sites,
    idp: idpSite,
    close: async () => {
      await Promise.all([idp.close(), ...served.map(([, one]) => one.close())])
    },
  }
}

function routeFor(kind: SimKind, shared: Shared, idpOrigin: string): Route {
  switch (kind) {
    case 's1':
      return s1()
    case 's2':
      return s2()
    case 's3':
      return s3()
    case 's4':
      return s4(idpOrigin, shared)
    case 's5':
      return s5(idpOrigin)
    case 's6':
      return s6()
    case 's7':
      return s7()
    case 's8':
      return s8()
  }
}

export const SIM_CREDENTIALS = { user: USER, password: PASSWORD } as const
