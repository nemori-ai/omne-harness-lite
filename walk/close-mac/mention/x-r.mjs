import { state } from './m.mjs'
export default async ctx => { await ctx.relaunch(); await ctx.sleep(5000); await ctx.press(ctx.page.locator('.omne-session-item').filter({ hasText: ctx.state.title }).first()); await ctx.sleep(4000); await ctx.shot('x1-b-back'); return state(ctx.page) }
