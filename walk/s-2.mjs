import { writeFileSync } from 'node:fs'
import { watchPage, seen, box, busy, over, watchRows, rowSeen } from './lib5.mjs'
const WORDS = '结算页加一个优惠券，先别动价格的算法。'
export default async ctx => { const { page, press } = ctx
  await press(box(page)); await page.keyboard.type(WORDS, { delay: 70 }); await ctx.sleep(400); await ctx.shot('01-a-typed')
  await watchPage(page, WORDS); await watchRows(page); ctx.say(`按下回车 film ${ctx.filmAt()}s`); await page.keyboard.press('Enter')
  await ctx.sleep(120); await ctx.shot('01-b-just-sent'); await busy(page).waitFor({ timeout: 30_000 }); await ctx.sleep(1200); await ctx.shot('01-c-busy')
  let n = 0, was = '[]'
  while (await busy(page).count()) { await ctx.sleep(150); const r = (await rowSeen(page)).at(-1)?.rows ?? []; const t = JSON.stringify(r); if (t !== was) { was = t; if (++n <= 14) await ctx.shot(`02-${String(n).padStart(2, '0')}-rows${r.some(x => x.startsWith('live')) ? '-running' : ''}`) } }
  await ctx.sleep(1500); ctx.say(`停下 film ${ctx.filmAt()}s`); await ctx.shot('02-z-ended')
  const a = await seen(page), rows = await rowSeen(page); writeFileSync(ctx.d.file('step1-seen.json'), JSON.stringify({ a, rows }, null, 1))
  return a.map(s => `${s.at}ms 气泡=${s.bubbles} 输入框=${JSON.stringify(s.typed)} ${s.buttons} 行数=${s.tools.length}`).join('\n') + '\n' + JSON.stringify(rows.at(-1).rows, null, 1) }
