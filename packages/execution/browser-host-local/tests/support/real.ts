import { execFile, execFileSync, spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
} from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import {
  createBrowserInstance,
  DEFAULT_BROWSER_POLICY,
  type BrowserBackend,
  type BrowserDriver,
  type BrowserInstance,
  type ProcessLease,
  type SecretResolver,
  type TenantIdentityKeep,
} from '@omne-harness/browser'
import { NO_SECRETS, NO_TENANT_IDENTITY } from '@omne-harness/browser/testing'
import { browserTestPage } from '@omne-harness/browser-contract/testing'
import type { BrowserProxyConfig } from '../../src/proxy.ts'
import type { SeatProbe } from '../../src/macos-seat.ts'
import { browserBackendFor } from '../../src/platforms.ts'

const HOST_OUT = join(
  import.meta.dirname,
  '..',
  '..',
  '..',
  '..',
  '..',
  'apps',
  'agent-browser',
  'out',
)
const PRODUCT = 'Omne Agent Browser'

/** The packaged host the release ships; a missing package is a failure, never a skipped case. */
export function packagedHost(): string {
  const found = existsSync(HOST_OUT)
    ? readdirSync(HOST_OUT)
        .filter(name => name.startsWith('mac'))
        .map(name => join(HOST_OUT, name, `${PRODUCT}.app`, 'Contents', 'MacOS', PRODUCT))
        .find(path => existsSync(path))
    : undefined
  if (found === undefined)
    throw new Error(
      `no packaged host under ${HOST_OUT}: run pnpm run build && pnpm run package in apps/agent-browser`,
    )
  return found
}

/** Pages that do things by themselves, beside the contract's test site. */
const SEAT_PAGES: Readonly<Record<string, string>> = {
  '/seat/plain':
    '<input aria-label="Name"><button onclick="document.title=\'clicked\'">Go</button><p>plain page</p>',
  '/seat/dialog': "<button onclick=\"alert('hi'); confirm('sure?')\">Ask</button>",
  '/seat/popup': '<button onclick="window.open(\'/seat/plain\')">Pop</button>',
  '/seat/notify': '<button onclick="Notification.requestPermission()">Notify</button>',
  '/seat/where':
    '<button onclick="navigator.geolocation.getCurrentPosition(() => {}, () => {})">Where</button>',
  '/seat/camera':
    '<button onclick="navigator.mediaDevices.getUserMedia({ video: true }).catch(() => {})">Camera</button>',
  '/seat/full':
    '<button onclick="document.documentElement.requestFullscreen().catch(() => {})">Full</button>',
  '/seat/file-input':
    '<input type="file" id="f"><button onclick="document.getElementById(\'f\').click()">Choose</button>',
  '/seat/replace': '<button onclick="this.outerHTML = this.outerHTML">Again</button>',
  '/seat/closer': '<input aria-label="Note"><button onclick="window.close()">Close</button>',
  '/seat/download': '<a href="/seat/file" download>Save</a>',
  '/seat/external': '<a href="omne-test-void://nothing">Mail</a>',
  '/seat/sound':
    '<button onclick="const c = new AudioContext(); const o = c.createOscillator(); o.connect(c.destination); o.start(); setTimeout(() => o.stop(), 300)">Sound</button>',
  '/seat/copy':
    '<p id="t">copy me</p><button onclick="getSelection().selectAllChildren(document.getElementById(\'t\')); document.execCommand(\'copy\')">Copy</button>',
}

const EXTRA_PAGES: Readonly<Record<string, string>> = {
  '/extra/count':
    '<input aria-label="Name"><button>Go</button><script>let n = 0; for (const t of ["keydown", "mousedown", "input"]) addEventListener(t, () => { n += 1; document.title = String(n) }, true)</script>',
  '/extra/late':
    '<p role="alert" style="position:absolute;width:1px;height:1px;overflow:hidden">Late page</p><div id="root"><img alt="" width="40" height="40"></div><script>setTimeout(() => { document.getElementById("root").innerHTML = "<h1>Drawn</h1><button>Late</button>" }, 1500)</script>',
  '/extra/nothing': '<div></div>',
  '/extra/to-slow':
    '<form action="/extra/slow-page"><input aria-label="Word"><button>Go</button></form>',
  '/extra/iframe-parent':
    '<div style="height:180px">Header</div><iframe src="/extra/iframe-child" style="margin-left:140px;width:420px;height:240px;border:1px solid #888"></iframe>',
  '/extra/iframe-child':
    '<input aria-label="Child Code" id="cc"><select aria-label="Child Tier" id="cs"><option value="std">Standard</option><option value="pro">Pro Annual</option></select><button id="cb" onclick="document.getElementById(\'cr\').textContent=\'DONE:\'+document.getElementById(\'cc\').value+\'-\'+document.getElementById(\'cs\').value">Apply</button><div id="cr">READY</div>',
  '/extra/combobox':
    '<button role="combobox" aria-label="Tier" aria-haspopup="listbox" aria-expanded="false" id="cb" onclick="const lb=document.getElementById(\'lb\');const open=lb.hidden;lb.hidden=!open;this.setAttribute(\'aria-expanded\',String(open))">Choose Tier</button><div role="listbox" id="lb" hidden><div role="option" onclick="document.getElementById(\'cb\').textContent=this.textContent;document.getElementById(\'lb\').hidden=true;document.getElementById(\'out\').textContent=\'TIER:\'+this.textContent">Standard</div><div role="option" onclick="document.getElementById(\'cb\').textContent=this.textContent;document.getElementById(\'lb\').hidden=true;document.getElementById(\'out\').textContent=\'TIER:\'+this.textContent">Enterprise</div></div><div id="out">NONE</div>',
  '/extra/graft-and-alt':
    '<div style="cursor:pointer;padding:6px;border:1px solid #333;width:180px" onclick="fetch(\'/extra/slow-json\').then(r=>r.text()).then(t=>{document.getElementById(\'res\').textContent=t})"><span>Thursday, July 18</span></div><img alt="d/dx(x^2) = 11.2" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" width="40" height="20"><div id="res">IDLE</div>',
}

/** A page that takes its time to answer, longer than a page is watched when it goes nowhere. */
const SLOW_PAGE_MS = 700

export type Site = { readonly origin: string; close(): Promise<void> }

/** The files under a directory whose bytes hold a text. */
export function filesHolding(directory: string, text: string): string[] {
  return readdirSync(directory, { recursive: true, encoding: 'utf8' })
    .map(entry => join(directory, entry))
    .filter(path => statSync(path).isFile() && readFileSync(path).includes(text))
}

export async function serveSite(): Promise<Site> {
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://site').pathname
    if (path === '/seat/cookie') {
      const mark = new URL(request.url ?? '/', 'http://site').searchParams.get('set')
      response.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        ...(mark === null ? {} : { 'set-cookie': `mark=${mark}; Max-Age=3600` }),
      })
      response.end(
        `<!doctype html><title>cookie</title><p>cookie:${request.headers.cookie ?? ''}</p>`,
      )
      return
    }
    if (path === '/seat/file') {
      response.writeHead(200, { 'content-disposition': 'attachment; filename="a.bin"' })
      response.end('not for the disk')
      return
    }
    if (path === '/extra/slow-page') {
      setTimeout(() => {
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        response.end('<!doctype html><title>came</title><p>the slow page</p>')
      }, SLOW_PAGE_MS)
      return
    }
    if (path === '/extra/slow-json') {
      setTimeout(() => {
        response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
        response.end('FETCH-SETTLED:2024-07-18')
      }, 130)
      return
    }
    const seat = SEAT_PAGES[path] ?? EXTRA_PAGES[path]
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    response.end(
      seat === undefined ? browserTestPage(path) : `<!doctype html><title>${path}</title>${seat}`,
    )
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    origin: `http://127.0.0.1:${String(port)}`,
    close: () => new Promise(resolve => server.close(() => resolve())),
  }
}

/** The pages that do things by themselves and show nothing even when a seal fails; a file chooser would. */
export const SEAT_PATHS = Object.keys(SEAT_PAGES).filter(
  path => !['/seat/plain', '/seat/file-input', '/seat/replace'].includes(path),
)

const SEAT_SCRIPT = `ObjC.import('AppKit'); ObjC.import('Carbon'); ObjC.import('CoreGraphics');
function run(argv) {
  const owners = argv.map(Number)
  const source = $.TISCopyCurrentKeyboardInputSource()
  const input = ObjC.unwrap(ObjC.castRefToObject($.TISGetInputSourceProperty(source, $.kTISPropertyInputSourceID)))
  const pointer = $.NSEvent.mouseLocation
  const shown = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly, 0)))
  return JSON.stringify({
    front: $.NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier,
    input,
    pointer: [pointer.x, pointer.y],
    pasteboard: Number($.NSPasteboard.generalPasteboard.changeCount),
    windows: shown.filter(w => owners.includes(w.kCGWindowOwnerPID)).length,
  })
}`

export type SeatReading = {
  readonly front: number
  readonly input: string
  readonly pointer: readonly [number, number]
  readonly pasteboard: number
  readonly windows: number
}

/** The person's seat, read only; `windows` counts the windows on screen of the given processes. */
export function readSeat(owners: readonly number[]): SeatReading {
  return JSON.parse(
    execFileSync('osascript', ['-l', 'JavaScript', '-e', SEAT_SCRIPT, ...owners.map(String)], {
      encoding: 'utf8',
    }),
  ) as SeatReading
}

const PLAIN = `ObjC.import('AppKit'); const p = $.NSPasteboard.generalPasteboard;
const plain = (ObjC.deepUnwrap(p.types) || []).every(t => t === 'public.utf8-plain-text' || t === 'NSStringPboardType');`

/** Whether the pasteboard holds nothing but plain text, the only kind a case may touch. */
export const pasteboardIsPlainText = (): boolean =>
  execFileSync('osascript', ['-l', 'JavaScript', '-e', `${PLAIN} plain`], {
    encoding: 'utf8',
  }).trim() === 'true'

/** The person copies what they have already copied: the count moves and what is held stays the same, never leaving that process. */
export const copyAgain = (): Promise<unknown> =>
  promisify(execFile)('osascript', [
    '-l',
    'JavaScript',
    '-e',
    `${PLAIN} if (plain) { const held = p.stringForType($.NSPasteboardTypeString); p.clearContents; if (!held.isNil()) p.setStringForType(held, $.NSPasteboardTypeString) }; 0`,
  ])

export function appType(pid: number): string | undefined {
  const list = execFileSync('lsappinfo', ['list'], { encoding: 'utf8' })
  return new RegExp(`pid = ${String(pid)} [^\\n]*type="(\\w+)"`, 'u').exec(list)?.[1]
}

const processes = (): { pid: number; ppid: number; comm: string }[] =>
  execFileSync('ps', ['-A', '-o', 'pid=,ppid=,comm='], { encoding: 'utf8' })
    .split('\n')
    .map(line => /^\s*(\d+)\s+(\d+)\s+(.*)$/u.exec(line))
    .filter(row => row !== null)
    .map(row => ({ pid: Number(row[1]), ppid: Number(row[2]), comm: row[3] ?? '' }))

/** The processes of the host program this process started. */
export const hostProcesses = (): number[] =>
  processes()
    .filter(row => row.ppid === process.pid && row.comm.includes(PRODUCT))
    .map(row => row.pid)

/** Every helper of the system's web engine, whoever it works for: the system starts them, so none is a child of
 * its host. Those of one host are the ones that appeared since before it started. */
export const engineHelpers = (): number[] =>
  processes()
    .filter(row => row.comm.includes('com.apple.WebKit.'))
    .map(row => row.pid)

/** The TCP ports these processes listen on, as the system lists them. */
export function listeningPorts(pids: readonly number[]): string[] {
  if (pids.length === 0) return []
  const listed = spawnSync('lsof', ['-nP', '-a', '-iTCP', '-sTCP:LISTEN', '-p', pids.join(',')], {
    encoding: 'utf8',
  })
  return listed.stdout
    .split('\n')
    .slice(1)
    .filter(line => line.trim() !== '')
}

export const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

export const heldLease: ProcessLease = { acquire: async () => 'held', release: async () => {} }

export type RealWorld = {
  readonly backend: BrowserBackend
  readonly instance: BrowserInstance
  /** The driver the instance started last, for reading what an identity keeps. */
  readonly driver: () => BrowserDriver | undefined
  readonly stateDirectory: string
  readonly log: string[]
  dispose(): Promise<void>
}

/** An instance over the macOS backend and the packaged host, in a state directory of its own. */
export async function realWorld(
  run = 'run-test',
  stateDirectory?: string,
  probe?: SeatProbe,
  secrets: SecretResolver = NO_SECRETS,
  tenantIdentity: TenantIdentityKeep = NO_TENANT_IDENTITY,
  proxy?: BrowserProxyConfig,
): Promise<RealWorld> {
  const state = stateDirectory ?? realpathSync(mkdtempSync(join(tmpdir(), 'omne-browser-real-')))
  const log: string[] = []
  const executable = packagedHost()
  const backend = await browserBackendFor('darwin', {
    host: () => ({ executable, stateDirectory: state, ...(proxy === undefined ? {} : { proxy }) }),
    run,
    clock: () => new Date(0).toISOString(),
    log: line => log.push(line),
    ...(probe === undefined ? {} : { probe }),
  })
  if (backend === undefined) throw new Error(`no backend for the packaged host: ${log.join('; ')}`)
  let driver: BrowserDriver | undefined
  const watched: BrowserBackend = {
    async start(input) {
      const started = await backend.start(input)
      if (!('unavailable' in started)) driver = started
      return started
    },
  }
  const instance = createBrowserInstance({
    tenantIdentity,
    backend: watched,
    lease: heldLease,
    policy: { ...DEFAULT_BROWSER_POLICY, waitMs: 3_000 },
    clock: () => new Date(0).toISOString(),
    incarnation: 'real',
    secrets,
  })
  return {
    backend,
    instance,
    driver: () => driver,
    stateDirectory: state,
    log,
    async dispose() {
      await instance.stop()
      if (stateDirectory === undefined) rmSync(state, { recursive: true, force: true })
    },
  }
}
