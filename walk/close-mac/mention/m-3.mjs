// mention 3、4：选中第 8 到 9 行，浮出的钮与键各一次；从树上拖 docs
import { chips, clear, field, pane, rowOf, side, state, tab } from './m.mjs'
import { line } from './w.mjs'
export default async ctx => { const { page, press, expect, sleep } = ctx; const out = {}
  if (await chips(page).count() === 0) { await field(page).click(); await page.keyboard.type('折扣不对 ') }
  const choose = async () => { await press(line(page, '// 先减优惠券')); await page.keyboard.press('Home'); await page.keyboard.press('Shift+ArrowDown'); await page.keyboard.press('Shift+End'); await sleep(500) }
  await choose(); await ctx.shot('m3-a-chosen'); const b = page.locator('.omne-beside-chosen button'); out.button = await b.getAttribute('aria-label').catch(() => null) ?? await b.innerText(); await press(b); await sleep(500); out.byButton = await state(page); await ctx.shot('m3-b-button')
  await page.keyboard.press('Backspace'); await page.keyboard.press('Backspace'); await choose(); await page.keyboard.press('Meta+Shift+l'); await sleep(500); out.byKey = await state(page); await ctx.shot('m3-c-key')
  await press(tab(page, '文件')); await sleep(500); await rowOf(page, 'docs').dragTo(field(page)); await sleep(600); out.dragged = await state(page); await ctx.shot('m4-a-dragged'); return out }
