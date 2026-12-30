// 打着草稿时让它改名，新会话，走几遍：做了几次、反问几次；草稿都跟到了没有
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { S, busy, flat, fresh, rowOf, say, side, tab, talk } from './v.mjs'
export const rounds = async (ctx, n, label) => { const { page, expect, sleep } = ctx; const out = [], D = join(S, 'docs'); const NAMES = ['定价办法', '价钱怎么来', '怎么定价', '算价规矩', '价格怎么算', '定价细则', '标价规则', '定价原则']
  for (let i = 0; i < n; i++) { const now = readdirSync(D).filter(f => f.endsWith('.md')).find(f => readFileSync(join(D, f), 'utf8').includes('# 怎样定价')).slice(0, -3); const next = NAMES.find(x => x !== now && !existsSync(join(D, `${x}.md`)) && !out.some(o => o.next === x)) ?? `定价${i}`
    await fresh(ctx, 'shop'); if (!(await rowOf(page, `${now}.md`).count())) await rowOf(page, 'docs').click(); await sleep(900); await rowOf(page, `${now}.md`).click(); await sleep(1500)
    const pane = side(page).locator('.omne-preview-pane:not([hidden])'), code = pane.locator('.cm-content')
    if (!(await code.count())) { await pane.getByRole('button', { name: '用别的打开' }).click(); await sleep(400); await page.getByRole('menuitem').or(page.getByRole('menuitemradio')).or(page.getByRole('option')).filter({ hasText: /文本|原文|代码|编辑/u }).first().click(); await sleep(900) }
    if (!(await code.innerText()).includes('人打了一半没存')) { await code.click(); await page.keyboard.press('Meta+ArrowDown'); await page.keyboard.type('人打了一半没存', { delay: 30 }); await sleep(500) }
    await say(ctx, `「${now}」改名叫「${next}」。`); const t0 = Date.now(); let still = 0; await page.mouse.move(600, 500); while (Date.now() - t0 < 5 * 60_000 && still < 8) { still = (await busy(page).count()) === 0 ? still + 1 : 0; await sleep(1000) }
    const did = existsSync(join(D, `${next}.md`)) && !existsSync(join(D, `${now}.md`)); await tab(page, '预览').click().catch(() => {}); await sleep(600)
    const r = { now, next, did, took: Math.round((Date.now() - t0) / 1000), tab: await side(page).getByRole('tab').allInnerTexts(), draft: (await code.innerText().catch(() => '')).includes('人打了一半没存'), onDisk: did && readFileSync(join(D, `${next}.md`), 'utf8').includes('没存'), end: (await talk(page)).slice(-230).replace(/\s+/gu, ' ') }; out.push(r); ctx.say(JSON.stringify(r)); await ctx.shot(`v6-${label}-${i}`) }
  return out }
export default ctx => rounds(ctx, 6, 'now')
