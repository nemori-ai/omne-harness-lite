// What an agent does to a note of a vault, seen beside the session: it looks first, renames, and the note on show follows.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Asked } from '../../../harness-server/src/lab/model-gateway/asked.ts'
import { createToolsRecovery } from '../../../harness-server/tests/support/tools-flow.ts'
import { freshRows, rowOf, say, shownFile, side, tab } from '../workspace-side.ts'
import { calling, pageStand, saying } from './in-page.ts'

const TITLE = 'Obsidian 库'
const OLD = '定价规则'
const NEW = '价格怎么算'
const FILES = {
  'docs/.obsidian/app.json': '{}',
  [`docs/${OLD}.md`]: `# ${OLD}\n\n先减优惠，再加税。\n`,
  'docs/退货流程.md': `# 退货流程\n\n按[[${OLD}]]原路退。\n`,
  'docs/促销日历.md': `# 促销日历\n\n先看[[${OLD}|当天的价格]]。\n`,
  'README.md': `规矩见 [这一篇](docs/${encodeURIComponent(OLD)}.md)。\n`,
}

let shop = ''
const text = (path: string) => readFileSync(join(shop, path), 'utf8')

const execute = (note: string) => ({
  command: 'execute',
  intent: '看谁链过来',
  params: { name: 'vault__backlinks', command: 'run', arguments: { note } },
})
const STEPS: readonly (readonly [tool: string, args: object])[] = [
  ['Tools', execute(OLD)],
  [
    'Files',
    {
      command: 'move',
      intent: '改名',
      params: { path: `docs/${OLD}.md`, target: `docs/${NEW}.md` },
    },
  ],
  [
    'Files',
    {
      command: 'patch',
      intent: '改链接',
      params: {
        edits: [
          { path: 'docs/退货流程.md', old_text: `[[${OLD}`, new_text: `[[${NEW}` },
          { path: 'docs/促销日历.md', old_text: `[[${OLD}`, new_text: `[[${NEW}` },
          { path: `docs/${NEW}.md`, old_text: `# ${OLD}`, new_text: `# ${NEW}` },
        ],
      },
    },
  ],
  ['Tools', execute(OLD)],
]

/** A slow call is first told as still on its way, and is read on as it says. */
const PENDING = /^\{"(?:state|kind)":"(?:pending|association-unknown)"/u
const readOn = createToolsRecovery()
let answers: readonly string[] = []
function scripted(asked: Asked) {
  const { model, said } = asked
  const at = said.findLastIndex(each => each.from === 'person')
  if (said[at]?.text.includes('改名叫') !== true) return saying(model, '好。')
  const tools = said.slice(at + 1).filter(each => each.from === 'tool')
  const given = tools.map(each => each.text)
  const reading = readOn(tools.at(-1))
  if (reading !== undefined) return calling(model, `call-${String(given.length)}`, 'Tools', reading)
  answers = given.filter(each => !PENDING.test(each))
  const step = STEPS[answers.length]
  if (step === undefined) return saying(model, '改好了。README 里还有一处指着旧名字，没有动。')
  return calling(model, `call-${String(given.length)}`, step[0], step[1])
}

let stand: Awaited<ReturnType<typeof pageStand>>
test.beforeAll(async () => {
  shop = join(realpathSync(mkdtempSync(join(tmpdir(), 'stock-renaming-'))), 'shop')
  for (const [path, words] of Object.entries(FILES)) {
    mkdirSync(dirname(join(shop, path)), { recursive: true })
    writeFileSync(join(shop, path), words)
  }
  stand = await pageStand(scripted)
})
test.afterAll(async () => {
  await stand?.stop()
  rmSync(join(shop, '..'), { recursive: true, force: true })
})

test('让它给一篇笔记改名：它先查再动手，不出卡片；右边开着的那一篇跟到新名字，链接是通的', async () => {
  const { page, context } = await stand.signedIn('renaming')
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
  const docs = rowOf(page, 'docs')
  await docs.click()
  await docs.getByRole('button', { name: '按知识库看', exact: true }).click()
  const title = docs.getByRole('button', { name: TITLE, exact: true })
  await expect(title).toHaveAttribute('data-in-effect', 'true', { timeout: 30_000 })
  await title.click()
  const shown = shownFile(page)
  const note = shown.getByRole('article')
  const backs = shown.getByRole('region', { name: '链到这一篇的' })
  await shown.getByRole('button', { name: '全部笔记' }).click()
  await shown.getByRole('option', { name: OLD }).click()
  await expect(shown.getByText(`docs/${OLD}.md`, { exact: true })).toBeVisible()
  await expect(backs.getByRole('button')).toHaveCount(2)

  await test.step('发一句，它先查谁链过来，没有卡片', async () => {
    await say(page, `「${OLD}」改名叫「${NEW}」。`)
    await expect(page.locator('.omne-message[data-role=assistant]').last()).toContainText(
      '改好了',
      { timeout: 90_000 },
    )
    expect(answers[0]).toContain(`2 notes link to docs/${OLD}.md. Every one of the 3 notes`)
    expect(answers[3]).toContain('and no link to that name. Every one of the 3 notes')
    expect(answers[3]).toContain(encodeURIComponent(OLD))
    await expect(page.getByRole('button', { name: /放行|允许/u })).toHaveCount(0)
  })

  await test.step('右边还是那一个标签，头、标题、反链都跟到新名字；树上三个文件带「刚改」', async () => {
    await expect(shown.getByText(`docs/${NEW}.md`, { exact: true })).toBeVisible()
    await expect(note.getByRole('heading', { name: NEW })).toBeVisible()
    await expect(side(page).getByRole('tab')).toHaveCount(1)
    await expect(backs.getByRole('button', { name: '退货流程' })).toContainText(`按${NEW}原路退。`)
    await tab(page, '文件').click()
    await expect(freshRows(page)).toHaveText(['促销日历.md', `${NEW}.md`, '退货流程.md'], {
      timeout: 20_000,
    })
    for (const path of ['docs/退货流程.md', 'docs/促销日历.md'])
      expect(text(path)).not.toContain(OLD)
    expect(text('README.md')).toBe(FILES['README.md'])
  })

  await test.step('点反链过去，点里面的链接回来，都在同一个标签里', async () => {
    await tab(page, '预览').click()
    await backs.getByRole('button', { name: '退货流程' }).click()
    await expect(shown.getByText('docs/退货流程.md', { exact: true })).toBeVisible()
    await note.getByRole('link', { name: NEW, exact: true }).click()
    await expect(shown.getByText(`docs/${NEW}.md`, { exact: true })).toBeVisible()
    await shown.getByRole('button', { name: '回到上一篇' }).click()
    await expect(shown.getByText('docs/退货流程.md', { exact: true })).toBeVisible()
    await expect(side(page).getByRole('tab')).toHaveCount(1)
  })
})
