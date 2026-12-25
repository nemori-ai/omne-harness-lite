// 第 5、6 步：打开就打字；agent 分几次改同一个文件，字当场并进来，眼前的行不跳，组字不断，撤销只撤自己的
import { compose, disk, dots, end, line, lineSeen, notice, open, over, pane, save, say, status, until, watchLine } from './mac-1-2-lib.mjs'
export default async ctx => { const { page, expect, sleep } = ctx; const out = {}
  await open(ctx, 'src', 'cart.ts'); await end(ctx, 'l.count'); await page.keyboard.type(' // 单价乘件数', { delay: 60 }); await sleep(300); out.typed = await line(page, '单价乘件数').innerText(); out.dots = await dots(page); out.canSave = await save(page).isEnabled(); await ctx.shot('02-a-typed')
  for (let i = 0; i < 12 && (await save(page).isEnabled()); i++) await page.keyboard.press('Meta+z'); out.back = { dots: await dots(page), canSave: await save(page).isEnabled() }
  await end(ctx, 'l.count'); const draft = ' // 单价乘件数'; await page.keyboard.type(draft, { delay: 60 })
  await say(ctx, '只改 src/cart.ts，分三次用 Files 的 edit 改，每次只改一处，改完一处再改下一处：一，在最上面第一行之前加一行注释「// 购物车合计」；二，在 import 那一行后面加一行「// 金额都以分计」；三，把最后一行的 length === 0 改成 length < 1。别碰别的行，不用跑测试。')
  await end(ctx, '单价乘件数'); await watchLine(page, '单价乘件数'); const done = await compose(ctx, ['h', 'ha', 'han', 'hang'], '行')
  out.first = await until('第一处', () => pane(page).locator('.cm-content').innerText(), t => t.includes('购物车合计')); out.composing = await line(page, '单价乘件数').innerText(); await ctx.shot('02-b-composing'); await done(); await sleep(400); out.composed = await line(page, '单价乘件数').innerText()
  out.second = await until('第二处', () => pane(page).locator('.cm-content').innerText(), t => t.includes('以分计')); out.third = await until('第三处', () => pane(page).locator('.cm-content').innerText(), t => t.includes('length < 1')); out.places = await lineSeen(page); out.notice = await notice(page); await ctx.shot('02-c-merged')
  await over(ctx, 5); await line(page, '单价乘件数').click(); await page.keyboard.press('Meta+z'); await sleep(400); out.undo = { mine: await line(page, '单价乘件数').allInnerTexts(), theirs: (await pane(page).locator('.cm-content').innerText()).includes('购物车合计') }; await page.keyboard.press('Meta+Shift+z'); await sleep(400)
  out.shown = await pane(page).locator('.cm-content').innerText(); out.status = await status(page); out.disk = disk('src/cart.ts'); return out }
