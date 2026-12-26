import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import type { Asked } from '../../../harness-server/src/lab/model-gateway/asked.ts'
import { rowOf, shownFile, side, tab } from '../workspace-side.ts'
import { calling, pageStand, saying } from './in-page.ts'

const FLOW = '结算流程.excalidraw'
const NOTE = '退货.excalidraw.md'
const TITLE = 'Excalidraw 画布'

const element = (type: string, x: number, more: object) => ({
  id: `${type}-${String(x)}`,
  type,
  x,
  y: 0,
  width: 160,
  height: 60,
  angle: 0,
  seed: 1,
  strokeColor: '#1e1e1e',
  backgroundColor: 'transparent',
  fillStyle: 'solid',
  strokeWidth: 2,
  strokeStyle: 'solid',
  roughness: 1,
  opacity: 100,
  groupIds: [],
  boundElements: null,
  frameId: null,
  roundness: null,
  version: 1,
  versionNonce: 1,
  isDeleted: false,
  updated: 1,
  link: null,
  locked: false,
  ...more,
})
const words = (text: string, x: number) =>
  element('text', x, {
    text,
    originalText: text,
    fontSize: 20,
    fontFamily: 5,
    textAlign: 'left',
    verticalAlign: 'top',
    containerId: null,
    autoResize: true,
    lineHeight: 1.25,
  })
const DRAWING = JSON.stringify(
  {
    type: 'excalidraw',
    version: 2,
    elements: [element('rectangle', 0, {}), words('客户申请退货', 20), words('Hand drawn', 220)],
    appState: { viewBackgroundColor: '#ffffff' },
    files: {},
  },
  null,
  2,
)
const FILES = {
  [FLOW]: DRAWING,
  [NOTE]: `---\nexcalidraw-plugin: parsed\n---\n\n# Excalidraw Data\n\n%%\n## Drawing\n\`\`\`json\n${DRAWING}\n\`\`\`\n%%\n`,
  '坏的.excalidraw': '{"type":"excalidraw","elements":[',
  '说明.md': '# 说明\n',
}

let installAsked = 0
let told = ''
let calls = 0
function scripted({ model, said }: Asked) {
  const at = said.findLastIndex(each => each.from === 'person')
  if (said[at]?.text.includes('装一个能画它的') !== true) return saying(model, '好。')
  calls += 1
  told = said[at].text
  const extensions = (command: string, intent: string, params: object) =>
    calling(model, `call-${String(calls)}`, 'OmneExtensions', { command, intent, params })
  const answered = said.slice(at + 1).filter(each => each.from === 'tool').length
  if (answered === 0)
    return extensions('list', '找能画 .excalidraw 的', { available: true, key: '.excalidraw' })
  if (answered > 1) return saying(model, '装好了。')
  installAsked = performance.now()
  return extensions('install', '装上', { id: 'op-of-the-journey', name: 'excalidraw-view' })
}

const drawn = (page: Page) =>
  shownFile(page).frameLocator('iframe').frameLocator('iframe').locator('svg').first()

const open = async (page: Page, name: string): Promise<void> => {
  await tab(page, '文件').click()
  await rowOf(page, name).click()
  await expect(side(page).getByRole('tab', { name, exact: true, selected: true })).toBeVisible()
}

async function drawAs(page: Page, title: string): Promise<void> {
  await shownFile(page).getByRole('button', { name: '用别的打开' }).click()
  await page.getByRole('menuitemradio', { name: title }).click()
}

let stand: Awaited<ReturnType<typeof pageStand>>
let shop = ''
test.beforeAll(async () => {
  shop = join(realpathSync(mkdtempSync(join(tmpdir(), 'stock-excalidraw-'))), 'shop')
  mkdirSync(shop)
  for (const [name, text] of Object.entries(FILES)) writeFileSync(join(shop, name), text)
  stand = await pageStand(scripted)
})
test.afterAll(async () => {
  await stand?.stop()
  rmSync(join(shop, '..'), { recursive: true, force: true })
})

test('excalidraw-view：说一句就装上，图当场画出来，画的时候不向外发请求，卸下之后照样打得开', async () => {
  const { page, context } = await stand.signedIn('stock')
  const { clients, tenant } = await stand.clientsOf(context)
  const outward: string[] = []
  page.on('request', request => {
    const { protocol, hostname } = new URL(request.url())
    if (/^http|^ws/u.test(protocol) && !/^127\.0\.0\.1$|(^|\.)localhost$/u.test(hostname))
      outward.push(request.url())
  })
  const registered = await clients.workspace.register({ tenant, operation: 'shop', address: shop })
  expect(registered.outcome).toBe('succeeded')
  await page.reload()
  await page.getByRole('button', { name: '新会话的工作区' }).click()
  await page.getByRole('option', { name: /shop/u }).click()
  await page.getByRole('button', { name: /新建会话/u }).click()
  const say = page.getByRole('combobox', { name: '输入消息' })
  await say.fill('看看流程图')
  await page.getByRole('button', { name: '发送' }).click()
  await expect(page.locator('.omne-message[data-role=assistant]')).toHaveCount(1, {
    timeout: 90_000,
  })
  await page.locator('.omne-session-bar').getByRole('button', { name: '展开侧边区' }).click()

  await test.step('没装的时候按文字显示，写明还没有能画它的', async () => {
    await open(page, FLOW)
    await expect(shownFile(page)).toContainText('还没有能画这种文件的 Plugin，先按文字显示')
    await expect(shownFile(page).locator('.cm-content')).toContainText('"type": "excalidraw"')
  })

  await test.step('说一句，两秒内变成图；页面没有重新打开，写到一半的话还在', async () => {
    await page.evaluate("globalThis.stillHere = 'yes'")
    await expect(page.locator('.omne-looking')).toHaveText(`在看 ${FLOW}`)
    await say.fill('装一个能画它的')
    await page.getByRole('button', { name: '发送' }).click()
    await say.fill('写到一半的话')
    await drawn(page).waitFor({ timeout: 60_000 })
    expect(performance.now() - installAsked).toBeLessThan(2_000)
    await expect(shownFile(page)).not.toContainText('还没有能画这种文件的 Plugin')
    await expect(say).toHaveText('写到一半的话')
    expect(await page.evaluate('globalThis.stillHere')).toBe('yes')
    await expect(drawn(page)).toContainText('客户申请退货')
    await expect(drawn(page)).toContainText('Hand drawn')
    await expect(shownFile(page).getByRole('button', { name: '保存' })).toHaveCount(0)
    expect(told).toContain(`在看  工作区 "shop"，"${FLOW}"，完整路径 "${join(shop, FLOW)}"。`)
    const asked = page.locator('.omne-message[data-role=user]').filter({ hasText: '装一个' })
    await expect(asked).toContainText(`在看 ${FLOW}`)
    await expect(asked).not.toContainText('完整路径')
  })

  await test.step('换成文字，关掉重开记得；换回来又是图；别的 .md 不受影响', async () => {
    await drawAs(page, '文字与代码')
    await expect(shownFile(page).locator('.cm-content')).toBeVisible()
    await side(page).getByRole('button', { name: '关闭' }).first().click()
    await open(page, FLOW)
    await expect(shownFile(page).locator('.cm-content')).toBeVisible()
    await drawAs(page, TITLE)
    await expect(drawn(page)).toBeVisible()
    await open(page, NOTE)
    await expect(drawn(page)).toContainText('客户申请退货')
    await open(page, '说明.md')
    await expect(shownFile(page).getByRole('heading', { name: '说明' })).toBeVisible()
  })

  await test.step('画不出的写明是哪一份与原因，下面是原文', async () => {
    await open(page, '坏的.excalidraw')
    await expect(shownFile(page)).toContainText(
      `Plugin「excalidraw-view」的「${TITLE}」画不出这个文件`,
    )
    await expect(shownFile(page).locator('.cm-content')).toContainText('"elements":[')
  })
  expect(outward).toEqual([])

  await test.step('卸下之后，开着的变回文字', async () => {
    await open(page, FLOW)
    await expect(drawn(page)).toBeVisible()
    const read = await clients.assets['describe-asset']({
      tenant,
      category: 'plugin',
      name: 'excalidraw-view',
    })
    if (read.outcome !== 'succeeded') throw new Error(read.outcome)
    const removed = await clients.assets['remove-asset']({
      tenant,
      operation: 'take-it-off',
      holding: read.body.item.holding,
    })
    expect(removed.outcome).toBe('succeeded')
    await expect(shownFile(page).locator('.cm-content')).toContainText('"type": "excalidraw"')
    expect(await page.evaluate('globalThis.stillHere')).toBe('yes')
  })
})
