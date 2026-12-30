// mention 1、2：新会话只挂 shop；agent 刚改过 coupon.ts、开着 cart.ts，打一个 @；再打 cou 回车，退格一次整个删
import { bar, chips, clear, groups, list, options, over, pickDir, quiet, rowOf, say, side, sessionOf, state, tab, type, field, composer, barText } from './m.mjs'
export default async ctx => { const { page, press, expect, sleep } = ctx; const out = {}
  await page.keyboard.press('Meta+n'); await expect(composer(page)).toBeFocused({ timeout: 90_000 }); await sleep(2500)
  for (const n of ['docs-site', 'api-client', 'returns-admin']) { const c = bar(page).getByRole('button', { name: new RegExp(`^${n}`, 'u') }).first(); if (await c.count()) { await press(c); await sleep(400); await press(page.getByRole('menuitem', { name: '拿掉', exact: true })); await sleep(1500) } }
  if (!(await barText(page)).includes('shop')) { await pickDir(ctx, () => page.keyboard.press('Meta+o'), 'shop'); await page.keyboard.press('Enter'); await quiet(ctx, 'shop') } out.bar = await barText(page)
  await say(ctx, '给 src/coupon.ts 开头加一行注释，写明金额单位是分。只改这一处。'); await over(ctx, 6); ctx.state.session = await sessionOf(ctx)
  if ((await side(page).getAttribute('data-open')) !== 'true') await press(page.getByRole('button', { name: 'Agent', exact: true })); await sleep(800); await press(tab(page, '文件')); const s = rowOf(page, 'src'); if ((await s.getAttribute('aria-expanded')) !== 'true') await press(s); await press(rowOf(page, 'cart.ts')); await sleep(1500)
  await field(page).click(); await type(ctx, '折扣不对，看 @'); await expect(list(page)).toBeVisible(); await sleep(1200); out.bare = await groups(page); out.at = await state(page); await ctx.shot('m1-a-bare')
  await type(ctx, 'cou'); await sleep(1200); out.cou = await options(page); await ctx.shot('m2-a-cou'); await page.keyboard.press('Enter'); await expect(chips(page)).toHaveText(['@coupon.ts']); await ctx.shot('m2-b-chip'); out.chip = await state(page)
  await page.keyboard.press('Backspace'); await page.keyboard.press('Backspace'); out.deleted = await state(page); await page.keyboard.press('Meta+z'); out.undone = await state(page); return out }
