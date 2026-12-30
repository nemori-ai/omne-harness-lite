// 第 8 步后半：把那行改好，它跑过测试写长文；写到一半人再存一次，这一轮就提到，没有另说一句话
import { disk, end, line, over, pane, say, status, until } from './w.mjs'
const told = p => p.evaluate(() => (document.querySelector('.omne-session-main')?.innerText.match(/[^\n]*感知到[^\n]*/gu) ?? []))
const last = p => p.evaluate(() => [...document.querySelectorAll('.omne-message[data-role=assistant]')].at(-1)?.innerText ?? '')
const mine = p => p.evaluate(() => document.querySelectorAll('.omne-message[data-role=user]').length)
export default async ctx => { const { page, sleep } = ctx; const out = {}
  await end(ctx, 'coupon.off'); await page.keyboard.press('Shift+Home'); await page.keyboard.type('  return Math.round(sum)', { delay: 30 }); await page.keyboard.press('Meta+s'); out.fixed = await until('存上', () => status(page), s => s.includes('存上了'), 20_000)
  const before = await last(page); out.toldBefore = (await told(page)).length
  await say(ctx, '再跑一次 node --test，过了就用六百字左右讲一讲 src/cart.ts 是怎样算合计的，每一行都讲到。')
  out.writing = await until('写长文', () => last(page), t => t !== before && t.length > 160, 240_000); out.writing.v = out.writing.v?.length; await ctx.shot('w8-h-writing')
  await end(ctx, 'lines.length < 1'); await page.keyboard.type('，赠品也算空', { delay: 20 }); await page.keyboard.press('Meta+s'); out.saved = await until('存上', () => status(page), s => s.includes('存上了'), 20_000); out.stillWriting = await page.getByRole('button', { name: '停止', exact: true }).count(); out.users = await mine(page); await ctx.shot('w8-i-saved-mid')
  await over(ctx, 6); out.usersAfter = await mine(page); out.told = (await told(page)).slice(out.toldBefore); out.last = (await last(page)).slice(-500); out.rows = await page.evaluate(() => [...document.querySelectorAll('.omne-process [data-trace-header]')].slice(-3).map(h => h.innerText.replace(/\s+/gu, ' ').slice(0, 120))); out.line = disk('src/cart.ts').split('\n').filter(l => l.includes('空车')); await ctx.shot('w8-j-told-in-round'); return out }
