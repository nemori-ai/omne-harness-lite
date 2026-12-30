import { over, read, say, shown, talk } from './lib22.mjs'
import { sessionOf } from './lib3.mjs'
export default async ctx => { const { page, sleep } = ctx; const out = {}
  await say(ctx, '优惠券上线了，减 10 元。结算页的提示和文档站的说明一起改。'); await sleep(5000); await ctx.shot('03-a-running'); await over(ctx, 6); ctx.state.session = await sessionOf(ctx)
  out.rows = (await shown(page)).rows; out.talk = (await talk(page)).slice(0, 2500); out.hint = read('shop/src/checkout.js'); out.page = read('docs-site/pages/checkout.md'); await ctx.shot('04-a-both'); return out }
