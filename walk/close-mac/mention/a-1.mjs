// attach 1、2：挂 shop，再挂 docs-site；两棵树、一行标记
import { bar, barText, composer, marks, pickDir, quiet, shown } from './m.mjs'
export default async ctx => { const { page, press, expect, sleep } = ctx; const out = {}
  await page.keyboard.press('Meta+n'); await expect(composer(page)).toBeFocused({ timeout: 90_000 })
  await pickDir(ctx, () => page.keyboard.press('Meta+o'), 'shop'); await page.keyboard.press('Enter'); await quiet(ctx, 'shop'); out.one = await barText(page); await ctx.shot('a1-a-shop')
  const plus = bar(page).getByRole('button').last(); out.plus = await plus.getAttribute('aria-label'); await pickDir(ctx, () => press(plus), 'docs-site'); out.foot = await page.locator('.omne-place-foot').innerText(); await ctx.shot('a1-b-plus'); await page.keyboard.press('Enter'); await quiet(ctx, 'docs-site'); out.two = await barText(page)
  const b = page.getByRole('button', { name: 'Agent', exact: true }); if (await b.count()) await press(b); await sleep(1500); out.side = await shown(page); out.marks = await marks(page); await ctx.shot('a2-a-two'); return out }
