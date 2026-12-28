// Three lines of work in copies of one repository, on the page of the app and a real server with a scripted model: they
// clash, fail the check, come in, are taken out and put back.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import type { Asked } from '../../../harness-server/src/lab/model-gateway/asked.ts'
import { say, side, tab } from '../workspace-side.ts'
import { callingAll, pageStand, saying, unaskedSession, type Called } from './in-page.ts'

const CART = `import { format } from './format.ts'

export function due(cart, coupon) {
  const sum = cart.reduce((all, { price }) => all + price, 0)
  return sum
}

export function bill(cart, coupon) {
  const total = due(cart, coupon)
  return { total, says: format(total) }
}
`
const PAID = `  const off = coupon ? coupon.off : 0
  const paid = Math.max(0, sum - off)
`
/** What a project would test: what is paid is what every line reckons with, once the coupon is in. */
const CHECK = `all=0; failed=0
holds() {
  all=$((all + 1))
  if grep -qF "$2" src/cart.ts; then echo "ok $1"; else echo "not ok $1"; failed=$((failed + 1)); fi
}
holds '合计算得出' 'return { total'
if [ -f src/coupon.ts ]; then
  holds '优惠不减成负数' 'Math.max(0, sum - off)'
  [ -f src/shipping.ts ] && holds '运费按折后的钱算' 'paid + (paid > 99'
  [ -f src/tax.ts ] && holds '税按折后的钱算' 'tax: total / 10'
fi
echo "$all 条里 $failed 条没过"
[ "$failed" = 0 ]
`
const FILES = {
  'src/cart.ts': CART,
  'src/format.ts': 'export const format = total => String(total)\n',
  'check.sh': CHECK,
  '.omne/workspace.json': JSON.stringify({ copies: { check: 'sh check.sh' } }),
}

const files = (id: string, command: string, params: object): Called => ({
  id,
  name: 'Files',
  args: { command, intent: String(id.split('|')[1]), params },
})
const edit = (says: string, from: string, to: string): Called =>
  files(`edit|${says}`, 'edit', { path: 'src/cart.ts', old_text: from, new_text: to })
const create = (path: string, text: string): Called =>
  files(`write|写 ${path}`, 'write', { path, text, mode: 'create' })
const shell = (says: string, script: string): Called => ({
  id: `shell|${says}`,
  name: 'Shell',
  args: { command: 'execute', intent: says, params: { script } },
})
const LOOKS = '看一眼改了哪些'
const LOOK = shell(LOOKS, 'sleep 1; ls src')
const READ = files('read|看 cart.ts', 'read', { path: 'src/cart.ts' })

/** What the agent of each line does, reply by reply; one that names a gate is not made before that opens. What is new in
 *  the source comes into a copy before a step of its agent when there is time, so until it is told one goes on looking. */
type Reply = Readonly<{
  looks?: Readonly<{ gate: string; until: RegExp }>
  gate?: string
  calls: readonly Called[]
}>
const LINES: Readonly<Record<string, readonly Reply[]>> = {
  优惠券: [
    { calls: [READ] },
    {
      calls: [
        edit('加上优惠', '  return sum\n', `${PAID}  return paid\n`),
        create('src/coupon.ts', 'export const TEN = { off: 10 }\n'),
      ],
    },
    { gate: '优惠券做完', calls: [] },
  ],
  运费: [
    { calls: [READ] },
    {
      calls: [
        edit('改 cart.ts 第 5 行', '  return sum\n', '  return sum + (sum > 99 ? 0 : 8)\n'),
        create('src/shipping.ts', 'export const FREE_FROM = 99\n'),
      ],
    },
    {
      looks: { gate: '运费接着做', until: /^The source changed where you changed it too: /mu },
      gate: '运费做完',
      calls: [],
    },
    {
      gate: '运费返工',
      calls: [
        create(
          'both.ts',
          CART.replace('  return sum\n', `${PAID}  return paid + (paid > 99 ? 0 : 8)\n`),
        ),
        shell('两边的意思合到一起', 'mv both.ts src/cart.ts'),
      ],
    },
    { calls: [] },
  ],
  税: [
    { calls: [READ] },
    {
      calls: [
        edit(
          '账单里写上税',
          '  return { total, says: format(total) }',
          '  return { total, tax: due(cart) / 10, says: format(total) }',
        ),
        create('src/tax.ts', 'export const RATE = 0.1\n'),
      ],
    },
    {
      looks: { gate: '税接着做', until: /were changed by others since/u },
      gate: '税做完',
      calls: [],
    },
    { gate: '税返工', calls: [edit('改成按折后算', 'due(cart) / 10', 'total / 10')] },
    { calls: [] },
  ],
}
const NAMES = Object.keys(LINES)

const opened = new Map<string, () => void>()
const waited = new Map<string, Promise<void>>()
const gateOf = (name: string): Promise<void> => {
  const known = waited.get(name)
  if (known !== undefined) return known
  const gate = new Promise<void>(open => opened.set(name, open))
  waited.set(name, gate)
  return gate
}
const open = (name: string): void => {
  void gateOf(name)
  opened.get(name)?.()
}

const TOGETHER = '优惠券、运费、税，分三路一起做。'
const dispatches: readonly Called[] = NAMES.map((name, at) => ({
  id: `dispatch_${String(at)}`,
  name: 'Agents',
  args: {
    command: 'dispatch',
    intent: `${name}单独做一路`,
    params: {
      mode: 'delegate',
      agent: 'general-purpose',
      name,
      isolated: true,
      instruction: `LINE ${name} END`,
    },
  },
}))

/** The model of everybody here: an agent of a line does the next of its replies, whoever sent them out the rest. */
async function answered({ model, said, transcript }: Asked) {
  const [, line] = /LINE (\S+) END/u.exec(said.find(each => each.from === 'work')?.text ?? '') ?? []
  if (line === undefined) {
    const isAsked = said.some(each => each.from === 'person' && each.text.includes(TOGETHER))
    const isSent = transcript.includes('dispatch_0')
    return isAsked && !isSent
      ? callingAll(model, dispatches, '好，三路各做各的。')
      : saying(model, '知道了。')
  }
  const turns = said.filter(each => each.from === 'assistant')
  const reply =
    LINES[line]?.[
      turns.filter(({ calls }) => !calls.some(({ arguments: args }) => args.includes(LOOKS))).length
    ]
  const { looks, gate, calls = [] } = reply ?? {}
  const isLooking = looks !== undefined && !looks.until.test(transcript)
  const waits = isLooking ? looks.gate : gate
  if (waits !== undefined) await gateOf(waits)
  const next = isLooking ? [LOOK] : calls
  if (next.length === 0) return saying(model, `${line}做好了。`)
  return callingAll(
    model,
    next.map(({ id, ...call }, at) => ({
      ...call,
      id: `${id.split('|')[0] ?? ''}_${String(turns.length)}_${String(at)}`,
    })),
  )
}

let base = ''
let shop = ''
let stand: Awaited<ReturnType<typeof pageStand>>
const at = (path: string) => join(shop, path)
const cart = () => readFileSync(at('src/cart.ts'), 'utf8')
const git = (...args: string[]) => execFileSync('git', ['-C', shop, ...args], { encoding: 'utf8' })

test.beforeAll(async () => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'stock-lines-')))
  shop = join(base, 'shop')
  for (const [name, text] of Object.entries(FILES)) {
    mkdirSync(dirname(at(name)), { recursive: true })
    writeFileSync(at(name), text)
  }
  git('init', '-q', '-b', 'main')
  git('add', '-A')
  git('-c', 'user.name=t', '-c', 'user.email=t@example.org', 'commit', '-qm', 'first')
  writeFileSync(at('notes.md'), '人自己写的，没有提交\n')
  stand = await pageStand(answered, undefined, 4)
})
test.afterAll(async () => {
  for (const name of waited.keys()) open(name)
  await stand?.stop()
  rmSync(base, { recursive: true, force: true })
})

const LONG = { timeout: 90_000 }
const lane = (page: Page, name: string) =>
  side(page)
    .getByRole('list', { name: '从 shop 分出去的几路' })
    .getByRole('listitem')
    .filter({ has: page.locator('.omne-lane-name', { hasText: new RegExp(`^${name}$`, 'u') }) })
const word = (page: Page, name: string) => lane(page, name).locator('.omne-lane-word')
const landing = (page: Page, name: string) =>
  side(page)
    .locator('.workspace-landing')
    .filter({ has: page.locator('strong', { hasText: name }) })
const inTalk = (page: Page, name: string) =>
  page.locator('.workspace-crew-line').filter({ hasText: name })
const told = (page: Page, words: string) =>
  page.locator('.omne-marker').filter({ hasText: `agent 感知到：${words}` })

test('三路一起做：撞上、没过检查都自己改好再合进来，合进来的退得了也要得回来', async () => {
  test.setTimeout(480_000)
  const { page, context } = await stand.signedIn('isolated-lines')
  const shots = process.env['OMNE_SHOTS'] ?? test.info().outputPath('.')
  const shot = async (name: string) => {
    await page.waitForTimeout(700)
    await page.screenshot({ path: join(shots, `${name}.png`) })
  }
  const { clients, tenant } = await stand.clientsOf(context)
  const registered = await clients.workspace.register({ tenant, operation: 'shop', address: shop })
  expect(registered.outcome).toBe('succeeded')
  await page.reload()
  await page.getByRole('button', { name: '新会话的工作区' }).click()
  await page.getByRole('option', { name: /shop/u }).click()
  await page.getByRole('button', { name: /新建会话/u }).click()
  await expect(page.getByRole('heading', { name: '正在建会话' })).toHaveCount(0, LONG)
  await unaskedSession(clients, tenant)
  await page.locator('.omne-session-bar').getByRole('button', { name: '展开侧边区' }).click()
  await tab(page, '文件').click()

  await test.step('1 一口气交代三件事', async () => {
    await shot('1-还没派')
    await say(page, TOGETHER)
    await expect(page.locator('.workspace-crew-line')).toHaveCount(3, LONG)
  })

  await test.step('2 三路各有一份：对话里三行，「改动」里三条路', async () => {
    for (const name of NAMES) await expect(word(page, name)).toHaveText('在做', LONG)
    await expect(lane(page, '税')).toContainText('写 src/tax.ts', LONG)
    await expect(inTalk(page, '税')).toContainText('写 src/tax.ts', LONG)
    expect(cart()).toBe(CART)
    await shot('2-三路在做')
  })

  await test.step('3 优惠券先做完，合进来', async () => {
    open('优惠券做完')
    await expect(landing(page, '优惠券')).toContainText('验过', LONG)
    await expect(word(page, '优惠券')).toHaveText('合进来了', LONG)
    await expect(inTalk(page, '优惠券')).toContainText('合进来了', LONG)
    expect(cart()).toContain('return paid')
    await shot('3-优惠券合进来')
  })

  await test.step('4 底下变了，另外两路知道', async () => {
    open('运费接着做')
    open('税接着做')
    await expect(lane(page, '税')).toContainText('优惠券改的', LONG)
    await expect(lane(page, '运费')).toContainText('撞着优惠券', LONG)
    await shot('4-带进另两路')
  })

  await test.step('5 运费撞上', async () => {
    open('运费做完')
    await expect(word(page, '运费')).toHaveText('返工', LONG)
    await expect(lane(page, '运费')).toContainText('和优惠券撞上了')
    await expect(side(page).getByText('运费撞着的地方')).toBeVisible(LONG)
    await expect(inTalk(page, '运费')).toContainText('返工')
    expect(cart()).not.toContain('99')
    await shot('5-运费撞上')
  })

  await test.step('6 它自己返工，再合', async () => {
    open('运费返工')
    await expect(landing(page, '运费')).toContainText('验过', LONG)
    await expect(side(page).getByText('运费撞着的地方，解成了这样')).toBeVisible(LONG)
    expect(cart()).toContain('return paid + (paid > 99 ? 0 : 8)')
    await shot('6-运费合进来')
  })

  await test.step('7 税合起来没过，自己改好', async () => {
    open('税做完')
    await expect(lane(page, '税')).toContainText('检查没过', LONG)
    expect(cart()).not.toContain('tax')
    await shot('7-税返工')
    await lane(page, '税').getByRole('button', { name: '看原话' }).click()
    await expect(lane(page, '税').locator('pre')).toContainText('not ok 税按折后的钱算')
    await shot('7b-看原话')
    open('税返工')
    await expect(landing(page, '税')).toContainText('验过', LONG)
    expect(execFileSync('sh', ['check.sh'], { cwd: shop, encoding: 'utf8' })).toContain('0 条没过')
    await expect(word(page, '税')).toHaveText('合进来了', LONG)
    await shot('8-税合进来')
  })

  await test.step('8 点开运费那一条，只看见它带来的', async () => {
    await landing(page, '运费')
      .getByRole('button', { name: /^运费/u })
      .click()
    const shown = side(page).locator('.workspace-landing-changes')
    await expect(shown.locator('.cm-changedLine')).not.toHaveCount(0, LONG)
    await expect(shown).toContainText('99')
    await expect(shown.locator('.cm-changedLine')).not.toContainText(['coupon.off'])
    await shot('8b-点开运费')
    await tab(page, '文件').click()
  })

  await test.step('9 退回运费，再要回来', async () => {
    const row = landing(page, '运费')
    await row.getByRole('button', { name: '退回「运费」' }).click()
    await expect(row).toContainText('退回了', LONG)
    expect(cart()).not.toContain('99')
    expect(cart()).toContain('tax: total / 10')
    const undone = told(page, '你退回了「运费」，')
    await expect(undone).toHaveCount(1, LONG)
    await undone.getByRole('button', { name: '你退回了「运费」，2 个文件变了' }).click()
    const files = page.locator('.omne-told-rest').getByRole('listitem')
    await expect(files).toHaveCount(2)
    expect((await files.allTextContents()).toSorted()).toEqual(['src/cart.ts', 'src/shipping.ts'])
    await page.getByRole('button', { name: '回到末尾' }).click()
    await shot('9-运费退回')
    await row.getByRole('button', { name: '再要回来「运费」' }).click()
    await expect(row.getByRole('button', { name: '退回「运费」' })).toBeVisible(LONG)
    await expect(row).not.toContainText('退回了')
    expect(cart()).toContain('99')
    await expect(told(page, '你把「运费」要回来了，')).toHaveCount(1, LONG)
    await expect(told(page, '你退回了「运费」，')).toHaveCount(1)
    await shot('9b-再要回来')
    expect(readFileSync(at('notes.md'), 'utf8')).toBe('人自己写的，没有提交\n')
  })

  await test.step('把运费那一条指给 agent，从那句话里点回去', async () => {
    await landing(page, '运费').hover()
    await landing(page, '运费').getByRole('button', { name: '把「运费」指给 agent' }).click()
    await page.keyboard.type('这一条看过了')
    await page.getByRole('button', { name: '发送' }).click()
    await page.getByRole('button', { name: '打开 运费' }).click(LONG)
    await expect(side(page).locator('.workspace-landing-changes')).toContainText('99', LONG)
    await shot('9c-指给agent')
    await tab(page, '文件').click()
  })

  await test.step('副本列在「工作区」页里，挑工作区时不出现', async () => {
    await page.getByRole('button', { name: '新会话的工作区' }).click()
    await expect(page.getByRole('option', { name: /shop/u })).toHaveCount(1)
    await page.keyboard.press('Escape')
    await page.getByRole('link', { name: '工作区', exact: true }).click()
    await page.getByRole('button', { name: /shop/u }).last().click()
    await expect(page.locator('.workspace-copy')).toHaveCount(3, LONG)
    await expect(page.locator('.workspace-instance-address')).toHaveCount(1)
    await shot('10-工作区页')
  })
})
