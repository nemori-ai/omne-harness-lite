import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { P, composer, over } from './lib22.mjs'
import { drawn, paneText } from './v.mjs?2'
import { side } from './lib3.mjs'
export default async ctx => { const { page, press, sleep } = ctx; const out = {}
  const bytes = readFileSync(join(P, 'desk', '算总价.excalidraw')).toString('base64'); const box = composer(page)
  const data = await page.evaluateHandle(b => { const t = new DataTransfer(); t.items.add(new File([Uint8Array.from(atob(b), c => c.charCodeAt(0))], '算总价.excalidraw', { type: '' })); return t }, bytes)
  for (const type of ['dragenter', 'dragover', 'drop']) await box.dispatchEvent(type, { dataTransfer: data }); await sleep(2000); await ctx.shot('v6-c-dropped')
  await press(box); await page.keyboard.type('这张我存到桌面了，先放着，回一个「好」就行。', { delay: 40 }); await page.keyboard.press('Enter'); await over(ctx, 4)
  const mine = page.locator('.omne-message[data-role=user]').last(); out.bubble = await mine.innerText(); const k = mine.getByRole('button', { name: /算总价/u }).first(); await press(await k.count() ? k : mine.getByText('算总价').first()); await sleep(1500)
  out.drawn = await drawn(page).waitFor({ timeout: 20_000 }).then(() => true, () => false); out.pane = (await paneText(page)).slice(0, 300); out.side = (await side(page).innerText()).replace(/\s+/gu, ' ').slice(0, 300); await ctx.shot('v6-d-attachment'); return out }
