import type { ElectronApplication } from '@playwright/test'
import { protocolClients, tenantOf } from '../../harness-server/tests/support/protocol-clients.ts'
import { signUp } from './desk.ts'
import { AUDIO_MARKER, MUSIC_MARKER, expect, test } from './desktop.ts'

const SPEECH_MODEL = 'google/gemini-3.8-flash-tts'
const MUSIC_MODEL = 'fal-ai/minimax-music/v2.6'

/** The part of the player the journey drives; the e2e program has no DOM library to take it from. */
type Player = {
  play(): Promise<void>
  pause(): void
  currentTime: number
  duration: number
}

/** Turns one generation model on for the signed-in tenant, as the switch on its models block does. */
async function turnOn(
  app: ElectronApplication,
  server: string,
  provider: 'openrouter' | 'fal',
  model: string,
  operation: string,
): Promise<void> {
  // The login cookie is HttpOnly and lives in the app's own session partition; the page side cannot see it.
  const cookie = await app.evaluate(async ({ session }) => {
    const [found] = await session.fromPartition('persist:omne').cookies.get({ name: 'omne_login' })
    return found?.value ?? ''
  })
  if (cookie === '') throw new Error('the app has no login cookie')
  const login = JSON.parse(Buffer.from(cookie, 'base64url').toString('utf8')) as {
    proof?: string
    tenant?: string
  }
  if (login.proof === undefined || login.tenant === undefined)
    throw new Error('the login cookie carries no credential')
  const clients = protocolClients(server, () => ({
    proof: login.proof as string,
    tenant: login.tenant as string,
  }))
  const tenant = tenantOf(login.tenant)
  const owner = { kind: 'asset', category: 'model-provider', name: provider } as const
  // Reading the settings opens the tenant's governance, which installs the release's provider; until
  // that settles a setting answers that its basis is not there yet.
  await clients.assets['list-settings']({
    tenant,
    scope: { kind: 'asset', asset: { category: 'model-provider', name: provider } },
    after: null,
    limit: 100,
  })
  const on = { kind: 'boolean', value: true } as const
  const switches = {
    kind: 'object',
    entries: [
      { key: 'generation', value: { kind: 'object', entries: [{ key: model, value: on }] } },
    ],
  } as const
  // The basis installs in the background, and a write can come due before the read that saw it settle,
  // so both the read and the write wait for it and start over while it says its basis is not there.
  const deadline = Date.now() + 60_000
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
        operation,
        expectedRevision: described.body.item.revision,
        value: { kind: 'ordinary', value: switches },
      })
      if (written.outcome !== 'basis-unavailable') {
        expect(written).toMatchObject({ outcome: 'succeeded' })
        return
      }
    } else if (described.outcome !== 'basis-unavailable') {
      throw new Error(`describe: ${described.outcome}`)
    }
    if (Date.now() > deadline) throw new Error(`the setting never settled: ${described.outcome}`)
    await new Promise(done => setTimeout(done, 500))
  }
}

test('让 agent 把一句话读出来：对话流里出现一个播放器，能播', async ({
  launchApp,
  server,
}, testInfo) => {
  test.setTimeout(240_000)
  const { app, page } = await launchApp()
  await signUp(page)
  await turnOn(app, server, 'openrouter', SPEECH_MODEL, 'turn-on-tts')
  await page.getByRole('button', { name: '新建会话' }).click()
  await page
    .getByRole('combobox', { name: '输入消息' })
    .fill(`${AUDIO_MARKER} 把这句话读出来给我听`)
  await page.getByRole('button', { name: '发送' }).click()

  const voice = page.locator('.omne-media-voice')
  const player = page.locator('audio.omne-media-player')
  await test.step('回执里的语音在对话流里，只有一条，点播放长出播放器', async () => {
    await expect(voice).toHaveCount(1, { timeout: 150_000 })
    await expect(voice).toBeVisible()
    await voice.scrollIntoViewIfNeeded()
    await page.getByRole('button', { name: '播放' }).click()
    await expect(player).toHaveCount(1, { timeout: 20_000 })
    await expect(player).toBeVisible()
  })

  await test.step('播放器能播：播过一会儿，时间在走', async () => {
    await player.evaluate((element: Player) => element.play())
    await expect
      .poll(() => player.evaluate((element: Player) => element.currentTime), {
        timeout: 20_000,
      })
      .toBeGreaterThan(0.2)
    await page.screenshot({ path: testInfo.outputPath('speech-playing.png'), fullPage: true })
  })
})

test('让 agent 写一段音乐：对话流里出现一个播放器，长度与文件一致，能播', async ({
  launchApp,
  server,
}, testInfo) => {
  test.setTimeout(240_000)
  const { app, page } = await launchApp()
  await signUp(page)
  await turnOn(app, server, 'fal', MUSIC_MODEL, 'turn-on-music')
  await page.getByRole('button', { name: '新建会话' }).click()
  await page
    .getByRole('combobox', { name: '输入消息' })
    .fill(`${MUSIC_MARKER} 写一段安静的曲子给我`)
  await page.getByRole('button', { name: '发送' }).click()

  const voice = page.locator('.omne-media-voice')
  const player = page.locator('audio.omne-media-player')
  await test.step('回执里的音乐在对话流里，只有一条，点播放长出播放器', async () => {
    await expect(voice).toHaveCount(1, { timeout: 150_000 })
    await expect(voice).toBeVisible()
    await voice.scrollIntoViewIfNeeded()
    await page.getByRole('button', { name: '播放' }).click()
    await expect(player).toHaveCount(1, { timeout: 20_000 })
    await expect(player).toBeVisible()
  })

  await test.step('长度与文件一致：约两秒', async () => {
    await expect
      .poll(() => player.evaluate((element: Player) => element.duration), { timeout: 20_000 })
      .toBeGreaterThan(1.9)
    const duration = await player.evaluate((element: Player) => element.duration)
    expect(duration).toBeLessThan(2.2)
  })

  await test.step('播放器能播：播过一会儿，时间在走', async () => {
    await player.evaluate((element: Player) => element.play())
    await expect
      .poll(() => player.evaluate((element: Player) => element.currentTime), {
        timeout: 20_000,
      })
      .toBeGreaterThan(0.2)
    await page.screenshot({ path: testInfo.outputPath('music-playing.png'), fullPage: true })
  })
})
