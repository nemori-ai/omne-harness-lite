// mention 8：指的东西没了，整句不收；换掉再发
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { bubbles, chips, clear, field, notes, over, send, state, take } from './m.mjs'
import { SHOP } from './w.mjs'
export default async ctx => { const { page, expect, sleep } = ctx; const out = {}
  await clear(ctx); const n = await bubbles(page).count(); await take(ctx, '这个 @old', 'old.ts'); await take(ctx, '和 @price', 'price.ts'); await page.keyboard.type('各导出了什么？'); rmSync(join(SHOP, 'src/old.ts')); await page.keyboard.press('Enter'); await expect(notes(page)).toContainText('不在了', { timeout: 30_000 }); await sleep(500); out.refused = await state(page); out.bubbles = await bubbles(page).count() - n; await ctx.shot('m8-a-refused')
  await chips(page).first().click(); await sleep(300); await ctx.shot('m8-b-pressed'); await page.keyboard.press('Escape'); await field(page).click(); await page.keyboard.press('Meta+ArrowUp'); for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight'); out.caret = await state(page); await page.keyboard.press('Backspace'); await sleep(200); out.without = await state(page); await page.keyboard.press('Enter'); await sleep(1500); await over(ctx, 4); out.sent = await bubbles(page).count() - n; await ctx.shot('m8-c-sent'); return out }
