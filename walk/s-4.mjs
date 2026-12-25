// only looking at a file while the agent changes it above and below
import { readFileSync } from 'node:fs'
import { side, rowOf, tab, code, say, over, watchPlace, placeSeen } from './lib5.mjs'
export default async ctx => { const { page, press, sleep, expect } = ctx
  await press(tab(page, '文件')); await press(rowOf(page, 'cart.ts')); await sleep(700)
  const s = side(page).locator('.omne-preview-pane:not([hidden]) .cm-scroller'); await s.hover(); for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, 100); await sleep(120) }
  await sleep(800); await ctx.shot('07-two-a-stopped-here'); await watchPlace(page)
  const file = '$TMPDIR/walk-1-1/projects/shop/src/cart.ts'; const was = readFileSync(file, 'utf8')
  await say(ctx, '在 src/cart.ts 最上面加两行注释，写清这个文件管什么；再在文件末尾加一个 heaviest(cart)，返回件数最多的一行。')
  await expect.poll(() => readFileSync(file, 'utf8') !== was, { timeout: 240_000, intervals: [100] }).toBe(true); ctx.say(`磁盘上变了 film ${ctx.filmAt()}s`)
  await sleep(1500); await ctx.shot('07-two-b-changed-above'); await over(ctx); await ctx.shot('07-two-c-after')
  const place = await placeSeen(page); await s.evaluate(e => { e.scrollTop = 0 }); await sleep(700); await ctx.shot('07-two-d-top'); const top = (await code(page).innerText()).split('\n').slice(0, 5)
  await s.evaluate(e => { e.scrollTop = e.scrollHeight }); await sleep(700); await ctx.shot('07-two-e-bottom')
  return { place, top, disk: readFileSync(file, 'utf8').split('\n').slice(0, 4), tail: (await code(page).innerText()).split('\n').slice(-8) } }
