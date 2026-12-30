// 组字：枚的前、后、两枚之间；刚打 @ 就组字；候选开着时回车上屏；Escape 取消；上屏后立刻回车；整句被退回来时正在组字；全角 ＠
import { bubbles, chips, clear, field, list, notes, options, over, state, take, type } from './m.mjs'
import { compose } from './w.mjs'
const typed = p => field(p).evaluate(e => e.cmTile?.view?.state.doc.toString() ?? e.innerText)
export default async ctx => { const { page, sleep } = ctx; const out = {}; const n = await bubbles(page).count()
  await clear(ctx); await take(ctx, '@cart', 'cart.ts'); await take(ctx, '@price', 'price.ts')
  await (await compose(ctx, ['z', 'zh', 'zhe'], '这'))(); await sleep(200); out.after = await state(page)
  await page.keyboard.press('Meta+ArrowUp'); await (await compose(ctx, ['k', 'ka', 'kan'], '看'))(); await sleep(200); out.before = await state(page)
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); await (await compose(ctx, ['h', 'he'], '和'))(); await sleep(200); out.between = await state(page); await ctx.shot('ime-a-three')
  await clear(ctx); await type(ctx, '看 @'); const pick = await compose(ctx, ['s', 'shuo', 'shuoming'], '说明'); await sleep(500); out.composingAt = [await list(page).count(), (await options(page).catch(() => [])).slice(0, 3)]; await ctx.shot('ime-b-composing'); await page.keyboard.press('Enter'); out.enterWhile = [await bubbles(page).count() - n, await chips(page).count()]; await pick(); await sleep(900); out.committed = [await state(page), (await options(page).catch(() => [])).slice(0, 3)]
  await clear(ctx); await type(ctx, '留着'); await compose(ctx, ['x', 'xi'], ''); const s = await page.context().newCDPSession(page); await s.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 }); await sleep(200); out.cancelled = await state(page)
  await clear(ctx); await type(ctx, '看 ＠cart'); await sleep(1200); out.wide = (await options(page).catch(() => [])).slice(0, 2); await page.keyboard.press('Escape'); await clear(ctx)
  await take(ctx, '@price', 'price.ts'); await (await compose(ctx, ['g', 'gan', 'gansha'], '干啥用，一句话'))(); await page.keyboard.press('Enter'); await sleep(2500); out.sent = [await bubbles(page).last().innerText(), await notes(page).allInnerTexts()]; await over(ctx, 4); await ctx.shot('ime-c-sent'); return out }
