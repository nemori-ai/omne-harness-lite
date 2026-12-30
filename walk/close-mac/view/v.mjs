export * from './lib22.mjs'
import { side, tab, rowOf } from './lib3.mjs'
export const FLOW = '结算流程.excalidraw'
export const shownFile = p => side(p).locator('.omne-preview-pane:not([hidden])')
export const drawn = p => shownFile(p).frameLocator('iframe').frameLocator('iframe').locator('svg').first()
export const paneText = p => shownFile(p).innerText().then(t => t.replace(/\s*\n\s*/gu, ' | ').slice(0, 600))
export const open = async (ctx, name) => { const { page, press, sleep, expect } = ctx; await press(tab(page, '文件')); const dir = rowOf(page, 'design'); await expect(dir).toBeVisible({ timeout: 20_000 }); await sleep(500)
  if (await dir.getAttribute('aria-expanded') !== 'true') await press(dir); const row = rowOf(page, name); await row.scrollIntoViewIfNeeded({ timeout: 10_000 }); await press(row); await sleep(900) }
export const as = async (ctx, title) => { const { page, press, sleep } = ctx; await press(shownFile(page).getByRole('button', { name: '用别的打开' })); await sleep(300); const items = await page.getByRole('menuitemradio').evaluateAll(e => e.map(x => `${x.textContent}${x.getAttribute('aria-checked') === 'true' ? '✓' : ''}`)); await press(page.getByRole('menuitemradio', { name: title })); await sleep(900); return items }
/** Samples pane, box and tool rows every 40 ms, one entry for each change. */
export const watchDraw = p => p.evaluate(() => { clearInterval(globalThis.__dr); globalThis.__drSeen = []; let was = ''; const t0 = performance.now(); globalThis.stillHere = 'yes'
  globalThis.__dr = setInterval(() => { const pane = document.querySelector('.omne-session-side .omne-preview-pane:not([hidden])'); const one = { frame: pane?.querySelectorAll('iframe').length ?? -1, note: /还没有能画/u.test(pane?.innerText ?? ''), text: !!pane?.querySelector('.cm-content'), typed: document.querySelector('[aria-label=输入消息]')?.textContent ?? '', rows: [...document.querySelectorAll('.omne-process [data-trace-header]')].map(h => `${h.dataset.runState}|${h.innerText.replace(/\s+/gu, ' ')}`), said: [...document.querySelectorAll('.omne-message[data-role=assistant]')].at(-1)?.innerText.slice(0, 80) }
    const t = JSON.stringify(one); if (t !== was) { was = t; globalThis.__drSeen.push([Math.round(performance.now() - t0), one]) } }, 40) })
export const drawSeen = p => p.evaluate(() => globalThis.__drSeen)
export const cards = p => p.evaluate(() => [...document.querySelectorAll('[class*=release],[class*=intervention],[data-card]')].map(e => e.innerText.replace(/\s+/gu, ' ').slice(0, 200)))
