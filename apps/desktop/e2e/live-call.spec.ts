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
import {
  startLiveUpstream,
  type LiveUpstreamDouble,
} from '../../harness-server/tests/support/live-upstream.ts'
import { protocolClients, tenantOf } from '../../harness-server/tests/support/protocol-clients.ts'
import { FAKE_AUDIO_VARIABLE } from '../scripts/launch.ts'
import { signUp } from './desk.ts'
import { HOLD_MARKER, REPLY, expect, test as base } from './desktop.ts'

/** Where the shots go when a run names a directory; otherwise into the test's own output. */
const SHOTS = process.env['OMNE_E2E_LIVE_SHOTS']
const GRACE_MS = 10_000
const ASK_MARKER = 'ask-me-before-the-call'
const ASK_TITLE = 'Which port should the dev server use?'

/** One streamed answer of the gateway: these events, then the end. */
const streamed = (events: readonly unknown[]) => ({
  status: 200,
  contentType: 'text/event-stream',
  body: [...events.map(event => `data: ${JSON.stringify(event)}\n\n`), 'data: [DONE]\n\n'].join(''),
})

/** A turn that calls one tool. */
const calling = (model: string, id: string, name: string, args: unknown) =>
  streamed([
    {
      model,
      provider: 'OpenAI',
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

/** How many held turns reached the model: a round is in its model's answer once its request is counted here. */
let held = 0

/** What the model does for the last message: hold the turn open, ask, or reply. */
function scripted(body: string) {
  const request = JSON.parse(body) as { model?: string; messages?: readonly { role?: string }[] }
  const model = request.model ?? 'm'
  const last = request.messages?.at(-1)
  const said = last?.role === 'user' ? JSON.stringify(last) : ''
  if (said.includes(HOLD_MARKER)) {
    held += 1
    return {
      ...streamed([]),
      body: `data: ${JSON.stringify({ model, provider: 'OpenAI', choices: [{ delta: { content: '' } }] })}\n\n`,
      rest: { after: new Promise<void>(() => undefined), body: '' },
    }
  }
  if (said.includes(ASK_MARKER) && !body.includes('call_ask_e2e'))
    return calling(model, 'call_ask_e2e', 'Ask', {
      command: 'ask',
      params: {
        questions: [
          {
            title: ASK_TITLE,
            description: 'Port 8080 is taken.',
            options: [
              { label: '8081', description: 'The next free port.' },
              { label: '3000', description: 'The default port.' },
            ],
          },
        ],
      },
    })
  return streamed([
    { model, provider: 'OpenAI', choices: [{ delta: { content: REPLY } }] },
    { choices: [{ delta: {}, finish_reason: 'stop' }] },
  ])
}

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

type Stack = Readonly<{
  origin: string
  server: ServerHandle
  upstream: LiveUpstreamDouble
  stop(): Promise<void>
}>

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
  const gateway = await startModelGateway(async request => scripted(request.body))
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
    upstream,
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

// What the server wrote, beside the test's other output: a turn that failed says why only there.
test.afterEach(({ stack }, testInfo) =>
  writeFileSync(testInfo.outputPath('server.log'), stack.server.stdout()),
)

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
    // A shot is of where things stand, not of the figure on its way between two seats.
    await expect(page.locator('.omne-figure-carried[data-phase="flying"]')).toHaveCount(0)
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

  const composer = page.locator('[data-omne-part="session.composer"]')
  const call = composer.getByRole('button', { name: '通话', exact: true })
  const sessions = async () => {
    const listed = await clients.session['list-sessions']({ tenant, cursor: null, limit: 50 })
    if (listed.outcome !== 'succeeded') throw new Error(`list: ${listed.outcome}`)
    return listed.body.sessions
  }
  /** A new session, on bypass so the background may run what the model hands it: each moment that types starts here. */
  const openSession = async (label: string) => {
    const known = new Set((await sessions()).map(one => one.session))
    await page.getByRole('button', { name: '新建会话' }).click()
    await expect(call).toBeVisible({ timeout: 30_000 })
    let made: Awaited<ReturnType<typeof sessions>>[number] | undefined
    await expect
      .poll(
        async () => {
          made = (await sessions()).find(one => !known.has(one.session))
          return made !== undefined
        },
        { timeout: 15_000 },
      )
      .toBe(true)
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
    process.stdout.write(
      `live-call: ${label} in session ${made.session} of ${String(made.definition)}\n`,
    )
  }

  const box = page.getByRole('textbox', { name: '输入消息' })
  const send = async (words: string) => {
    await box.fill(words)
    await composer.getByRole('button', { name: '发送' }).click()
  }
  const bar = page.getByRole('region', { name: '通话', exact: true })
  const stage = page.getByRole('region', { name: '通话舞台' })
  const rail = stage.getByRole('complementary', { name: '等你决定' })
  const mic = page.getByRole('img', { name: '麦克风开着' })
  const hangUp = page.getByRole('button', { name: '挂断' })
  const focusButton = bar.getByRole('button', { name: '专注' })
  const focused = async (label: string, holds: () => Promise<void>) => {
    await focusButton.click()
    await expect(stage).toBeVisible()
    await expect(bar).toBeHidden()
    await expect(stage.getByRole('img', { name: '麦克风开着' })).toBeVisible()
    await expect(stage.getByRole('button', { name: '回到对话' })).toBeFocused()
    await expect(stage.getByRole('button', { name: '打字' })).toHaveCount(0)
    // The figure goes from the header to the seat in the middle of the stage. Its box is at the seat as soon as
    // it sets off, and its ink is written there only on arrival, which is when its phase says seated.
    const figure = page.locator('.omne-figure-carried')
    const seat = stage.locator('[data-figure-seat="call-stage"]')
    await expect
      .poll(
        async () => {
          const [at, home] = [await figure.boundingBox(), await seat.boundingBox()]
          if (at === null || home === null) return null
          const off = Math.hypot(
            at.x + at.width / 2 - home.x - home.width / 2,
            at.y + at.height / 2 - home.y - home.height / 2,
          )
          return [await figure.getAttribute('data-phase'), off <= 1]
        },
        { timeout: 5_000 },
      )
      .toEqual(['seated', true])
    await holds()
    await snap(label)
    await stage.getByRole('button', { name: '回到对话' }).click()
    await expect(stage).toBeHidden()
    await expect(bar).toBeVisible()
    await expect(box).toBeFocused()
  }
  const connected = async () => {
    await call.click()
    await expect(mic).toBeVisible({ timeout: 60_000 })
    await expect(focusButton).toBeVisible()
  }
  const hungUp = async () => {
    await hangUp.click()
    await expect(mic).toBeHidden({ timeout: 15_000 })
    await expect(call).toBeVisible()
    // The upstream double never closes its side, so the call's round stays until the person stops it.
    await page.getByRole('button', { name: '停止这一轮与通话' }).click()
    await expect(page.getByRole('button', { name: '停止这一轮与通话' })).toHaveCount(0, {
      timeout: 30_000,
    })
  }

  // The first session: idle, a round running when the call is pressed, the call, and after it.
  await openSession('idle, busy, talk, done')
  await snap('idle')
  const heldBefore = held
  await send(`${HOLD_MARKER}: keep going`)
  await expect(page.getByRole('button', { name: '停止', exact: true }).first()).toBeVisible({
    timeout: 30_000,
  })
  // The round is in its model's answer before the call is pressed: a stop in the first instants of a round is
  // another matter (#2115), not what this walk is about.
  await expect.poll(() => held, { timeout: 30_000 }).toBeGreaterThan(heldBefore)
  await call.click()
  await expect(bar.getByText('这一轮结束后接通')).toBeVisible()
  await expect(bar.getByRole('button', { name: '取消' })).toBeVisible()
  await expect(hangUp).toHaveCount(0)
  await expect(focusButton).toHaveCount(0)
  await snap('busy')
  await bar.getByRole('button', { name: '停下这一轮并通话' }).click()

  await expect(mic).toBeVisible({ timeout: 60_000 })
  const time = page.getByRole('timer', { name: '通话时长' })
  await expect(bar.getByRole('button', { name: '静音' })).toBeVisible()
  await expect(bar.getByRole('button', { name: '挂断' })).toBeVisible()
  await expect(focusButton).toBeVisible()
  await expect(bar.getByText('这一轮结束后接通')).toHaveCount(0)
  await expect(call).toHaveCount(0)
  await expect(page.getByRole('button', { name: '停止这一轮与通话' })).toBeVisible()
  await expect(page.getByRole('region', { name: '通话转写' }).last()).toBeVisible({
    timeout: 30_000,
  })
  await expect(page.getByText('Started a call')).toHaveCount(0)
  const first = await time.textContent()
  await expect.poll(async () => time.textContent(), { timeout: 5_000 }).not.toEqual(first)
  await snap('talk')
  const before = await bar.boundingBox()
  await page.getByRole('region', { name: '通话转写' }).last().hover()
  await page.mouse.wheel(0, -3000)
  await page.waitForTimeout(300)
  const scrolled = await bar.boundingBox()
  await page.mouse.wheel(0, 3000)
  process.stdout.write(
    `live-call: the bar before and after a scroll: ${JSON.stringify([before, scrolled])}\n`,
  )
  expect(before).not.toBeNull()
  expect(scrolled).toEqual(before)
  // The session the loop spawns for the call is the call's own: neither the bar nor the stage speaks of it.
  await expect(bar.getByText(/spawn/u)).toHaveCount(0)
  await focused('focus-talk', async () => {
    await expect(rail).toBeHidden()
    await expect(stage.getByText(/交出了/u)).toHaveCount(0)
    await expect(stage.getByText(/spawn/u)).toHaveCount(0)
  })
  await hungUp()
  // The upstream double never closes its side, so no end of the call reaches the log and the block is not folded:
  // the block stays, and what its head says is written out for the record.
  const head = page.getByRole('button', { name: /^通话转写 · .+/u }).first()
  await expect(head).toBeVisible()
  process.stdout.write(
    `live-call: after the hang-up the head says ${JSON.stringify(await head.textContent())}, expanded ${String(await head.getAttribute('aria-expanded'))}\n`,
  )
  await snap('done')

  // The second session: the two speak and the call hands one thing over, as the upstream says it.
  await openSession('work')
  await connected()
  const heard = stack.upstream.made().at(-1)
  if (heard === undefined) throw new Error('the upstream made no session')
  const says = (event: Record<string, unknown>) => stack.upstream.say(heard.id, event)
  says({
    type: 'session.input_transcript.delta',
    start_ms: 900,
    end_ms: 2400,
    delta: '把日志整理一下',
  })
  says({
    type: 'session.output_transcript.delta',
    start_ms: 2900,
    end_ms: 4300,
    delta: '好，我交给后台去办。',
  })
  says({ type: 'session.delegation.created', offset_ms: 4400, delegation: { id: 'd1' } })
  const words = page.getByRole('region', { name: '通话转写' }).last()
  await expect(words.getByText('交出了一件事')).toBeVisible({ timeout: 30_000 })
  await snap('work')
  await focused('focus-work', async () => {
    await expect(stage.getByText('交出了 1 件事')).toBeVisible()
    await expect(stage.getByText('好，我交给后台去办。')).toBeVisible()
    await expect(rail).toBeHidden()
  })
  await hungUp()

  // The third session: a question waits for the person when the call is pressed. The call waits for the round,
  // the card stays where it was, above the bar, and 取消 takes the call back.
  await openSession('ask')
  await send(`${ASK_MARKER}: which port?`)
  const question = page.getByRole('region', { name: '这个会话待答的问题' })
  await expect(question.getByRole('heading', { name: ASK_TITLE })).toBeVisible({ timeout: 60_000 })
  await call.click()
  await expect(bar.getByText('这一轮结束后接通')).toBeVisible()
  await expect(focusButton).toHaveCount(0)
  const [card, under] = [await question.boundingBox(), await bar.boundingBox()]
  if (card === null || under === null) throw new Error('the card or the bar is not on the page')
  expect(card.y + card.height).toBeLessThanOrEqual(under.y)
  await snap('ask')
  await bar.getByRole('button', { name: '取消' }).click()
  await expect(bar).toHaveCount(0)
  await expect(call).toBeVisible()
  await expect(question.getByRole('heading', { name: ASK_TITLE })).toBeVisible()

  // The fourth session: a call is on, and the server goes away.
  await openSession('server stopped')
  await connected()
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
