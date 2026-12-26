// The page of the app in a browser without a window, on a real server of two workers.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium, type BrowserContext, type Page } from '@playwright/test'
import type { Asked } from '../../../harness-server/src/lab/model-gateway/asked.ts'
import { freePort } from '../../../harness-server/tests/r9/support.ts'
import {
  protocolClients,
  tenantOf,
} from '../../../harness-server/tests/support/protocol-clients.ts'
import { startLiveStack, streamed } from '../live-stack.ts'

const PAGE = fileURLToPath(new URL('../../dist/standalone/bin.js', import.meta.url))
const CHROME = [
  process.env['OMNE_WALK_CHROME'],
  chromium.executablePath(),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find(at => at !== undefined && existsSync(at))

export const saying = (model: string, content: string) =>
  streamed([
    { model, choices: [{ delta: { content } }] },
    { choices: [{ delta: {}, finish_reason: 'stop' }] },
  ])

export const calling = (model: string, id: string, name: string, args: object) =>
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
                function: { name, arguments: JSON.stringify(args) },
              },
            ],
          },
        },
      ],
    },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
  ])

export async function pageStand(scripted: (asked: Asked) => ReturnType<typeof streamed>) {
  if (CHROME === undefined)
    throw new Error(
      'not run: no Chrome here; run playwright install chromium, or name one in OMNE_WALK_CHROME',
    )
  const stack = await startLiveStack(scripted, offer => offer)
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
