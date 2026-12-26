import type { Page } from '@playwright/test'
import { signUp } from './desk.ts'
import { expect, REPLY, test } from './desktop.ts'

// The title of a session: the first 32 characters a person says, until the person gives it a name from
// the menu of the header. The name is in the header and on the row of the list, and it is still there
// after the page is read again; taking the name away brings the default back.
const SAID = '排查一下为什么昨天的构建比前天慢了一倍，先看缓存再看依赖，最后把结论写成三句话告诉我'
const DEFAULT = [...SAID].slice(0, 32).join('')
const NAME = '构建变慢的排查'

const header = (page: Page) => page.getByRole('region', { name: '对话' }).locator('header')
const title = (page: Page) => header(page).locator('h2')
const field = (page: Page) => header(page).getByRole('textbox', { name: '会话标题' })
const rows = (page: Page) => page.locator('.omne-session-item')

// The field comes once the menu has shut: what is typed before it holds the focus goes nowhere.
async function askRename(page: Page): Promise<void> {
  await header(page).getByRole('button', { name: '更多' }).click()
  await page.getByRole('menuitem', { name: '改标题' }).click()
  await expect(field(page)).toBeFocused()
}

test('会话标题：缺省是第一句话的前 32 个字符；从「更多」里改标题，对话头与左栏立刻是新名字，重读之后还在；清空回到缺省', async ({
  launchApp,
}) => {
  const { page } = await launchApp()
  await signUp(page)

  await test.step('a new session takes the first 32 characters a person says as its title', async () => {
    expect([...SAID].length).toBeGreaterThan(32)
    await page.getByRole('button', { name: '新建会话' }).click({ timeout: 30_000 })
    await page.getByRole('combobox', { name: '输入消息' }).fill(SAID)
    await page.getByRole('button', { name: '发送' }).click()
    await expect(page.locator('.omne-message[data-role=assistant]')).toContainText(REPLY, {
      timeout: 60_000,
    })
    await expect(title(page)).toHaveText(DEFAULT, { timeout: 30_000 })
    await expect(rows(page).first()).toContainText(DEFAULT)
  })

  await test.step('改标题 puts a field in the place of the title, focused, with the title selected', async () => {
    await askRename(page)
    await expect(field(page)).toHaveValue(DEFAULT)
    expect(
      await field(page).evaluate(
        (input: {
          selectionStart: number | null
          selectionEnd: number | null
          maxLength: number
        }) => [input.selectionStart, input.selectionEnd, input.maxLength],
      ),
    ).toEqual([0, DEFAULT.length, 80])
  })

  await test.step('Escape leaves the title as it was and gives the focus back to the menu button', async () => {
    await page.keyboard.type('半截名字')
    await page.keyboard.press('Escape')
    await expect(field(page)).toHaveCount(0)
    await expect(title(page)).toHaveText(DEFAULT)
    await expect(header(page).getByRole('button', { name: '更多' })).toBeFocused()
  })

  await test.step('Enter gives the name: the header and the row of the list say it', async () => {
    await askRename(page)
    await page.keyboard.type(NAME)
    await page.keyboard.press('Enter')
    await expect(field(page)).toHaveCount(0)
    await expect(title(page)).toHaveText(NAME, { timeout: 30_000 })
    await expect(rows(page).first()).toContainText(NAME)
  })

  await test.step("the name is the server's: the page read again still says it", async () => {
    await page.reload()
    await expect(rows(page).first()).toContainText(NAME, { timeout: 30_000 })
    await rows(page).first().click()
    await expect(title(page)).toHaveText(NAME, { timeout: 30_000 })
  })

  await test.step('an emptied field takes the name away: the default title is back', async () => {
    await askRename(page)
    await expect(field(page)).toHaveValue(NAME)
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Enter')
    await expect(title(page)).toHaveText(DEFAULT, { timeout: 30_000 })
    await expect(rows(page).first()).toContainText(DEFAULT)
  })
})
