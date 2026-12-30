import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { P } from './lib22.mjs'
export default async ctx => { const out = {}; await ctx.relaunch(); const { page, press, sleep, app } = ctx; await sleep(4000)
  const to = join(P, 'desk', '算总价.excalidraw'); await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }) }, to)
  const main = page.locator('.omne-session-main'); const take = main.getByRole('button', { name: '取回 算总价.excalidraw' }).first()
  if (!await take.count()) { out.side = (await page.locator('nav, aside').first().innerText()).slice(0, 400); await press(page.locator('nav, aside').first().getByText(/看一眼 README/u).first()); await sleep(2500) }
  out.enabledBefore = await take.isEnabled(); await press(take); await sleep(3500); out.desk = readdirSync(join(P, 'desk')).map(n => [n, statSync(join(P, 'desk', n)).size]); out.src = statSync(join(P, 'design', '算总价.excalidraw'), { throwIfNoEntry: false })?.size; out.enabledAfter = await take.isEnabled().catch(e => String(e).slice(0, 100)); await ctx.shot('v6-c-taken'); return out }
