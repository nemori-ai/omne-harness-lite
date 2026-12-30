import { bar, barText, chip, marks, over, rowOf, say, side, tab, talk } from './lib22.mjs'
export default async ctx => { const { page, sleep, press, expect } = ctx; const out = {}
  await say(ctx, '在 docs-site 里起一个后台命令：sleep 400，让它在后台跑着，不用等它，起好了就告诉我。'); await over(ctx, 5)
  await press(side(page).getByRole('treeitem', { name: 'pages', exact: true })); await sleep(800); await press(rowOf(page, 'checkout.md')); await sleep(2500); await ctx.shot('08-a-open'); out.idleSeconds = Math.round((Date.now() - ctx.state.idle) / 1000)
  await press(chip(page, 'docs-site')); await sleep(500); await press(page.getByRole('menuitem', { name: '拿掉', exact: true })); const t = Date.now(); await expect(page.locator('.omne-session-main').getByRole('button', { name: /^停止 / })).toBeVisible({ timeout: 20_000 }); out.listed = Date.now() - t; await sleep(1200)
  out.bar = await barText(page); out.marks = (await marks(page)).slice(-2); out.side = await side(page).innerText().then(t => t.slice(0, 260)); await ctx.shot('08-b-taken')
  await press(page.locator('.omne-session-main').getByRole('button', { name: /^停止 / })); await sleep(3500); out.after = await barText(page); await ctx.shot('08-c-stopped'); return out }
