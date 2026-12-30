import { over, say, side } from './lib22.mjs'
export default async ctx => { const { page, press, sleep } = ctx; const out = {}
  const row = page.locator('nav, aside').first().getByText(/看一眼 README/u).first(); await press(row); await sleep(1500); out.chip = await page.locator('.omne-looking').count(); out.pane = await page.locator('.omne-session-side').getAttribute('data-open'); await ctx.shot('v9-d-no-chip'); return out }
