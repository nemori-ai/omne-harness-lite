import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { SHOP, line, notice, pane, side, tab, fresh } from './mac-1-2-lib.mjs'
export default async ctx => { const { page, press, sleep } = ctx; const out = { disk: readdirSync(join(SHOP, 'src')) }
  out.tabs = await side(page).getByRole('tab').allInnerTexts(); await press(side(page).getByRole('tab', { name: /tax|rates/u }).first()); await sleep(1200); out.head = await pane(page).locator('.omne-preview-name').innerText(); out.notice = await notice(page); out.mine = await line(page, '免税').allInnerTexts(); out.pane = (await pane(page).innerText()).slice(0, 300); await ctx.shot('04-g-renamed-later')
  await press(tab(page, '文件')); await sleep(600); out.tree = await side(page).getByRole('treeitem').allInnerTexts(); await ctx.shot('04-h-tree'); return out }
