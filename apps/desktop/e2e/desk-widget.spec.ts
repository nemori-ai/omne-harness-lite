import { cpSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ElectronApplication, Page } from '@playwright/test'
import { signUp } from './desk.ts'
import { expect, test } from './desktop.ts'
import { assetsOf, publish } from './tenant-publish.ts'

// C6, C10: a tenant's plugin puts a widget on the desktop; the application draws its title bar with where it
// comes from; a new version is drawn in the same window; removing the plugin closes it; a drawing that throws
// spoils only its own widget; a widget reads what another plugin keeps on its server side; only the host page
// opens windows, only blank ones, and only it reaches the desk routes.
test.skip(process.platform !== 'darwin', 'desk widgets are on macOS only')

const FIXTURES = fileURLToPath(new URL('./fixtures/tenant-plugins/', import.meta.url))
const POMODORO = fileURLToPath(
  new URL(
    '../../../packages/plugin/plugin-host-local/skills/widget-authoring/examples/pomodoro',
    import.meta.url,
  ),
)
const NOTES_PAGE = fileURLToPath(
  new URL(
    '../../../packages/plugin/plugin-host-local/skills/extending-the-app/examples/notes-page',
    import.meta.url,
  ),
)

/** The window whose document has this title, once it is there. */
async function windowTitled(app: ElectronApplication, title: string): Promise<Page> {
  const find = async () => {
    for (const page of app.windows())
      if ((await page.title().catch(() => '')) === title) return page
    return undefined
  }
  await expect.poll(async () => (await find()) !== undefined, { timeout: 60_000 }).toBe(true)
  return (await find()) as Page
}

const hostOf = (app: ElectronApplication): Page | undefined =>
  app.windows().find(page => page.url().includes('/widget.html'))

test('a widget from a tenant plugin opens on the desktop, takes a new version in place and goes with its plugin', async ({
  launchApp,
  server,
}, testInfo) => {
  const { app, page } = await launchApp()
  const name = await signUp(page)
  const { tenant, assets } = await assetsOf(server, name)
  let holding = await publish(assets, tenant, 'plugin', 'desk-clock')

  const clock =
    await test.step('the widget opens, drawn by the plugin under a bar that names the plugin', async () => {
      const opened = await windowTitled(app, '番茄钟')
      await expect(opened.locator('[data-desk-clock="face"]')).toHaveText('25:00', {
        timeout: 30_000,
      })
      await expect(opened.locator('.widget-source')).toHaveText('来自 desk-clock')
      await expect(opened.locator('.widget-close')).toBeVisible()
      return opened
    })

  await test.step('a widget whose drawing throws says it cannot be read; the other is drawn', async () => {
    const broken = await windowTitled(app, '坏的钟')
    await expect(broken.locator('.widget-unreadable')).toHaveText('这块小组件现在读不出', {
      timeout: 30_000,
    })
    await expect(clock.locator('[data-desk-clock="face"]')).toBeVisible()
  })

  await test.step('the chip of the same plugin shows in the main window: the desk members do not hold it back', async () => {
    await expect(page.locator('[data-desk-clock="chip"]')).toHaveText('时钟', { timeout: 30_000 })
  })

  await test.step('the operating system holds the key that summons the widgets while a tenant is signed in', async () => {
    await expect
      .poll(() =>
        app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered('Control+Alt+Space')),
      )
      .toBe(true)
  })

  await test.step('a window as narrow as a tab shows the tab over the drawing, which keeps its width and stays mounted', async () => {
    const resize = (width: number) =>
      app.evaluate(({ BrowserWindow }, wide) => {
        const widget = BrowserWindow.getAllWindows().find(each => each.getTitle() === '番茄钟')
        const bounds = widget?.getBounds()
        if (widget !== undefined && bounds !== undefined)
          widget.setBounds({ ...bounds, width: wide })
      }, width)
    await resize(10)
    await expect(clock.locator('.widget-frame[data-tucked] > .widget-tab')).toHaveCSS(
      'opacity',
      '1',
    )
    expect(
      await clock.locator('.widget-frame').evaluate(frame => frame.getBoundingClientRect().width),
    ).toBe(220)
    await expect(clock.locator('[data-desk-clock="face"]')).toHaveCount(1)
    await resize(220)
    await expect(clock.locator('.widget-frame:not([data-tucked]) > .widget-tab')).toHaveCSS(
      'opacity',
      '0',
    )
  })

  await test.step('a new version of the plugin, with a new title and size, is drawn in the same window', async () => {
    const windowOf = () =>
      app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()
          .filter(each => each.getTitle().startsWith('番茄钟'))
          .map(each => {
            const { x, width, height } = each.getBounds()
            return { id: each.id, title: each.getTitle(), x, width, height }
          }),
      )
    const [before] = await windowOf()
    const next = testInfo.outputPath('desk-clock-next')
    cpSync(join(FIXTURES, 'desk-clock'), next, { recursive: true })
    const module = join(next, 'clock.js')
    const written = readFileSync(module, 'utf8')
      .replace("'25:00'", "'24:59'")
      .replace("title: '番茄钟'", "title: '番茄钟二'")
      .replace('height: 150', 'height: 170')
    writeFileSync(module, written)
    holding = await publish(assets, tenant, 'plugin', 'desk-clock', next, 'e2e-desk-clock-next')
    await expect(clock.locator('[data-desk-clock="face"]')).toHaveText('24:59', { timeout: 30_000 })
    expect(clock.isClosed()).toBe(false)
    await expect
      .poll(windowOf, { timeout: 30_000 })
      .toEqual([{ ...before, title: '番茄钟二', height: 170 }])
  })

  await test.step('removing the plugin closes its widgets', async () => {
    const removed = await assets['remove-asset']({
      tenant,
      operation: 'e2e-desk-clock-rm',
      holding,
    })
    expect(removed.outcome).toBe('succeeded')
    await expect.poll(() => clock.isClosed(), { timeout: 30_000 }).toBe(true)
  })
})

test('a widget reads what another plugin keeps on its server side', async ({
  launchApp,
  server,
}) => {
  const { app, page } = await launchApp()
  const name = await signUp(page)
  const { tenant, assets } = await assetsOf(server, name)
  await publish(assets, tenant, 'plugin', 'notes-page', NOTES_PAGE)
  await publish(assets, tenant, 'plugin', 'desk-notes')
  const first = await windowTitled(app, '第一条笔记')
  await expect(first.locator('[data-desk-notes="first"]')).toHaveText('Buy milk', {
    timeout: 30_000,
  })
})

test('the example of the skill widget-authoring installs as it is, and its button sets the menu bar title', async ({
  launchApp,
  server,
}) => {
  const { app, page } = await launchApp()
  const name = await signUp(page)
  const { tenant, assets } = await assetsOf(server, name)
  await publish(assets, tenant, 'plugin', 'pomodoro', POMODORO)
  const timer = await windowTitled(app, '番茄钟')
  await expect(timer.locator('[data-pomodoro="left"]')).toHaveText('25:00', { timeout: 30_000 })
  await timer.getByRole('button', { name: '开始' }).click()
  await expect
    .poll(() => app.evaluate(() => globalThis.desktopTray?.title() ?? ''), { timeout: 10_000 })
    .toMatch(/^专注 2[45]:[0-5][0-9]$/u)
  await timer.getByRole('button', { name: '暂停' }).click()
  await expect.poll(() => app.evaluate(() => globalThis.desktopTray?.title() ?? '')).toBe('')
})

test('only the host page opens windows, only blank ones, and only it reaches the desk routes', async ({
  launchApp,
  server,
}) => {
  const { app, page } = await launchApp()
  const name = await signUp(page)
  const { tenant, assets } = await assetsOf(server, name)
  await publish(assets, tenant, 'plugin', 'desk-clock')
  const clock = await windowTitled(app, '番茄钟')
  const count = () => app.windows().length
  const before = count()

  await test.step('a widget window cannot open a window', async () => {
    expect(await clock.evaluate("window.open('about:blank', '_blank') === null")).toBe(true)
  })

  await test.step('the host page cannot open a page that is not blank, nor send a widget window to any page, even a page of the app', async () => {
    const host = hostOf(app)
    expect(host).toBeDefined()
    expect(
      await host!.evaluate("window.open('omne-app://app/widget.html', 'desk-elsewhere') === null"),
    ).toBe(true)
    await host!.evaluate("void window.open('omne-app://app/index.html', 'desk-clock.face')")
    // A navigation that never commits keeps Playwright waiting on that page; the main process reads it instead.
    const faces = () =>
      app.evaluate(({ BrowserWindow }) =>
        Promise.all(
          BrowserWindow.getAllWindows().map(async each => ({
            url: each.webContents.getURL(),
            face: await each.webContents.executeJavaScript(
              `document.querySelector('[data-desk-clock="face"]')?.textContent ?? null`,
            ),
          })),
        ),
      )
    await expect
      .poll(async () => (await faces()).filter(each => each.face === '25:00'), { timeout: 10_000 })
      .toEqual([{ url: 'about:blank', face: '25:00' }])
    expect((await faces()).filter(each => each.url.endsWith('/index.html'))).toEqual([])
  })

  await test.step('the main window cannot reach the desk routes, with or without a token it guesses', async () => {
    const statuses = await page.evaluate(async () => {
      const ask = (headers: Record<string, string>) =>
        fetch('/device/desk/lease', { method: 'POST', headers, body: '{"owner":"x"}' }).then(
          answer => answer.status,
        )
      return [await ask({}), await ask({ 'x-omne-desk': 'guess' })]
    })
    expect(statuses).toEqual([404, 404])
  })

  expect(count()).toBe(before)
})
