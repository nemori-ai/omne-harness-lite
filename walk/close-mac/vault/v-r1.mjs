import { S, busy, fresh, rowOf, say, side, tab } from './v.mjs'
export default async ctx => { const { page, sleep, expect } = ctx; const out = []; const rows = () => side(page).locator('[role=treeitem]').evaluateAll(l => l.map(e => [e.dataset.kind, e.title].join(' ')).filter(t => /日历/u.test(t)))
  const see = async what => { await tab(page, '文件').click(); await sleep(700); out.push([what, await rows()]); await tab(page, '预览').click(); await sleep(400) }
  await fresh(ctx, 'shop'); if (!(await rowOf(page, '促销日历.md').count())) await rowOf(page, 'docs').click(); await sleep(900); await rowOf(page, '促销日历.md').click(); await sleep(1500); await see('开着旧名')
  await say(ctx, '「促销日历」改名叫「活动日历」。'); let still = 0; while (still < 8) { still = (await busy(page).count()) === 0 ? still + 1 : 0; await sleep(1000) } await see('改名后')
  const pane = side(page).locator('.omne-preview-pane:not([hidden])'), code = pane.locator('.cm-content')
  await pane.getByRole('button', { name: '用别的打开' }).click(); await sleep(400); await page.getByRole('menuitem').or(page.getByRole('menuitemradio')).or(page.getByRole('option')).filter({ hasText: /文本|原文|代码|编辑/u }).first().click(); await sleep(900); await see('换成原文')
  await code.click(); await page.keyboard.press('Meta+ArrowDown'); await page.keyboard.type('日历没存', { delay: 30 }); await sleep(800); await see('打了字')
  await sleep(3000); await see('三秒后'); await fresh(ctx, 'shop'); await sleep(1500); out.push(['新会话', await rows()]); await ctx.shot('r1'); return out }
