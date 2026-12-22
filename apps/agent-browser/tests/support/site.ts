import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

const PAGES: Readonly<Record<string, string>> = {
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
      `<!doctype html><title>IdP sign in</title><form id="f" method="post" action="/authorize"><input type="hidden" name="redirect_uri" value="${url.searchParams.get('redirect_uri') ?? ''}"><input name="user"><button>Sign in</button></form>`,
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
    const page = PAGES[path]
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
