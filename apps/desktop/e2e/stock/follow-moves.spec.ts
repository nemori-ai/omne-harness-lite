// Whoever gives a file another name, what is open beside the session goes there with it, and so do the words that are not saved.
import { execFileSync } from 'node:child_process'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { code, rowOf, say, shownFile, side, tab } from '../workspace-side.ts'
import { calling, pageStand, saying } from './in-page.ts'

const WAYS = ['Files', 'mv', 'git mv', '别的程序'] as const
type Way = (typeof WAYS)[number]
const GONE = /不在了|认出它去了哪里/u
const file = (way: Way, what: string) => `${what}-${String(WAYS.indexOf(way))}`

let shop = ''
let asked: Readonly<{ tool: string; args: object }> | null = null
let turns = 0
let stand: Awaited<ReturnType<typeof pageStand>>
const at = (path: string) => join(shop, path)
const words = (path: string) => readFileSync(at(path), 'utf8')

test.beforeAll(async () => {
  shop = join(realpathSync(mkdtempSync(join(tmpdir(), 'stock-moves-'))), 'shop')
  const put = (path: string, text: string) => {
    mkdirSync(dirname(at(path)), { recursive: true })
    writeFileSync(at(path), text)
  }
  put('docs/.obsidian/app.json', '{}')
  put('.omne/workspace.json', '{ "conventions": { "docs": "obsidian-vault" } }\n')
  for (const way of WAYS) {
    put(`plain/${file(way, 'seen')}.ts`, `export const seen = '${way}'\n`)
    put(`plain/${file(way, 'typed')}.ts`, `export const typed = '${way}'\n`)
    put(`docs/${file(way, '篇')}.md`, `# ${file(way, '篇')}\n\n${way} 改的\n`)
  }
  put('plain/deep/inner.ts', 'export const inner = 1\n')
  const git = (...given: string[]) =>
    execFileSync('git', [
      '-C',
      shop,
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@example.org',
      ...given,
    ])
  git('init', '-q')
  git('add', '-A')
  git('commit', '-qm', 'first')
  stand = await pageStand(({ model, said }) => {
    const from = said.findLastIndex(each => each.from === 'person')
    const isAnswered = said.slice(from + 1).some(each => each.from === 'tool')
    return asked === null || isAnswered
      ? saying(model, `第 ${String(turns)} 次改好了。`)
      : calling(model, `call-${String(said.length)}`, asked.tool, asked.args)
  })
})
test.afterAll(async () => {
  await stand?.stop()
  rmSync(join(shop, '..'), { recursive: true, force: true })
})

/** `then`: changed in the same command, as whoever renames a note changes its title. */
async function moves(page: Page, way: Way, from: string, to: string, then?: string) {
  if (way === '别的程序') {
    renameSync(at(from), at(to))
    if (then !== undefined) writeFileSync(at(to), then)
    await page.evaluate("window.dispatchEvent(new Event('focus'))")
    return
  }
  const writing = then === undefined ? '' : `\ncat > '${to}' <<'END'\n${then}END`
  asked =
    way === 'Files'
      ? {
          tool: 'Files',
          args: { command: 'move', intent: '改名', params: { path: from, target: to } },
        }
      : {
          tool: 'Shell',
          args: {
            command: 'execute',
            intent: '改名',
            params: { script: `${way} '${from}' '${to}'${writing}` },
          },
        }
  turns += 1
  await say(page, `第 ${String(turns)} 次改名。`)
  await expect(page.locator('.omne-message[data-role=assistant]').last()).toContainText(
    `第 ${String(turns)} 次改好了`,
    { timeout: 60_000 },
  )
}

test('四种改法，普通标签、没存的字与库的画法都跟到新名字；目录改名与只改大小写也跟', async () => {
  const { page, context } = await stand.signedIn('moves')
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
  const title = docs.getByRole('button', { name: /知识库|Obsidian 库|obsidian-vault/u }).first()
  await title.click()
  await docs.getByRole('button', { name: '装上' }).click()
  await expect(title).toHaveAttribute('data-in-effect', 'true', { timeout: 60_000 })
  await rowOf(page, 'plain').click()
  const shown = shownFile(page)
  const opens = async (name: string) => {
    await tab(page, '文件').click()
    await rowOf(page, name).click()
    await expect(shown).toContainText(name)
  }
  const isAt = async (path: string) => {
    await expect(shown).toContainText(path, { timeout: 20_000 })
    await expect(shown).not.toContainText(GONE)
  }
  const closes = () => side(page).getByRole('button', { name: '关闭' }).first().click()

  for (const way of WAYS) {
    await test.step(`${way}：开着的普通标签`, async () => {
      const [from, to] = [file(way, 'seen'), `${file(way, 'seen')}-new`]
      await opens(`${from}.ts`)
      await moves(page, way, `plain/${from}.ts`, `plain/${to}.ts`)
      await isAt(`plain/${to}.ts`)
      await closes()
    })
    await test.step(`${way}：有没存的字，跟过去之后存得上`, async () => {
      const [from, to] = [file(way, 'typed'), `${file(way, 'typed')}-new`]
      await opens(`${from}.ts`)
      await code(page).click()
      await page.keyboard.press('ControlOrMeta+Home')
      await page.keyboard.type('// 我的字 ')
      await moves(page, way, `plain/${from}.ts`, `plain/${to}.ts`)
      await isAt(`plain/${to}.ts`)
      await expect(code(page)).toContainText('// 我的字')
      await code(page).click()
      await page.keyboard.press('ControlOrMeta+s')
      await expect
        .poll(() => words(`plain/${to}.ts`))
        .toBe(`// 我的字 export const typed = '${way}'\n`)
      await closes()
    })
    await test.step(`${way}：库的画法，同时改了标题`, async () => {
      const [from, to] = [file(way, '篇'), `${file(way, '篇')}（新）`]
      await tab(page, '文件').click()
      await title.click()
      await shown.getByRole('button', { name: '全部笔记' }).click()
      await shown.getByRole('option', { name: from }).click()
      await expect(shown.getByText(`docs/${from}.md`, { exact: true })).toBeVisible()
      // Nobody can tell where a file went that was gone before it was read.
      await expect(shown.getByRole('article')).toBeVisible()
      const retitled = way === 'Files' ? undefined : `# ${to}\n\n${way} 改的\n`
      await moves(page, way, `docs/${from}.md`, `docs/${to}.md`, retitled)
      await isAt(`docs/${to}.md`)
      await expect(shown.getByRole('article')).toContainText(`${way} 改的`)
      await closes()
    })
  }

  await test.step('目录改名，里面开着的跟过去；再只改大小写', async () => {
    await tab(page, '文件').click()
    await rowOf(page, 'deep').click()
    await opens('inner.ts')
    await moves(page, 'mv', 'plain/deep', 'plain/deeper')
    await isAt('plain/deeper/inner.ts')
    await moves(page, '别的程序', 'plain/deeper/inner.ts', 'plain/deeper/Inner.ts')
    await isAt('plain/deeper/Inner.ts')
  })
})
