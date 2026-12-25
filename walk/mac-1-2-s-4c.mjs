// 有草稿时 agent 用文件工具挪走：草稿跟到新名字，存得上
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { SHOP, disk, end, line, notice, open, over, pane, say, side, status, until } from './mac-1-2-lib.mjs'
export default async ctx => { const { page, sleep } = ctx; const out = {}
  await open(ctx, 'src', 'checkout.ts'); await end(ctx, 'checkout = '); await page.keyboard.type(' // 结算', { delay: 60 })
  await say(ctx, '用 Files 的 move 把 src/checkout.ts 挪到 src/pay.ts，只挪这一个，别的不用改，也不用跑测试。'); const t = Date.now(); out.moved = await until('跟过去', () => pane(page).locator('.omne-preview-name').innerText(), v => v.includes('pay.ts')); await over(ctx, 4)
  out.tabs = await side(page).getByRole('tab').allInnerTexts(); out.notice = await notice(page); out.mine = await line(page, '结算').allInnerTexts(); await ctx.shot('04-i-moved'); await line(page, '结算').click(); await page.keyboard.press('Meta+s'); out.saved = await until('存上', () => status(page), v => v.includes('存上了'), 20_000); out.disk = disk('src/pay.ts'); out.old = existsSync(join(SHOP, 'src/checkout.ts')); await ctx.shot('04-j-saved'); out.errors = ctx.errors; return out }
