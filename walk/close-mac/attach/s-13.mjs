import { bar, barText, busy, over, quiet, read, say, talk } from './lib22.mjs'
export default async ctx => { const { page, sleep, press } = ctx; const out = {}
  await press(page.locator('nav, aside').first().getByText('新会话', { exact: true }).last()); await sleep(2500); out.at = await barText(page)
  await say(ctx, '派一个 agent 去做，你自己不要动文件：在它的当前目录用相对路径新建 child.txt，内容是 pwd 打印的路径；再试着在 api-client 里新建 child.txt。做完把它两次的结果告诉我。'); for (let i = 0; i < 70; i++) { await sleep(3000); if (!(await busy(page).count()) && read('shop/child.txt') !== null) { await sleep(6000); if (!(await busy(page).count())) break } }
  Object.assign(out, { shop: read('shop/child.txt'), admin: read('returns-admin/child.txt'), api: read('api-client/child.txt') }); out.talk = (await talk(page)).slice(-900); await ctx.shot('11-a-child'); return out }
