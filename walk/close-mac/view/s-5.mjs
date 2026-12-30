import { FLOW, as, drawn, open, paneText, shownFile } from './v.mjs?2'
import { side } from './lib3.mjs'
export default async ctx => { const { page, press, sleep, expect } = ctx; const out = {}; const box = page.getByRole('combobox', { name: '输入消息' })
  await box.fill('')
  await as(ctx, 'Excalidraw 画布'); await expect(drawn(page)).toBeVisible({ timeout: 20_000 }); await ctx.shot('v5-0-drawn'); out.menu1 = await as(ctx, '文字与代码'); await expect(shownFile(page).locator('.cm-content')).toBeVisible(); await ctx.shot('v5-a-text')
  await press(side(page).getByRole('button', { name: /^关闭/u }).last()); await sleep(500); await open(ctx, FLOW); out.reopened = (await paneText(page)).slice(0, 200); await ctx.shot('v5-b-reopened')
  await open(ctx, '退货流程.excalidraw'); out.sameKind = (await paneText(page)).slice(0, 120)
  out.menu2 = await as(ctx, 'Excalidraw 画布'); await expect(drawn(page)).toBeVisible({ timeout: 20_000 }); await ctx.shot('v5-c-back')
  // zoom, leave the tab, come back
  const frame = shownFile(page).locator('iframe').first(); const b = await frame.boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  for (const n of ['放大', '放大', '放大']) { const k = shownFile(page).getByRole('button', { name: n }); if (await k.count()) await press(k) }
  await page.mouse.move(b.x + 200, b.y + 200); await page.mouse.down(); await page.mouse.move(b.x + 80, b.y + 150, { steps: 8 }); await page.mouse.up(); await sleep(500)
  const place = () => drawn(page).evaluate(e => e.style.transform || getComputedStyle(e).transform); out.moved = await place(); await ctx.shot('v5-d-moved')
  await open(ctx, FLOW); await sleep(1200); out.flowNow = (await paneText(page)).slice(0, 80); await open(ctx, '退货流程.excalidraw'); await sleep(1200); out.after = await place(); await ctx.shot('v5-e-came-back'); return out }
