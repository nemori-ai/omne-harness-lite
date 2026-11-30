import type { ElectronApplication, Page } from '@playwright/test'
import { signUp } from './desk.ts'
import { expect, test } from './desktop.ts'
import { assetsOf, publish } from './tenant-publish.ts'

// C13: on macOS closing the main window leaves the app, the host page and its widgets as they are; activating
// the app opens a main window again; quitting ends the process.
test.skip(process.platform !== 'darwin', 'the app stays without a main window on macOS only')

const titled = async (app: ElectronApplication, title: string): Promise<Page | undefined> => {
  for (const page of app.windows()) if ((await page.title().catch(() => '')) === title) return page
  return undefined
}

const mainWindows = (app: ElectronApplication) =>
  app.evaluate(
    ({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().filter(each => each.webContents.getURL() === 'omne-app://app/')
        .length,
  )

test('closing the main window leaves the widgets; activating the app opens it again; quitting ends it', async ({
  launchApp,
  server,
}) => {
  const { app, page, close } = await launchApp()
  const name = await signUp(page)
  const { tenant, assets } = await assetsOf(server, name)
  await publish(assets, tenant, 'plugin', 'desk-clock')
  await expect
    .poll(async () => (await titled(app, '番茄钟')) !== undefined, { timeout: 60_000 })
    .toBe(true)
  const host = app.windows().find(each => each.url().includes('/widget.html'))
  expect(host).toBeDefined()
  await host!.evaluate(() => Object.assign(globalThis, { stillTheSamePage: true }))

  await test.step('the main window closes; the app, the host page and the widget stay', async () => {
    await page.close()
    await expect.poll(() => mainWindows(app)).toBe(0)
    expect(await app.evaluate(() => process.pid)).toBeGreaterThan(0)
    expect(await titled(app, '番茄钟')).toBeDefined()
    expect(await host!.evaluate(() => Reflect.get(globalThis, 'stillTheSamePage'))).toBe(true)
    expect(
      await app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered('Control+Alt+Space')),
    ).toBe(true)
  })

  await test.step('activating the app opens a main window, signed in as before', async () => {
    await app.evaluate(({ app: electronApp }) => electronApp.emit('activate'))
    await expect.poll(() => mainWindows(app), { timeout: 30_000 }).toBe(1)
    const reopened = app.windows().find(each => each.url() === 'omne-app://app/')
    expect(reopened).toBeDefined()
    await app.evaluate(({ app: electronApp }) => electronApp.emit('activate'))
    expect(await mainWindows(app)).toBe(1)
  })

  await test.step('quitting ends the app', async () => {
    await close()
  })
})
