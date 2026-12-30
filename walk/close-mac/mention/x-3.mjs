// 变过（等版本问回来再改）；在看与 ×
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { bubbles, clear, field, history, over, rowOf, side, tab, take } from './m.mjs'
import { SHOP } from './w.mjs'
const told = (h, words) => h.slice(h.lastIndexOf(words), h.lastIndexOf(words) + 420)
export default async ctx => { const { page: p, sleep, press } = ctx; const out = {}; const say = async w => { await p.keyboard.type(w); await sleep(400); await p.keyboard.press('Enter'); await sleep(2000); await over(ctx, 4) }
  await clear(ctx); await take(ctx, '再看 @checkout', 'checkout.ts'); await sleep(2500); appendFileSync(join(SHOP, 'src/checkout.ts'), '// 又改了一行\n'); await sleep(500); await say('一句话说它干啥'); out.changed = told(history(ctx), '一句话说它干啥')
  if ((await side(p).getAttribute('data-open')) !== 'true') await press(p.getByRole('button', { name: 'Agent', exact: true })); await sleep(1000); await press(tab(p, '文件')); const s = rowOf(p, 'src').first(); if ((await s.getAttribute('aria-expanded')) !== 'true') await press(s); await press(rowOf(p, 'tax.ts').first()).catch(() => press(rowOf(p, 'coupon.ts').first())); await sleep(1500)
  out.looking = await p.locator('.omne-looking').innerText(); await field(p).focus(); await say('带着在看的，答「好」就行'); out.with = told(history(ctx), '带着在看的'); await ctx.shot('x3-a-looking')
  await press(p.getByRole('button', { name: /^这次不带/u })); await field(p).focus(); await say('这句不带，答「好」就行'); out.without = told(history(ctx), '这句不带'); out.back = await p.locator('.omne-looking').innerText().catch(() => 'none'); out.last = await bubbles(p).last().locator('xpath=ancestor::*[contains(@class,"omne-transcript-row")]').innerText(); await ctx.shot('x3-b-without'); return out }
