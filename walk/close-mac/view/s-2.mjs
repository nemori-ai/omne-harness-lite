import { composer, over, talk } from './lib22.mjs'
import { FLOW, drawn, drawSeen, open, paneText, watchDraw } from './v.mjs?2'
export default async ctx => { const { page, press, sleep, expect } = ctx; const out = {}
  await open(ctx, FLOW); await sleep(600); out.looking = await page.locator('.omne-looking').allInnerTexts(); await ctx.shot('v2-a-looking'); await watchDraw(page)
  await press(composer(page)); await page.keyboard.type('这张图我想直接看，装一个能画它的。', { delay: 45 }); await page.keyboard.press('Enter'); ctx.say(`发出 film ${ctx.filmAt()}s`)
  await sleep(700); await page.keyboard.type('顺便等下再看看优惠券', { delay: 60 })
  await drawn(page).waitFor({ timeout: 180_000 }).catch(e => (out.drawFail = String(e).slice(0, 200))); await ctx.shot('v4-a-drawn'); await over(ctx, 5); await ctx.shot('v4-b-over')
  out.seen = (await drawSeen(page)).map(([at, e]) => `${at} f${e.frame} note${e.note ? 1 : 0} text${e.text ? 1 : 0} [${e.typed}] ${e.rows.slice(-3).join(' ; ')} || ${e.said}`); out.still = await page.evaluate(() => globalThis.stillHere); out.pane = await paneText(page); out.talk = (await talk(page)).slice(-1500); out.typed = await composer(page).innerText(); return out }
