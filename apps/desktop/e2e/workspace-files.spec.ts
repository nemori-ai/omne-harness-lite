import { once } from 'node:events'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { connect, createServer, type AddressInfo, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import type { Asked } from '../../harness-server/src/lab/model-gateway/asked.ts'
import { signUp } from './desk.ts'
import { expect, REPLY, test as base } from './desktop.ts'
import { clientsOf, startLiveStack, streamed } from './live-stack.ts'
import { code, freshRows, rowOf, say, sessionIn, side, sizeWindow, tab } from './workspace-side.ts'

/** Where the shots go when a run names a directory; otherwise into the test's own output. */
const SHOTS = process.env['OMNE_E2E_WORKSPACE_SHOTS']

const LINES = Array.from(
  { length: 120 },
  (_, at) => `export const price${String(at)} = ${String(at)}`,
)
const CART = [
  "import { priceOf } from './price.ts'",
  '',
  'export function total(lines, coupon) {',
  '  const sum = lines.reduce((all, l) => all + priceOf(l) * l.count, 0)',
  '  const off = coupon ? coupon.off : 0',
  '  return sum - off',
  '}',
  '',
  ...LINES,
  '',
].join('\n')
const EXPIRES = "import { expired } from './coupon.ts'\n"
const LAST = 'export const until = 0\n'
const STEPS = Array.from(
  { length: 40 },
  (_, at) => `## 第 ${String(at)} 步\n\n收到包裹，核对清单。\n`,
)
const LOG = Array.from(
  { length: 30 },
  (_, at) => `## ${String(30 - at)} 版\n\n### 修复\n\n一处。\n`,
)
const versions = (added: string): string => `# 更新记录\n\n${added}${LOG.join('\n')}`
const SETTINGS = LINES.slice(0, 90).join('\n')
const settings = (added: string): string => `# 配置\n\n${added}\`\`\`ts\n${SETTINGS}\n\`\`\`\n`
const returns = (added: string): string => `# 退货流程\n\n${added}${STEPS.join('\n')}`

/** What the agent does when a person says one of these: calls Files once, after it read what it replaces, then says it is done. */
const DOES: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  过期的优惠券不要算: {
    command: 'write',
    intent: '改 src/cart.ts，过期的优惠券不算',
    params: { path: 'src/cart.ts', text: EXPIRES + CART + LAST, mode: 'replace' },
  },
  更新记录加一版: {
    command: 'write',
    intent: '改 docs/更新记录.md，加一版',
    params: {
      path: 'docs/更新记录.md',
      text: versions('## 31 版\n\n### 修复\n\n新的一处。\n\n'),
      mode: 'replace',
    },
  },
  配置加一段: {
    command: 'write',
    intent: '改 docs/配置.md，加一段',
    params: {
      path: 'docs/配置.md',
      text: settings('先看这里。\n\n再看那里。\n\n'),
      mode: 'replace',
    },
  },
  末尾再加几行: {
    command: 'write',
    intent: '改 docs/index.ts，末尾加几行',
    params: {
      path: 'docs/index.ts',
      text: `${LINES.join('\n')}\n// 一\n// 二\n// 三\n`,
      mode: 'replace',
    },
  },
  退货流程加两段: {
    command: 'write',
    intent: '改 docs/退货流程.md，加两段',
    params: {
      path: 'docs/退货流程.md',
      text: returns('退货要在七天内提出。\n\n运费谁出看原因。\n\n'),
      mode: 'replace',
    },
  },
  把周报交给我: {
    command: 'publish',
    intent: '交付 docs/周报.md',
    params: { path: 'docs/周报.md' },
  },
}

function scripted(asked: Asked) {
  const { model } = asked
  const at = asked.said.findLastIndex(said => said.from === 'person')
  const does = Object.entries(DOES).find(([words]) => asked.said[at]?.text.includes(words))
  const { command, params } = (does?.[1] ?? {}) as { command?: string; params?: { path: string } }
  const calls =
    command === 'write'
      ? [{ command: 'read', intent: '先读一遍', params: { path: params?.path } }, does?.[1]]
      : [does?.[1]]
  const step = asked.said.slice(at + 1).filter(said => said.from === 'tool').length
  const done = step >= calls.length
  if (does === undefined || done)
    return streamed([
      { model, choices: [{ delta: { content: done ? '好了。' : REPLY } }] },
      { choices: [{ delta: {}, finish_reason: 'stop' }] },
    ])
  const call = {
    index: 0,
    id: `call_files_${String(at)}_${String(step)}`,
    type: 'function',
    function: { name: 'Files', arguments: JSON.stringify(calls[step]) },
  }
  return streamed([
    { model, choices: [{ delta: { tool_calls: [call] } }] },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
  ])
}

type Wire = Readonly<{ origin: string; cut(): Promise<void>; join(): Promise<void> }>

/** The way from the app to a server, that can be cut and joined again while both go on. */
async function wireTo(server: string): Promise<Wire> {
  const ends = new Set<Socket>()
  const { hostname, port } = new URL(server)
  const listener = createServer(near => {
    const far = connect(Number(port), hostname)
    for (const [end, other] of [
      [near, far],
      [far, near],
    ] as const) {
      ends.add(end)
      end.on('error', () => other.destroy())
      end.on('close', () => ends.delete(end))
      end.pipe(other)
    }
  })
  const listen = async (at: number): Promise<void> => {
    listener.listen(at, hostname)
    await once(listener, 'listening')
  }
  await listen(0)
  const at = (listener.address() as AddressInfo).port
  return {
    origin: `http://${hostname}:${String(at)}`,
    async cut() {
      const closed = once(listener, 'close')
      listener.close()
      for (const end of ends) end.destroy()
      await closed
    },
    join: () => listen(at),
  }
}

const test = base.extend<{ shop: string }, { server: string; wire: Wire }>({
  wire: [
    // oxlint-disable-next-line no-empty-pattern -- Playwright fixtures destructure their dependencies
    async ({}, provide) => {
      const stack = await startLiveStack(scripted, offer => offer)
      const wire = await wireTo(stack.origin)
      await provide(wire)
      await wire.cut()
      await stack.stop()
    },
    { scope: 'worker' },
  ],
  server: [async ({ wire }, provide) => provide(wire.origin), { scope: 'worker' }],
  // Ten thousand files take their own time on a busy disk, none of it from the test's.
  shop: [
    // oxlint-disable-next-line no-empty-pattern -- Playwright fixtures destructure their dependencies
    async ({}, provide) => {
      const above = realpathSync(mkdtempSync(join(tmpdir(), 'workspace-files-')))
      const root = join(above, 'shop')
      for (const directory of ['src', 'docs', 'assets', 'node_modules/left-pad'])
        mkdirSync(join(root, directory), { recursive: true })
      writeFileSync(join(root, '.gitignore'), 'node_modules/\n')
      writeFileSync(join(root, 'README.md'), '# 小店\n')
      writeFileSync(
        join(root, 'node_modules/left-pad/index.js'),
        'module.exports = coupon => coupon\n',
      )
      writeFileSync(join(root, 'src/cart.ts'), CART)
      writeFileSync(
        join(root, 'src/coupon.ts'),
        'export const expired = coupon => coupon.until < now()\n',
      )
      writeFileSync(join(root, 'src/index.ts'), "export * from './cart.ts'\n")
      writeFileSync(join(root, 'docs/index.ts'), `${LINES.join('\n')}\n`)
      writeFileSync(join(root, 'docs/更新记录.md'), versions(''))
      writeFileSync(join(root, 'docs/配置.md'), settings(''))
      writeFileSync(
        join(root, 'docs/周报.md'),
        '# 周报\n\n结算页加了优惠券，见[购物车](../src/cart.ts)。\n',
      )
      writeFileSync(join(root, 'docs/退货流程.md'), returns(''))
      for (let at = 0; at < 10_000; at += 1)
        writeFileSync(join(root, 'assets', `icon-${String(at).padStart(5, '0')}.svg`), '<svg/>')
      await provide(root)
      rmSync(above, { recursive: true, force: true })
    },
    { timeout: 400_000 },
  ],
})

type Scrolled = { scrollTop: number; scrollHeight: number }

/** The part of an element the journey reads; the e2e program has no DOM library to take it from. */
type Drawn = {
  textContent: string | null
  getBoundingClientRect(): { top: number }
  querySelectorAll(query: string): Iterable<Drawn>
}

const field = (page: Page) => side(page).getByRole('combobox', { name: '按名字或内容找' })

/** Whether one element of the side area stands whole within the strip that slides it. */
async function inSight(page: Page, element: string, strip: string): Promise<boolean> {
  const [item, room] = await Promise.all(
    [element, strip].map(each => side(page).locator(each).boundingBox()),
  )
  return (
    item != null &&
    room != null &&
    item.x >= room.x - 1 &&
    item.x + item.width <= room.x + room.width + 1
  )
}

/** The words in sight down the preview, each with how far down the window it stands. */
const inSightNow = (page: Page) =>
  page.evaluate<readonly (readonly [string, number])[]>(`(() => {
    const seen = new Map()
    for (let y = 260; y < 800; y += 6) {
      const at = document.caretRangeFromPoint(1040, y)
      if (at === null || at.startContainer.nodeType !== 3) continue
      const { top } = at.getBoundingClientRect()
      seen.set(Math.round(top), at.startContainer.textContent)
    }
    return [...seen].map(([top, words]) => [words, top])
  })()`)

test('不离开对话看工作区里的文件：树、搜索、单击打开，agent 改了就在原处跟着变，交付的文件也在同一处', async ({
  launchApp,
  server,
  wire,
  shop,
}, testInfo) => {
  test.setTimeout(420_000)
  const { app, page } = await launchApp()
  let taken = 0
  const shot = async (name: string): Promise<void> => {
    taken += 1
    const file = `${String(taken).padStart(2, '0')}-${name}.png`
    await page.screenshot({
      path: SHOTS === undefined ? testInfo.outputPath(file) : join(SHOTS, file),
    })
  }
  await sizeWindow(app)
  await signUp(page)
  const { clients, tenant } = await clientsOf(app, server)
  const registered = await clients.workspace.register({
    tenant,
    operation: 'shop-of-the-journey',
    address: shop,
  })
  expect(registered.outcome).toBe('succeeded')
  await page.getByRole('button', { name: '新建会话' }).click()
  await expect(page.getByRole('combobox', { name: '输入消息' })).toBeVisible({ timeout: 90_000 })
  await say(page, '你好')
  await expect(page.locator('.omne-message[data-role=assistant]')).toContainText(REPLY, {
    timeout: 60_000,
  })

  await test.step('没有挂工作区：页签照实说', async () => {
    await page.getByRole('button', { name: 'Agent', exact: true }).click()
    await tab(page, '文件').click()
    await expect(side(page).getByText('这个会话没有挂工作区。')).toBeVisible()
    await shot('no-workspace')
  })

  await test.step('选上工作区开一个会话', async () => {
    await sessionIn(page, 'shop', '看看购物车')
    await page.getByRole('button', { name: 'Agent', exact: true }).click()
  })

  await test.step('侧边区停在「文件」，直接是它的文件：目录在前，被忽略的标淡', async () => {
    await expect(rowOf(page, 'README.md')).toBeVisible({ timeout: 30_000 })
    await expect(side(page).locator('.workspace-files-of')).toContainText('shop')
    await expect(rowOf(page, 'node_modules')).toHaveAttribute('data-ignored', 'true')
    await shot('tree')
  })

  await test.step('重新打开这个会话，按对话头右端的钮展开，侧边区缺省停在「文件」，页签排第一', async () => {
    await page.reload()
    await page.locator('.omne-session-item').first().click({ timeout: 30_000 })
    await page.locator('.omne-session-bar').getByRole('button', { name: '展开侧边区' }).click()
    await expect(rowOf(page, 'src')).toBeVisible({ timeout: 30_000 })
    await expect(side(page).locator('[data-segment]').first()).toHaveText('文件')
    await shot('header-toggle')
  })

  await test.step('一万个文件的目录：滚得动，只画看得见的行', async () => {
    await rowOf(page, 'assets').click()
    await expect(rowOf(page, 'icon-00000.svg')).toBeVisible({ timeout: 30_000 })
    const list = side(page).locator('.workspace-files-rows')
    await list.hover()
    for (let turn = 0; turn < 12; turn += 1) await page.mouse.wheel(0, 4000)
    await expect(rowOf(page, 'icon-00000.svg')).toHaveCount(0)
    await expect.poll(() => side(page).getByRole('treeitem').count()).toBeGreaterThan(10)
    expect(await side(page).getByRole('treeitem').count()).toBeLessThan(70)
    await shot('ten-thousand')
    await list.evaluate((element: { scrollTop: number }) => {
      element.scrollTop = 0
    })
    await rowOf(page, 'assets').click()
    await expect(rowOf(page, 'README.md')).toBeVisible()
  })

  await test.step('按内容找到一个文件，结果在原处；点一下在「预览」里打开', async () => {
    await field(page).fill('coupon.off')
    const line = side(page).getByRole('option').filter({ hasText: 'coupon.off' })
    await expect(line).toHaveCount(1, { timeout: 30_000 })
    await shot('found')
    await line.click()
    await expect(code(page)).toContainText('priceOf', { timeout: 30_000 })
    await expect(side(page).locator('.omne-preview-name')).toHaveText('cart.tssrc/cart.ts')
    await shot('opened')
  })

  await test.step('同一个文件只开一个标签；两个同名的分得清', async () => {
    await tab(page, '文件').click()
    await field(page).press('Escape')
    await rowOf(page, 'src').click()
    await rowOf(page, 'cart.ts').click()
    await expect(side(page).getByRole('tab')).toHaveCount(1)
    await tab(page, '文件').click()
    await rowOf(page, 'index.ts').click()
    await expect(side(page).getByRole('tab')).toHaveCount(2)
    await tab(page, '文件').click()
    await rowOf(page, 'docs').click()
    await expect(rowOf(page, 'index.ts')).toHaveCount(2)
    await rowOf(page, 'index.ts').first().click()
    await expect(side(page).getByRole('tab')).toHaveCount(3)
    await expect(side(page).getByRole('tab').nth(1)).toHaveText('index.ts src/index.ts')
    await expect(side(page).getByRole('tab').nth(2)).toHaveText('index.ts docs/index.ts')
    await shot('same-name')
  })

  await test.step('agent 一次改了正开着的文件的开头和末尾：字当场跟着变，人停在哪仍在哪', async () => {
    await tab(page, '文件').click()
    await rowOf(page, 'cart.ts').click()
    await expect(side(page).getByRole('tab')).toHaveCount(3)
    await expect
      .poll(() => inSight(page, '.omne-preview-tab[data-active=true]', '.omne-preview-tab-strip'))
      .toBe(true)
    const scroller = side(page).locator('.omne-preview-pane:not([hidden]) .cm-scroller')
    await scroller.evaluate((element: { scrollTop: number }) => {
      element.scrollTop = 900
    })
    const middle = `price${String(Math.floor(LINES.length / 2) - 5)} `
    /** Where one line in the middle of what is in sight stands on the screen, and its number. */
    const seenLine = () =>
      scroller.evaluate((element: Drawn, words: string) => {
        const topOf = (each: Drawn): number => each.getBoundingClientRect().top
        const line = [...element.querySelectorAll('.cm-line')].find(each =>
          each.textContent?.includes(words),
        )
        const number = [...element.querySelectorAll('.cm-lineNumbers .cm-gutterElement')].find(
          each => line !== undefined && Math.abs(topOf(each) - topOf(line)) < 4,
        )
        return {
          at: line === undefined ? null : Math.round(topOf(line)),
          number: Number(number?.textContent),
        }
      }, middle)
    await expect.poll(async () => (await seenLine()).at, { timeout: 5_000 }).not.toBeNull()
    const before = await seenLine()
    await say(page, '过期的优惠券不要算')
    await expect
      .poll(() => readFileSync(join(shop, 'src/cart.ts'), 'utf8').startsWith(EXPIRES), {
        timeout: 60_000,
      })
      .toBe(true)
    // The line that came in at the top moves nothing in sight: the same line is one further down the file.
    await expect
      .poll(seenLine, { timeout: 15_000 })
      .toEqual({ at: before.at, number: before.number + 1 })
    await shot('changed-in-place')
    await scroller.evaluate((element: { scrollTop: number }) => {
      element.scrollTop = 0
    })
    await expect(code(page)).toContainText('expired', { timeout: 15_000 })
    await shot('changed')
  })

  await test.step('改的时候正开着：树上仍标「刚改」，换回那个标签就去掉', async () => {
    await tab(page, '文件').click()
    await expect(freshRows(page)).toHaveText(['cart.ts'], { timeout: 15_000 })
    await shot('changed-while-open')
    await rowOf(page, 'src').click()
    await expect(freshRows(page)).toHaveText(['src'])
    await rowOf(page, 'src').click()
    await tab(page, '预览').click()
    await expect(code(page)).toContainText('expired')
    await tab(page, '文件').click()
    await expect(freshRows(page)).toHaveCount(0)
    await tab(page, '预览').click()
  })

  await test.step('正读着的文件别处变了，眼前的那一段不动：上面加两段、每一版都有的小标题、比窗口还长的代码块、滚到最底时末尾加几行', async () => {
    const pane = side(page).locator('.omne-preview-pane:not([hidden])')
    const files = [
      ['退货流程.md', '退货流程加两段', 'docs/退货流程.md', '## 第 15 步'],
      ['更新记录.md', '更新记录加一版', 'docs/更新记录.md', '### 修复'],
      ['配置.md', '配置加一段', 'docs/配置.md', 'price40'],
      ['index.ts', '末尾再加几行', 'docs/index.ts', 'price119'],
    ] as const
    for (const [name, words, path, mark] of files) {
      await tab(page, '文件').click()
      await rowOf(page, name).first().click()
      await expect(pane.locator('.omne-preview-name')).toHaveText(`${name}${path}`)
      const was = readFileSync(join(shop, path), 'utf8')
      const scroller = name === 'index.ts' ? pane.locator('.cm-scroller') : pane
      await expect(scroller).toContainText(name === 'index.ts' ? 'price0' : /[^\s]/u)
      await scroller.evaluate((element: Scrolled) => {
        element.scrollTop = element.scrollHeight / 2
      })
      if (name === 'index.ts') {
        await scroller.evaluate((element: Scrolled) => {
          element.scrollTop = element.scrollHeight
        })
        const lastLine = scroller.locator('.cm-line').last()
        await expect(lastLine).toBeInViewport()
        await lastLine.evaluate((element: { scrollIntoView(how: { block: 'end' }): void }) =>
          element.scrollIntoView({ block: 'end' }),
        )
      }
      await page.waitForTimeout(300)
      await expect(pane.locator('.omne-preview-name strong')).toBeInViewport({ ratio: 1 })
      const before = await inSightNow(page)
      expect(before.length).toBeGreaterThan(8)
      expect(was).toContain(mark.replace(/^#+ /u, ''))
      await say(page, words)
      await expect
        .poll(() => readFileSync(join(shop, path), 'utf8') !== was, { timeout: 60_000 })
        .toBe(true)
      await page.waitForTimeout(2_000)
      await shot(`in-place-${name}`)
      const after = await inSightNow(page)
      const moved = before
        .slice(1, -1)
        .filter(
          ([seen, top]) => !after.some(([now, at]) => now === seen && Math.abs(at - top) <= 1),
        )
      expect(moved, name).toEqual([])
    }
    await tab(page, '文件').click()
    await rowOf(page, 'cart.ts').click()
    await expect(code(page)).toBeVisible()
  })

  await test.step('断线时文件变了：写明可能是旧的，自己连上后开着的文件与树都换成新的', async () => {
    const old = side(page)
      .locator('.omne-preview-pane:not([hidden])')
      .getByText(/^连接断了/u)
    await wire.cut()
    await expect(old).toBeVisible({ timeout: 30_000 })
    writeFileSync(join(shop, 'src/cart.ts'), `// 断线时写的\n${EXPIRES}${CART}`)
    writeFileSync(join(shop, 'src/offline.ts'), 'export {}\n')
    await expect(code(page)).toContainText('expired')
    await expect(code(page)).not.toContainText('断线时写的')
    await shot('cut-off')
    await wire.join()
    await expect(code(page)).toContainText('断线时写的', { timeout: 60_000 })
    await expect(old).toHaveCount(0)
    await shot('back-again')
    await tab(page, '文件').click()
    await expect(rowOf(page, 'offline.ts')).toBeVisible({ timeout: 15_000 })
    await expect(side(page).getByText(/^连接断了/u)).toHaveCount(0)
    await tab(page, '预览').click()
  })

  await test.step('别处改了、改了名、删了：回到窗口就看得见', async () => {
    writeFileSync(join(shop, 'src/tax.ts'), 'export const tax = 0.13\n')
    renameSync(join(shop, 'src/cart.ts'), join(shop, 'src/basket.ts'))
    await page.evaluate("window.dispatchEvent(new Event('focus'))")
    await expect(side(page).locator('.omne-preview-name:visible')).toHaveText(
      'basket.tssrc/basket.ts',
      { timeout: 15_000 },
    )
    await expect(code(page)).toContainText('断线时写的')
    await shot('renamed')
    rmSync(join(shop, 'src/basket.ts'))
    await page.evaluate("window.dispatchEvent(new Event('focus'))")
    await expect(side(page).getByText('这个文件不在了，可能改了名')).toBeVisible({
      timeout: 15_000,
    })
    await shot('gone')
    await tab(page, '文件').click()
    await expect(rowOf(page, 'tax.ts')).toBeVisible({ timeout: 15_000 })
    await expect(rowOf(page, 'cart.ts')).toHaveCount(0)
  })

  await test.step('agent 交付的文件点开在同一处，写明是这次对话交付的', async () => {
    await say(page, '把周报交给我')
    await page.getByRole('button', { name: '预览文件' }).click({ timeout: 60_000 })
    await expect(side(page).getByRole('heading', { name: '周报' })).toBeVisible({ timeout: 30_000 })
    await expect(side(page).locator('.omne-preview-name:visible')).toHaveText(
      '周报.md这次对话交付的',
    )
    await shot('delivered')
  })

  await test.step('窄时页签左右拖，选中的那个看得见', async () => {
    const strip = side(page).locator('.omne-session-side-tabs')
    const divider = side(page).getByRole('separator')
    await divider.focus()
    await divider.press('Home')
    const inside = () =>
      inSight(page, '[data-segment][aria-pressed=true]', '.omne-session-side-tabs')
    await expect.poll(inside, { timeout: 5_000 }).toBe(true)
    await shot('narrow')
    const width = async () => (await strip.boundingBox())?.width
    await expect
      .poll(async () => {
        const before = await width()
        await page.waitForTimeout(100)
        return (await width()) === before
      })
      .toBe(true)
    const room = await strip.boundingBox()
    if (room === null) throw new Error('no strip of tabs')
    const y = room.y + room.height / 2
    await page.mouse.move(room.x + 40, y)
    await page.mouse.down()
    await page.mouse.move(room.x + room.width - 10, y, { steps: 12 })
    await page.mouse.up()
    await expect(tab(page, '预览')).toHaveAttribute('aria-pressed', 'true')
    await tab(page, '文件').click({ timeout: 5_000 })
    await expect.poll(inside, { timeout: 5_000 }).toBe(true)
    await shot('narrow-first')
    await page.emulateMedia({ colorScheme: 'dark' })
    await shot('narrow-dark')
  })
})
