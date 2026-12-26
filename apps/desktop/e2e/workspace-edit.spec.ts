import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import type { Asked } from '../../harness-server/src/lab/model-gateway/asked.ts'
import { signUp } from './desk.ts'
import { expect, type Launched, REPLY, test as base } from './desktop.ts'
import { clientsOf, startLiveStack, streamed } from './live-stack.ts'
import {
  code,
  freshRows,
  rowOf,
  say,
  sessionIn,
  shownFile,
  side,
  sizeWindow,
  tab,
} from './workspace-side.ts'

/** Where the shots go when a run names a directory; otherwise into the test's own output. */
const SHOTS = process.env['OMNE_E2E_WORKSPACE_SHOTS']

const CART = [
  "import { priceOf } from './price.ts'",
  '',
  'export function total(lines, coupon) {',
  '  const sum = lines.reduce(',
  '    (all, l) => all + priceOf(l) * l.count,',
  '    0,',
  '  )',
  '  const off = coupon ? coupon.off : 0',
  '  return sum - off',
  '}',
  '',
  'export const empty = lines => lines.length === 0',
  '',
].join('\n')

const OFF = '  const off = coupon ? coupon.off : 0\n  return sum - off\n'
const BEFORE = CART.replace('lines, coupon', 'lines').replace(OFF, '  return sum\n')

type Call = Readonly<{ tool: 'Files' | 'Shell'; arguments: object }>
const edit = (path: string, old_text: string, new_text: string): Call => ({
  tool: 'Files',
  arguments: {
    command: 'edit',
    intent: `改 ${path}`,
    params: { path, old_text, new_text },
  },
})
const IMPORT = "import { priceOf } from './price.ts'\n"

/** What the agent does after a person said one of these, one call at a time and each on its cue. */
const DOES: Readonly<Record<string, readonly Call[]>> = {
  结算页加一个优惠券: [
    edit('src/cart.ts', '(lines) {', '(lines, coupon) {'),
    edit('src/cart.ts', '  return sum\n', OFF),
  ],
  过期的优惠券不要算: [
    edit('src/cart.ts', IMPORT, `${IMPORT}import { expired } from './coupon.ts'\n`),
    edit('src/cart.ts', 'coupon) {\n', 'coupon) {\n  if (expired(coupon)) coupon = null\n'),
    edit('src/cart.ts', 'lines.length === 0', 'lines.length < 1'),
  ],
  总价四舍五入到分: [
    edit('src/cart.ts', '  return Math.max(0, sum - off)\n', '  return Math.round(sum - off)\n'),
    edit('src/cart.ts', '    0,\n', '    0, // 分\n'),
  ],
  券放到单独的目录里: [
    {
      tool: 'Files',
      arguments: {
        command: 'move',
        intent: '把 src/coupon.ts 挪到 rules/',
        params: { path: 'src/coupon.ts', target: 'rules/coupon.ts' },
      },
    },
  ],
  税率与优惠券各改一处: [
    edit('src/tax.ts', '0.13', '0.09'),
    edit('src/coupon.ts', '< now()', '<= now()'),
  ],
  用命令把税率改回去: [
    {
      tool: 'Shell',
      arguments: {
        command: 'execute',
        intent: '把税率写回 0.13',
        params: {
          script: "printf '%s\\n' 'export const tax = 0.13' 'export const free = []' > src/tax.ts",
        },
      },
    },
  ],
}

/** Waits for a cue, which may have been given before. */
class Cues {
  readonly #cues = new Map<string, PromiseWithResolvers<void>>()
  readonly of = (name: string): PromiseWithResolvers<void> => {
    const cue = this.#cues.get(name) ?? Promise.withResolvers<void>()
    this.#cues.set(name, cue)
    return cue
  }
}
const cues = new Cues()
const cueOf = (words: string, step: number): string => `${words} ${String(step)}`

async function scripted(asked: Asked) {
  const { model } = asked
  const at = asked.said.findLastIndex(said => said.from === 'person')
  const does = Object.entries(DOES).find(([words]) => asked.said[at]?.text.includes(words))
  const step = asked.said.slice(at + 1).filter(said => said.from === 'tool').length
  const call = does?.[1][step]
  if (does === undefined || call === undefined)
    return streamed([
      { model, choices: [{ delta: { content: does === undefined ? REPLY : '改好了。' } }] },
      { choices: [{ delta: {}, finish_reason: 'stop' }] },
    ])
  await cues.of(cueOf(does[0], step)).promise
  const made = {
    index: 0,
    id: `call_${String(at)}_${String(step)}`,
    type: 'function',
    function: { name: call.tool, arguments: JSON.stringify(call.arguments) },
  }
  return streamed([
    { model, choices: [{ delta: { tool_calls: [made] } }] },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
  ])
}

const test = base.extend<{ shop: string }, { server: string }>({
  server: [
    // oxlint-disable-next-line no-empty-pattern -- Playwright fixtures destructure their dependencies
    async ({}, provide) => {
      const stack = await startLiveStack(scripted, offer => offer)
      await provide(stack.origin)
      await stack.stop()
    },
    { scope: 'worker' },
  ],
  // oxlint-disable-next-line no-empty-pattern -- Playwright fixtures destructure their dependencies
  shop: async ({}, provide) => {
    const above = realpathSync(mkdtempSync(join(tmpdir(), 'workspace-edit-')))
    const root = join(above, 'shop')
    for (const directory of ['src', 'rules']) mkdirSync(join(root, directory), { recursive: true })
    writeFileSync(join(root, 'src/cart.ts'), BEFORE)
    writeFileSync(join(root, 'src/coupon.ts'), 'export const expired = c => c.until < now()\n')
    writeFileSync(join(root, 'src/tax.ts'), 'export const tax = 0.13\nexport const free = []\n')
    writeFileSync(join(root, 'src/price.lock.ts'), 'export const locked = true\n')
    chmodSync(join(root, 'src/price.lock.ts'), 0o444)
    await provide(root)
    rmSync(above, { recursive: true, force: true })
  },
})

/** Every write to this device takes a second more: two of them are waited for before the window goes. */
const SLOW_TO_TAKE = `
  window.isSlowToTake = true
  const { put } = IDBObjectStore.prototype
  IDBObjectStore.prototype.put = function (...given) {
    const until = Date.now() + 1000
    const goOn = () => {
      if (Date.now() < until) this.get('nothing').onsuccess = goOn
    }
    const asked = put.apply(this, given)
    goOn()
    return asked
  }`

type Drawn = { getBoundingClientRect(): { top: number } }
type DrawnLines = {
  querySelectorAll(selector: string): Iterable<Drawn & { textContent: string | null }>
}
type Painting = { requestAnimationFrame(frame: () => void): void }

const line = (page: Page, words: string) => code(page).locator('.cm-line', { hasText: words })
const topOf = (page: Page, words: string) =>
  line(page, words).evaluate((element: Drawn) => Math.round(element.getBoundingClientRect().top))

/** Every place the line had on the screen from now until asked, each as it was painted. */
async function placesOf(page: Page, words: string): Promise<() => Promise<readonly unknown[]>> {
  const seen = await code(page).evaluateHandle((root: DrawnLines, wanted) => {
    const { requestAnimationFrame } = globalThis as unknown as Painting
    const places: (number | 'gone')[] = []
    const look = () => {
      const lines = [...root.querySelectorAll('.cm-line')]
      const at = lines.find(each => each.textContent?.includes(wanted))
      const place = at === undefined ? 'gone' : Math.round(at.getBoundingClientRect().top)
      if (places.at(-1) !== place) places.push(place)
    }
    const { port1, port2 } = new MessageChannel()
    Object.assign(port1, { onmessage: look })
    const watching = { places, isOver: false }
    const frame = () => {
      // What is asked after the callbacks of a frame is asked of what that frame painted.
      port2.postMessage(0)
      if (!watching.isOver) requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
    return watching
  }, words)
  return () =>
    seen.evaluate(watching => {
      watching.isOver = true
      return watching.places
    })
}
const notice = (page: Page) => shownFile(page).locator('[data-inline-notice]')
const save = (page: Page) => shownFile(page).getByRole('button', { name: '保存', exact: true })
const status = (page: Page) => shownFile(page).locator('.omne-file-status')
const fileTab = (page: Page, name: string) =>
  side(page).getByRole('tab', { name: new RegExp(name) })
const dotIn = (place: ReturnType<typeof side>) => place.getByRole('img', { name: '有没存的改动' })

async function openFrom(page: Page, directory: string, name: string): Promise<void> {
  await tab(page, '文件').click()
  // An open directory may have yet to show what is in it: a click then would only shut it.
  const folder = rowOf(page, directory)
  if ((await folder.getAttribute('aria-expanded')) !== 'true') await folder.click()
  await rowOf(page, name).click()
}

/** Clicks behind the last character of a line. */
async function clickEnd(page: Page, words: string): Promise<void> {
  await line(page, words).click()
  await page.keyboard.press('End')
  await expect(line(page, words)).toHaveClass(/cm-activeLine/u)
}

/** Somebody new, with the shop as their workspace and a session in it that has answered once. */
async function beginIn(shop: string, server: string, { app, page }: Launched): Promise<void> {
  await page.emulateMedia({ colorScheme: 'light' })
  await sizeWindow(app)
  await signUp(page)
  const { clients, tenant } = await clientsOf(app, server)
  const registered = await clients.workspace.register({
    tenant,
    operation: 'shop-to-edit',
    address: shop,
  })
  expect(registered.outcome).toBe('succeeded')
  await page.getByRole('button', { name: '新建会话' }).click()
  await expect(page.getByRole('combobox', { name: '输入消息' })).toBeVisible({ timeout: 90_000 })
  await sessionIn(page, 'shop', '看看购物车')
}
const unfold = (page: Page) => page.getByRole('button', { name: 'Agent', exact: true }).click()
const isDone = (page: Page) =>
  expect(page.locator('.omne-message[data-role=assistant]').last()).toContainText('改好了', {
    timeout: 60_000,
  })

test('退出应用再打开：没看过的仍标着「刚改」，看过的没有；没存的草稿还在，接着能存', async ({
  launchApp,
  server,
  shop,
}, testInfo) => {
  test.setTimeout(240_000)
  const first = await launchApp()
  await beginIn(shop, server, first)
  const words = '税率与优惠券各改一处'
  await say(first.page, words)
  for (const at of [0, 1]) cues.of(cueOf(words, at)).resolve()
  await isDone(first.page)
  await unfold(first.page)
  await expect(freshRows(first.page)).toHaveText(['src'], { timeout: 30_000 })
  await openFrom(first.page, 'src', 'tax.ts')
  await clickEnd(first.page, 'free = []')
  await first.page.keyboard.type(' // 免税')
  await tab(first.page, '文件').click()
  await expect(freshRows(first.page)).toHaveText(['coupon.ts'])
  await expect(dotIn(rowOf(first.page, 'tax.ts'))).toBeVisible()
  await first.close()

  const { app, page } = await launchApp()
  await sizeWindow(app)
  await page.locator('.omne-session-item').first().click({ timeout: 30_000 })
  await unfold(page)
  await expect(freshRows(page)).toHaveText(['coupon.ts'], { timeout: 30_000 })
  await expect(dotIn(rowOf(page, 'tax.ts'))).toBeVisible()
  await page.waitForTimeout(500)
  await page.screenshot({
    path:
      SHOTS === undefined
        ? testInfo.outputPath('opened-again.png')
        : join(SHOTS, 'opened-again.png'),
  })
  await openFrom(page, 'src', 'tax.ts')
  await expect(line(page, 'free = []')).toHaveText('export const free = [] // 免税', {
    timeout: 15_000,
  })
  await expect(save(page)).toBeEnabled()
  await line(page, 'free = []').click()
  await page.keyboard.press('ControlOrMeta+s')
  await expect(status(page)).toHaveText('存上了', { timeout: 15_000 })
  expect(readFileSync(join(shop, 'src/tax.ts'), 'utf8')).toBe(
    'export const tax = 0.09\nexport const free = [] // 免税\n',
  )
})

test('顺手改一行：agent 同时在改也不停手，存上两边都在，撞上才选，盖掉了放得回去', async ({
  launchApp,
  server,
  shop,
}, testInfo) => {
  test.setTimeout(420_000)
  const launched = await launchApp()
  const { app, page } = launched
  // The person is at this window, whatever else is in front on the machine that runs this.
  const session = await page.context().newCDPSession(page)
  await session.send('Emulation.setFocusEmulationEnabled', { enabled: true })
  const disk = (path: string): string => readFileSync(join(shop, path), 'utf8')
  let taken = 0
  /** The same moment twice, light and dark. */
  const shot = async (name: string): Promise<void> => {
    taken += 1
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      await page.waitForTimeout(250)
      const file = `${String(taken).padStart(2, '0')}-${name}-${colorScheme}.png`
      await page.screenshot({
        path: SHOTS === undefined ? testInfo.outputPath(file) : join(SHOTS, file),
      })
    }
  }
  const go = (words: keyof typeof DOES, step: number): void => cues.of(cueOf(words, step)).resolve()
  /** The words are said before the file is opened, so that the person can be typing when the agent sets to work. */
  const told = async (words: keyof typeof DOES): Promise<void> => {
    await say(page, words)
    await expect(page.locator('.omne-message[data-role=user]').last()).toContainText(words)
  }

  await beginIn(shop, server, launched)

  await test.step('3 它改完，右边第一次展开：收着时记号在 src 上，展开后在 cart.ts 上，没改的没有', async () => {
    await told('结算页加一个优惠券')
    for (const at of [0, 1]) go('结算页加一个优惠券', at)
    await isDone(page)
    expect(disk('src/cart.ts')).toBe(CART)
    await unfold(page)
    await expect(side(page).locator('.workspace-files-of')).toContainText('shop')
    await expect(freshRows(page)).toHaveText(['src'], { timeout: 30_000 })
    await shot('changed-in-a-shut-directory')
    await rowOf(page, 'src').click()
    await expect(freshRows(page)).toHaveText(['cart.ts'])
    await expect(rowOf(page, 'coupon.ts')).toBeVisible()
    await shot('changed-in-the-tree')
  })

  await test.step('4 单击就打开；回到树上「刚改」去掉了；再点回到同一个标签', async () => {
    await rowOf(page, 'cart.ts').click()
    await expect(shownFile(page).locator('.omne-preview-name')).toHaveText('cart.tssrc/cart.ts')
    await expect(line(page, 'coupon.off')).toBeVisible({ timeout: 15_000 })
    await shot('opened')
    await tab(page, '文件').click()
    await expect(rowOf(page, 'cart.ts')).toBeVisible()
    await expect(freshRows(page)).toHaveCount(0)
    await shot('looked-at')
    await rowOf(page, 'cart.ts').click()
    await expect(side(page).getByRole('tab')).toHaveCount(1)
  })

  await test.step('5 顺手改一行：打开就打字，一个不丢；标签上有点，「保存」突出；改回原样都收回', async () => {
    await told('过期的优惠券不要算')
    await openFrom(page, 'src', 'cart.ts')
    const wanted = shownFile(page).getByText('return sum - off').first()
    // A click tried before the line is there is tried again with the text scrolled, the line at the very top in the end.
    await expect(wanted).toBeVisible()
    await wanted.click()
    await expect(line(page, 'import { priceOf }')).toBeInViewport()
    await page.keyboard.press('End')
    await page.keyboard.press('Shift+Home')
    await page.keyboard.type('return Math.max(0, ')
    await expect(line(page, 'Math.max')).toHaveText('  return Math.max(0, ')
    await expect(dotIn(fileTab(page, 'cart.ts'))).toBeVisible()
    await expect(save(page)).toBeEnabled()
    await shot('typing')
    for (let undone = 0; undone < 5 && (await save(page).isEnabled()); undone += 1)
      await page.keyboard.press('ControlOrMeta+z')
    await expect(line(page, 'return sum - off')).toHaveCount(1)
    await expect(save(page)).toBeDisabled()
    await expect(dotIn(fileTab(page, 'cart.ts'))).toHaveCount(0)
    await clickEnd(page, 'return sum - off')
    await page.keyboard.press('Shift+Home')
    await page.keyboard.type('return Math.max(0, ')
  })

  await test.step('6 它同时在改：三次都当场出现，光标跟着字，眼前的行不跳，组字不断', async () => {
    const before = await topOf(page, 'Math.max')
    const places = await placesOf(page, 'Math.max')
    go('过期的优惠券不要算', 0)
    await expect(line(page, 'import { expired }')).toBeVisible({ timeout: 60_000 })
    await expect(notice(page)).toContainText('agent 刚改了第 2 行，不碰你这一处')
    await expect.poll(() => topOf(page, 'Math.max')).toBe(before)
    await page.keyboard.type('sum')
    await expect(line(page, 'Math.max')).toHaveText('  return Math.max(0, sum')

    const input = await page.context().newCDPSession(page)
    const compose = (text: string) =>
      input.send('Input.imeSetComposition', {
        text,
        selectionStart: text.length,
        selectionEnd: text.length,
      })
    await compose('jian')
    go('过期的优惠券不要算', 1)
    await expect.poll(() => disk('src/cart.ts'), { timeout: 60_000 }).toContain('if (expired')
    await compose('jianq')
    await page.waitForTimeout(1_500)
    await expect(line(page, 'if (expired')).toHaveCount(0)
    await compose('')
    await page.keyboard.type(' - off)')
    await expect(line(page, 'if (expired')).toBeVisible({ timeout: 15_000 })
    await expect(notice(page)).toContainText('agent 刚改了第 2、5 行，不碰你这一处')
    await expect.poll(() => topOf(page, 'Math.max')).toBe(before)
    expect(await places()).toEqual([before])
    await expect(line(page, 'Math.max')).toHaveText('  return Math.max(0, sum - off)')
    await shot('both-at-it')

    go('过期的优惠券不要算', 2)
    await expect(line(page, 'lines.length < 1')).toBeVisible({ timeout: 60_000 })
    await expect(notice(page)).toContainText('agent 刚改了第 2、5、14 行，不碰你这一处')
    await page.keyboard.type('!')
    await expect(line(page, 'Math.max')).toHaveText('  return Math.max(0, sum - off)!')
    await page.keyboard.press('ControlOrMeta+z')
    await expect(line(page, 'Math.max')).toHaveText('  return Math.max(0, sum - off)')
    await expect(code(page)).toContainText('expired(coupon)')
    await expect(line(page, 'lines.length < 1')).toHaveCount(1)
  })

  const both = CART.replace(IMPORT, `${IMPORT}import { expired } from './coupon.ts'\n`)
    .replace('coupon) {\n', 'coupon) {\n  if (expired(coupon)) coupon = null\n')
    .replace('=== 0', '< 1')
    .replace('sum - off', 'Math.max(0, sum - off)')

  await test.step('7 保存：不问，两边都在磁盘上，别的一个字节没变；哪几行是谁的还看得出，眼前的行不动', async () => {
    const before = await topOf(page, 'Math.max')
    const places = await placesOf(page, 'Math.max')
    await page.keyboard.press('ControlOrMeta+s')
    await expect(status(page)).toHaveText('存上了，两边的改动都在', { timeout: 15_000 })
    expect(disk('src/cart.ts')).toBe(both)
    await expect(save(page)).toBeDisabled()
    await expect(dotIn(fileTab(page, 'cart.ts'))).toHaveCount(0)
    await page.waitForTimeout(1_000)
    await expect(status(page)).toHaveText('存上了，两边的改动都在')
    await expect(notice(page)).toHaveCount(0)
    await expect.poll(() => topOf(page, 'Math.max')).toBe(before)
    expect(await places()).toEqual([before])
    expect(
      await code(page)
        .locator('.cm-line[data-by]')
        .evaluateAll(lines => lines.map(each => each.getAttribute('data-by'))),
    ).toEqual(['agent', 'agent', '你', 'agent'])
    await shot('saved')
    await tab(page, '文件').click()
    await expect(rowOf(page, 'cart.ts')).toBeVisible()
    await expect(freshRows(page)).toHaveCount(0)
    await shot('saved-is-looked-at')
    await tab(page, '预览').click()
  })

  await test.step('7 都改了同一行：只就那一行给两份，选哪边它在别处改的都还在', async () => {
    await told('总价四舍五入到分')
    await clickEnd(page, 'Math.max(0, sum - off)')
    await page.keyboard.type(' // 不小于 0')
    go('总价四舍五入到分', 0)
    await expect(notice(page)).toContainText('agent 也改了第 11 行，选好再存', { timeout: 60_000 })
    await expect(shownFile(page).getByRole('group', { name: '两份' })).toHaveCount(0)
    go('总价四舍五入到分', 1)
    await expect(line(page, '0, // 分')).toBeVisible({ timeout: 60_000 })
    await page.keyboard.press('ControlOrMeta+s')
    const two = shownFile(page).getByRole('group', { name: '两份' })
    await expect(two).toBeVisible()
    await expect(two).toContainText('Math.round(sum - off)')
    await shot('same-line')
    await two.getByRole('button', { name: '用我的' }).click()
    await expect(status(page)).toHaveText('存上了', { timeout: 15_000 })
    expect(disk('src/cart.ts')).toBe(
      both.replace('    0,\n', '    0, // 分\n').replace('off)\n', 'off) // 不小于 0\n'),
    )
  })

  await test.step('只读的一打开就写只读与原因，打不进字，没有「保存」', async () => {
    await openFrom(page, 'src', 'price.lock.ts')
    await expect(shownFile(page).locator('.omne-file-read-only')).toHaveText(
      '只读服务没有写它的权限',
      { timeout: 15_000 },
    )
    await expect(save(page)).toHaveCount(0)
    await line(page, 'locked').click()
    await page.keyboard.type('x')
    await expect(line(page, 'locked')).toHaveText('export const locked = true')
    await shot('read-only')
  })

  await test.step('有草稿时改了名：标签、草稿与树上的点都跟到新地方', async () => {
    await told('券放到单独的目录里')
    await openFrom(page, 'src', 'coupon.ts')
    await clickEnd(page, 'expired')
    await page.keyboard.press('Enter')
    await page.keyboard.type('export const none = null')
    await tab(page, '文件').click()
    await expect(dotIn(rowOf(page, 'coupon.ts'))).toBeVisible()
    await shot('draft-in-the-tree')
    await tab(page, '预览').click()
    await clickEnd(page, 'none = null')
    go('券放到单独的目录里', 0)
    const name = shownFile(page).locator('.omne-preview-name')
    await expect(name).toHaveText('coupon.tsrules/coupon.ts', { timeout: 60_000 })
    await expect(line(page, 'none = null')).toBeVisible()
    await page.keyboard.type(' // 没有券')
    await expect(line(page, 'none = null')).toHaveText('export const none = null // 没有券')
    await tab(page, '文件').click()
    await expect(rowOf(page, 'coupon.ts')).toHaveCount(0)
    await expect(freshRows(page)).toHaveText(['rules'], { timeout: 15_000 })
    await rowOf(page, 'rules').click()
    await expect(freshRows(page)).toHaveText(['coupon.ts'])
    await shot('moved-in-the-tree')
    await expect(dotIn(rowOf(page, 'coupon.ts'))).toBeVisible({ timeout: 15_000 })
    await tab(page, '预览').click()
    await shot('moved')
    await page.keyboard.press('ControlOrMeta+s')
    await expect(status(page)).toHaveText('存上了', { timeout: 15_000 })
    expect(disk('rules/coupon.ts')).toBe(
      'export const expired = c => c.until < now()\nexport const none = null // 没有券\n',
    )
    expect(existsSync(join(shop, 'src/coupon.ts'))).toBe(false)
  })

  await test.step('命令盖掉了刚存的那一行：写明是哪一行，放得回去', async () => {
    await told('用命令把税率改回去')
    await openFrom(page, 'src', 'tax.ts')
    await clickEnd(page, 'tax = 0.13')
    await page.keyboard.press('Shift+Home')
    await page.keyboard.type('export const tax = 0.06')
    await page.keyboard.press('ControlOrMeta+s')
    await expect(status(page)).toHaveText('存上了', { timeout: 15_000 })
    go('用命令把税率改回去', 0)
    await expect(notice(page)).toContainText('你存的第 1 行被改掉了', { timeout: 60_000 })
    await expect(line(page, 'tax = 0.13')).toBeVisible()
    await shot('written-over')
    await shownFile(page).getByRole('button', { name: '放回去' }).click()
    await expect(line(page, 'tax = 0.06')).toBeVisible()
    expect(disk('src/tax.ts')).toContain('0.13')
    await page.keyboard.press('ControlOrMeta+s')
    await expect(status(page)).toBeVisible({ timeout: 15_000 })
    expect(disk('src/tax.ts')).toBe('export const tax = 0.06\nexport const free = []\n')
  })

  await test.step('文件不在了：草稿留着，树上仍有它一行，能另存到别处', async () => {
    await clickEnd(page, 'free = []')
    await page.keyboard.type(' // 免税')
    rmSync(join(shop, 'src/tax.ts'))
    await page.evaluate("window.dispatchEvent(new Event('focus'))")
    await expect(notice(page)).toContainText('这个文件不在了，可能改了名', { timeout: 15_000 })
    await tab(page, '文件').click()
    const row = side(page).getByRole('treeitem', { name: /^tax\.ts/u })
    await expect(row).toContainText('文件没了，草稿还在', { timeout: 15_000 })
    await shot('only-a-draft-is-left')
    await row.click()
    await shownFile(page).getByRole('button', { name: '另存到…' }).click()
    const path = side(page).getByRole('textbox', { name: '存在哪个路径' })
    await expect(path).toHaveValue('src/tax.ts')
    await path.fill('src/cart.ts')
    await path.press('Enter')
    await expect(side(page).getByText('src/cart.ts 已经有了，换个名字')).toBeVisible()
    await shot('elsewhere')
    await path.fill('rules/tax.ts')
    await path.press('Enter')
    await expect(shownFile(page).locator('.omne-preview-name')).toHaveText('tax.tsrules/tax.ts', {
      timeout: 15_000,
    })
    await expect(status(page)).toHaveText('存上了')
    expect(disk('rules/tax.ts')).toBe('export const tax = 0.06\nexport const free = [] // 免税\n')
    await shot('put-elsewhere')
  })

  const answers = (choice: number) =>
    app.evaluate(({ dialog }, chosen) => {
      const asked: string[] = []
      Reflect.set(globalThis, 'askedToLeave', asked)
      dialog.showMessageBoxSync = ((_window: unknown, options: { message: string }) => {
        asked.push(options.message)
        return chosen
      }) as typeof dialog.showMessageBoxSync
    }, choice)
  const asked = () => app.evaluate(() => Reflect.get(globalThis, 'askedToLeave') as string[])

  await test.step('这台设备还在收刚打的字时重新载入：收下了才载入，一句不问，字一个不少', async () => {
    await answers(0)
    await page.evaluate(SLOW_TO_TAKE)
    await clickEnd(page, 'free = []')
    await page.keyboard.type(' slowly')
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find(each => each.webContents.getURL().startsWith('omne-app:') && each.isVisible())
        ?.webContents.reload(),
    )
    await page.waitForTimeout(500)
    await expect(line(page, 'free = []')).toContainText(' slowly')
    await expect
      .poll(() => page.evaluate("'isSlowToTake' in window").catch(() => true), { timeout: 30_000 })
      .toBe(false)
    expect(await asked()).toEqual([])
    await page.locator('.omne-session-item').first().click({ timeout: 30_000 })
    await page.getByRole('button', { name: 'Agent', exact: true }).click()
    await openFrom(page, 'rules', 'tax.ts')
    await expect(line(page, 'free = []')).toHaveText('export const free = [] // 免税 slowly', {
      timeout: 30_000,
    })
    await page.keyboard.press('ControlOrMeta+s')
    await expect(status(page)).toHaveText('存上了', { timeout: 15_000 })
  })

  await test.step('没存的改动只在这个窗口里时，退出之前问一次：先不关就什么都还在，关掉才退出', async () => {
    await page.evaluate(
      "IDBObjectStore.prototype.put = () => { throw new DOMException('full', 'QuotaExceededError') }",
    )
    await clickEnd(page, 'free = []')
    await page.keyboard.type('!')
    await expect(status(page)).toHaveText('没存的改动只在这个窗口里', { timeout: 15_000 })
    const quits = () => app.evaluate(({ app: self }) => self.quit())
    await answers(0)
    await quits()
    await expect.poll(asked).toEqual([expect.stringContaining('没存的改动只在这个窗口里')])
    await page.waitForTimeout(500)
    await expect(line(page, 'free = []')).toHaveText('export const free = [] // 免税 slowly!')
    await page.keyboard.press('ControlOrMeta+s')
    await expect(status(page)).toHaveText('存上了', { timeout: 15_000 })
    expect(disk('rules/tax.ts')).toContain('// 免税 slowly!')
    await page.keyboard.type('?')
    await expect(status(page)).toHaveText('没存的改动只在这个窗口里', { timeout: 15_000 })
    await answers(1)
    const exited = new Promise<void>(resolve => app.once('close', () => resolve()))
    await quits().catch(() => undefined)
    await exited
  })
})
