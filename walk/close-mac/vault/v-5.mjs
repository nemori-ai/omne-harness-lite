// vault 没画：同一篇另用普通标签开着并打了字，改名后草稿跟到新名字
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { S, busy, flat, git, say, side, tab, talk } from './v.mjs'
import { broken } from './scan.mjs'
export default async ctx => { const { page, expect, sleep } = ctx; const out = {}, D = join(S, 'docs')
  
  await tab(page, '预览').click(); await side(page).getByRole('tab', { name: '价格怎么算.md' }).click(); await sleep(800)
  out.buttons = await side(page).locator('.omne-preview-pane:not([hidden])').getByRole('button').evaluateAll(l => l.map(b => b.getAttribute('aria-label') ?? b.textContent))
  await side(page).locator('.omne-preview-pane:not([hidden])').getByRole('button', { name: '用别的打开' }).click(); await sleep(500); out.ways = await page.getByRole('menuitem').or(page.getByRole('menuitemradio')).or(page.getByRole('option')).allInnerTexts(); await ctx.shot('v5-0-ways'); await page.getByRole('menuitem').or(page.getByRole('menuitemradio')).or(page.getByRole('option')).filter({ hasText: /文本|原文|代码|编辑/u }).first().click(); await sleep(1200)
  const code = side(page).locator('.omne-preview-pane:not([hidden]) .cm-content'); await expect(code).toBeVisible(); await code.click(); await page.keyboard.press('Meta+ArrowDown'); await page.keyboard.type('人打了一半没存', { delay: 40 }); await sleep(500); await ctx.shot('v5-a-draft'); out.draftTab = await side(page).getByRole('tab').allInnerTexts()
  await say(ctx, '再把「价格怎么算」改名叫「定价办法」。'); const t0 = Date.now(); let still = 0; await page.mouse.move(600, 500); while (Date.now() - t0 < 6 * 60_000 && still < 8) { still = (await busy(page).count()) === 0 ? still + 1 : 0; await sleep(1000) }
  out.took = Math.round((Date.now() - t0) / 1000); out.exists = [existsSync(join(D, '定价办法.md')), existsSync(join(D, '价格怎么算.md'))]; out.tabs = await side(page).getByRole('tab').allInnerTexts(); out.pane = (await flat(side(page).locator('.omne-preview-pane:not([hidden])'))).slice(0, 500); out.onDisk = existsSync(join(D, '定价办法.md')) && readFileSync(join(D, '定价办法.md'), 'utf8').includes('没存'); out.broken = broken(D); await ctx.shot('v5-b-after'); out.end = (await talk(page)).slice(-500); return out }
