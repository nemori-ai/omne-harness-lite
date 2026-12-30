import { clear } from './m.mjs'
export default async ctx => { await ctx.page.keyboard.press('Escape'); await clear(ctx); return 'cleared' }
