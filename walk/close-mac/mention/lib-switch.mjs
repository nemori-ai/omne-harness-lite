export * from './lib5.mjs'
export const P = process.env.L_PROJECTS
export const composer = p => p.getByRole('combobox', { name: '输入消息' })
export const line = p => p.locator('.omne-attached')
export const words = p => p.getByRole('combobox', { name: '换工作区' })
export const marked = p => p.locator('.omne-place-list [data-selected=true]')
export const picker = p => p.locator('.omne-place-picker')
export const marks = p => p.evaluate(() => [...document.querySelectorAll('.omne-marker')].map(e => e.innerText.replace(/\s+/gu, ' ')))
export const talk = p => p.evaluate(() => document.querySelector('.omne-session-main')?.innerText)
export const settled = async (ctx, name) => { await ctx.expect(line(ctx.page)).toHaveText(name, { timeout: 30_000 }); await ctx.expect(line(ctx.page)).not.toHaveAttribute('aria-busy', { timeout: 30_000 }); await ctx.expect(line(ctx.page)).toHaveText(name) }
