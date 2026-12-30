// Several rows of the tree are pointed at in one go: chosen by keys held, dragged from any of them, sent as one message.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { rowOf, tab } from '../workspace-side.ts'
import { pageStand, saying } from './in-page.ts'

let shop = ''
let heard = ''
let stand: Awaited<ReturnType<typeof pageStand>>

test.beforeAll(async () => {
  shop = join(realpathSync(mkdtempSync(join(tmpdir(), 'stock-several-'))), 'shop')
  for (const directory of ['docs', 'src']) mkdirSync(join(shop, directory), { recursive: true })
  for (const path of ['docs/a.md', 'src/a.ts', 'one.md', 'two.md', 'three.md'])
    writeFileSync(join(shop, path), `${path}\n`)
  stand = await pageStand(({ model, said }) => {
    heard = JSON.stringify(said)
    return saying(model, '看过了。')
  })
})
test.afterAll(async () => {
  await stand?.stop()
  rmSync(join(shop, '..'), { recursive: true, force: true })
})

test('树上按住键选几行，拖一行就都过来，钮与按键也是；选的时候不打开文件', async () => {
  const { page, context } = await stand.signedIn('several')
  const { clients, tenant } = await stand.clientsOf(context)
  const registered = await clients.workspace.register({ tenant, operation: 'shop', address: shop })
  expect(registered.outcome).toBe('succeeded')
  await page.reload()
  await page.getByRole('button', { name: '新会话的工作区' }).click()
  await page.getByRole('option', { name: /shop/u }).click()
  await page.getByRole('button', { name: /新建会话/u }).click()
  await expect(page.getByRole('heading', { name: '正在建会话' })).toHaveCount(0, {
    timeout: 90_000,
  })
  await page.locator('.omne-session-bar').getByRole('button', { name: '展开侧边区' }).click()
  await tab(page, '文件').click()
  const field = page.getByRole('combobox', { name: '输入消息' })
  const chips = field.locator('.omne-pointed')
  const chosen = page.getByRole('treeitem', { selected: true }).locator('.workspace-file-name')
  const held = { modifiers: ['ControlOrMeta' as const] }

  await rowOf(page, 'two.md').click(held)
  await rowOf(page, 'docs').click(held)
  await expect(chosen).toHaveText(['docs', 'two.md'])
  await expect(rowOf(page, 'docs')).toHaveAttribute('aria-expanded', 'false')
  await page.screenshot({ path: test.info().outputPath('chosen.png') })
  await rowOf(page, 'two.md').dragTo(field)
  await expect(chips).toHaveText(['@docs', '@two.md'])

  await rowOf(page, 'docs').press('Escape')
  await expect(chosen).toHaveCount(0)
  await rowOf(page, 'one.md').click(held)
  await expect(chosen).toHaveText(['one.md'])
  await rowOf(page, 'three.md').click({ modifiers: ['Shift'] })
  await expect(chosen).toHaveText(['one.md', 'three.md'])
  await page.keyboard.press('Shift+ArrowDown')
  await expect(chosen).toHaveText(['one.md', 'three.md', 'two.md'])
  await page.keyboard.press('Shift+ArrowUp')
  await expect(chosen).toHaveText(['one.md', 'three.md'])
  await page.keyboard.press('ControlOrMeta+Shift+l')
  await expect(chips).toHaveText(['@docs', '@two.md', '@one.md', '@three.md'])
  await expect(field).toBeFocused()

  await page.getByRole('button', { name: '发送' }).click()
  await expect(page.locator('.omne-message[data-role=assistant]').last()).toContainText('看过了')
  for (const each of ['docs', 'two.md', 'one.md', 'three.md']) expect(heard).toContain(each)
})
