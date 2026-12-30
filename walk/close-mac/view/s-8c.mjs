import { busy, talk } from './lib22.mjs'
import { paneText, shownFile, drawn } from './v.mjs?2'
export default async ctx => { const { page, press, sleep } = ctx; const out = { cards: [] }; const allow = page.getByRole('button', { name: '本次放行' }).first(); const until = Date.now() + 240_000; await busy(page).first().waitFor({ timeout: 20_000 }).catch(() => {})
  while (Date.now() < until) { if (await allow.count() === 0) { if (await busy(page).count() === 0) break; await sleep(400); continue }
    await sleep(500); const card = await allow.evaluate(e => { let x = e; while (x.parentElement && !/需要你授权/u.test(x.innerText)) x = x.parentElement; return x.innerText.replace(/\s*\n\s*/gu, ' | ').slice(0, 900) }); out.cards.push(card)
    if (/OmneExtensions/u.test(card) && /install|装/u.test(card)) { await ctx.shot('v8-b-card'); const d = page.getByRole('button', { name: '详情' }).first(); if (await d.count()) { await press(d); await sleep(500); await ctx.shot('v8-b2-detail') } out.detail = await page.locator('.omne-session-main').innerText().then(t => t.slice(t.lastIndexOf('需要你授权')).replace(/\s*\n\s*/gu, ' | ').slice(0, 1500)); out.before = (await paneText(page)).slice(0, 130) }
    await press(allow); await sleep(1200) }
  await sleep(1500); out.after = (await paneText(page)).slice(0, 200); out.text = await shownFile(page).locator('.cm-content').count(); out.frames = await shownFile(page).locator('iframe').count(); await ctx.shot('v8-c-offer'); out.talk = (await talk(page)).slice(-500); return out }
