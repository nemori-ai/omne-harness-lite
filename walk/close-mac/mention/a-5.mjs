// attach 8：开着它的标签时拿掉；枚与树没了，标签留着，@ 也搜不到
import { bar, barText, chip, clear, groups, marks, options, pane, rowOf, shown, side, tab, type, field } from './m.mjs'
export default async ctx => { const { page, sleep, press, expect } = ctx; const out = {}
  await clear(ctx); await type(ctx, '@coupon'); await sleep(1500); out.before = await options(page); await clear(ctx)
  await press(tab(page, '文件')); const rows = side(page).getByRole('treeitem', { name: 'api-client' }).first(); if ((await rows.getAttribute('aria-expanded')) !== 'true') await press(rows); await sleep(800); out.rows = (await shown(page)).rows
  await press(rowOf(page, 'coupon.js').first()).catch(async () => { await press(side(page).getByRole('treeitem', { name: 'src', exact: true }).last()); await sleep(600); await press(rowOf(page, 'coupon.js').first()) }); await sleep(2000); await ctx.shot('a8-a-open')
  await press(chip(page, 'api-client')); await sleep(500); await press(page.getByRole('menuitem', { name: '拿掉', exact: true })); await expect(bar(page)).not.toContainText('api-client', { timeout: 20_000 }); await sleep(1500); out.bar = await barText(page); out.marks = (await marks(page)).slice(-2); out.side = await side(page).innerText().then(t => t.slice(0, 400)); await ctx.shot('a8-b-taken')
  await field(page).click(); await type(ctx, '@coupon'); await sleep(1500); out.after = await groups(page); await ctx.shot('a8-c-at'); await clear(ctx); return out }
