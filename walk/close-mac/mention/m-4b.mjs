import { join } from 'node:path'
import { P, bar, barText, chip, clear, field, options, pickDir, quiet, type } from './m.mjs'
export default async ctx => { const { page, press, sleep } = ctx; const out = {}; out.lit = await page.locator('.omne-code-lit').allInnerTexts()
  await pickDir(ctx, () => press(bar(page).getByRole('button', { name: '再挂一个工作区' })), 'docs-site'); await page.keyboard.press('Enter'); await quiet(ctx, 'docs-site'); await press(chip(page, 'docs-site')); await sleep(400); await press(page.getByRole('menuitem', { name: '拿掉', exact: true })); await sleep(2000); out.bar = await barText(page)
  await field(page).focus(); await type(ctx, '看 @cou'); await sleep(2500); out.cou = await options(page); await ctx.shot('m4-f-holds'); await clear(ctx); return out }
