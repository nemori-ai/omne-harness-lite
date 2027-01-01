// The floor of the page with several windows of one login open: only a window that is gone went down (DT-44).
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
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

/** Both windows touch what is kept of the floor at the same moment: each waits for the next whole second before it does, as two that come up together may by chance. */
const TOGETHER = () => {
  const kept = Storage.prototype
  const { getItem, removeItem } = kept
  const wait = (key: string): void => {
    const until = key.startsWith('omne.floor:') ? Math.ceil(Date.now() / 1000) * 1000 : 0
    while (Date.now() < until);
  }
  kept.getItem = function (key) {
    wait(key)
    return getItem.call(this, key)
  }
  kept.removeItem = function (key) {
    wait(key)
    removeItem.call(this, key)
  }
}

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
    const body = 'location.reload()\nawait new Promise(() => undefined)\n'
    return route.fulfill({ contentType: 'text/javascript', body })
  })
  await publish(clients.assets, tenant, 'plugin', 'reading-shelf')
  await expect(page.getByText('插件「reading-shelf」').first()).toBeVisible({ timeout: 60_000 })
  expect(loaded).toBe(2)
  await expect(page.getByRole('button', { name: '新建会话' })).toBeVisible()
})

test('两个窗口同一刻起稳，都关掉：没有哪一个算倒下过，往后真倒一次还不到停的时候', async () => {
  const { page, context, origin, letGo } = await signedInWithShelf('up-together')
  await page.close()
  await context.addInitScript(TOGETHER)
  const both = [await context.newPage(), await context.newPage()]
  await Promise.all(
    both.map(async each => {
      const opened = loading(each)
      await each.goto(origin)
      await opened
    }),
  )
  letGo()
  for (const each of both) await expect(shelf(each)).toBeVisible({ timeout: 60_000 })
  const marks = (on: Page) =>
    on.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('omne.floor:')))
  await both[0]!.waitForTimeout(6000)
  const left = await marks(both[0]!)
  for (const each of both) await each.close()
  const again = await holdingFiles(context)
  const next = await context.newPage()
  for (const goes of [() => next.goto(origin), () => next.reload()]) {
    const opened = loading(next)
    await goes()
    await opened
  }
  again()
  await expect(shelf(next)).toBeVisible({ timeout: 60_000 })
  expect(left).toEqual([])
})
