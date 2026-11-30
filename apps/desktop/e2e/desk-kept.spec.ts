import { rmSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication } from '@playwright/test'
import { signUp } from './desk.ts'
import { expect, test } from './desktop.ts'
import { assetsOf, publish } from './tenant-publish.ts'

// C7: this device keeps which widgets a person closed and where each was; without that file every widget opens
// where it opens the first time.
test.skip(process.platform !== 'darwin', 'desk widgets are on macOS only')

type Seen = Readonly<{ title: string; x: number; y: number; area: number }>

const widgets = (app: ElectronApplication): Promise<readonly Seen[]> =>
  app.evaluate(({ BrowserWindow, screen }) =>
    BrowserWindow.getAllWindows()
      .filter(each => each.webContents.getURL() === 'about:blank')
      .map(each => {
        const { x, y } = each.getBounds()
        return {
          title: each.getTitle(),
          x,
          y,
          area: screen.getDisplayMatching(each.getBounds()).workArea.x,
        }
      })
      .toSorted((a, b) => a.title.localeCompare(b.title)),
  )

const titled = async (app: ElectronApplication) => (await widgets(app)).map(each => each.title)

test('a widget closed on this device stays closed after a restart, and the others stay where they were', async ({
  launchApp,
  server,
  userDataDir,
}) => {
  const first = await launchApp()
  const name = await signUp(first.page)
  const { tenant, assets } = await assetsOf(server, name)
  await publish(assets, tenant, 'plugin', 'desk-clock')
  await expect.poll(() => titled(first.app), { timeout: 60_000 }).toEqual(['坏的钟', '番茄钟'])
  const before = (await widgets(first.app)).find(each => each.title === '坏的钟')!
  const page = await (async () => {
    for (const each of first.app.windows())
      if ((await each.title().catch(() => '')) === '番茄钟') return each
    throw new Error('no clock window')
  })()
  await page.locator('.widget-close').click()
  await expect.poll(() => titled(first.app)).toEqual(['坏的钟'])
  await first.close()

  await test.step('after a restart the closed one stays closed and the other is where it was', async () => {
    const second = await launchApp()
    await expect.poll(() => titled(second.app), { timeout: 60_000 }).toEqual(['坏的钟'])
    expect((await widgets(second.app)).find(each => each.title === '坏的钟')).toEqual(before)
    expect(await second.app.evaluate(() => globalThis.desktopTray?.labels() ?? [])).toContain(
      '番茄钟',
    )
    await second.close()
  })

  await test.step('without what this device keeps, every widget opens where it first does', async () => {
    rmSync(join(userDataDir, 'desk-widgets.json'))
    const third = await launchApp()
    await expect.poll(() => titled(third.app), { timeout: 60_000 }).toEqual(['坏的钟', '番茄钟'])
    const broken = (await widgets(third.app)).find(each => each.title === '坏的钟')!
    expect(broken.x).toBe(broken.area)
    await third.close()
  })
})
