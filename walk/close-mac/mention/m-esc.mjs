import { field, state } from './m.mjs'
export default async ctx => { await ctx.page.keyboard.press('Escape'); await ctx.sleep(600); const f = field(ctx.page); await f.focus(); await ctx.page.keyboard.press('Meta+ArrowDown'); for (let i = 0; i < 17; i++) await ctx.page.keyboard.press('Backspace'); return state(ctx.page) }
