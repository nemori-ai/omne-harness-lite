import { join } from 'node:path'
import { readdirSync } from 'node:fs'
import { P, composer, say, over, talk } from './lib22.mjs'
import { drawn, paneText, shownFile } from './v.mjs?2'
import { side } from './lib3.mjs'
export default async ctx => { const { page, press, sleep, expect, app } = ctx; const out = {}
  await say(ctx, '按 src/cart.ts 现在的代码，画一张「算总价」的流程图，存成 design/算总价.excalidraw，然后把这个文件交付给我。'); await over(ctx, 10); out.talk = (await talk(page)).slice(-900); await ctx.shot('v6-a-delivered')
  const card = page.locator('.omne-session-main').getByRole('button', { name: /算总价\.excalidraw/u }).last(); out.cards = await page.locator('.omne-session-main').getByText('算总价.excalidraw').count(); await press(await card.count() ? card : page.locator('.omne-session-main').getByText('算总价.excalidraw').last()); await sleep(1500)
  out.drawn = await drawn(page).waitFor({ timeout: 20_000 }).then(() => true, () => false); out.pane = (await paneText(page)).slice(0, 300); out.tabs = await side(page).evaluate(e => [...e.querySelectorAll('[role=tab],[data-tab]')].map(x => x.textContent)); await ctx.shot('v6-b-open')
  const to = join(P, 'desk', '算总价.excalidraw'); await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }) }, to)
  const take = shownFile(page).getByRole('button', { name: '取回' }); if (await take.count()) { const down = page.waitForEvent('download', { timeout: 8000 }).catch(() => null); await press(take); const got = await down; if (got) await got.saveAs(to); await sleep(1500) } out.desk = readdirSync(join(P, 'desk')); return out }
