import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { signUp } from './desk.ts'
import { expect, type Launched, REPLY, test as base } from './desktop.ts'
import { clientsOf, startLiveStack, streamed, type Stack } from './live-stack.ts'
import { code, rowOf, sessionIn, shownFile, sizeWindow, tab } from './workspace-side.ts'

const CART = Array.from({ length: 40 }, (_, at) => `export const line${String(at + 1)} = 0\n`)

const test = base.extend<{ shop: string }, { stack: Stack; server: string }>({
  stack: [
    // oxlint-disable-next-line no-empty-pattern -- Playwright fixtures destructure their dependencies
    async ({}, provide) => {
      const stack = await startLiveStack(
        ({ model }) =>
          streamed([
            { model, choices: [{ delta: { content: REPLY } }] },
            { choices: [{ delta: {}, finish_reason: 'stop' }] },
          ]),
        offer => offer,
      )
      await provide(stack)
      await stack.stop()
    },
    { scope: 'worker' },
  ],
  server: [async ({ stack }, provide) => provide(stack.origin), { scope: 'worker' }],
  // oxlint-disable-next-line no-empty-pattern -- Playwright fixtures destructure their dependencies
  shop: async ({}, provide) => {
    const above = realpathSync(mkdtempSync(join(tmpdir(), 'point-at-things-')))
    const root = join(above, 'shop')
    for (const directory of ['src', 'docs']) mkdirSync(join(root, directory), { recursive: true })
    writeFileSync(join(root, 'src/cart.ts'), CART.join(''))
    writeFileSync(join(root, 'src/coupon.ts'), 'export const expired = false\n')
    writeFileSync(join(root, 'src/old.ts'), 'export const old = true\n')
    writeFileSync(join(root, 'docs/coupon.md'), '# coupon\n')
    await provide(root)
    rmSync(above, { recursive: true, force: true })
  },
})

const field = (page: Page) => page.getByRole('combobox', { name: '输入消息' })
const chips = (page: Page) => field(page).locator('.omne-pointed')
const notes = (page: Page) => page.locator('.omne-composer-note')
const bubbles = (page: Page) => page.locator('.omne-message[data-role=user]')
const choices = (page: Page) => page.getByRole('listbox', { name: '能指给 agent 的' })

async function beginIn(shop: string, server: string, { app, page }: Launched): Promise<void> {
  await sizeWindow(app)
  await signUp(page)
  const { clients, tenant } = await clientsOf(app, server)
  const registered = await clients.workspace.register({
    tenant,
    operation: 'shop-to-point-at',
    address: shop,
  })
  expect(registered.outcome).toBe('succeeded')
  await page.getByRole('button', { name: '新建会话' }).click()
  await expect(field(page)).toBeVisible({ timeout: 90_000 })
  await sessionIn(page, 'shop', '看看购物车')
}

async function typeAndTake(page: Page, words: string, shown: string): Promise<void> {
  await field(page).click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type(words)
  await expect(choices(page).getByRole('option').first()).toContainText(shown.slice(1), {
    timeout: 15_000,
  })
  await page.keyboard.press('Enter')
  await expect(chips(page).last()).toHaveText(shown)
}

const unfold = (page: Page) => page.getByRole('button', { name: 'Agent', exact: true }).click()

test('一两下就指给 agent：打字找、选中几行、从树上拖；发出去还是枚，按一下停在那几行；不在了整句回来', async ({
  launchApp,
  stack,
  shop,
}) => {
  test.setTimeout(300_000)
  const launched = await launchApp()
  const { page } = launched
  await beginIn(shop, stack.origin, launched)

  await test.step('2 打几个字母，回车成一枚；退格一次整个删掉', async () => {
    await typeAndTake(page, '折扣不对，看 @cou', '@coupon.ts')
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Backspace')
    await expect(chips(page)).toHaveCount(0)
    await expect(bubbles(page)).toHaveCount(1)
  })

  await test.step('3 选中第 8 到 9 行，按键指过去，焦点回到输入框', async () => {
    await unfold(page)
    await tab(page, '文件').click()
    await rowOf(page, 'src').click()
    await rowOf(page, 'cart.ts').click()
    await code(page).locator('.cm-line', { hasText: 'line8 ' }).click()
    await page.keyboard.press('Home')
    await page.keyboard.press('Shift+ArrowDown')
    await page.keyboard.press('Shift+End')
    await page.keyboard.press('ControlOrMeta+Shift+l')
    await expect(chips(page)).toHaveText(['@cart.ts:8-9'])
    await expect(field(page)).toBeFocused()
  })

  await test.step('4 从树上拖一个目录过来', async () => {
    await tab(page, '文件').click()
    await rowOf(page, 'docs').dragTo(field(page))
    await expect(chips(page)).toHaveText(['@cart.ts:8-9', '@docs'])
  })

  await test.step('5 发出去，气泡里照样是枚；按一下打开那个文件，停在那几行', async () => {
    await page.getByRole('button', { name: '发送' }).click()
    const said = bubbles(page)
      .last()
      .getByRole('button', { name: /^打开 cart\.ts:8-9/u })
    await expect(said).toBeVisible({ timeout: 30_000 })
    await expect(field(page)).toHaveText('')
    await said.click()
    await expect(shownFile(page).locator('.omne-code-lit')).toHaveCount(2)
    await expect(code(page).locator('.cm-line', { hasText: 'line8 ' })).toBeInViewport()
    await bubbles(page).last().getByRole('button', { name: '打开 docs' }).click()
    await expect(rowOf(page, 'docs')).toBeFocused()
    await expect(rowOf(page, 'coupon.md')).toBeVisible()
  })

  await test.step('4 点名换成附件，撤销一次整个换回来，再换过去、再换回点名', async () => {
    await typeAndTake(page, '看 @cart', '@cart.ts')
    const attached = page.locator('.omne-media-chip')
    const swap = async () => {
      await chips(page).click()
      await page.getByRole('menuitem', { name: '换成附件' }).click()
      await expect(attached).toHaveCount(1, { timeout: 30_000 })
      await expect(chips(page)).toHaveCount(0)
    }
    await swap()
    await field(page).click()
    await page.keyboard.press('ControlOrMeta+z')
    await expect(chips(page)).toHaveText(['@cart.ts'])
    await expect(attached).toHaveCount(0)
    await swap()
    await page.getByRole('button', { name: '把 cart.ts 换成点名' }).click()
    await expect(chips(page)).toHaveText(['@cart.ts'])
    await expect(attached).toHaveCount(0)
    await field(page).fill('')
  })

  await test.step('8 发之前没了：整句不收，字与别的枚都在，那一枚标红；换掉再发就成', async () => {
    const sent = await bubbles(page).count()
    await typeAndTake(page, '再看 @cart', '@cart.ts')
    await typeAndTake(page, '和 @old', '@old.ts')
    rmSync(join(shop, 'src/old.ts'))
    await page.getByRole('button', { name: '发送' }).click()
    await expect(notes(page)).toContainText('@old.ts 不在了', { timeout: 30_000 })
    await expect(chips(page)).toHaveText(['@cart.ts', '@old.ts'])
    await expect(chips(page).last()).toHaveAttribute('data-refused', '')
    await expect(bubbles(page)).toHaveCount(sent)
    await page.keyboard.press('ControlOrMeta+End')
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Backspace')
    await expect(chips(page)).toHaveText(['@cart.ts'])
    await page.getByRole('button', { name: '发送' }).click()
    await expect(bubbles(page)).toHaveCount(sent + 1, { timeout: 30_000 })
  })
})

test('没发出的不丢（MN-8）：写到一半换会话、关掉应用重开，字与枚都在；交出去没等到答复就关掉的那一句，重开之后在气泡里，恰好一份，不在输入框里', async ({
  launchApp,
  stack,
  shop,
}) => {
  test.setTimeout(300_000)
  const first = await launchApp()
  await beginIn(shop, stack.origin, first)
  await typeAndTake(first.page, '折扣不对，看 @cou', '@coupon.ts')
  await first.page.keyboard.type('这一处')
  await sessionIn(first.page, 'shop', '另一个会话')
  await expect(field(first.page)).toHaveText('')
  await first.close()

  const second = await launchApp()
  await sizeWindow(second.app)
  await second.page.locator('.omne-session-item', { hasText: '购物车' }).click({ timeout: 30_000 })
  await expect(field(second.page)).toHaveText(/折扣不对，看 @coupon\.ts\s+这一处/u, {
    timeout: 30_000,
  })
  await expect(chips(second.page)).toHaveText(['@coupon.ts'])
  await expect(bubbles(second.page)).toHaveCount(1)

  const { pid } = stack.server
  if (pid === undefined) throw new Error('the server has no process')
  process.kill(pid, 'SIGSTOP')
  try {
    await second.page.getByRole('button', { name: '发送' }).click()
    await expect(field(second.page)).toHaveText('')
    await second.page.waitForTimeout(500)
    await second.close()
  } finally {
    process.kill(pid, 'SIGCONT')
  }

  const third = await launchApp()
  await sizeWindow(third.app)
  await third.page.locator('.omne-session-item', { hasText: '购物车' }).click({ timeout: 30_000 })
  const said = bubbles(third.page).filter({ hasText: '折扣不对' })
  const again = third.page.getByRole('button', { name: /^再发一次/u })
  await expect(said).toHaveCount(1, { timeout: 60_000 })
  await expect(field(third.page)).toHaveText('')
  await third.page.waitForTimeout(3_000)
  if ((await again.count()) === 1) {
    await expect(third.page.getByRole('button', { name: '拿回来改' })).toBeVisible()
    await again.click()
  }
  await expect(again).toHaveCount(0, { timeout: 30_000 })
  await expect(said).toHaveCount(1)
  await expect(said.getByRole('button', { name: /^打开 coupon\.ts/u })).toBeVisible()
  await expect(field(third.page)).toHaveText('')
  await expect(notes(third.page)).toHaveCount(0)
})
