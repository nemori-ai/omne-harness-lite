import type { ElectronApplication, Page } from '@playwright/test'
import { signUp } from './desk.ts'
import { expect, test } from './desktop.ts'
import { assetsOf, publish } from './tenant-publish.ts'

// C6, C10: a tenant's plugin puts a widget on the desktop; the application draws its title bar with where it
// comes from; a drawing that throws spoils only its own widget; the same plugin's chip still shows in the main window.
test.skip(process.platform !== 'darwin', 'desk widgets are on macOS only')

/** The widget window whose document has this title, once the host page opened it. */
async function widgetWindow(app: ElectronApplication, title: string): Promise<Page> {
  let found: Page | undefined
  await expect
    .poll(
      async () => {
        for (const page of app.windows())
          if ((await page.title().catch(() => '')) === title) found = page
        return found !== undefined
      },
      { timeout: 60_000 },
    )
    .toBe(true)
  return found as Page
}

test('a widget from a tenant plugin opens on the desktop with a title bar the application draws', async ({
  launchApp,
  server,
}) => {
  const { app, page } = await launchApp()
  const name = await signUp(page)
  const { tenant, assets } = await assetsOf(server, name)
  await publish(assets, tenant, 'plugin', 'desk-clock')

  await test.step('the widget opens, drawn by the plugin under a bar that names the plugin', async () => {
    const clock = await widgetWindow(app, '番茄钟')
    await expect(clock.locator('[data-desk-clock="face"]')).toHaveText('25:00', { timeout: 30_000 })
    await expect(clock.locator('.widget-source')).toHaveText('来自 desk-clock')
    await expect(clock.locator('.widget-close')).toBeVisible()
  })

  await test.step('a widget whose drawing throws says it cannot be read; the other is drawn', async () => {
    const broken = await widgetWindow(app, '坏的钟')
    await expect(broken.locator('.widget-unreadable')).toHaveText('这块小组件现在读不出', {
      timeout: 30_000,
    })
    await expect(
      (await widgetWindow(app, '番茄钟')).locator('[data-desk-clock="face"]'),
    ).toBeVisible()
  })

  await test.step('the chip of the same plugin shows in the main window: the desk members do not hold it back', async () => {
    await expect(page.locator('[data-desk-clock="chip"]')).toHaveText('时钟', { timeout: 30_000 })
  })

  await test.step('the main window cannot reach the desk routes', async () => {
    const status = await page.evaluate(
      async () => (await fetch('/device/desk/lease', { method: 'POST' })).status,
    )
    expect(status).toBe(404)
  })
})
