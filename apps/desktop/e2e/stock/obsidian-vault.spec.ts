import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { rowOf, shownFile, side, tab } from '../workspace-side.ts'
import { pageStand, saying } from './in-page.ts'

const NAME = 'obsidian-vault'
const TITLE = 'Obsidian 库'
const OUTSIDE = 'https://pictures.example'
const many = (what: string) =>
  Array.from({ length: 40 }, (_, at) => `${what}第 ${String(at + 1)} 段。`).join('\n\n')

const NOTES = {
  '首页.md': '# 小店手册\n\n先看[[定价规则]]。\n',
  '定价规则.md': [
    '---\ntags: [定价]\naliases: [价格]\n---\n# 怎样定价',
    '先减优惠，再加税，#规则 只有这一条。',
    '退货时看[[退货流程#退款|退款怎么算]]，叠加时看[[促销日历#^stack|叠加的次序]]。',
    '![[会员等级]]',
    '![[标志.svg|120]]',
    '清仓的写在[[清仓名单]]。',
  ].join('\n\n'),
  '会员等级.md': '满一千元升一级。\n',
  '促销日历.md': `# 促销日历\n\n![[定价规则#怎样定价]]\n\n${many('日历')}\n\n先会员价，后满减。 ^stack\n`,
  '售后/退货流程.md': `# 退货流程\n\n照[[说明]]做，商品的看[[商品/说明|另一篇说明]]。\n\n${many('流程')}\n\n## 退款\n\n按[[定价规则|当天的价格]]原路退。\n\n${many('退款')}\n`,
  '售后/说明.md': '这是售后的说明。\n',
  '商品/说明.md': '这是商品的说明，价格见 [定价](../定价规则.md)。\n',
  '没人提到.md': '自己待着。\n',
  '网上的图.md': [
    '# 网上的图',
    `![店标](${OUTSIDE}/a.png)`,
    `式子 $a^2$ 与 $$a ![i](${OUTSIDE}/b.png) \\$$`,
    `$$\n\\includegraphics{${OUTSIDE}/c.png} ![i](${OUTSIDE}/d.png)\n$$`,
    `<img src="${OUTSIDE}/e.png">`,
    `\`\`\`mermaid\nflowchart LR\n  a@{ img: "${OUTSIDE}/f.png" } --> b["<img src='${OUTSIDE}/g.png'>"]\n\`\`\``,
    '```mermaid\nflowchart LR\n  a[收银] --> b[入账]\n```',
    '最后一段。',
  ].join('\n\n'),
}
const DOCS: Readonly<Record<string, string>> = {
  ...NOTES,
  '.obsidian/app.json': '{}',
  '附件/标志.svg':
    '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="80"><rect width="240" height="80" fill="teal"/></svg>',
}

let shop = ''
const at = (path: string) => join(shop, 'docs', path)
const write = (path: string, text: string): void => {
  mkdirSync(dirname(at(path)), { recursive: true })
  writeFileSync(at(path), text)
}

let stand: Awaited<ReturnType<typeof pageStand>>
test.beforeAll(async () => {
  shop = join(realpathSync(mkdtempSync(join(tmpdir(), 'stock-obsidian-'))), 'shop')
  for (const [path, text] of Object.entries(DOCS)) write(path, text)
  mkdirSync(join(shop, 'src'))
  writeFileSync(join(shop, 'src/cart.ts'), 'export {}\n')
  stand = await pageStand(({ model }) => saying(model, '好。'))
})
test.afterAll(async () => {
  await stand?.stop()
  rmSync(join(shop, '..'), { recursive: true, force: true })
})

const versionOf = (path: string) =>
  `sha256:${createHash('sha256')
    .update(readFileSync(at(path)))
    .digest('hex')}`

const words = (page: Page) => shownFile(page).getByRole('article')
const backs = (page: Page) => shownFile(page).getByRole('region', { name: '链到这一篇的' })
const link = (page: Page, name: string) => words(page).getByRole('link', { name, exact: true })

/** The note on show is named at the head, with where it is in the workspace. */
async function isAt(page: Page, path: string): Promise<void> {
  await expect(shownFile(page).getByText(`docs/${path}`, { exact: true })).toBeVisible()
}
async function find(page: Page, path: string): Promise<void> {
  await shownFile(page).getByRole('button', { name: '全部笔记' }).click()
  const [name = '', folder = ''] = path.replace(/\.md$/u, '').split('/').reverse()
  await shownFile(page).getByRole('combobox').fill(name)
  await shownFile(page).getByRole('option', { name }).filter({ hasText: folder }).first().click()
  await isAt(page, path)
}
const back = (page: Page) => shownFile(page).getByRole('button', { name: '回到上一篇' }).click()

/** So much of an element of the page as is asked of it here. */
type Drawn = Readonly<{
  parentElement: Drawn | null
  matches: (selector: string) => boolean
  getAnimations: () => readonly Readonly<{ playState: string }>[]
  computedStyleMap: () => Readonly<{ get: (name: string) => unknown }>
}>
const lookOf = (of: Locator) =>
  of.evaluate((element: Drawn) =>
    ['color', 'text-decoration-style'].map(name => String(element.computedStyleMap().get(name))),
  )
/** Something moves on the place itself or on what holds just it: a person sees it light up. */
const isLit = (of: Locator) =>
  of.evaluate((element: Drawn) => {
    for (let each: Drawn | null = element; each !== null; each = each.parentElement) {
      if (each.matches('article, section, [role=region]')) return false
      if (each.getAnimations().some(({ playState }) => playState === 'running')) return true
    }
    return false
  })

test('obsidian-vault：点一次就装上，一篇篇笔记看得到、点得过去、跟着文件变，画的时候不向外发请求，卸下之后照样打得开', async () => {
  const { page, context } = await stand.signedIn('vault')
  const { clients, tenant } = await stand.clientsOf(context)
  const outward: string[] = []
  await context.route(
    ({ protocol, hostname }) =>
      /^http|^ws/u.test(protocol) && !/^127\.0\.0\.1$|(^|\.)localhost$/u.test(hostname),
    route => {
      outward.push(route.request().url())
      return route.abort('internetdisconnected')
    },
  )
  const registered = await clients.workspace.register({ tenant, operation: 'shop', address: shop })
  if (registered.outcome !== 'succeeded') throw new Error(registered.outcome)
  const { workspace, instance } = registered.body
  type Write = Parameters<(typeof clients.workspace)['write-file']>[0]['write']
  /** From another window of the same person: this page is told, and does nothing for it itself. */
  const elsewhere = async (path: string, change: Write): Promise<void> => {
    const operation = { id: `elsewhere ${path} ${change.kind}`, atMs: Date.now() }
    const body = { tenant, workspace, instance, path: `docs/${path}`, operation, write: change }
    expect(await clients.workspace['write-file'](body)).toMatchObject({ outcome: 'succeeded' })
  }
  const put = (path: string, text: string) =>
    elsewhere(path, {
      kind: 'put',
      content: { kind: 'whole', bytes: new TextEncoder().encode(text) },
      over: versionOf(path),
    })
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
  const docs = rowOf(page, 'docs')
  const title = docs.getByRole('button', { name: TITLE, exact: true })
  const shown = shownFile(page)

  await test.step('认直接下一级里有 .obsidian 的目录，别的不认；点一次就装上', async () => {
    await rowOf(page, 'src').click()
    await docs.click()
    await expect(docs).toContainText(`像一个 ${TITLE}`)
    await expect(side(page).getByText('像一个')).toHaveCount(1)
    await docs.getByRole('button', { name: '按知识库看', exact: true }).click()
    await expect(title).toHaveAttribute('data-in-effect', 'true', { timeout: 30_000 })
  })

  let letGo = (): void => undefined
  const isHeld = new Promise<void>(resolve => (letGo = resolve))
  await page.route('**/*', async route => {
    if (route.request().postData()?.includes('docs/没人提到.md') === true) await isHeld
    await route.fallback()
  })

  await test.step('打开就停在一篇上，每一篇都找得到；没读完就写没读完', async () => {
    await title.click()
    await expect(shown.getByText(/^docs\/.+\.md$/u)).toBeVisible()
    await expect(backs(page)).toContainText('还没读完')
    letGo()
    await expect(backs(page)).not.toContainText('还没读完')
    await shown.getByRole('button', { name: '全部笔记' }).click()
    await expect(shown.getByRole('option')).toHaveCount(Object.keys(NOTES).length)
    await page.keyboard.press('Escape')
    for (const path of Object.keys(NOTES)) await find(page, path)
  })

  await test.step('标题、标签、别名、嵌入与双链照笔记的样子画', async () => {
    await find(page, '定价规则.md')
    await expect(words(page).getByRole('heading', { name: '怎样定价' })).toBeVisible()
    for (const seen of ['#定价', '价格', '#规则', '满一千元升一级。'])
      await expect(words(page)).toContainText(seen)
    await expect(words(page)).not.toContainText(/\[\[|\]\]|\^stack|aliases/u)
    const picture = words(page).getByRole('img').first()
    await expect
      .poll(() =>
        picture.evaluate((image: Readonly<{ naturalWidth: number }>) => image.naturalWidth),
      )
      .toBeGreaterThan(0)
  })

  await test.step('指到标题与块的走到那里，能回来；同名的照规则分', async () => {
    await link(page, '叠加的次序').click()
    await isAt(page, '促销日历.md')
    await expect(words(page).getByText('先会员价，后满减。')).toBeInViewport()
    await back(page)
    await isAt(page, '定价规则.md')
    await link(page, '退款怎么算').click()
    await isAt(page, '售后/退货流程.md')
    await expect(words(page).getByRole('heading', { name: '退款' })).toBeInViewport()
    await link(page, '说明').click()
    await isAt(page, '售后/说明.md')
    await back(page)
    await link(page, '另一篇说明').click()
    await isAt(page, '商品/说明.md')
    await expect(side(page).getByRole('tab')).toHaveCount(1)
  })

  await test.step('断链看得出，点了写明没有这一篇，不打开别的', async () => {
    await find(page, '定价规则.md')
    const broken = link(page, '清仓名单')
    expect(await lookOf(broken)).not.toEqual(await lookOf(link(page, '退款怎么算')))
    await broken.click()
    await expect(shown).toContainText('没有「清仓名单」这一篇')
    await isAt(page, '定价规则.md')
  })

  await test.step('链到这一篇的一篇不漏，带那句原文；点一条换过去，能回来；没有就写没有', async () => {
    for (const [name, sentence] of [
      ['首页', '先看定价规则。'],
      ['退货流程', '按当天的价格原路退。'],
      ['说明', '这是商品的说明，价格见 定价。'],
      ['促销日历', '定价规则'],
    ] as const)
      await expect(backs(page).getByRole('button', { name })).toContainText(sentence)
    await expect(backs(page).getByRole('button')).toHaveCount(4)
    await backs(page).getByRole('button', { name: '首页' }).click()
    await isAt(page, '首页.md')
    await back(page)
    await isAt(page, '定价规则.md')
    await find(page, '没人提到.md')
    await expect(backs(page)).toContainText('没有别的笔记链到这一篇')
  })

  await test.step('文件变了，开着的这一篇、标题与下面几条跟着变，只有变的地方亮一下', async () => {
    await find(page, '定价规则.md')
    const same = words(page).getByText('先减优惠')
    await put(
      '定价规则.md',
      `${NOTES['定价规则.md'].replace('怎样定价', '新的定价')}\n\n节假日另算。\n`,
    )
    const added = words(page).getByText('节假日另算。')
    await added.waitFor({ timeout: 20_000 })
    expect(await isLit(added)).toBe(true)
    expect(await isLit(same)).toBe(false)
    await expect(words(page).getByRole('heading', { name: '新的定价' })).toBeVisible()
    await expect.poll(() => isLit(added)).toBe(false)
    await put('没人提到.md', '现在也看[[定价规则]]。\n')
    await expect(backs(page).getByRole('button', { name: '没人提到' })).toContainText(
      '现在也看定价规则。',
    )
  })

  await test.step('关掉重开停在上次那一篇、读到的那里；改了名跟过去，读到哪仍在哪', async () => {
    await link(page, '退款怎么算').click()
    const read = words(page).getByText('退款第 20 段。')
    await read.scrollIntoViewIfNeeded()
    await expect(read).toBeInViewport()
    await page.waitForTimeout(500)
    await side(page).getByRole('button', { name: '关闭' }).first().click()
    await tab(page, '文件').click()
    await title.click()
    await isAt(page, '售后/退货流程.md')
    await expect(read).toBeInViewport()
    const seen = { kind: 'file', version: versionOf('售后/退货流程.md') } as const
    await elsewhere('售后/退货流程.md', { kind: 'move', to: 'docs/售后/退货办法.md', seen })
    await isAt(page, '售后/退货办法.md')
    await expect(read).toBeInViewport()
  })

  await test.step('在别的程序里换掉的，回到这里时认不出去了哪里，写明已改名或移走', async () => {
    await find(page, '促销日历.md')
    write('活动安排.md', '另一篇，不是原来那些字。\n')
    rmSync(at('促销日历.md'))
    await page.evaluate("globalThis.dispatchEvent(new Event('focus'))")
    await expect(shown).toContainText('已改名或移走')
  })

  await test.step('断着网，外面的图、式子与图里的地址都不去取，自己的照样画', async () => {
    await find(page, '网上的图.md')
    await expect(words(page)).toContainText('店标')
    await expect(words(page)).toContainText('最后一段。')
    await expect(words(page).locator('math, .katex').first()).toBeAttached()
    await expect(words(page).locator('svg').getByText('收银')).toBeVisible()
    await page.waitForTimeout(1_000)
    expect(outward).toEqual([])
    await page.evaluate(`void (new Image().src = '${OUTSIDE}/control.png')`)
    await expect.poll(() => outward).toEqual([`${OUTSIDE}/control.png`])
  })

  await test.step('卸下之后，目录照普通样子看，笔记用官方的画法打得开；页面没有重开过，原来的字一个没动', async () => {
    const held = await clients.assets['describe-asset']({ tenant, category: 'plugin', name: NAME })
    if (held.outcome !== 'succeeded') throw new Error(held.outcome)
    const { holding } = held.body.item
    const removed = await clients.assets['remove-asset']({ tenant, operation: 'off', holding })
    expect(removed.outcome).toBe('succeeded')
    await expect(shown).toContainText('还没有装能读它的 Plugin', { timeout: 30_000 })
    await shown.getByRole('treeitem', { name: '首页.md', exact: true }).click()
    await expect(shown.getByRole('heading', { name: '小店手册' })).toBeVisible()
    expect(await page.evaluate('globalThis.stillHere')).toBe('yes')
    for (const path of ['首页.md', '会员等级.md', '网上的图.md'] as const)
      expect(readFileSync(at(path), 'utf8')).toBe(NOTES[path])
  })
})
