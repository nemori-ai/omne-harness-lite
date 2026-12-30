// vault 1 认出来：展开才提，不理它什么都不写；整个仓库就是库的，写在树上方
import { S, P, fresh, flat, git, rowOf, side } from './v.mjs'
import { join } from 'node:path'
export default async ctx => { const { page, sleep } = ctx; const out = {}
  await fresh(ctx, 'shop'); out.closed = await flat(rowOf(page, 'docs')); await rowOf(page, 'docs').click(); await sleep(1500); out.docs = await flat(rowOf(page, 'docs')); await ctx.shot('v1-a-docs'); out.src = await flat(rowOf(page, 'src')); out.mentions = await side(page).getByText('像一个').count(); out.status = git(S, 'status', '--porcelain')
  await fresh(ctx, 'notebook'); out.root = (await side(page).innerText()).replace(/\s*\n\s*/gu, ' | ').slice(0, 300); await ctx.shot('v1-b-root'); out.status2 = git(join(P, 'notebook'), 'status', '--porcelain'); return out }
