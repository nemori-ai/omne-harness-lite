// mention 6 后半：点名 50 MB 的文件，这条消息不变大；它怎么读
import { calls, chips, field, history, over, take, talk } from './m.mjs'
export default async ctx => { const { page, sleep } = ctx; const out = {}
  await field(page).focus(); await take(ctx, '看 @orders.log', 'orders.log'); out.chip = await chips(page).allInnerTexts(); const before = history(ctx).length; await page.keyboard.type('最后一行是什么？只答那一行。', { delay: 25 }); await page.keyboard.press('Enter'); await sleep(1500); await over(ctx, 6); const h = history(ctx); out.grew = h.length - before; const at = h.lastIndexOf('最后一行是什么'); out.told = h.slice(at - 120, at + 900); out.calls = await calls(page); out.talk = (await talk(page)).slice(-400); await ctx.shot('m6-a-big'); return out }
