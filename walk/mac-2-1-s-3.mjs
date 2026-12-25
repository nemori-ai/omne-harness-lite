// 第 6、7 步：命令跑着、一句排着时换；命令在原处做完，下一步起在新的里
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { P, busy, composer, line, marked, marks, over, picker, say, settled, talk, words } from './lib-switch.mjs'
export default async ctx => { const { page, expect, sleep } = ctx; const out = {}
  await say(ctx, '用一条 Shell 命令跑：sleep 20; pwd > ran-here.txt; pwd。跑完把它打印的路径告诉我，别的不用做。')
  await expect(page.locator('.omne-process').filter({ hasText: 'sleep 20' }).or(page.locator('.omne-process').filter({ hasText: 'Shell' })).first()).toBeVisible({ timeout: 90_000 }); ctx.say('命令在跑')
  await composer(page).click(); await page.keyboard.type('在当前目录新建一个 note.txt，写一句「换过来了」，路径用相对的。', { delay: 25 }); await page.keyboard.press('Enter'); await sleep(1200); out.queued = await page.locator('.omne-session-work-line').innerText()
  await page.keyboard.press('Meta+o'); await expect(words(page)).toBeFocused(); await sleep(600); out.foot = await page.locator('.omne-place-foot').innerText(); await ctx.shot('03-a-picker'); await page.keyboard.type('re', { delay: 120 }); await sleep(600); out.marked = await marked(page).innerText(); await ctx.shot('03-b-re'); out.stillRunning = await busy(page).count(); await page.keyboard.press('Enter'); await settled(ctx, 'returns-admin'); out.queuedAfter = await page.locator('.omne-session-work-line').innerText().catch(() => 'none'); out.ranYet = existsSync(join(P, 'shop/ran-here.txt')); await ctx.shot('03-c-moved')
  await over(ctx, 5); await sleep(1500); if (await busy(page).count()) await over(ctx, 5)
  const read = f => existsSync(join(P, f)) ? readFileSync(join(P, f), 'utf8').trim() : null
  Object.assign(out, { shopRan: read('shop/ran-here.txt'), adminRan: read('returns-admin/ran-here.txt'), adminNote: read('returns-admin/note.txt'), shopNote: read('shop/note.txt'), marks: await marks(page) }); await ctx.shot('03-d-done'); out.talk = (await talk(page)).slice(-1500); return out }
