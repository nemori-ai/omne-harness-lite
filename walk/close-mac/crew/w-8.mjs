// crew 8：退出再打开，先开着 cart.ts，点「运费」那一条
import { shown, tab } from './lib5.mjs'
import { landing, landings, lanes, side } from './crew.mjs'
export default async ctx => { const { expect, sleep } = ctx; await ctx.relaunch(); const { page } = ctx; const out = {}
  await expect(page.getByRole('button', { name: '新建会话' })).toBeEnabled({ timeout: 90_000 }); await sleep(3000); out.url = page.url()
  const row = page.getByRole('link', { name: /优惠券、运费、税/u }).or(page.getByRole('button', { name: /优惠券、运费、税/u })).first(); if ((await landings(page)).length === 0 && await row.count()) await row.click(); await sleep(2500)
  const open = page.locator('.omne-session-bar').getByRole('button', { name: '展开侧边区' }); if (await open.count()) await open.click(); await tab(page, '文件').click().catch(() => {}); await sleep(1500)
  const file = side(page).getByRole('treeitem', { name: 'cart.ts' }); if (!(await file.count())) await side(page).getByRole('treeitem', { name: 'src' }).first().click().catch(() => {}); await sleep(800); await file.first().click().catch(e => (out.noFile = String(e).slice(0, 200))); await sleep(1500); await tab(page, '文件').click().catch(() => {}); await sleep(800)
  out.lanes = await lanes(page); out.landings = await landings(page); await ctx.shot('w8-a-back')
  await landing(page, /运费|shipping/iu).getByRole('button', { name: /^(运费|shipping)/iu }).click(); const it = side(page).locator('.workspace-landing-changes'); await expect(it).toBeVisible({ timeout: 30_000 }); await sleep(1500); await ctx.shot('w8-b-shipping')
  out.changed = await it.locator('.cm-changedLine, .cm-deletedChunk, .cm-insertedLine').allInnerTexts(); out.whole = (await it.innerText()).slice(0, 2500); out.side = await shown(page); return out }
