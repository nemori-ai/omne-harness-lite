// 第 1 到 4 步：交代一件事；右边第一次展开就有「刚改」；单击打开，看过就去掉
import { SHOP, disk, fresh, line, open, over, pane, row, say, shown, side, tab, talk } from './mac-1-2-lib.mjs'
export default async ctx => { const { page, press, expect, sleep } = ctx; const out = {}
  await page.keyboard.press('Meta+n'); await expect(page.getByRole('textbox', { name: '输入消息' })).toBeFocused({ timeout: 90_000 })
  await page.keyboard.press('Meta+o'); await expect(page.getByRole('combobox', { name: '换工作区' })).toBeFocused(); await page.keyboard.type(SHOP, { delay: 4 }); await sleep(900); await ctx.shot('01-a-picker'); await page.keyboard.press('Enter'); await expect(page.locator('.omne-attached')).toHaveText('shop', { timeout: 30_000 }); await sleep(800)
  await say(ctx, '结算页加一个优惠券：total 多收一个 coupon，减去 coupon.off。先别动价格的算法。'); await over(ctx, 6)
  out.cart = disk('src/cart.ts'); await press(page.getByRole('button', { name: 'Agent', exact: true })); await sleep(1500); out.side = await shown(page); out.freshShut = await fresh(page); await ctx.shot('01-b-shut')
  await press(row(page, 'src')); await sleep(800); out.freshOpen = await fresh(page); await ctx.shot('01-c-open')
  const t = Date.now(); await press(row(page, 'cart.ts')); await expect(line(page, 'coupon').first()).toBeVisible({ timeout: 20_000 }); out.openMs = Date.now() - t; out.head = await pane(page).locator('.omne-preview-name').innerText(); await ctx.shot('01-d-cart')
  await press(tab(page, '文件')); await sleep(700); out.freshAfter = await fresh(page); await press(row(page, 'cart.ts')); await sleep(500); out.tabs = await side(page).getByRole('tab').count(); out.talk = (await talk(page)).slice(-900); return out }
