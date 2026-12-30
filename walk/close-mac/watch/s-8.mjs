// 第 8 步：它正干着，人存一行，不发消息；下一步之前就看到「感知到」，不把那一行改回去；写最后一段时再存一次，这一轮就提到
import { disk, end, line, open, over, pane, rowSeen, save, say, status, talk, until, watchRows } from './w.mjs'
const told = p => p.evaluate(() => (document.querySelector('.omne-session-main')?.innerText.match(/[^\n]*感知到[^\n]*/gu) ?? []))
export default async ctx => { const { page, sleep } = ctx; const out = {}
  await open(ctx, 'src', 'cart.ts'); await watchRows(page); out.toldBefore = await told(page)
  await say(ctx, '给合计补三条用例，加进 test/cart.test.ts：两样不同的东西、件数为零、货号认不得。一条一条加，每加一条跑一次测试。都过了之后，用四百字左右说一说合计是怎样算出来的。')
  const was = disk('test/cart.test.ts'); await until('它动手改了测试', async () => disk('test/cart.test.ts'), t => t !== was, 180_000)
  await end(ctx, 'length < 1'); await page.keyboard.type(' // 空车不收钱', { delay: 40 }); out.remark = []; const t0 = Date.now(); await page.keyboard.press('Meta+s'); out.saved = await until('存上', () => status(page), s => s.includes('存上了'), 20_000)
  out.remark = await pane(page).locator('.omne-file-remark').allInnerTexts(); await ctx.shot('w8-a-saved')
  out.told = await until('感知到', () => told(page), v => v.length > out.toldBefore.length, 180_000); out.toldAfterMs = Date.now() - t0; await ctx.shot('w8-b-told')
  const long = await until('最后一段', () => page.evaluate(() => [...document.querySelectorAll('.omne-message[data-role=assistant]')].at(-1)?.innerText ?? ''), t => t.length > 120, 240_000); out.wroteFor = long.ms
  await end(ctx, '购物车里没有东西'); await page.keyboard.type(' ', { delay: 20 }); await page.keyboard.press('Backspace'); await end(ctx, '空车不收钱'); await page.keyboard.type('，也不收运费', { delay: 25 }); await page.keyboard.press('Meta+s'); out.stillWriting = await page.getByRole('button', { name: '停止', exact: true }).count(); out.second = await until('又存上', () => status(page), s => s.includes('存上了'), 20_000); await ctx.shot('w8-c-saved-again')
  await over(ctx, 8); out.toldAll = await told(page); out.line = disk('src/cart.ts').split('\n').filter(l => l.includes('空车')); out.rows = (await rowSeen(page)).at(-1)?.rows.map(r => r.split('|').slice(0, 2).join(' ')); out.end = (await talk(page)).slice(-700); await ctx.shot('w8-d-end'); return out }
