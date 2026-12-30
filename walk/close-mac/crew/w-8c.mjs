import { tab } from './lib5.mjs'
import { side } from './crew.mjs'
export default async ctx => { const { page, sleep } = ctx; const out = {}; await tab(page, '文件').click(); await sleep(500); await tab(page, '全部').click(); await sleep(1200)
  const item = n => side(page).getByRole('treeitem', { name: new RegExp(`^${n}`, 'u') }).first(); if (!(await item('cart\\.ts').count())) { await item('src').click(); await sleep(900) } await item('cart\\.ts').click(); await sleep(1800); await ctx.shot('w8-c-cart')
  await tab(page, '文件').click(); await tab(page, '改动').click(); await sleep(800); await side(page).locator('.workspace-landing').nth(1).getByRole('button', { name: /^shipping/iu }).click(); await sleep(1500); await ctx.shot('w8-d-both')
  out.tabs = await side(page).getByRole('tab').allInnerTexts(); out.segments = await side(page).locator('[data-segment]').allInnerTexts(); await tab(page, '文件').click(); return out }
