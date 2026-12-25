// 没画 10：派出去的跟派它的在同一处
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { P, busy, over, say, talk } from './lib-switch.mjs'
export default async ctx => { const { page, sleep } = ctx; const out = {}
  await say(ctx, '派一个 agent 去做：在它的当前目录新建 child.txt，路径用相对的，内容是 pwd 打印的路径。你自己不要写这个文件，等它做完告诉我结果。')
  for (let i = 0; i < 60; i++) { await sleep(5000); if (existsSync(join(P, 'returns-admin/child.txt')) && !(await busy(page).count())) break }
  if (await busy(page).count()) await over(ctx, 3); const read = f => existsSync(join(P, f)) ? readFileSync(join(P, f), 'utf8') : null
  Object.assign(out, { admin: read('returns-admin/child.txt'), shop: read('shop/child.txt') }); await ctx.shot('04-a-child'); out.talk = (await talk(page)).slice(-1500); return out }
