// mention 7：没挂上的工作区；只剩这一组时回车不替你挂；移到它才算
import { barText, chips, clear, field, groups, history, list, notes, options, over, state, talk, type, calls } from './m.mjs'
export default async ctx => { const { page, press, sleep } = ctx; const out = {}
  await clear(ctx); await type(ctx, '说明也看 @coupon-g'); await sleep(2000); out.groups = await groups(page); await ctx.shot('m7-a-unattached'); out.selected = await list(page).locator('[data-selected=true],[aria-selected=true]').allInnerTexts().catch(() => []); await page.keyboard.press('Enter'); await sleep(900); out.afterEnter = await state(page); out.bar0 = await barText(page)
  if (await list(page).count() === 0) { await clear(ctx); await type(ctx, '说明也看 @coupon-g'); await sleep(1500) }
  await page.keyboard.press('ArrowDown'); await sleep(200); await ctx.shot('m7-b-moved'); await page.keyboard.press('Enter'); await sleep(2500); out.taken = await state(page); out.bar = await barText(page); await ctx.shot('m7-c-attached')
  await page.keyboard.type('，补一句「不与满减同享」。', { delay: 30 }); await page.keyboard.press('Enter'); await sleep(1500); await over(ctx, 6); out.calls = await calls(page); out.talk = (await talk(page)).slice(-500); const h = history(ctx); const at = h.lastIndexOf('不与满减同享」'); out.told = h.slice(Math.max(0, h.lastIndexOf('说明也看')) , h.lastIndexOf('说明也看') + 700); return out }
