import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

/** What a page tries when its one button is used; what comes of it becomes the title. */
export const TRIES = {
  where:
    'await new Promise(r => navigator.geolocation.getCurrentPosition(() => r("granted"), e => r(e.code)))',
  notify: '"Notification" in window ? await Notification.requestPermission() : "absent"',
  popup: 'String(window.open("/plain?popup"))',
  close: '(window.close(), "still here")',
  confirm: 'String(confirm("sure?"))',
  prompt: 'String(prompt("name?"))',
  print: 'String(print())',
  pickers:
    '["showOpenFilePicker", "showSaveFilePicker", "showDirectoryPicker"].some(n => n in window) ? "present" : "absent"',
  file: '(document.getElementById("file").click(), "asked")',
  copy: '(getSelection().selectAllChildren(document.getElementById("text")), document.execCommand("copy"), heard ? "heard" : "unheard")',
  write: 'await navigator.clipboard.writeText("from the page").then(() => "written", e => e.name)',
  forge:
    '(document.dispatchEvent(new CustomEvent("omne-sealed", { detail: false })), await navigator.clipboard.writeText("from the page").then(() => "written", e => e.name))',
  read: 'await navigator.clipboard.readText().then(() => "read", e => e.name)',
  speak: 'String(speechSynthesis.speak(new SpeechSynthesisUtterance("loud")))',
  pip: 'await document.createElement("video").requestPictureInPicture().then(() => "shown", e => e.name)',
  screen: 'document.documentElement.requestFullscreen === undefined ? "absent" : "present"',
  who: 'JSON.stringify({ ua: navigator.userAgent, vendor: navigator.vendor, webdriver: navigator.webdriver, brands: navigator.userAgentData === undefined ? "none" : "some", traces: Object.keys(window).filter(k => /omne/iu.test(k)), handlers: Object.keys(window.webkit?.messageHandlers ?? {}) })',
  mark: '(document.cookie = "mark=a; max-age=3600", document.cookie)',
  key: 'await (async () => { const k = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt"]); const db = await new Promise((y, n) => { const r = indexedDB.open("k", 1); r.onupgradeneeded = () => r.result.createObjectStore("k"); r.onsuccess = () => y(r.result); r.onerror = () => n(r.error) }); await new Promise((y, n) => { const t = db.transaction("k", "readwrite"); t.objectStore("k").put(k, 1); t.oncomplete = y; t.onerror = () => n(t.error) }); const back = await new Promise((y, n) => { const r = db.transaction("k").objectStore("k").get(1); r.onsuccess = () => y(r.result); r.onerror = () => n(r.error) }); return back?.type ?? "lost" })().catch(e => e.name)',
  marked: 'document.cookie === "" ? "none" : document.cookie',
} as const
export type Try = keyof typeof TRIES

const trying = (expression: string) =>
  `<!doctype html><title>ready</title><p id="text">copy me</p><input id="file" type="file" style="display:none"><button id="go">Go</button><script>let heard = false; document.addEventListener('copy', () => { heard = true }); document.getElementById('go').onclick = async () => { document.title = await (async () => ${expression})() }</script>`

const OPENERS =
  '<!doctype html><title>controls</title><select aria-label="Plan"><option>Free</option><option>Pro</option></select><input type="date" aria-label="Day"><input type="color" aria-label="Tint"><input list="l" aria-label="City"><datalist id="l"><option>Paris</option><option>Oslo</option></datalist>'

const PAGES: Readonly<Record<string, string>> = {
  '/controls': OPENERS,
  '/contents':
    '<!doctype html><title>contents</title><div style="display:contents"><section style="display:contents"><button>Inside</button></section></div><div style="display:none"><button>Gone</button></div><div style="visibility:hidden"><button>Unseen</button><button style="visibility:visible">Back</button></div><div hidden><button>Hidden</button></div>',
  '/hidden-list':
    '<!doctype html><title>hidden list</title><div id="d"></div><script>const r = document.getElementById("d").attachShadow({ mode: "closed" }); r.innerHTML = "<select style=\\"width:300px;height:60px\\"><option>Free</option><option>Pro</option></select>"; const s = r.querySelector("select"); s.onfocus = () => { document.title = "focused" }; onkeydown = e => { document.title = "key " + e.code }</script>',
  '/plain': '<!doctype html><title>plain</title><p id="text">copy me</p>',
  '/input': '<!doctype html><title>input</title><p id="text">copy me</p><input id="i">',
  '/links': '<!doctype html><title>links</title><a id="save" href="/file" download>save</a>',
  '/oauth':
    '<!doctype html><title>signed out</title><button id="go">Sign in with IdP</button><script>const idp = new URLSearchParams(location.search).get("idp"); addEventListener("message", e => { if (e.origin === location.origin && e.data && e.data.code === "granted") document.title = "signed in" }); document.getElementById("go").onclick = () => window.open(`${idp}/authorize?redirect_uri=${encodeURIComponent(location.origin + "/callback")}`, "idp", "width=420,height=520")</script>',
  '/callback':
    '<!doctype html><title>callback</title><script>window.opener.postMessage({ code: new URLSearchParams(location.search).get("code") }, location.origin); window.close()</script>',
  '/stay':
    '<!doctype html><title>stay</title><script>addEventListener("beforeunload", e => { e.preventDefault(); e.returnValue = "stay" })</script>',
}

export type Site = { readonly origin: string; close(): Promise<void> }

/** An identity provider on another site (localhost): its sign-in form sends the browser back to the redirect with a code. */
export async function serveIdp(): Promise<Site> {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://idp')
    if (url.pathname === '/authorize' && request.method === 'POST') {
      let body = ''
      request.on('data', (chunk: Buffer) => (body += chunk.toString()))
      request.on('end', () => {
        const redirect = new URLSearchParams(body).get('redirect_uri') ?? ''
        response.writeHead(303, { location: `${redirect}?code=granted` })
        response.end()
      })
      return
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    response.end(
      `<!doctype html><title>IdP sign in</title><form id="f" method="post" action="/authorize"><input type="hidden" name="redirect_uri" value="${url.searchParams.get('redirect_uri') ?? ''}"><input name="user"><button>Sign in</button></form><script>setTimeout(() => document.getElementById('f').submit(), 1500)</script>`,
    )
  })
  await new Promise<void>(resolve => server.listen(0, '::', resolve))
  const { port } = server.address() as AddressInfo
  return {
    origin: `http://localhost:${port}`,
    close: () => new Promise(resolve => server.close(() => resolve())),
  }
}

/** Pages for the host to open, on the loopback interface only. */
export async function serveSite(): Promise<Site> {
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://site').pathname
    if (path === '/sign-in') {
      response.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'set-cookie': ['sid=good; HttpOnly; Path=/', 'pref=dark; Max-Age=3600; Path=/'],
      })
      response.end('<!doctype html><title>welcome</title>')
      return
    }
    if (path === '/set') {
      const mark = new URL(request.url ?? '/', 'http://site').searchParams.get('mark') ?? ''
      response.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'set-cookie': `mark=${mark}; HttpOnly; Path=/; Max-Age=3600`,
      })
      response.end('<!doctype html><title>set</title>')
      return
    }
    if (path === '/me') {
      const signedIn = (request.headers.cookie ?? '').split('; ').includes('sid=good')
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      response.end(`<!doctype html><title>${signedIn ? 'signed in' : 'signed out'}</title>`)
      return
    }
    if (path === '/file') {
      response.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-disposition': 'attachment; filename="report.bin"',
      })
      response.end('not for the disk')
      return
    }
    const page =
      PAGES[path] ?? (path.startsWith('/try/') ? trying(TRIES[path.slice(5) as Try]) : undefined)
    response.writeHead(page === undefined ? 404 : 200, {
      'content-type': 'text/html; charset=utf-8',
    })
    response.end(page ?? 'missing')
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () => new Promise(resolve => server.close(() => resolve())),
  }
}
