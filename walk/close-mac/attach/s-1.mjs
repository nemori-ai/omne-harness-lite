import { bar, barText, box22, marks, picker, pickDir, quiet, composer } from './lib22.mjs'
export default async ctx => { const { page, expect, sleep, press } = ctx; const out = {}
  await page.keyboard.press('Meta+n'); await expect(composer(page)).toBeFocused({ timeout: 90_000 }); out.none = await barText(page)
  await pickDir(ctx, () => page.keyboard.press('Meta+o'), 'shop'); await ctx.shot('01-a-choose'); await page.keyboard.press('Enter'); await quiet(ctx, 'shop'); out.one = await barText(page); await ctx.shot('01-b-shop')
  out.html = (await bar(page).evaluate(e => e.outerHTML)).slice(0, 1800); out.marks = await marks(page); return out }
