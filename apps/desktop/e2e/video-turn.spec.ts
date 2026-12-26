import type { ElectronApplication } from '@playwright/test'
import { protocolClients, tenantOf } from '../../harness-server/tests/support/protocol-clients.ts'
import { signUp } from './desk.ts'
import { VIDEO_MARKER, expect, test } from './desktop.ts'

const VIDEO_MODEL = 'google/veo-3.1-lite'

/** The part of the player the journey drives; the e2e program has no DOM library to take it from. */
type Player = {
  play(): Promise<void>
  pause(): void
  currentTime: number
}

/** Turns the video model on for the signed-in tenant, as the switch on its models block does. */
async function turnOnVideo(app: ElectronApplication, server: string): Promise<void> {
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
  const owner = { kind: 'asset', category: 'model-provider', name: 'openrouter' } as const
  // Reading the settings opens the tenant's governance, which installs the release's provider; until
  // that settles a setting answers that its basis is not there yet.
  await clients.assets['list-settings']({
    tenant,
    scope: { kind: 'asset', asset: { category: 'model-provider', name: 'openrouter' } },
    after: null,
    limit: 100,
  })
  const on = { kind: 'boolean', value: true } as const
  const switches = {
    kind: 'object',
    entries: [
      { key: 'generation', value: { kind: 'object', entries: [{ key: VIDEO_MODEL, value: on }] } },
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
        operation: 'turn-on-veo',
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

test('让 agent 生成一段视频：对话流里出现一个播放器，能播、能拖', async ({
  launchApp,
  server,
}, testInfo) => {
  test.setTimeout(240_000)
  const { app, page } = await launchApp()
  await signUp(page)
  await turnOnVideo(app, server)
  await page.getByRole('button', { name: '新建会话' }).click()
  await page
    .getByRole('combobox', { name: '输入消息' })
    .fill(`${VIDEO_MARKER} 生成一段漂在湖上的纸船的视频`)
  await page.getByRole('button', { name: '发送' }).click()

  const player = page.locator('video.omne-media-player')
  await test.step('回执里的视频在对话流里，只有一个播放器', async () => {
    await expect(player).toHaveCount(1, { timeout: 150_000 })
    await expect(player).toBeVisible()
    await player.scrollIntoViewIfNeeded()
  })

  await test.step('播放器能播：播过一秒，时间在走', async () => {
    await player.evaluate((element: Player) => element.play())
    await expect
      .poll(() => player.evaluate((element: Player) => element.currentTime), {
        timeout: 20_000,
      })
      .toBeGreaterThan(0.2)
    await page.screenshot({ path: testInfo.outputPath('video-playing.png'), fullPage: true })
  })

  await test.step('播放器能拖：拖到两秒，时间到了那里', async () => {
    await player.evaluate((element: Player) => {
      element.pause()
      element.currentTime = 2
    })
    await expect
      .poll(() => player.evaluate((element: Player) => element.currentTime), {
        timeout: 10_000,
      })
      .toBeGreaterThan(1.5)
    await page.screenshot({ path: testInfo.outputPath('video-seeked.png'), fullPage: true })
  })
})
