// 拿掉；run-code 设成询问；正改着原文时让它装：先出卡，准了才装，不换掉正改的字
import { randomUUID } from 'node:crypto'
import { composer, over, talk, busy } from './lib22.mjs'
import { FLOW, open, paneText, drawn, shownFile } from './v.mjs?2'
export default async ctx => { const { page, press, sleep, d, expect } = ctx; const out = {}
  await open(ctx, FLOW)
  await expect(shownFile(page).locator('.cm-content')).toBeVisible({ timeout: 20_000 }); out.back = (await paneText(page)).slice(0, 120); await ctx.shot('v8-a-taken-off')
  const target = { owner: { kind: 'asset', category: 'tool', name: 'OmneExtensions' }, item: 'run-code' }
  const now = (await d.call('assets/v1', 'describe-setting', target)).json; out.set = JSON.stringify((await d.call('assets/v1', 'set-setting', { ...target, operation: randomUUID(), expectedRevision: now.body.item.revision, value: { kind: 'permission', pick: 'ask' } })).json)
  await press(shownFile(page).locator('.cm-line').nth(1)); await page.keyboard.press('End'); await page.keyboard.type(' ', { delay: 60 }); await sleep(600)
  await press(composer(page)); await page.keyboard.type('刚才那个画图的我拿掉了，再装一次。', { delay: 40 }); await page.keyboard.press('Enter')
  const allow = page.getByRole('button', { name: /^(这次)?(允许|准|放行)/u }).first(); await allow.waitFor({ timeout: 120_000 }); await sleep(800); await ctx.shot('v8-b-card')
  out.card = await allow.evaluate(e => { let x = e; for (let i = 0; i < 7 && x.parentElement; i++) x = x.parentElement; return x.innerText.replace(/\s*\n\s*/gu, ' | ').slice(0, 1200) }); out.before = (await paneText(page)).slice(0, 160)
  await press(allow); await over(ctx, 5); await sleep(1500); out.after = (await paneText(page)).slice(0, 300); out.stillText = await shownFile(page).locator('.cm-content').count(); await ctx.shot('v8-c-offer'); out.talk = (await talk(page)).slice(-700); return out }
