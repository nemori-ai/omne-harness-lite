import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { signUp } from './desk.ts'
import { expect, HOLD_MARKER, REPLY, test } from './desktop.ts'

// A person changes where the session works without leaving the keyboard: a key, two letters, Enter. The transcript
// says from where on it holds, a new session starts in the same place, and a directory nobody registered is as near.
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

test.use({ startupTimeoutMs: 180_000 })
test.setTimeout(300_000)

/** Three projects beside one another, each a directory no workspace was made of. */
function projects(): Readonly<Record<'shop' | 'returns-admin' | 'docs-site', string>> {
  const work = realpathSync(mkdtempSync(join(tmpdir(), 'work-')))
  const project = (name: string): string => {
    const directory = join(work, name)
    mkdirSync(directory)
    writeFileSync(join(directory, 'README.md'), `# ${name}\n`)
    return directory
  }
  return {
    shop: project('shop'),
    'returns-admin': project('returns-admin'),
    'docs-site': project('docs-site'),
  }
}

const composer = (page: Page) => page.getByRole('textbox', { name: '输入消息' })
const line = (page: Page) => page.locator('.omne-attached')
const words = (page: Page) => page.getByRole('combobox', { name: '换或挂工作区' })
const marked = (page: Page): Locator => page.locator('.omne-place-list [data-selected=true]')
const waiting = (page: Page) => page.locator('.omne-session-work-line')
const mark = (page: Page, text: string) => page.locator('.omne-marker', { hasText: text })

/** Mod+O, the words, Enter once the row the person means is the marked one. */
async function change(page: Page, sought: string, name: string): Promise<void> {
  await page.keyboard.press(`${MOD}+o`)
  await expect(words(page)).toBeFocused()
  await page.keyboard.type(sought)
  await expect(marked(page)).toContainText(name)
  await page.keyboard.press('Enter')
  await expect(composer(page)).toBeFocused()
}

/** Where it stands once the change was answered: the line shows where it goes before that. */
async function settled(page: Page, name: string): Promise<void> {
  await expect(line(page)).toHaveText(name)
  await expect(line(page)).not.toHaveAttribute('aria-busy', { timeout: 30_000 })
  await expect(line(page)).toHaveText(name)
}

test('只用键盘换工作区：打两个字母回车就换过去，对话里写明从哪起，新会话带着它；没登记过的目录选了就能用', async ({
  launchApp,
}, testInfo) => {
  const work = projects()
  const { app, page } = await launchApp()
  await signUp(page)
  const shot = (name: string) =>
    page.screenshot({ path: testInfo.outputPath(`${name}.png`), animations: 'disabled' })

  await test.step('a new session works without a workspace, and the line says so', async () => {
    await page.keyboard.press(`${MOD}+n`)
    await expect(composer(page)).toBeFocused({ timeout: 90_000 })
    await expect(line(page)).toHaveText('不选工作区')
    await page.keyboard.type('你好')
    await page.keyboard.press('Enter')
    await expect(page.locator('.omne-message[data-role=assistant]')).toContainText(REPLY, {
      timeout: 60_000,
    })
    await shot('1-none')
  })

  await test.step('the path of a directory nobody registered is one Enter away', async () => {
    await change(page, work['returns-admin'], '用这个目录')
    await settled(page, 'returns-admin')
    await change(page, work.shop, '用这个目录')
    await settled(page, 'shop')
    await expect(mark(page, '从这里起在 shop 里干')).toBeVisible()
  })

  await test.step('two letters and Enter while a turn runs: the words half written stay, and it says when it holds', async () => {
    await page.keyboard.type(HOLD_MARKER)
    await expect(composer(page)).toHaveValue(HOLD_MARKER)
    await page.keyboard.press('Enter')
    await expect(page.getByRole('button', { name: '停止' })).toBeVisible({ timeout: 30_000 })
    await page.keyboard.type('这句排着')
    await page.keyboard.press('Enter')
    await expect(waiting(page)).toHaveText('还有 1 句话排着没处理', { timeout: 30_000 })
    await page.keyboard.type('写到一半')
    await page.keyboard.press(`${MOD}+o`)
    await expect(words(page)).toBeFocused()
    await expect(marked(page)).toContainText('returns-admin')
    await expect(page.locator('.omne-place-foot')).toContainText('排着的 1 句会在新的工作区里做')
    await shot('2-picker')
    await page.keyboard.type('re')
    await expect(marked(page)).toContainText('returns-admin')
    await shot('3-two-letters')
    await page.keyboard.press('Enter')
    await page.keyboard.type('，接着写')
    await expect(composer(page)).toHaveValue('写到一半，接着写')
    await settled(page, 'returns-admin')
    await expect(page.locator('.omne-session-item').first()).toContainText('returns-admin')
    await expect(mark(page, '从这里起在 returns-admin 里干，从下一步起')).toBeVisible()
    await expect(waiting(page)).toHaveText('还有 1 句话排着没处理，会在新的工作区里做')
    await shot('4-moved')
    await page.emulateMedia({ colorScheme: 'dark' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await shot('4-moved-dark')
    await page.emulateMedia({ colorScheme: 'light' })
  })

  await test.step('a new session starts where the last one was put', async () => {
    await page.keyboard.press(`${MOD}+n`)
    await expect(line(page)).toHaveText('returns-admin', { timeout: 90_000 })
    await expect(page.locator('.omne-sessions-new-place')).toHaveText('returns-admin')
    await shot('5-new-session')
  })

  await test.step('选一个目录… asks this machine, and one press does the whole of it', async () => {
    await app.evaluate(({ dialog }, directory) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [directory] })
    }, work['docs-site'])
    await page.keyboard.press(`${MOD}+o`)
    await expect(words(page)).toBeFocused()
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('ArrowUp')
    await expect(marked(page)).toContainText('选一个目录…')
    await shot('6-directory')
    await page.keyboard.press('Enter')
    await settled(page, 'docs-site')
    await expect(mark(page, '从这里起在 docs-site 里干')).toBeVisible()
    await shot('7-registered')
  })

  await test.step('in the smallest window the whole picker is still inside it', async () => {
    await app.evaluate(({ BrowserWindow }) => {
      for (const window of BrowserWindow.getAllWindows()) window.setContentSize(720, 480)
    })
    await page.keyboard.press(`${MOD}+o`)
    await expect(words(page)).toBeFocused()
    await shot('8-smallest')
    await expect(page.locator('.omne-place-picker')).toBeInViewport({ ratio: 1 })
    await page.keyboard.press('Escape')
    await expect(composer(page)).toBeFocused()
  })

  await test.step('/workspace with the words after it is the same picker', async () => {
    await page.keyboard.type('/workspace shop')
    await page.keyboard.press('Enter')
    await expect(words(page)).toHaveValue('shop')
    await expect(marked(page)).toContainText('shop')
    await page.keyboard.press('Escape')
    await expect(composer(page)).toBeFocused()
    await expect(composer(page)).toHaveValue('')
  })
})
