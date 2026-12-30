export * from './lib22.mjs'
import { basename } from 'node:path'
import { writeFileSync } from 'node:fs'
import { sessionOf } from './lib3.mjs'
export { sessionOf }
export const field = p => p.getByRole('combobox', { name: '输入消息' })
export const chips = p => field(p).locator('.omne-pointed')
export const notes = p => p.locator('.omne-composer-note')
export const bubbles = p => p.locator('.omne-message[data-role=user]')
export const list = p => p.getByRole('listbox', { name: '能指给 agent 的' })
export const options = p => list(p).getByRole('option').allInnerTexts().then(t => t.map(x => x.replace(/\s*\n\s*/gu, ' · ')))
export const groups = p => list(p).evaluate(e => e.innerText.replace(/\n+/gu, ' | ')).catch(() => 'none')
export const send = p => p.getByRole('button', { name: '发送' })
export const pane = p => p.locator('.omne-session-side .omne-preview-pane:not([hidden])')
export const state = async p => ({ field: await field(p).innerText(), chips: await chips(p).allInnerTexts(), labels: await chips(p).evaluateAll(e => e.map(x => x.getAttribute('aria-label') ?? '')), notes: await notes(p).allInnerTexts(), focused: await field(p).evaluate(e => e === document.activeElement || e.contains(document.activeElement)) })
export const clear = async ctx => { await field(ctx.page).click(); await ctx.page.keyboard.press('Meta+a'); await ctx.page.keyboard.press('Backspace') }
export const type = async (ctx, words) => { await ctx.page.keyboard.type(words, { delay: 60 }) }
/** 打字、等头一项对得上，回车成一枚。 */
export const take = async (ctx, words, name) => { const { page, expect } = ctx; await type(ctx, words); await expect(list(page).getByRole('option').first()).toContainText(name, { timeout: 15_000 }); await page.keyboard.press('Enter'); await expect(chips(page).last()).toContainText(name) }
export const history = ctx => { const h = ctx.d.omne(['read-history', '--session', ctx.state.session]).stdout; writeFileSync(ctx.d.file('history.txt'), h); return h }
/** 最后一句人话之后，模型依次调了什么。 */
export const calls = p => p.evaluate(() => { const rows = [...document.querySelectorAll('.omne-session-main .omne-message[data-role=user], .omne-session-main .omne-process')]; const last = rows.findLastIndex(e => e.matches('.omne-message')); return rows.slice(last + 1).map(e => e.innerText.replace(/\s+/gu, ' ').slice(0, 160)) })
export const step = import.meta.url && basename(import.meta.url)
