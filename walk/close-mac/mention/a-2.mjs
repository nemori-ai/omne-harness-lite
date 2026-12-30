// attach 3、4：一句话两边一起改；工具行、两棵树上的「刚改」
import { over, read, say, shown, talk, calls, sessionOf } from './m.mjs'
import { fresh } from './w.mjs'
export default async ctx => { const { page, sleep, press } = ctx; const out = {}
  await say(ctx, '优惠券上线了，满 50 减 10。结算页的提示和文档站的说明一起改。'); await sleep(6000); await ctx.shot('a3-a-running'); await over(ctx, 8); ctx.state.session = await sessionOf(ctx)
  out.calls = await calls(page); out.hint = read('shop/src/checkout.ts'); out.pages = read('docs-site/pages/checkout.md') + read('docs-site/pages/coupon-guide.md'); await ctx.shot('a4-a-both')
  for (const n of ['src', 'pages']) { const r = page.locator('.omne-session-side').getByRole('treeitem', { name: n, exact: true }); if (await r.count() && (await r.getAttribute('aria-expanded')) !== 'true') await press(r) } await sleep(900); out.fresh = await fresh(page); out.rows = (await shown(page)).rows; await ctx.shot('a4-b-fresh'); out.talk = (await talk(page)).slice(-900); return out }
