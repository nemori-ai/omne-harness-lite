// The page of the app in a browser without a window, on a real server of two workers.
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { chromium, type BrowserContext, type Page } from '@playwright/test'
import type { Asked } from '../../../harness-server/src/lab/model-gateway/asked.ts'
import { freePort } from '../../../harness-server/tests/r9/support.ts'
import {
  protocolClients,
  tenantOf,
} from '../../../harness-server/tests/support/protocol-clients.ts'
import { startLiveStack, streamed } from '../live-stack.ts'
import { chromeHere, NO_CHROME } from './chrome.ts'

const PAGE = fileURLToPath(new URL('../../dist/standalone/bin.js', import.meta.url))
const CHROME = chromeHere()

export const saying = (model: string, content: string) =>
  streamed([
    { model, choices: [{ delta: { content } }] },
    { choices: [{ delta: {}, finish_reason: 'stop' }] },
  ])

export type Called = Readonly<{ id: string; name: string; args: object }>

export const calling = (model: string, id: string, name: string, args: object) =>
  callingAll(model, [{ id, name, args }])

/** One reply with several calls in it, after some words if there are any. */
export const callingAll = (model: string, calls: readonly Called[], content?: string) =>
  streamed([
    {
      model,
      choices: [
        {
          delta: {
            ...(content !== undefined && { content }),
            tool_calls: calls.map(({ id, name, args }, index) => ({
              index,
              id,
              type: 'function',
              function: { name, arguments: JSON.stringify(args) },
            })),
          },
        },
      ],
    },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
  ])

export async function pageStand(
  scripted: (asked: Asked) => ReturnType<typeof streamed> | Promise<ReturnType<typeof streamed>>,
  stockDirectory?: string,
  callsAtOnce?: number,
) {
  if (CHROME === undefined) throw new Error(`not run: ${NO_CHROME}`)
  const stack = await startLiveStack(scripted, offer => offer, stockDirectory, callsAtOnce)
  const port = await freePort()
  const host = spawn(process.execPath, [PAGE, '--server', stack.origin, '--port', String(port)], {
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  await new Promise<void>((done, failed) => {
    host.once('exit', code => failed(new Error(`the page did not start: ${String(code)}`)))
    host.stdout.on('data', (said: Buffer) => {
      if (said.toString().includes('open http')) done()
    })
  })
  const browser = await chromium.launch({ executablePath: CHROME })
  return {
    async signedIn(name: string): Promise<{ page: Page; context: BrowserContext }> {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
      const page = await context.newPage()
      await page.goto(`http://127.0.0.1:${String(port)}/`)
      await page.getByRole('button', { name: '第一次使用' }).click()
      await page.locator('input[name=loginIdentifier]').fill(name)
      await page.locator('input[name=credential]').fill('alice-pw-e2e')
      await page.getByRole('button', { name: '注册并登录' }).click()
      await page.getByRole('button', { name: '新建会话' }).waitFor()
      return { page, context }
    },
    async clientsOf(context: BrowserContext) {
      const cookies = await context.cookies()
      const kept = cookies.find(({ name }) => name === 'omne_login')?.value ?? ''
      const login = JSON.parse(
        Buffer.from(decodeURIComponent(kept), 'base64url').toString('utf8'),
      ) as { proof: string; tenant: string }
      return {
        clients: protocolClients(stack.origin, () => login),
        tenant: tenantOf(login.tenant),
      }
    },
    async stop(): Promise<void> {
      await browser.close()
      host.kill()
      await stack.stop()
    },
  }
}

type Clients = ReturnType<typeof protocolClients>
type Tenant = ReturnType<typeof tenantOf>

/** The latest session of a person, who is not asked about anything it does. */
export async function unaskedSession(clients: Clients, tenant: Tenant): Promise<string> {
  const listed = await clients.session['list-sessions']({ tenant, cursor: null, limit: 5 })
  const session = listed.outcome === 'succeeded' ? listed.body.sessions[0]?.session : undefined
  if (session === undefined) throw new Error('no session')
  const at = { tenant, session }
  const read = await clients.session['read-permission-mode'](at)
  if (read.outcome !== 'succeeded') throw new Error(`mode: ${read.outcome}`)
  const expectedRevision = read.body.revision
  const changed = { ...at, mode: 'bypass-permissions', expectedRevision } as const
  const { outcome } = await clients.session['change-permission-mode'](changed)
  if (outcome !== 'succeeded' && outcome !== 'no-change') throw new Error(`mode: ${outcome}`)
  return session
}
