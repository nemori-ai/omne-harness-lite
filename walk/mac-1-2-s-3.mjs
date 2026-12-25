// 第 7 步：存上，两边都在；再撞同一行，只就那一行选
import { disk, end, line, notice, open, over, pane, save, say, status, until } from './mac-1-2-lib.mjs'
export default async ctx => { const { page, press, sleep } = ctx; const out = {}
  await line(page, '单价乘件数').click(); const was = disk('src/cart.ts'); const t = Date.now(); await page.keyboard.press('Meta+s'); out.saved = await until('存上', () => status(page), s => s.includes('存上了')); out.saveMs = Date.now() - t; await ctx.shot('03-a-saved'); const now = disk('src/cart.ts'); out.changed = now.split('\n').filter((l, i) => l !== was.split('\n')[i]); out.disk = now
  await end(ctx, 'return sum'); await page.keyboard.press('Shift+Home'); await page.keyboard.type('return Math.max(0, sum - coupon.off)', { delay: 45 }); await sleep(300)
  await say(ctx, '把 src/cart.ts 里 return 那一行改成四舍五入到分：外面包一层 Math.round。另外在文件最后加一行「// 完」。只改这两处，用 Files 改，不用跑测试。'); await over(ctx, 5)
  await line(page, 'Math.max').first().click().catch(() => {}); out.before = await notice(page); await page.keyboard.press('Meta+s'); await sleep(2500); out.asked = await pane(page).innerText(); await ctx.shot('03-b-both')
  const mine = pane(page).getByRole('button', { name: /用我的/u }).first(); out.choices = await pane(page).getByRole('button').allInnerTexts(); if (await mine.count()) { await press(mine); await sleep(800); if (await save(page).isEnabled()) await page.keyboard.press('Meta+s') }
  out.after = await until('存上', () => status(page), s => s.includes('存上了'), 20_000); await ctx.shot('03-c-chosen'); out.diskAfter = disk('src/cart.ts'); return out }
