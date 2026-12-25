// 没画 12：按快捷键开新会话，带着上次那个；侧栏写主工作区的名字，还能按它筛
import { composer, line, picker, words } from './lib-switch.mjs'
export default async ctx => { const { page, expect, sleep } = ctx; const out = {}
  await page.keyboard.press('Meta+n'); await expect(composer(page)).toBeFocused({ timeout: 90_000 }); await expect(line(page)).toHaveText('returns-admin', { timeout: 60_000 }); out.line = await line(page).innerText(); out.new = await page.locator('.omne-sessions-new-place').innerText(); await sleep(800)
  out.side = await page.evaluate(() => [...document.querySelectorAll('.omne-session-item')].map(e => e.innerText.replace(/\n+/gu, ' / '))); await ctx.shot('05-a-new')
  out.sideText = await page.evaluate(() => [...document.querySelectorAll('nav button, aside button, aside select, nav select')].map(e => (e.getAttribute('aria-label') ?? e.textContent).trim()).join(' | ').slice(0, 1200))
  await page.keyboard.press('Meta+o'); await expect(words(page)).toBeFocused(); await sleep(700); out.picker = (await picker(page).innerText()).replace(/\n+/gu, ' / '); await ctx.shot('05-b-recent'); await page.keyboard.press('Escape'); out.errors = ctx.errors; return out }
