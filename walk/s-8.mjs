// the same with a Markdown page
import { readFileSync } from 'node:fs'
import { side, rowOf, tab, say, over } from './lib5.mjs'
export default async ctx => { const { page, press, sleep, expect } = ctx; const file = '$TMPDIR/walk-1-1/projects/shop/docs/退货流程.md'
  await press(tab(page, '文件')); await press(rowOf(page, '退货流程.md')); await sleep(1200)
  const pane = side(page).locator('.omne-preview-pane:not([hidden])'); await pane.getByText('第 1 步').first().hover(); for (let i = 0; i < 14; i++) { await page.mouse.wheel(0, 100); await sleep(80) }
  const top = () => pane.evaluate(p => { const y = p.getBoundingClientRect().top; const h = [...p.querySelectorAll('h1,h2')].find(e => e.getBoundingClientRect().top >= y + 40); return h && [h.textContent, Math.round(h.getBoundingClientRect().top)] })
  await sleep(700); const before = await top(); await ctx.shot('08-a-note-stopped-here'); const was = readFileSync(file, 'utf8')
  await say(ctx, '在 docs/退货流程.md 的标题下面加两段：退货要在七天内提出；运费谁出看原因。别的不动。')
  await expect.poll(() => readFileSync(file, 'utf8') !== was, { timeout: 240_000, intervals: [100] }).toBe(true); await sleep(2000); const after = await top(); await ctx.shot('08-b-note-changed-above'); await over(ctx); const end = await top()
  return { before, after, end, inPage: (await pane.innerText()).includes('七天内') } }
