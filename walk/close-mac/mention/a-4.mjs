// attach 6、7：跑着命令、排着一句，换主工作区；草稿里的字与枚还在
import { barText, box22, busy, chips, composer, marks, over, quiet, read, say, take, talk, field, list } from './m.mjs'
export default async ctx => { const { page, expect, sleep } = ctx; const out = {}
  await say(ctx, '用一条 Shell 命令跑：sleep 25; pwd > ran-here.txt; pwd。跑完把它打印的路径告诉我，别的不用做。'); await expect(page.locator('.omne-process').filter({ hasText: 'Shell' }).last()).toBeVisible({ timeout: 90_000 }); await sleep(1500)
  await composer(page).click(); await page.keyboard.type('在主工作区新建一个 note.txt，写一句「换过来了」，路径用相对的。', { delay: 15 }); await page.keyboard.press('Enter'); await sleep(1200)
  await field(page).click(); await take(ctx, '草稿看 @cart', 'cart.ts'); await page.keyboard.type('这里'); out.draft = [await field(page).innerText(), await chips(page).allInnerTexts()]
  await page.keyboard.press('Meta+o'); await expect(box22(page)).toBeFocused(); await page.keyboard.type('re', { delay: 120 }); await sleep(700); out.foot = await page.locator('.omne-place-foot').innerText(); await ctx.shot('a6-a-re'); out.running = await busy(page).count(); await page.keyboard.press('Enter'); await quiet(ctx, 'returns-admin'); out.after = await barText(page); out.draftAfter = [await field(page).innerText(), await chips(page).allInnerTexts()]; await ctx.shot('a6-b-moved')
  await over(ctx, 6); await sleep(2500); if (await busy(page).count()) await over(ctx, 6)
  Object.assign(out, { shopRan: read('shop/ran-here.txt'), adminRan: read('returns-admin/ran-here.txt'), adminNote: read('returns-admin/note.txt'), shopNote: read('shop/note.txt'), marks: (await marks(page)).slice(-3) }); await ctx.shot('a7-a-done'); out.talk = (await talk(page)).slice(-600); return out }
