import { lanes, landings, inTalk } from './crew.mjs'
export default async ctx => { const { page } = ctx; await ctx.shot('zz-now'); return { lanes: await lanes(page), landings: await landings(page), talk: (await page.locator('.omne-session-main').innerText()).slice(-700), busy: await page.locator('.omne-session-item').first().innerText() } }
