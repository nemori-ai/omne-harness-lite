// The floor of the page with several windows of one login open: only a window that is gone went down (DT-44).
import { appendFileSync, cpSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, type BrowserContext, type Page, type Route } from '@playwright/test'
import { signIn } from '../desk.ts'
import { publish } from '../tenant-publish.ts'
import { pageStand, saying } from './in-page.ts'

let stand: Awaited<ReturnType<typeof pageStand>>
test.beforeAll(async () => {
  stand = await pageStand(({ model }) => saying(model, '好。'))
})
test.afterAll(async () => {
  await stand?.stop()
})

/** Every window of the context keeps loading the plugin until the files are let go. */
async function holdingFiles(context: BrowserContext): Promise<() => void> {
  let letGo = (): void => undefined
  const held = new Promise<void>(done => (letGo = done))
  await context.route('**/bridge/plugins/**', async route => {
    await held
    await route.continue().catch(() => undefined)
  })
  return () => letGo()
}

const loading = (page: Page) =>
  page.waitForRequest(request => request.url().includes('/bridge/plugins/'), { timeout: 60_000 })

/** Two windows that come up at the same moment. Once a window is told to, its next use of what is kept of the floor, which is the one of coming up, waits for the other window and then for the same instant of the clock: neither sees what the other writes there. */
const MEETING = `
  const kept = Storage.prototype
  let told = false
  globalThis.meetAtTheFloor = () => { told = true }
  for (const name of ['getItem', 'removeItem']) {
    const real = kept[name]
    kept[name] = function (key) {
      if (told && key.startsWith('omne.floor:')) {
        told = false
        const other = new XMLHttpRequest()
        other.open('GET', '/meet-at-the-floor', false)
        other.send()
        while (Date.now() < Number(other.responseText));
      }
      return real.call(this, key)
    }
  }
`

/** Answers once both windows wait: with an instant a little later, the same for both. */
async function meeting(context: BrowserContext): Promise<Readonly<{ met: Promise<void> }>> {
  const waiting: Route[] = []
  let done = (): void => undefined
  const met = new Promise<void>(resolve => (done = resolve))
  await context.route('**/meet-at-the-floor', async route => {
    if (waiting.push(route) < 2) return
    const body = String(Date.now() + 500)
    await Promise.all(waiting.map(each => each.fulfill({ contentType: 'text/plain', body })))
    done()
  })
  return { met }
}

const RELOADS = 'location.reload()\nawait new Promise(() => undefined)\n'
const SHELF = fileURLToPath(new URL('../fixtures/tenant-plugins/reading-shelf', import.meta.url))
const shelf = (page: Page) => page.getByRole('link', { name: '书架' })

async function signedInWithShelf(name: string) {
  const { page, context } = await stand.signedIn(name)
  const { origin } = new URL(page.url())
  const { clients, tenant } = await stand.clientsOf(context)
  const letGo = await holdingFiles(context)
  const first = loading(page)
  await publish(clients.assets, tenant, 'plugin', 'reading-shelf')
  await first
  return { page, context, origin, letGo }
}

test('第一个窗口正在装时开第二个，第二个装着装着刷新一次：只倒下过一次，插件页两边都在', async () => {
  const { page, context, origin, letGo } = await signedInWithShelf('beside-loading')
  const second = await context.newPage()
  const opened = loading(second)
  await second.goto(origin)
  await opened
  const again = loading(second)
  await second.reload()
  await again
  letGo()
  await expect(shelf(second)).toBeVisible({ timeout: 60_000 })
  await expect(shelf(page)).toBeVisible({ timeout: 60_000 })
})

test('装着装着渲染进程没了、再装又刷新：连着两次，旁边开着窗口也照样停掉，并写明停掉了哪一份', async () => {
  const { page, context, origin, letGo } = await signedInWithShelf('beside-crashing')
  const doomed = await context.newPage()
  const opened = loading(doomed)
  await doomed.goto(origin)
  await opened
  const crashed = doomed.waitForEvent('crash')
  const session = await context.newCDPSession(doomed)
  void session.send('Page.crash').catch(() => undefined)
  await crashed
  const second = await context.newPage()
  const opening = loading(second)
  await second.goto(origin)
  await opening
  await second.reload()
  await expect(second.getByText('插件「reading-shelf」').first()).toBeVisible({ timeout: 60_000 })
  letGo()
  await expect(shelf(page)).toBeVisible({ timeout: 60_000 })
  await expect(shelf(second)).toHaveCount(0)
})

test('一装就让页面重新加载的插件：装过两次就停掉，页面照常画自带的', async () => {
  const { page, context } = await stand.signedIn('reloads-itself')
  const { clients, tenant } = await stand.clientsOf(context)
  let loaded = 0
  await context.route('**/bridge/plugins/**', route => {
    if (route.request().url().endsWith('/page.js')) loaded += 1
    return route.fulfill({ contentType: 'text/javascript', body: RELOADS })
  })
  await publish(clients.assets, tenant, 'plugin', 'reading-shelf')
  await expect(page.getByText('插件「reading-shelf」').first()).toBeVisible({ timeout: 60_000 })
  expect(loaded).toBe(2)
  await expect(page.getByRole('button', { name: '新建会话' })).toBeVisible()
})

test('两个窗口同一刻起稳，都关掉：没有哪一个算倒下过，往后真倒一次，好好的插件还在', async () => {
  const { page, context } = await stand.signedIn('up-together')
  const { origin } = new URL(page.url())
  const { clients, tenant } = await stand.clientsOf(context)
  await page.close()
  await publish(clients.assets, tenant, 'plugin', 'reading-shelf')
  const letGo = await holdingFiles(context)
  await context.addInitScript({ content: MEETING })
  const both = [await context.newPage(), await context.newPage()]
  for (const each of both) {
    const opened = loading(each)
    await each.goto(origin)
    await opened
  }
  const { met } = await meeting(context)
  for (const each of both) await each.evaluate('meetAtTheFloor()')
  letGo()
  for (const each of both) await expect(shelf(each)).toBeVisible({ timeout: 60_000 })
  await met
  await both[0]!.waitForTimeout(2000)
  for (const each of both) await each.close()
  const again = await holdingFiles(context)
  const next = await context.newPage()
  const opened = loading(next)
  await next.goto(origin)
  await opened
  await next.reload()
  again()
  await expect(shelf(next)).toBeVisible({ timeout: 20_000 })
})

test('停掉的插件换了一版装上之后，同一页退出再登录：新的一版还在，不再写着停掉了', async ({}, info) => {
  const { page, context } = await stand.signedIn('mended')
  const { clients, tenant } = await stand.clientsOf(context)
  await context.route('**/bridge/plugins/**', route =>
    route.fulfill({ contentType: 'text/javascript', body: RELOADS }),
  )
  await publish(clients.assets, tenant, 'plugin', 'reading-shelf')
  const stopped = page.getByText('插件「reading-shelf」')
  await expect(stopped.first()).toBeVisible({ timeout: 60_000 })
  const signsInAgain = async () => {
    await page.locator('.identity-account-control').click()
    await page.getByRole('menuitem', { name: '退出登录' }).click()
    await expect(page.locator('input[name=loginIdentifier]')).toBeVisible({ timeout: 30_000 })
    await signIn(page, 'mended')
    await page.getByRole('button', { name: '新建会话' }).waitFor()
  }
  await signsInAgain()
  await expect(stopped.first()).toBeVisible({ timeout: 30_000 })

  await context.unroute('**/bridge/plugins/**')
  const mended = info.outputPath('reading-shelf')
  cpSync(SHELF, mended, { recursive: true })
  appendFileSync(join(mended, 'page.js'), '\n// mended\n')
  const now = await stand.clientsOf(context)
  await publish(now.clients.assets, tenant, 'plugin', 'reading-shelf', mended, 'mended')
  await expect(shelf(page)).toBeVisible({ timeout: 60_000 })
  await expect(stopped).toHaveCount(0)
  await signsInAgain()
  await expect(shelf(page)).toBeVisible({ timeout: 30_000 })
  await expect(stopped).toHaveCount(0)
})
