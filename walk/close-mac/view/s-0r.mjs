// 重开应用后点开图：每 40 毫秒看一眼画的是什么
import { FLOW, open, watchDraw, drawSeen, drawn } from './v.mjs?2'
export default async ctx => { const { sleep } = ctx; const out = {}; await ctx.relaunch(); const { page, press } = ctx; const t = Date.now(); await press(page.locator('nav, aside').first().getByText(/看一眼 README/u).first()); await sleep(600); const b = page.locator('.omne-session-bar').getByRole('button', { name: '展开侧边区' }); if (await b.count()) await press(b)
  await watchDraw(page); await open(ctx, FLOW); out.drawn = await drawn(page).waitFor({ timeout: 20_000 }).then(() => Date.now() - t, () => 'never'); out.seen = (await drawSeen(page)).map(([at, e]) => `${at} f${e.frame} note${e.note ? 1 : 0} text${e.text ? 1 : 0}`); await ctx.shot('r-first-open'); return out }
