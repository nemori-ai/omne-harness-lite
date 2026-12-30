// mention 5、6：发出去，看模型先读哪里；点枚停在那几行
import { bubbles, calls, history, notes, over, pane, field, send, talk } from './m.mjs'
import { disk } from './w.mjs'
export default async ctx => { const { page, press, expect, sleep } = ctx; const out = {}
  await field(page).focus(); await page.keyboard.press("Meta+ArrowDown"); await page.keyboard.type(' 合计比该收的多，照这里写的改对。', { delay: 30 }); await sleep(300); out.typed = await field(page).innerText(); await page.keyboard.press('Enter'); await sleep(2500); out.notes = await notes(page).allInnerTexts(); await ctx.shot('m5-a-sent'); await over(ctx, 8)
  out.calls = await calls(page); out.cart = disk('src/cart.ts').slice(0, 420); const h = history(ctx); out.told = h.slice(h.lastIndexOf('折扣不对') - 200, h.lastIndexOf('折扣不对') + 1800)
  const said = bubbles(page).last(); out.said = await said.innerText(); out.under = await said.locator('xpath=ancestor::*[contains(@class,"omne-transcript-row")]').innerText().catch(() => ''); const c = said.getByRole('button', { name: /^打开 cart\.ts/u }).first(); await press(c); await sleep(1200); out.lit = await pane(page).locator('.omne-code-lit').allInnerTexts(); out.pane = await pane(page).innerText().then(t => t.slice(0, 200)); await ctx.shot('m5-b-opened'); out.talk = (await talk(page)).slice(-600); return out }
