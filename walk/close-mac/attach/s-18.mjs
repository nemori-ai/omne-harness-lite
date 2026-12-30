import { barText } from './lib22.mjs'
export default async ctx => { const { page, sleep, press } = ctx; const out = {}; const nav = page.locator('nav, aside').first(); const row = nav.getByText('派一个 agent 去做').first(); await row.hover(); await sleep(500)
  out.html = await row.evaluate(e => { let x = e; for (let i = 0; i < 4 && x.parentElement; i++) x = x.parentElement; return [...x.querySelectorAll('button')].map(b => b.getAttribute('aria-label') ?? b.textContent) })
  const back = nav.getByRole('button', { name: /撤销归档/u }).first(); out.found = await back.count(); if (out.found) { await press(back); await sleep(3000); const r = nav.getByText('派一个 agent 去做').first(); await press(r); await sleep(2500); out.back = await barText(page) } await ctx.shot('12-c-back'); return out }
