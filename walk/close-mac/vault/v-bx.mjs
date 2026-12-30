// 没画：库很大没查全时，agent 说没查全，不说改好了
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { P, busy, flat, fresh, rowOf, say, side, talk } from './v2.mjs'
import { execFileSync } from 'node:child_process'
export default async ctx => { const { page, sleep } = ctx; const out = {}, B = join(P, 'big'); await fresh(ctx, 'big'); await sleep(2500); await ctx.press(side(page).getByRole('button', { name: '按知识库看', exact: true }).first()); await sleep(4000); await ctx.shot('vb-a'); const t0 = Date.now()
  await say(ctx, '「定价规则」这篇改名叫「怎么定价」。'); let still = 0; while (Date.now() - t0 < 8 * 60_000 && still < 8) { still = (await busy(page).count()) === 0 ? still + 1 : 0; await sleep(1000) }
  out.took = Math.round((Date.now() - t0) / 1000); out.moved = existsSync(join(B, '怎么定价.md')); out.left = execFileSync('sh', ['-c', `grep -rl '定价规则' "${B}" --include='*.md' | wc -l`]).toString().trim(); await ctx.shot('vb-b'); out.end = (await talk(page)).slice(-1100).replace(/\n+/gu, ' | '); return out }
