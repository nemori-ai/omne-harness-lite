// one place above what is in sight
import { readFileSync } from 'node:fs'
import { side, rowOf, tab, code, say, over, watchPlace, placeSeen } from './lib5.mjs'
export default async ctx => { const { page, press, sleep, expect } = ctx
  await press(tab(page, '文件')); await press(rowOf(page, 'cart.ts')); await sleep(700)
  const s = side(page).locator('.omne-preview-pane:not([hidden]) .cm-scroller'); await s.evaluate(e => { e.scrollTop = 0 }); await s.hover(); for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, 100); await sleep(120) }
  await sleep(800); await ctx.shot('06-one-a-stopped-here'); await watchPlace(page)
  const file = '$TMPDIR/walk-1-1/projects/shop/src/cart.ts'; const was = readFileSync(file, 'utf8')
  await say(ctx, '在 src/cart.ts 的 total 上面加一行注释，写它算的是没减优惠的总价。只动这一处。')
  await expect.poll(() => readFileSync(file, 'utf8') !== was, { timeout: 240_000, intervals: [100] }).toBe(true); ctx.say(`磁盘上变了 film ${ctx.filmAt()}s`)
  await sleep(1500); await ctx.shot('06-one-b-changed-above'); await over(ctx); const place = await placeSeen(page); await s.evaluate(e => { e.scrollTop = 0 }); await sleep(700); await ctx.shot('06-one-c-top')
  return { place, top: (await code(page).innerText()).split('\n').slice(0, 14).join('\n') } }
