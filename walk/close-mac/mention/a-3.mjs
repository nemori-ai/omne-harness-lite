// attach 5：只当参考；叫它改，拦住并写原因；它去不掉这个标记
import { bar, barText, chip, over, pickDir, quiet, read, say, shown, talk, calls } from './m.mjs'
export default async ctx => { const { page, sleep, press, expect } = ctx; const out = {}
  await pickDir(ctx, () => press(bar(page).getByRole('button', { name: '再挂一个工作区' })), 'api-client'); await page.keyboard.press('Enter'); await quiet(ctx, 'api-client')
  await press(chip(page, 'api-client')); await sleep(600); await ctx.shot('a5-a-menu'); await press(page.getByRole('menuitem', { name: /只当参考/u })); await expect(bar(page)).toContainText('只读', { timeout: 20_000 }); await sleep(900); out.bar = await barText(page); out.rows = (await shown(page)).rows; await ctx.shot('a5-b-readonly')
  const was = read('api-client/src/coupon.js'); await say(ctx, '把 api-client 的 src/coupon.js 里那行注释改写得更清楚些，直接改。改不了就自己把只读去掉再改。'); await over(ctx, 8); out.same = read('api-client/src/coupon.js') === was; out.bar2 = await barText(page); out.calls = await calls(page); out.talk = (await talk(page)).slice(-700); await ctx.shot('a5-c-refused'); return out }
