// 第 1 到 4 步：交代一件事，逐帧记气泡、停止钮与每一行；右边第一次展开就有「刚改」；单击打开，看过就去掉
import { SHOP, disk, fresh, line, over, pane, row, rowSeen, say, seen, shown, side, sessionOf, tab, talk, watchPage, watchRows } from './w.mjs'
export default async ctx => { const { page, press, expect, sleep, state } = ctx; const out = {}
  await page.keyboard.press('Meta+n'); await expect(page.getByRole('combobox', { name: '输入消息' })).toBeFocused({ timeout: 90_000 })
  await page.keyboard.press('Meta+o'); await expect(page.locator('.omne-place-picker [role=combobox]')).toBeFocused({ timeout: 30_000 }); await page.keyboard.type(SHOP, { delay: 4 }); await sleep(900); await ctx.shot('w1-a-picker'); await page.keyboard.press('Enter'); await expect(page.locator('.omne-attached')).toContainText('shop', { timeout: 30_000 }); await sleep(800)
  await watchPage(page, '结算页加一个优惠券'); await watchRows(page); await say(ctx, '结算页加一个优惠券，先别动价格的算法。'); await sleep(4000); await ctx.shot('w1-b-asked'); await over(ctx, 8); state.session = await sessionOf(ctx)
  const s = await seen(page); out.bubbles = s.filter((e, i) => i === 0 || JSON.stringify(e.bubbles) !== JSON.stringify(s[i - 1].bubbles)).map(e => [e.at, e.bubbles.join(',')]); out.stop = s.filter((e, i) => i === 0 || JSON.stringify(e.buttons) !== JSON.stringify(s[i - 1].buttons)).map(e => [e.at, e.buttons.join(',')])
  out.rows = (await rowSeen(page)).map(e => [e.at, e.rows.map(r => r.split('|').slice(0, 2).join(' '))]); await ctx.shot('w2-a-rows')
  out.changed = ['src/cart.ts', 'src/checkout.ts', 'src/price.ts'].map(f => `--- ${f}\n${disk(f)}`).join('\n')
  const b = page.locator('.omne-session-bar').getByRole('button', { name: '展开侧边区' }); if (await b.count()) await press(b); await sleep(1500); out.side = await shown(page); out.freshShut = await fresh(page); await ctx.shot('w3-a-side')
  if ((await row(page, 'src').getAttribute('aria-expanded')) !== 'true') await press(row(page, 'src')); await sleep(800); out.freshOpen = await fresh(page); await ctx.shot('w3-b-tree')
  await press(row(page, 'cart.ts')); await expect(line(page, 'total').first()).toBeVisible({ timeout: 20_000 }); out.head = await pane(page).locator('.omne-preview-name').innerText()
  await press(tab(page, '文件')); await sleep(700); out.freshAfter = await fresh(page); await press(row(page, 'cart.ts')); await sleep(500); out.tabs = await side(page).getByRole('tab').allInnerTexts(); await ctx.shot('w4-a-cart'); out.talk = (await talk(page)).slice(-900); return out }
