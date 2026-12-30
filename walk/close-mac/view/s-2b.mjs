// 停下卡住的一轮；拿掉它自己写的那份；人从界面上装备着的那份
import { randomUUID } from 'node:crypto'
import { busy } from './lib22.mjs'
import { FLOW, open, paneText, drawn, shownFile } from './v.mjs?2'
export default async ctx => { const { page, press, sleep, d, expect } = ctx; const out = {}
  await page.getByRole('combobox', { name: '输入消息' }).fill('')
  const r = (await d.call('assets/v1', 'describe-asset', { category: 'plugin', name: 'excalidraw-file-viewer' })).json; if (r.outcome === 'succeeded') out.removed = JSON.stringify((await d.call('assets/v1', 'remove-asset', { operation: randomUUID(), holding: r.body.item.holding })).json).slice(0, 120)
  await page.evaluate(() => { globalThis.stillHere = 'yes' })
  await expect(shownFile(page)).toContainText('还没有能画这种文件的 Plugin', { timeout: 20_000 }); out.fallback = true
  await press(page.getByRole('link', { name: '资产', exact: true }).first()); await sleep(800); await press(page.getByText('插件', { exact: true }).first()); await sleep(1500); await ctx.shot('v3-a-by-hand')
  await press(page.getByRole('button', { name: /装上「Excalidraw/u })); await sleep(700); await ctx.shot('v3-b-ask'); const t = Date.now(); await press(page.getByRole('button', { name: '装上', exact: true }).last()); await sleep(2000); await ctx.shot('v3-c-installed'); out.page = (await page.locator('main').last().innerText().catch(() => '')).replace(/\s+/gu, ' ').slice(0, 500)
  return out }
