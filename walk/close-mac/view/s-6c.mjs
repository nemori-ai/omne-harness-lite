import { join } from 'node:path'
import { readdirSync } from 'node:fs'
import { P } from './lib22.mjs'
import { drawn, paneText, shownFile } from './v.mjs?2'
export default async ctx => { const { page, press, sleep, app } = ctx; const out = {}; const main = page.locator('.omne-session-main')
  out.names = await main.getByRole('button', { name: /算总价/u }).evaluateAll(e => e.map(x => x.getAttribute('aria-label') ?? x.textContent)); await ctx.shot('v6-a-delivered')
  await press(main.getByRole('button', { name: /算总价/u }).first()); await sleep(1500); out.drawn = await drawn(page).waitFor({ timeout: 20_000 }).then(() => true, () => false); out.pane = (await paneText(page)).slice(0, 200); await ctx.shot('v6-b-open')
  const to = join(P, 'desk', '算总价.excalidraw'); await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }) }, to)
  const take = shownFile(page).getByRole('button', { name: /取回/u }).first(); await press(take); await sleep(2500); out.desk = readdirSync(join(P, 'desk')); return out }
