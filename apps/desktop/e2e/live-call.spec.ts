import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication } from '@playwright/test'
import { startModelGateway } from '../../harness-server/tests/fixtures/model-gateway.ts'
import {
  freePort,
  newScratch,
  operatorLayer,
  startServer,
  writeOperator,
  type ServerHandle,
} from '../../harness-server/tests/r9/support.ts'
import { startLiveUpstream } from '../../harness-server/tests/support/live-upstream.ts'
import { protocolClients, tenantOf } from '../../harness-server/tests/support/protocol-clients.ts'
import { FAKE_AUDIO_VARIABLE } from '../scripts/launch.ts'
import { signUp } from './desk.ts'
import { REPLY, expect, test as base } from './desktop.ts'

/** Where the shots go when a run names a directory; otherwise into the test's own output. */
const SHOTS = process.env['OMNE_E2E_LIVE_SHOTS']
const GRACE_MS = 10_000

/** One second of a 440 Hz tone, 16-bit mono at 48 kHz: what the fake microphone hears. */
function toneWav(): Buffer {
  const rate = 48_000
  const samples = Buffer.alloc(rate * 2)
  for (let i = 0; i < rate; i++)
    samples.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 440 * i) / rate)), i * 2)
  const head = Buffer.alloc(44)
  head.write('RIFF', 0)
  head.writeUInt32LE(36 + samples.length, 4)
  head.write('WAVEfmt ', 8)
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20)
  head.writeUInt16LE(1, 22)
  head.writeUInt32LE(rate, 24)
  head.writeUInt32LE(rate * 2, 28)
  head.writeUInt16LE(2, 32)
  head.writeUInt16LE(16, 34)
  head.write('data', 36)
  head.writeUInt32LE(samples.length, 40)
  return Buffer.concat([head, samples])
}

type Stack = Readonly<{ origin: string; server: ServerHandle; stop(): Promise<void> }>

/** An answer a browser takes for its offer: the offer's own lines, the other side's role and credentials, no candidates. */
export function answerFor(offer: string): string {
  const lines = offer.split(/\r?\n/u).filter(line => line !== '')
  return `${lines
    .filter(line => !/^a=(candidate|end-of-candidates|ssrc|ssrc-group|msid)\b/u.test(line))
    .map(line =>
      line
        .replace(/^a=setup:actpass$/u, 'a=setup:active')
        .replace(/^a=ice-ufrag:.*$/u, 'a=ice-ufrag:dbl1')
        .replace(/^a=ice-pwd:.*$/u, 'a=ice-pwd:live-upstream-double-pwd0')
        .replace(/^a=sendrecv$/u, 'a=recvonly'),
    )
    .join('\r\n')}\r\n`
}

/** A real server whose openai live calls go to the upstream double, the gateway for everything else. */
async function startLiveStack(): Promise<Stack> {
  const scratch = newScratch('desktop-live-')
  const gateway = await startModelGateway(async request => {
    const model = JSON.parse(request.body).model ?? 'm'
    return {
      status: 200,
      contentType: 'text/event-stream',
      body: `data: ${JSON.stringify({ model, provider: 'OpenAI', choices: [{ delta: { content: REPLY } }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
    }
  })
  const upstream = await startLiveUpstream(answerFor)
  const bundle = join(scratch.base, 'trusted.pem')
  writeFileSync(
    bundle,
    `${readFileSync(gateway.certPath, 'utf8')}\n${readFileSync(upstream.certPath, 'utf8')}`,
  )
  const port = await freePort()
  const operatorPath = join(scratch.base, 'operator.json')
  const layer = operatorLayer({
    storageRoot: scratch.storageRoot,
    port,
    modelRoute: gateway.url,
  }) as {
    ops: { id: string; config?: Record<string, unknown> }[]
  }
  for (const op of layer.ops)
    if (op.id === 'model-records') {
      const sendStage = op.config?.['sendStage'] as { endpoints: Record<string, string> }
      sendStage.endpoints = { ...sendStage.endpoints, openai: upstream.url }
    }
  writeOperator(operatorPath, layer)
  const server = await startServer({
    stateRoot: scratch.stateRoot,
    operatorPath,
    port,
    extraCaPath: bundle,
  })
  return {
    origin: `http://127.0.0.1:${String(server.port)}`,
    server,
    async stop() {
      await server.stop().catch(() => undefined)
      await upstream.close().catch(() => undefined)
      await gateway.close().catch(() => undefined)
      scratch.remove()
    },
  }
}

const test = base.extend<{ stack: Stack }, { server: string; live: Stack }>({
  live: [
    // oxlint-disable-next-line no-empty-pattern -- Playwright fixtures destructure their dependencies
    async ({}, provide) => {
      const stack = await startLiveStack()
      await provide(stack)
      await stack.stop()
    },
    { scope: 'worker' },
  ],
  server: [async ({ live }, provide) => provide(live.origin), { scope: 'worker' }],
  stack: async ({ live }, provide) => provide(live),
})

/** The protocol clients of the person signed in on the app, from its login cookie. */
async function clientsOf(app: ElectronApplication, origin: string) {
  const cookie = await app.evaluate(async ({ session }) => {
    const [found] = await session.fromPartition('persist:omne').cookies.get({ name: 'omne_login' })
    return found?.value ?? ''
  })
  const login = JSON.parse(Buffer.from(cookie, 'base64url').toString('utf8')) as {
    proof: string
    tenant: string
  }
  return {
    clients: protocolClients(origin, () => ({ proof: login.proof, tenant: login.tenant })),
    tenant: tenantOf(login.tenant),
  }
}

test('通话：按下接通，通话中显示麦克风、时长、静音与挂断，对话里有通话块而没有交接听的那句话；停掉服务端，宽限过后麦克风熄灭并说明断了', async ({
  launchApp,
  stack,
}, testInfo) => {
  test.setTimeout(240_000)
  const shots = SHOTS ?? testInfo.outputPath('shots')
  mkdirSync(shots, { recursive: true })
  const wav = testInfo.outputPath('tone.wav')
  writeFileSync(wav, toneWav())
  process.env[FAKE_AUDIO_VARIABLE] = wav
  const { app, page } = await launchApp()
  let shot = 0
  const snap = async (label: string) => {
    shot += 1
    await page.screenshot({ path: join(shots, `${String(shot).padStart(2, '0')}-${label}.png`) })
  }
  await signUp(page)
  const { clients, tenant } = await clientsOf(app, stack.origin)
  const owner = { kind: 'asset', category: 'model-provider', name: 'openai' } as const
  // Reading the settings installs the release's provider for the tenant; until it settles a setting answers that
  // its basis is not there yet, so the write starts over while it says so (as audio-turn.spec.ts does).
  await clients.assets['list-settings']({
    tenant,
    scope: { kind: 'asset', asset: { category: 'model-provider', name: 'openai' } },
    after: null,
    limit: 100,
  })
  const switches = {
    kind: 'object',
    entries: [
      {
        key: 'live',
        value: {
          kind: 'object',
          entries: [{ key: 'gpt-live-1.1', value: { kind: 'boolean', value: true } }],
        },
      },
    ],
  } as const
  const deadline = performance.now() + 60_000
  for (;;) {
    const described = await clients.assets['describe-setting']({
      tenant,
      owner,
      item: 'model-switches',
    })
    if (described.outcome === 'succeeded') {
      const written = await clients.assets['set-setting']({
        tenant,
        owner,
        item: 'model-switches',
        operation: 'turn-on-live',
        expectedRevision: described.body.item.revision,
        value: { kind: 'ordinary', value: switches },
      })
      if (written.outcome !== 'basis-unavailable') {
        expect(written).toMatchObject({ outcome: 'succeeded' })
        break
      }
    } else if (described.outcome !== 'basis-unavailable')
      throw new Error(`describe: ${described.outcome}`)
    if (performance.now() > deadline) throw new Error('the setting never settled')
    await new Promise(done => setTimeout(done, 500))
  }

  await page.getByRole('button', { name: '新建会话' }).click()
  const call = page.getByRole('button', { name: '通话' })
  await expect(call).toBeVisible({ timeout: 30_000 })
  const listed = await clients.session['list-sessions']({ tenant, cursor: null, limit: 10 })
  if (listed.outcome !== 'succeeded') throw new Error(`list: ${listed.outcome}`)
  const [made] = listed.body.sessions
  if (made === undefined) throw new Error('no session')
  const target = { tenant, session: made.session }
  const read = await clients.session['read-permission-mode'](target)
  if (read.outcome !== 'succeeded') throw new Error(`mode: ${read.outcome}`)
  const mode = await clients.session['change-permission-mode']({
    ...target,
    mode: 'bypass-permissions',
    expectedRevision: read.body.revision,
  })
  expect(['succeeded', 'no-change']).toContain(mode.outcome)
  process.stdout.write(`live-call: session ${made.session} of ${String(made.definition)}\n`)
  await snap('idle')

  await call.focus()
  await page.keyboard.press('Enter')
  const mic = page.getByRole('img', { name: '麦克风开着' })
  await expect(mic).toBeVisible({ timeout: 60_000 })
  const time = page.getByRole('timer', { name: '通话时长' })
  await expect(page.getByRole('button', { name: '静音' })).toBeVisible()
  await expect(page.getByRole('button', { name: '挂断' })).toBeVisible()
  await expect(page.getByRole('button', { name: '停止这一轮与通话' })).toBeVisible()
  await expect(page.getByRole('region', { name: '通话转写' })).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('Started a call')).toHaveCount(0)
  await snap('in-call')
  const first = await time.textContent()
  await expect.poll(async () => time.textContent(), { timeout: 5_000 }).not.toEqual(first)
  await snap('in-call-later')

  const pid = stack.server.pid
  expect(pid !== undefined && pid > 1).toBe(true)
  const killedAt = performance.now()
  await stack.server.kill()
  await snap('server-stopped')
  await expect(mic).toBeHidden({ timeout: GRACE_MS + 5_000 })
  const closedMs = performance.now() - killedAt
  await expect(
    page.getByText(`通话断了：超过 ${String(GRACE_MS / 1000)} 秒连不上服务端。`),
  ).toBeVisible()
  await snap('call-broke')
  process.stdout.write(
    `live-call: from killing the server to the microphone off: ${String(Math.round(closedMs))} ms\n`,
  )
  expect(closedMs).toBeLessThanOrEqual(GRACE_MS + 2_000)
  expect(closedMs).toBeGreaterThanOrEqual(GRACE_MS - 1_000)
})
