// the way to the server is cut while the agent works; joined again; the window is not touched
import { readFileSync, existsSync } from 'node:fs'
import { side, rowOf, tab, code, say, shown, focusLog, box } from './lib5.mjs'
export default async ctx => { const { page, press, sleep, expect, wire } = ctx; const root = '$TMPDIR/walk-1-1/projects/shop'; const file = `${root}/src/cart.ts`; const was = readFileSync(file, 'utf8')
  await press(tab(page, '文件')); await press(rowOf(page, 'cart.ts')); await sleep(500); await side(page).locator('.omne-preview-pane:not([hidden]) .cm-scroller').evaluate(e => { e.scrollTop = 0 })
  await say(ctx, '先用 Shell 跑 sleep 20，跑完再在 src/cart.ts 第一行上面加一行注释「// 断网的时候写的」，然后新建 src/coupon.ts，里面只写 export {} 。')
  await page.locator('.omne-process:has([data-run-state=live])', { hasText: 'Shell' }).last().waitFor({ timeout: 60_000 })
  await sleep(1500); await ctx.shot('05-a-before-cut'); const f0 = await focusLog(page); await wire.cut(); ctx.say(`断 film ${ctx.filmAt()}s`); const cutAt = Date.now()
  const old = side(page).locator('.omne-preview-pane:not([hidden])').getByText(/^连接断了/u); await old.waitFor({ timeout: 40_000 }).catch(() => ctx.say('断了之后预览上没有写')); const toldMs = Date.now() - cutAt
  await sleep(500); await ctx.shot('05-b-cut')
  await expect.poll(() => existsSync(`${root}/src/coupon.ts`) && readFileSync(file, 'utf8') !== was, { timeout: 240_000, intervals: [200] }).toBe(true); ctx.say(`断着时 agent 写好了 film ${ctx.filmAt()}s`)
  await sleep(4000); const cutText = (await code(page).innerText()).includes('断网的时候写的'); await ctx.shot('05-c-written-while-cut')
  await wire.join(); const j = Date.now(); await expect(code(page)).toContainText('断网的时候写的', { timeout: 90_000 }); const newAfter = Date.now() - j; ctx.say(`新内容看得见 film ${ctx.filmAt()}s`)
  await sleep(700); await ctx.shot('05-d-back'); await expect(old).toHaveCount(0, { timeout: 15_000 }); await press(tab(page, '文件')); await expect(rowOf(page, 'coupon.ts')).toBeVisible({ timeout: 15_000 }); await sleep(600); await ctx.shot('05-e-tree')
  return { toldMs, cutTextHadNew: cutText, newAfterJoinMs: newAfter, focusEvents: (await focusLog(page)) - f0, shown: await shown(page) } }
