export * from './lib-switch.mjs'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { P } from './lib-switch.mjs'
export const read = f => existsSync(join(P, f)) ? readFileSync(join(P, f), 'utf8') : null
export const bar = p => p.locator('.omne-attached')
export const barText = p => bar(p).innerText().then(t => t.replace(/\s*\n\s*/gu, ' | '))
export const box22 = p => p.locator('.omne-place-picker [role=combobox]')
export const chip = (p, n) => bar(p).getByRole('button', { name: new RegExp(`^${n}`, 'u') }).first()
export const pickDir = async (ctx, open, dir) => { const { page, app, sleep, expect } = ctx
  await app.evaluate(({ dialog }, d) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [d] }) }, join(P, dir))
  await open(); await expect(box22(page)).toBeFocused({ timeout: 30_000 }); await page.keyboard.type(join(P, dir), { delay: 4 }); await sleep(900) }
export const quiet = async (ctx, name) => { await ctx.expect(bar(ctx.page)).toContainText(name, { timeout: 30_000 }); await ctx.expect(bar(ctx.page)).not.toHaveAttribute('aria-busy', 'true', { timeout: 30_000 }); await ctx.sleep(700) }
