import { paneText, drawn, shownFile } from './v.mjs?2'
export default async ctx => { const { page, press, sleep } = ctx; const out = {}
  out.asked = (await paneText(page)).slice(0, 260)
  const b = shownFile(page).getByRole('button', { name: /换成/u }).first(); out.offer = await b.count(); if (out.offer) await press(b); await sleep(2500); out.drawn = await drawn(page).count(); await ctx.shot('v8-d-drawn'); return out }
