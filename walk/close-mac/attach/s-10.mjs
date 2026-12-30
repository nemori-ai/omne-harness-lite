import { renameSync } from 'node:fs'
import { join } from 'node:path'
import { P, bar, barText, chip, marks, over, read, say, shown, tab, talk } from './lib22.mjs'
export default async ctx => { const { page, sleep, press, d } = ctx; const out = {}
 await sleep(3500); out.afterStop = await barText(page)
  if (!(await tab(page, '文件').getAttribute('aria-pressed')).includes('true')) await press(tab(page, '文件')); renameSync(join(P, 'api-client'), join(P, 'api-client.away')); await say(ctx, '把 api-client 里 coupon.js 的第一行原样念给我；再告诉我主工作区里 src/refund.js 的内容。'); await over(ctx, 5)
  out.gone1 = await barText(page); out.rows1 = (await shown(page)).rows; out.talk1 = (await talk(page)).slice(-700); out.tip = await bar(page).locator('[title]').evaluateAll(b => b.map(x => `${x.textContent}: ${x.title}`)); await ctx.shot('09-a-one-away'); renameSync(join(P, 'api-client.away'), join(P, 'api-client')); return out }
