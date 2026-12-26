// What a walk through the files beside a session finds its way by.
import type { ElectronApplication, Page } from '@playwright/test'
import { expect } from './desktop.ts'

export const side = (page: Page) => page.locator('.omne-session-side')
export const rowOf = (page: Page, name: string) =>
  side(page).getByRole('treeitem', { name, exact: true })
/** The files and directories the tree says were changed, in the order they stand in. */
export const freshRows = (page: Page) =>
  side(page).getByRole('treeitem').filter({ hasText: '刚改' }).locator('.workspace-file-name')
export const tab = (page: Page, name: string) =>
  side(page).getByRole('button', { name, exact: true }).and(page.locator('[data-segment]'))
export const shownFile = (page: Page) => side(page).locator('.omne-preview-pane:not([hidden])')
export const code = (page: Page) => shownFile(page).locator('.cm-content')

export async function say(page: Page, words: string): Promise<void> {
  await page.getByRole('combobox', { name: '输入消息' }).fill(words)
  await page.getByRole('button', { name: '发送' }).click()
}

export async function sizeWindow(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ BrowserWindow }) => {
    const main = BrowserWindow.getAllWindows().find(
      each => !/\/(desk|shot|widget)\.html|^about:blank$/u.test(each.webContents.getURL()),
    )
    main?.setContentSize(1440, 900)
  })
}

/** A new session with one workspace, that has answered once. */
export async function sessionIn(page: Page, workspace: string, words: string): Promise<void> {
  await page.getByRole('button', { name: '新会话的工作区' }).click()
  await page.getByRole('option', { name: new RegExp(workspace, 'u') }).click()
  await page.getByRole('button', { name: /新建会话/u }).click()
  await expect(page.getByRole('heading', { name: '正在建会话' })).toHaveCount(0, {
    timeout: 90_000,
  })
  await say(page, words)
  await expect(page.locator('.omne-message[data-role=assistant]')).toHaveCount(1, {
    timeout: 60_000,
  })
}
