// rows: running, done, failed, in the background; then the side area is opened with a call in the background
import { writeFileSync } from 'node:fs'
import { side, rowOf, tab, say, over, shown, watchRows, rowSeen } from './lib5.mjs'
export default async ctx => { const { page, press, sleep, expect } = ctx; const out = {}
  await press(tab(page, '用量')); await sleep(400); await press(page.locator('.omne-session-bar').getByRole('button', { name: '收起侧边区' })); await sleep(700)
  await watchRows(page)
  await say(ctx, '四件事，依次做：读一下 src/none.ts（它不存在，我想看报错长什么样）；用 Shell 前台跑 sleep 8；再跑一次 node -e "process.exit(3)"；再用 Shell 在后台跑 sleep 100，跑起来就告诉我，别等它。')
  await page.locator('.omne-process:has([data-run-state=live])', { hasText: 'Shell' }).last().waitFor({ timeout: 90_000 }); await sleep(900); await ctx.shot('09-a-running')
  await over(ctx); await ctx.shot('09-b-ended'); out.rows = await rowSeen(page); writeFileSync(ctx.d.file('rows.json'), JSON.stringify(out.rows, null, 1)); out.rows = out.rows.map(r => [r.at, ...r.rows.slice(-6)])
  // another session, then back: the call is still in the background
  await press(page.getByRole('button', { name: /新建会话/u }).first()); await expect(page.getByRole('heading', { name: '正在建会话' })).toHaveCount(0, { timeout: 60_000 }); await sleep(2500); out.fresh = await shown(page)
  await press(page.locator('.omne-session-item').filter({ hasText: '结算页' }).first()); await sleep(2500); out.back = await shown(page); await ctx.shot('09-c-back-with-background')
  if (out.back.open !== 'true') await press(page.locator('.omne-session-bar').getByRole('button', { name: '展开侧边区' }))
  await expect(rowOf(page, 'README.md')).toBeVisible({ timeout: 20_000 }); await sleep(900); out.opened = await shown(page); await ctx.shot('09-d-opened-with-background'); return out }
