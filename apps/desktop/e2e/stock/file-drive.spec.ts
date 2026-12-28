// A directory seen as a drive, by the plugin in stock: nothing about it looks so by itself, so a file of the workspace says it.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, test } from '@playwright/test'
import { rowOf, shownFile, side, tab } from '../workspace-side.ts'
import { pageStand, saying } from './in-page.ts'

const NAME = 'file-drive'
const FILES = {
  '.omne/workspace.json': `{ "conventions": { "资料": "${NAME}" } }\n`,
  '资料/合同/样本.txt': '甲方与乙方\n',
  '资料/报价.md': '# 报价\n\n一百元\n',
  '资料/说明.txt': '说明\n',
  'src/cart.ts': 'export {}\n',
}

let shop = ''
const at = (path: string) => join(shop, path)
let stand: Awaited<ReturnType<typeof pageStand>>
test.beforeAll(async () => {
  shop = join(realpathSync(mkdtempSync(join(tmpdir(), 'stock-drive-'))), 'shop')
  for (const [path, words] of Object.entries(FILES)) {
    mkdirSync(dirname(at(path)), { recursive: true })
    writeFileSync(at(path), words)
  }
  stand = await pageStand(({ model }) => saying(model, '好。'))
})
test.afterAll(async () => {
  await stand?.stop()
  rmSync(join(shop, '..'), { recursive: true, force: true })
})

test('file-drive：声明过的目录写明能装哪一份，装上就是网盘的样子；新建、改名、移动、删除落到真的文件上，卸下再装不用重开', async () => {
  const { page, context } = await stand.signedIn('drive')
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
  await page.evaluate("globalThis.stillHere = 'yes'")
  const files = rowOf(page, '资料')
  const title = files.getByRole('button', { name: '网盘', exact: true })
  const shown = shownFile(page)
  const item = (name: string) => shown.locator(`.drive-open[data-name="${name}"]`)
  const choose = async (name: string, act: string) => {
    await item(name).hover()
    await shown.getByRole('button', { name: `「${name}」能做什么` }).click()
    await page.getByRole('menuitem', { name: act }).click()
  }

  /** It is named before anything that knows it is installed; pressed then, it says what is missing, and offers it. */
  const install = async () => {
    await title.click()
    await files.getByRole('button', { name: '装上' }).click()
    await expect(title).toHaveAttribute('data-in-effect', 'true', { timeout: 30_000 })
    await title.click()
  }

  await test.step('点一次就装上，打开是它的样子', async () => {
    await install()
    for (const name of ['合同', '报价.md', '说明.txt']) await expect(item(name)).toBeVisible()
    await expect(side(page).getByRole('tab')).toHaveCount(1)
  })

  await test.step('新建目录、改名、移动、删除，每一样都落到真的文件上，别的目录没动', async () => {
    await shown.getByRole('button', { name: '新建目录' }).click()
    const folder = shown.getByRole('textbox', { name: '新目录的名字' })
    await folder.fill('发票')
    await folder.press('Enter')
    await expect(item('发票')).toBeVisible()
    expect(existsSync(at('资料/发票'))).toBe(true)

    await choose('说明.txt', '改名')
    const name = shown.getByRole('textbox', { name: '「说明.txt」的新名字' })
    await name.fill('先看这个.txt')
    await name.press('Enter')
    await expect(item('先看这个.txt')).toBeVisible()
    expect(readFileSync(at('资料/先看这个.txt'), 'utf8')).toBe(FILES['资料/说明.txt'])

    await choose('先看这个.txt', '移动到…')
    const panel = shown.getByRole('region', { name: '把「先看这个.txt」移动到' })
    await panel.getByRole('button', { name: '发票' }).click()
    await panel.getByRole('button', { name: '移到这里' }).click()
    await expect(item('先看这个.txt')).toHaveCount(0)
    expect(existsSync(at('资料/发票/先看这个.txt'))).toBe(true)

    await choose('合同', '删除')
    await expect(shown.getByRole('region', { name: '删除「合同」？' })).toContainText(
      '里面的全部会删掉',
    )
    await shown.getByRole('button', { name: '删除', exact: true }).click()
    await expect(item('合同')).toHaveCount(0)
    expect(existsSync(at('资料/合同'))).toBe(false)
    expect(readFileSync(at('src/cart.ts'), 'utf8')).toBe(FILES['src/cart.ts'])
  })

  await test.step('卸下是普通目录，再装上又是它的样子，页面没有重开过', async () => {
    const held = await clients.assets['describe-asset']({ tenant, category: 'plugin', name: NAME })
    if (held.outcome !== 'succeeded') throw new Error(held.outcome)
    const { holding } = held.body.item
    await clients.assets['remove-asset']({ tenant, operation: 'off', holding })
    await expect(shown).toContainText('还没有装能读它的 Plugin', { timeout: 30_000 })
    await tab(page, '文件').click()
    await install()
    await expect(item('报价.md')).toBeVisible()
    expect(await page.evaluate('globalThis.stillHere')).toBe('yes')
  })
})
