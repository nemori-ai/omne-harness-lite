import { bar, barText, composer, pickDir, quiet, say, over, talk } from './lib22.mjs'
import { sessionOf } from './lib3.mjs'
import { FLOW, open, paneText, shownFile } from './v.mjs?2'
export default async ctx => { const { page, expect, sleep, press, state } = ctx; const out = {}
  if (!await composer(page).isVisible().catch(() => false)) await page.keyboard.press('Meta+n'); await expect(composer(page)).toBeFocused({ timeout: 90_000 }); await sleep(1500)
  await pickDir(ctx, () => page.keyboard.press('Meta+o'), 'shop'); await page.keyboard.press('Enter'); await quiet(ctx, 'shop'); out.bar = await barText(page)
  await say(ctx, '看一眼 README，用一句话说这个项目是什么。'); await over(ctx, 5); state.session = await sessionOf(ctx)
  const b = page.locator('.omne-session-bar').getByRole('button', { name: '展开侧边区' }); if (await b.count()) await press(b)
  await open(ctx, FLOW); await expect(shownFile(page).locator('.cm-content')).toBeVisible({ timeout: 20_000 }); out.flow = await paneText(page); await ctx.shot('v1-a-fallback')
  out.looking = await page.locator('.omne-looking').allInnerTexts()
  const src = page.locator('.omne-session-side').getByRole('treeitem', { name: 'src', exact: true }); await press(page.locator('.omne-session-side').getByRole('button', { name: '文件', exact: true }).and(page.locator('[data-segment]'))); await press(src); await press(page.locator('.omne-session-side').getByRole('treeitem', { name: 'cart.ts', exact: true })); await sleep(900); out.cart = (await paneText(page)).slice(0, 300); await ctx.shot('v1-b-cart'); return out }
