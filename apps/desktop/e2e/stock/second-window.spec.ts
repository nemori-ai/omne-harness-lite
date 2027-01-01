// One login in several windows: each is a client of its own, and has the pages of the plugins its tenant holds.
import { expect, test, type Page } from '@playwright/test'
import { publish } from '../tenant-publish.ts'
import { pageStand, saying } from './in-page.ts'

let stand: Awaited<ReturnType<typeof pageStand>>
test.beforeAll(async () => {
  stand = await pageStand(({ model }) => saying(model, '好。'))
})
test.afterAll(async () => {
  await stand?.stop()
})

/** The person sees the page of the plugin, and the window has been up long enough that going away does not count as falling over it (DT-44). */
async function has(page: Page): Promise<void> {
  await expect(page.getByRole('link', { name: '书架' })).toBeVisible({ timeout: 60_000 })
  const floors = () =>
    page.evaluate(() =>
      Object.entries(localStorage).flatMap(([key, kept]) =>
        key.startsWith('omne.floor:') ? (JSON.parse(kept) as { loading: string[] }).loading : [],
      ),
    )
  await expect.poll(floors, { timeout: 60_000 }).toEqual([])
}

test('同一个登录再开一个窗口，侧栏里也有租户的插件页，刷新之后还在；第一个窗口的不掉', async () => {
  const { page, context } = await stand.signedIn('two-windows')
  const { clients, tenant } = await stand.clientsOf(context)
  await publish(clients.assets, tenant, 'plugin', 'reading-shelf')
  await has(page)

  const { origin } = new URL(page.url())
  const elsewhere = await context.browser()!.newContext()
  await elsewhere.addCookies(await context.cookies())
  for (const opened of [context, elsewhere]) {
    const second = await opened.newPage()
    await second.goto(origin)
    await has(second)
    await second.reload()
    await has(second)
  }
  await has(page)
})
