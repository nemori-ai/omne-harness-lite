import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { P, composer, pickDir, quiet } from './m.mjs'
export * from './m.mjs'
export const S = join(P, 'shop')
export const git = (root, ...a) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8' })
export const side = p => p.locator('.omne-session-side')
export const rowOf = (p, name) => side(p).getByRole('treeitem', { name, exact: true })
export const tab = (p, name) => side(p).getByRole('button', { name, exact: true }).and(p.locator('[data-segment]'))
export const shown = p => side(p).locator('.omne-preview-pane:not([hidden])')
export const words = p => shown(p).getByRole('article')
export const backs = p => shown(p).getByRole('region', { name: '链到这一篇的' })
export const flat = async at => (await at.innerText()).replace(/\s*\n\s*/gu, ' | ')
export const settings = root => readFileSync(join(root, '.omne/workspace.json'), 'utf8')
export const fresh = async (ctx, dir) => { const { page, expect, sleep } = ctx; if (await composer(page).count()) { await composer(page).click(); await sleep(300) } await page.keyboard.press('Meta+n'); await expect(composer(page)).toBeFocused({ timeout: 90_000 }); await sleep(2500); await pickDir(ctx, () => page.keyboard.press('Meta+o'), dir); await page.keyboard.press('Enter'); await quiet(ctx, dir)
  const open = page.locator('.omne-session-bar').getByRole('button', { name: '展开侧边区' }); if (await open.count() > 0) await open.click(); await tab(page, '文件').click(); await sleep(1500) }
