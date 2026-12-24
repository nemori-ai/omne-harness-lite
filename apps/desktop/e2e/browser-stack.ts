// What a walk through the live browser stands on: a real server that starts the packaged browser host, a scripted
// model that works in a page of a site of its own, and that site.
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ElectronApplication } from '@playwright/test'
import { DEFAULT_READINESS_TIMEOUT_MS } from '../../harness-server/src/local/operator-defaults.ts'
import type { Asked } from '../../harness-server/src/lab/model-gateway/asked.ts'
import {
  startModelGateway,
  type GatewayAnswer,
} from '../../harness-server/tests/fixtures/model-gateway.ts'
import {
  freePort,
  newScratch,
  operatorLayer,
  startServer,
  writeOperator,
} from '../../harness-server/tests/r9/support.ts'
import { streamed } from './live-stack.ts'

const HOST = fileURLToPath(
  new URL(
    `../../agent-browser/out/${process.arch === 'arm64' ? 'mac-arm64' : 'mac'}/Omne Agent Browser.app/Contents/MacOS/Omne Agent Browser`,
    import.meta.url,
  ),
)
export const browsable = process.platform === 'darwin' && existsSync(HOST)

const PLAY = `<!doctype html><meta charset="utf-8"><title>Play</title>
<style>body{margin:0;font:18px system-ui;background:#eef}main{padding:24px;height:6000px;background:repeating-linear-gradient(#eef 0 60px,#cde 60px 120px)}
button,input,select{font:inherit;margin:8px 0;display:block}#flash{height:120px;background:rgb(255,0,0)}</style>
<main><div id="flash"></div><button id="go">Order</button><input aria-label="Name" id="name"><select aria-label="Plan" id="plan"><option>Free</option><option>Pro</option></select><a href="/play?second" target="_blank">New window</a><p id="said">nothing yet</p></main>
<script>
const say = t => { document.getElementById('said').textContent = t; document.title = t }
let on = false
document.getElementById('flash').onmousedown = () => { on = !on; document.getElementById('flash').style.background = on ? 'rgb(0,255,0)' : 'rgb(255,0,0)' }
document.getElementById('go').onclick = () => say(confirm('Order one for ' + document.getElementById('name').value + '?') ? 'ordered' : 'left it')
document.getElementById('name').oninput = e => { document.title = 'typed ' + e.target.value }
document.getElementById('plan').onchange = e => { document.title = 'plan ' + e.target.value }
</script>`

/** Everything a person does in a page, each in a row of its own and told in the title. */
const DESK = `<!doctype html><meta charset="utf-8"><title>Desk</title>
<style>body{margin:0;font:16px system-ui;background:#fffdf7}main{padding:20px 24px}section{height:50px}input{font:inherit;width:220px;height:28px;box-sizing:border-box}
#bar{position:relative;width:260px;height:28px;background:#cde}#grip{position:absolute;left:0;top:0;width:28px;height:28px;background:#35a}</style>
<main><section><input id="name" aria-label="Name"></section><section><input id="when" aria-label="When" type="date" value="2026-12-01"></section>
<section><input id="file" aria-label="File" type="file"></section><section><a id="get" href="/got">Get the file</a></section><section><a id="more" href="/more" target="_blank">Open more</a></section>
<section><div id="bar"><div id="grip"></div></div></section><section id="words">Copyable</section></main>
<script>
const say = t => { document.title = t }, of = id => document.getElementById(id)
of('name').oninput = e => say('name ' + e.target.value)
of('when').onchange = e => say('when ' + e.target.value)
of('file').onchange = async e => say('file ' + e.target.files[0].name + ' ' + await e.target.files[0].text())
let from = null
of('grip').onpointerdown = e => { from = e.clientX; e.target.setPointerCapture(e.pointerId) }
of('grip').onpointermove = e => { if (from !== null) e.target.style.left = Math.max(0, Math.min(232, e.clientX - from)) + 'px' }
of('grip').onpointerup = e => { from = null; say('dragged ' + (parseInt(e.target.style.left) > 100 ? 'far' : 'near')) }
</script>`

export const GOT = { name: `omne-walk-${randomUUID()}.txt`, text: 'what the page gave' }

async function serveSite() {
  const server = createServer((request, response) => {
    if (request.url === '/got') {
      response.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-disposition': `attachment; filename="${GOT.name}"`,
      })
      response.end(GOT.text)
      return
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    if (request.url !== '/more' && request.url !== '/desk') {
      response.end(PLAY)
      return
    }
    response.end(request.url === '/desk' ? DESK : DESK.replace('<title>Desk', '<title>More'))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    origin: `http://127.0.0.1:${String(port)}`,
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  }
}

/** The message that sends the agent into the page, where it presses keys until it is stopped. */
export const BROWSE = 'work in the page while I watch'

const calling = (model: string, id: string, params: object, command: string) =>
  streamed([
    {
      model,
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index: 0,
                id,
                type: 'function',
                function: { name: 'Browser', arguments: JSON.stringify({ command, params }) },
              },
            ],
          },
        },
      ],
    },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
  ])

function working(site: string, asked: Asked): GatewayAnswer {
  const { model, transcript } = asked
  const reply = (content: string) =>
    streamed([{ model, choices: [{ delta: { content }, finish_reason: 'stop' }] }])
  if (!asked.mentions(BROWSE)) return reply('好的。')
  const tab = /tab=([0-9a-z]+[.][0-9]+[.][0-9]+)/u.exec(transcript)?.[1]
  if (tab === undefined) return calling(model, 'call_open', { url: `${site}/play` }, 'open')
  if (/took over|stopped you/u.test(transcript)) return reply('你接手了，我先停在这里。')
  const id = ['call_one', 'call_two', 'call_three'].find(each => !asked.mentions(each))
  if (id === undefined) return reply('做完了。')
  const steps = Array.from({ length: 12 }, () => ({ do: 'press', key: 'Tab' }))
  return calling(
    model,
    id,
    { tab, steps: [...steps, { do: 'wait', text: 'never there', timeoutMs: 20_000 }] },
    'act',
  )
}

export async function startBrowserStack() {
  const site = await serveSite()
  const scratch = newScratch('desktop-browser-')
  const gateway = await startModelGateway(async ({ asked }) => working(site.origin, asked))
  const port = await freePort()
  const operatorPath = join(scratch.base, 'operator.json')
  const layer = operatorLayer({
    storageRoot: scratch.storageRoot,
    port,
    modelRoute: gateway.url,
  }) as { ops: { id: string; config?: Record<string, unknown> }[] }
  for (const op of layer.ops)
    if (op.id === 'execution-host') op.config = { ...op.config, browser: { executable: HOST } }
  writeOperator(operatorPath, layer)
  const server = await startServer({
    stateRoot: scratch.stateRoot,
    operatorPath,
    port,
    extraCaPath: gateway.certPath,
    readinessTimeoutMs: DEFAULT_READINESS_TIMEOUT_MS,
  })
  return {
    origin: `http://127.0.0.1:${String(server.port)}`,
    site: site.origin,
    pid: server.pid,
    async stop() {
      await server.stop().catch(() => undefined)
      await gateway.close().catch(() => undefined)
      await site.close()
      scratch.remove()
    },
  }
}

const asked = (command: string, ...args: string[]) =>
  execFileSync(command, args, { encoding: 'utf8' }).trim()

/** With OMNE_E2E_QUIET the app is there for the walk alone: once it is up its window is neither seen nor pressed, and
 *  the app that was in front before is in front again. Without it nothing is hushed. */
export function quietly(): (app: ElectronApplication) => Promise<void> {
  if (process.env['OMNE_E2E_QUIET'] === undefined) return async () => undefined
  const front = asked(
    '/usr/bin/lsappinfo',
    'info',
    '-only',
    'bundleid',
    asked('/usr/bin/lsappinfo', 'front'),
  )
  const bundle = /="([^"]+)"/u.exec(front)?.[1]
  return async app => {
    await app.evaluate(({ BrowserWindow }) => {
      for (const window of BrowserWindow.getAllWindows()) {
        window.setOpacity(0)
        window.setIgnoreMouseEvents(true)
        window.setContentSize(1440, 900)
      }
    })
    // A prompt of the system was in front: it is no app to go back to.
    if (bundle !== undefined && !bundle.endsWith('.SecurityAgent'))
      asked('/usr/bin/open', '-b', bundle)
  }
}
