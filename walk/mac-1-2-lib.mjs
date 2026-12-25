export * from './lib5.mjs'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
export const SHOP = join(process.env.L_PROJECTS, 'shop')
export const disk = f => readFileSync(join(SHOP, f), 'utf8')
export const side = p => p.locator('.omne-session-side')
export const tab = (p, n) => side(p).getByRole('button', { name: n, exact: true }).and(p.locator('[data-segment]'))
export const row = (p, n) => side(p).getByRole('treeitem', { name: n, exact: true })
export const fresh = p => side(p).getByRole('treeitem').filter({ hasText: '刚改' }).locator('.workspace-file-name').allTextContents()
export const pane = p => side(p).locator('.omne-preview-pane:not([hidden])')
export const line = (p, words) => pane(p).locator('.cm-content .cm-line', { hasText: words })
export const save = p => pane(p).getByRole('button', { name: '保存', exact: true })
export const status = p => pane(p).locator('.omne-file-status').innerText().catch(() => '')
export const notice = p => pane(p).locator('[data-inline-notice]').allInnerTexts()
export const dots = p => side(p).getByRole('img', { name: '有没存的改动' }).count()
export const open = async (ctx, dir, name) => { const { page, press } = ctx; await press(tab(page, '文件')); if (dir && (await row(page, dir).getAttribute('aria-expanded')) !== 'true') await press(row(page, dir)); await press(row(page, name)); await line(page, '').first().waitFor({ timeout: 30_000 }) }
export const end = async (ctx, words) => { await ctx.press(line(ctx.page, words).first()); await ctx.page.keyboard.press('End') }
export const talk = p => p.evaluate(() => document.querySelector('.omne-session-main')?.innerText)
/** 眼前那一行每一帧画在哪；跳一下又回来也记得下。 */
export const watchLine = (p, words) => p.evaluate(w => { const seen = (globalThis.__line = []); const run = (globalThis.__lineRun = {}); const port = new MessageChannel()
  port.port1.onmessage = () => { const e = [...document.querySelectorAll('.omne-preview-pane:not([hidden]) .cm-line')].find(x => x.textContent.includes(w)); const y = e ? Math.round(e.getBoundingClientRect().top) : 'gone'; if (seen.at(-1) !== y) seen.push(y) }
  const f = () => { if (globalThis.__lineRun !== run) return; port.port2.postMessage(0); requestAnimationFrame(f) }; requestAnimationFrame(f) }, words)
export const lineSeen = p => p.evaluate(() => { globalThis.__lineRun = null; return globalThis.__line })
/** 真的组字：系统输入法发的那几件事，经调试协议送。 */
export const compose = async (ctx, steps, commit) => { const s = await ctx.page.context().newCDPSession(ctx.page); for (const t of steps) { await s.send('Input.imeSetComposition', { text: t, selectionStart: t.length, selectionEnd: t.length }); await ctx.sleep(260) } return async () => { await s.send('Input.insertText', { text: commit }) } }
export const until = async (what, read, ok, ms = 120_000) => { const t = Date.now(); let v; for (;;) { v = await read(); if (ok(v)) return { ms: Date.now() - t, v }; if (Date.now() - t > ms) return { late: what, v }; await new Promise(r => setTimeout(r, 100)) } }
