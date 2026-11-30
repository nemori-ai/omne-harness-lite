import type { ElectronApplication } from '@playwright/test'
import { signUp } from './desk.ts'
import { expect, test } from './desktop.ts'
import { assetsOf, publish } from './tenant-publish.ts'

// C9: the menu bar item says what the plugin's desk.tray-title gives; its menu opens and closes each widget,
// opens the main window and quits; signed out it has only those last two rows.
test.skip(process.platform !== 'darwin', 'the menu bar item is on macOS only')

const tray = (app: ElectronApplication) =>
  app.evaluate(() => ({
    title: globalThis.desktopTray?.title() ?? null,
    labels: globalThis.desktopTray?.labels() ?? null,
  }))

const ticked = (app: ElectronApplication) =>
  app.evaluate(() => globalThis.desktopTray?.checked() ?? null)

/** The window whose document has this title, once it is there. */
async function windowTitled(app: ElectronApplication, title: string) {
  const find = async () => {
    for (const page of app.windows())
      if ((await page.title().catch(() => '')) === title) return page
    return undefined
  }
  await expect.poll(async () => (await find()) !== undefined, { timeout: 30_000 }).toBe(true)
  return (await find())!
}

const click = (app: ElectronApplication, label: string) =>
  app.evaluate((_electron, row) => globalThis.desktopTray?.click(row), label)

const titles = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .filter(each => each.webContents.getURL() === 'about:blank')
      .map(each => each.getTitle())
      .toSorted(),
  )

const mainWindows = (app: ElectronApplication) =>
  app.evaluate(
    ({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().filter(each => each.webContents.getURL() === 'omne-app://app/')
        .length,
  )

test('the menu bar item tells the plugin sentence and opens, closes and quits', async ({
  launchApp,
  server,
}) => {
  const { app, page } = await launchApp()
  await expect.poll(() => tray(app)).toEqual({ title: '', labels: ['打开主窗口', '退出 Omne'] })

  const name = await signUp(page)
  const { tenant, assets } = await assetsOf(server, name)
  await publish(assets, tenant, 'plugin', 'desk-clock')

  await test.step('the title is the sentence the plugin gives; a row for each widget', async () => {
    await expect
      .poll(() => tray(app), { timeout: 60_000 })
      .toEqual({ title: '专注 25:00', labels: ['坏的钟', '番茄钟', '打开主窗口', '退出 Omne'] })
  })

  await test.step('a row closes its widget and opens it again', async () => {
    await expect.poll(() => titles(app), { timeout: 30_000 }).toEqual(['坏的钟', '番茄钟'])
    await click(app, '番茄钟')
    await expect.poll(() => titles(app)).toEqual(['坏的钟'])
    await click(app, '番茄钟')
    await expect.poll(() => titles(app)).toEqual(['坏的钟', '番茄钟'])
  })

  await test.step('after the close on the widget itself, its row is unticked and one click opens it (UR-0652)', async () => {
    const widget = await windowTitled(app, '番茄钟')
    await widget.locator('.widget-close').click()
    await expect.poll(() => titles(app)).toEqual(['坏的钟'])
    await expect.poll(() => ticked(app)).toEqual(['坏的钟'])
    await click(app, '番茄钟')
    await expect.poll(() => titles(app)).toEqual(['坏的钟', '番茄钟'])
    await expect.poll(() => ticked(app)).toEqual(['坏的钟', '番茄钟'])
  })

  await test.step('it opens the main window after it was closed', async () => {
    await page.close()
    await expect.poll(() => mainWindows(app)).toBe(0)
    await click(app, '打开主窗口')
    await expect.poll(() => mainWindows(app), { timeout: 30_000 }).toBe(1)
  })

  await test.step('signed out, it has only the two last rows and no title', async () => {
    const main = app.windows().find(each => each.url() === 'omne-app://app/')!
    await main.locator('.identity-account-control').click()
    await main.getByRole('menuitem', { name: '退出登录' }).click()
    await expect
      .poll(() => tray(app), { timeout: 30_000 })
      .toEqual({ title: '', labels: ['打开主窗口', '退出 Omne'] })
    expect(await titles(app)).toEqual([])
    expect(
      await app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered('Control+Alt+Space')),
    ).toBe(false)
  })

  await test.step('quitting from the menu ends the app', async () => {
    const launched = app.process()
    await click(app, '退出 Omne').catch(() => undefined)
    await expect
      .poll(() => launched.exitCode ?? launched.signalCode, { timeout: 30_000 })
      .not.toBeNull()
  })
})
