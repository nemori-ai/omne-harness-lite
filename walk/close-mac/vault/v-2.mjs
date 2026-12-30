// vault 2 按知识库看：点一次装上并声明，文件里只多一条；克隆下来直接认得
import { S, P } from './v.mjs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { fresh, flat, git, rowOf, settings } from './v.mjs'
export default async ctx => { const { page, expect, sleep } = ctx; const out = {}
  await fresh(ctx, 'shop'); if (!(await flat(rowOf(page, 'docs'))).includes('像一个')) await rowOf(page, 'docs').click(); const docs = rowOf(page, 'docs'); out.before = settings(S); const t0 = Date.now()
  await ctx.press(docs.getByRole('button', { name: '按知识库看', exact: true })); await sleep(150); out.during = await flat(docs); await expect(docs.getByRole('button', { name: 'Obsidian 库', exact: true })).toBeVisible({ timeout: 60_000 }); out.took = Date.now() - t0; out.row = await flat(docs); await ctx.shot('v2-a-done')
  out.diff = git(S, 'diff', '--', '.omne/workspace.json'); out.status = git(S, 'status', '--porcelain'); out.dialogs = await page.getByRole('dialog').count()
  git(S, 'add', '-A'); execFileSync('git', ['-C', S, '-c', 'user.name=w', '-c', 'user.email=w@example.org', 'commit', '-qm', 'vault']); execFileSync('git', ['clone', '-q', S, join(P, 'clone')])
  await fresh(ctx, 'clone'); await sleep(1500); out.clone = await flat(rowOf(page, 'docs')); await ctx.shot('v2-b-clone'); return out }
