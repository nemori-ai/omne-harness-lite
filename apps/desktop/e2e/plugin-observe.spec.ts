import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import { signUp } from './desk.ts'
import { expect, test } from './desktop.ts'
import { assetsOf, publish } from './tenant-publish.ts'

// C3: in the real application a plugin asks to watch, the person picks a window in the host's own picker, the
// mark goes up before the first frame, and the person's pause is one only the person lifts.
const WATCH_CHIP = fileURLToPath(new URL('./fixtures/tenant-plugins/watch-chip', import.meta.url))
const SHOTS = process.env['OMNE_E2E_OBSERVE_SHOTS']

const FRAME = /^帧 \d+x\d+ \d+ 字节 取于 \d+ 现在 \d+ 指针 \d+$/u

const said = (page: Page) => page.locator('[data-watch="said"]')
const press = (page: Page, what: string) => page.locator(`[data-watch="${what}"]`).click()

/** The host's own picker and mark are windows of their own: this finds one by the page it loaded. */
const hostPage = (page: Page, mode: string) =>
  page
    .context()
    .pages()
    .find(each => each.url().includes(`observe.html?mode=${mode}`))

test('一份 Plugin 借 observe：人选窗口，标记先出现，帧带时刻与指针；人暂停之后页面自己继续被拒', async ({
  launchApp,
  server,
}, testInfo) => {
  test.setTimeout(240_000)
  const shots = SHOTS ?? testInfo.outputPath('shots')
  mkdirSync(shots, { recursive: true })
  let shot = 0
  /** The app's own window, and each host window that is open: the picker and the mark are windows of their own. */
  const snap = async (label: string) => {
    shot += 1
    const at = (what: string) =>
      join(shots, `${String(shot).padStart(2, '0')}-${label}-${what}.png`)
    await page.screenshot({ path: at('app') })
    for (const mode of ['pick', 'mark', 'keys']) {
      const host = hostPage(page, mode)
      if (host !== undefined) await host.screenshot({ path: at(mode) })
    }
  }
  const { page } = await launchApp()
  const name = await signUp(page)
  const { tenant, assets } = await assetsOf(server, name)
  await publish(assets, tenant, 'plugin', 'watch-chip', WATCH_CHIP)
  await expect(said(page)).toHaveText('还没看', { timeout: 30_000 })
  await snap('installed')

  await test.step('asking opens the host picker; the lend is there but nothing is watched until the person picks', async () => {
    await press(page, 'ask')
    // The lend comes at once: the page may let it go before the person has picked anything.
    await expect(said(page)).toContainText('借到了 lend-', { timeout: 30_000 })
    await expect.poll(() => hostPage(page, 'pick') !== undefined, { timeout: 30_000 }).toBe(true)
    const picker = hostPage(page, 'pick')!
    await expect(picker.getByRole('heading', { name: '让它看哪里' })).toBeVisible()
    await snap('picking')
    // The picker's reason is the one the plugin wrote.
    await expect(picker.getByText('这份示例想看一个窗口，验口子用的。')).toBeVisible()
    // No mark and no frame before the person has picked.
    expect(hostPage(page, 'mark')).toBeUndefined()
    await press(page, 'next')
    await expect(said(page)).toContainText('没有帧：not-started', { timeout: 30_000 })
    await picker.getByRole('button', { name: '最前面的窗口' }).click()
  })

  await test.step('the mark goes up, and a frame carries its size, the clock and the pointer', async () => {
    await expect.poll(() => hostPage(page, 'mark') !== undefined, { timeout: 30_000 }).toBe(true)
    await expect.poll(() => hostPage(page, 'keys') !== undefined, { timeout: 30_000 }).toBe(true)
    await snap('marked')
    await press(page, 'next')
    // Anchored: `toContainText` trims what it is given, so a bare 帧 would match 没有帧 too.
    await expect(said(page)).toHaveText(FRAME, { timeout: 30_000 })
    const words = (await said(page).textContent()) ?? ''
    const [, taken = '0', now = '0'] = /取于 (\d+) 现在 (\d+)/u.exec(words) ?? []
    expect(Number(now)).toBeGreaterThanOrEqual(Number(taken))
    await snap('one-frame')
  })

  await test.step('what the person paused only the person lifts', async () => {
    const keys = hostPage(page, 'keys')!
    await keys.getByRole('button', { name: '先别看' }).click()
    await expect(keys.getByRole('button', { name: '接着看' })).toBeVisible({ timeout: 30_000 })
    await snap('paused')
    await press(page, 'next')
    await expect(said(page)).toContainText('没有帧：paused', { timeout: 30_000 })
    await press(page, 'resume')
    await expect(said(page)).toContainText('接着看：cannot the-person-paused-it', {
      timeout: 30_000,
    })
    await keys.getByRole('button', { name: '接着看' }).click()
    await press(page, 'next')
    await expect(said(page)).toHaveText(FRAME, { timeout: 30_000 })
    await snap('watching-again')
  })

  await test.step('the person taking it back ends the lend and takes the mark down', async () => {
    const keys = hostPage(page, 'keys')!
    await keys.getByRole('button', { name: '不看了' }).click()
    await expect.poll(() => hostPage(page, 'mark') === undefined, { timeout: 30_000 }).toBe(true)
    await press(page, 'next')
    await expect(said(page)).toContainText('没有帧：ended', { timeout: 30_000 })
    await snap('taken-back')
  })
})
