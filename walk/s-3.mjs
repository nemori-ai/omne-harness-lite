import { side, rowOf, tab, code } from './lib5.mjs'
const shown = p => p.evaluate(() => { const s = document.querySelector('.omne-session-side'); const m = document.querySelector('.omne-session-main').getBoundingClientRect(); const r = s?.getBoundingClientRect()
  return { open: s?.dataset.open, how: s?.dataset.presentation, on: [...(s?.querySelectorAll('[data-segment]') ?? [])].map(e => `${e.textContent}${e.getAttribute('aria-pressed') === 'true' ? '*' : ''}`), above: s?.querySelector('.workspace-files-of')?.innerText.replace(/\n/gu, ' '), rows: [...(s?.querySelectorAll('[role=treeitem]') ?? [])].map(e => e.innerText.replace(/\n/gu, ' ')), talk: [m.left, m.right].map(Math.round), side: r && [r.left, r.right].map(Math.round) } })
export default async ctx => { const { page, press, expect, sleep } = ctx; const out = {}
  out.before = await shown(page)
  await press(page.locator('.omne-session-bar').getByRole('button', { name: '展开侧边区' })); const t = Date.now()
  await expect(rowOf(page, 'src')).toBeVisible({ timeout: 30_000 }); out.treeAfterMs = Date.now() - t
  await sleep(1200); await ctx.shot('03-a-opened'); out.opened = await shown(page)
  await press(rowOf(page, 'src')); await sleep(900); await ctx.shot('03-b-src-open'); out.src = await shown(page)
  await press(rowOf(page, 'cart.ts')); const o = Date.now(); await expect(code(page)).toContainText('priceOf', { timeout: 30_000 }); out.openedAfterMs = Date.now() - o
  await sleep(900); await ctx.shot('04-a-cart')
  const head = async () => ({ tabs: await side(page).getByRole('tab').allInnerTexts(), name: (await side(page).locator('.omne-preview-name:visible').innerText()).replace(/\n/gu, ' '), on: (await shown(page)).on, lines: (await code(page).innerText()).split('\n').length })
  out.cart = await head()
  await press(tab(page, '文件')); await sleep(800); await ctx.shot('04-b-back-on-tree'); out.back = await shown(page)
  await press(rowOf(page, 'cart.ts')); await sleep(900); out.again = await head(); await ctx.shot('04-c-same-tab')
  await press(tab(page, '文件')); await press(rowOf(page, 'index.ts')); await sleep(700); out.one = await head()
  await press(tab(page, '文件')); await press(rowOf(page, 'docs')); await sleep(700); await press(rowOf(page, 'index.ts').first()); await sleep(900); out.two = await head(); await ctx.shot('04-d-two-of-a-name')
  return out }
