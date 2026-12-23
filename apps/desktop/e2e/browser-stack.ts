// What a walk through the live browser stands on: a real server that starts the packaged browser host, a scripted
// model that works in a page of a site of its own, and that site.
import { execFileSync } from 'node:child_process'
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

async function serveSite() {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    response.end(PLAY)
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
    if (bundle !== undefined) asked('/usr/bin/open', '-b', bundle)
  }
}
