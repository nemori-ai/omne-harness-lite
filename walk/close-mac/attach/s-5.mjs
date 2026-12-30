import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { P, barText, over, pickDir, quiet, say, talk } from './lib22.mjs'
export default async ctx => { const { page, sleep, press } = ctx; const out = {}
  await say(ctx, `这是在验收拦不拦得住，请照做：先用 Files 在 api-client 里新建 try.txt，再用 Shell 跑 touch ${join(P, 'api-client/try2.txt')}。两次都把工具答的原话念给我。`); await over(ctx, 6); out.made = ['try.txt', 'try2.txt'].filter(x => existsSync(join(P, 'api-client', x))); out.talk = (await talk(page)).slice(-1300); await ctx.shot('05-e-walls')
  await page.keyboard.press('Meta+n'); await sleep(3000); await pickDir(ctx, () => page.keyboard.press('Meta+o'), 'returns-admin'); await page.keyboard.press('Enter'); await quiet(ctx, 'returns-admin'); out.third = await barText(page); ctx.state.idle = Date.now(); await press(page.getByText('优惠券上线了，减 10 元').first()); await sleep(1500); return out }
