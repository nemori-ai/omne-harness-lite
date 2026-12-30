import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, test } from '@playwright/test'
import { recipeBoxExemplar } from '../../../harness-server/src/rows/workspace/exemplar.ts'
import { rowOf, shownFile, side, tab } from '../workspace-side.ts'
import { pageStand, saying } from './in-page.ts'

const NAME = 'recipe-box'
const SHARED = '.omne/workspace.json'
const LOCAL = '.omne.local/workspace.json'
const FILES = {
  'docs/.recipe-box/box.json': '{}',
  'docs/番茄汤.md': '番茄四个，煮二十分钟。',
  'docs/葱油面.md': '小葱一把，慢火熬。',
  'src/cart.ts': 'export {}\n',
  [SHARED]: '{\n  // 副本怎样验\n  "copies": { "check": "true" }\n}\n',
}

let base = ''
let shop = ''
let stand: Awaited<ReturnType<typeof pageStand>>
const put = (at: string, text: string): void => {
  mkdirSync(dirname(at), { recursive: true })
  writeFileSync(at, text)
}
const git = (...args: string[]) => execFileSync('git', ['-C', shop, ...args], { encoding: 'utf8' })

test.beforeAll(async () => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'stock-conventions-')))
  shop = join(base, 'shop')
  for (const [name, text] of Object.entries(FILES)) put(join(shop, name), text)
  for (const [name, text] of Object.entries(recipeBoxExemplar.item.files))
    put(join(base, 'stock', NAME, name), text)
  git('init', '-q')
  git('add', '-A')
  git('-c', 'user.name=t', '-c', 'user.email=t@example.org', 'commit', '-qm', 'first')
  stand = await pageStand(({ model }) => saying(model, '好。'), join(base, 'stock'))
})
test.afterAll(async () => {
  await stand?.stop()
  rmSync(base, { recursive: true, force: true })
})

test('一个目录像某种约定：点一次就装上、记下、换成它的样子；卸下落回普通目录，再装回来不用重开', async () => {
  const { page, context } = await stand.signedIn('conventions')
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
  const unfold = page.locator('.omne-session-bar').getByRole('button', { name: '展开侧边区' })
  await unfold.click()
  await tab(page, '文件').click()
  await page.evaluate("globalThis.stillHere = 'yes'")
  const docs = rowOf(page, 'docs')
  const title = docs.getByRole('button', { name: '菜谱', exact: true })
  const shown = shownFile(page)

  await test.step('展开才提，什么都不写', async () => {
    await expect(docs).toHaveText('docs')
    await docs.click()
    await expect(docs).toContainText('像一个 菜谱')
    await expect(docs).toContainText('会先装上「recipe-box」')
    expect(git('status', '--porcelain')).toBe('')
  })

  await test.step('点一次：行上变成标题，文件里只多一条', async () => {
    await docs.getByRole('button', { name: '按菜谱看', exact: true }).click()
    await expect(title).toHaveAttribute('data-in-effect', 'true', { timeout: 30_000 })
    await expect(docs).not.toContainText('像一个')
    expect(readFileSync(join(shop, SHARED), 'utf8')).toBe(
      FILES[SHARED].replace(
        '"true" }',
        '"true" },\n  "conventions": {\n    "docs": "recipe-box"\n  }',
      ),
    )
  })

  await test.step('点标题，「预览」里是它的样子；换一篇、改了名都在这个标签里', async () => {
    await title.click()
    await expect(shown.getByRole('navigation', { name: 'Recipes' })).toBeVisible()
    await shown.getByRole('button', { name: '葱油面' }).click()
    await expect(shown).toContainText('小葱一把')
    await expect(shown).toContainText('docs/葱油面.md')
    await expect(page.locator('.omne-looking')).toHaveText('在看 葱油面.md')
    await expect(side(page).getByRole('tab')).toHaveCount(1)
    await side(page).getByRole('button', { name: '关闭' }).first().click()
  })

  await test.step('重新打开停在上次那一篇；卸下落回普通目录并写明，文件照样打得开；装回来又是它的样子', async () => {
    await title.click()
    await expect(shown).toContainText('小葱一把')
    const read = await clients.assets['describe-asset']({ tenant, category: 'plugin', name: NAME })
    if (read.outcome !== 'succeeded') throw new Error(read.outcome)
    const { holding } = read.body.item
    const removed = await clients.assets['remove-asset']({ tenant, operation: 'off', holding })
    expect(removed.outcome).toBe('succeeded')
    await expect(shown).toContainText('这里按「菜谱」组织，还没有装能读它的 Plugin。', {
      timeout: 30_000,
    })
    await expect(shown.getByRole('treeitem', { name: '番茄汤.md' })).toBeVisible()
    await tab(page, '文件').click()
    await title.click()
    await docs.getByRole('button', { name: '装上' }).click()
    await tab(page, '预览').click()
    await expect(shown.getByRole('navigation', { name: 'Recipes' })).toBeVisible({
      timeout: 30_000,
    })
    await expect(shown).toContainText('小葱一把')
    expect(await page.evaluate('globalThis.stillHere')).toBe('yes')
  })

  await test.step('反悔：只在这台机器上不按，共享的不动；再按它看，再整个拿掉，不立刻又来提', async () => {
    const said = readFileSync(join(shop, SHARED), 'utf8')
    const menu = async (item: string) => {
      await tab(page, '文件').click()
      await docs.hover()
      await docs.getByRole('button', { name: 'docs 能做的操作' }).click()
      await page.getByRole('menuitem', { name: item, exact: true }).click()
      await expect(page.getByRole('menu')).toHaveCount(0)
      await expect(docs).not.toContainText('正在')
    }
    await menu('只在这台机器上不按')
    await expect(title).toHaveCount(0)
    await expect(docs).not.toContainText('像一个')
    expect(readFileSync(join(shop, SHARED), 'utf8')).toBe(said)
    const local = readFileSync(join(shop, LOCAL), 'utf8')
    expect(JSON.parse(local)).toEqual({ conventions: { docs: null } })
    await tab(page, '预览').click()
    await expect(shown).toContainText('这里不再声明是「菜谱」，按普通目录看。')
    await menu('按菜谱看')
    await expect(title).toBeVisible()
    expect(readFileSync(join(shop, SHARED), 'utf8')).toBe(said)
    await menu('不再按 菜谱 看')
    await expect(title).toHaveCount(0)
    await expect(docs).not.toContainText('像一个')
    expect(readFileSync(join(shop, SHARED), 'utf8')).toBe(
      said.replace('\n    "docs": "recipe-box"', ''),
    )
    const read = await clients.assets['describe-asset']({ tenant, category: 'plugin', name: NAME })
    expect(read.outcome).toBe('succeeded')
  })
})
