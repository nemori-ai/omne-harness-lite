export default async ctx => { const { page, press, expect } = ctx
  await press(page.locator('a[href="#workspaces"]')); await ctx.sleep(800)
  const field = page.getByLabel('要登记的目录')
  await field.fill('$TMPDIR/walk-1-1/projects/shop'); await press(page.getByRole('button', { name: '登记', exact: true }))
  await ctx.sleep(2500); await ctx.shot('00-c-registered')
  await press(page.getByRole('button', { name: '新会话的工作区' })); await ctx.sleep(400); await ctx.shot('00-d-choose')
  await press(page.getByRole('menuitemradio', { name: 'shop' })); await ctx.sleep(400)
  await press(page.getByRole('button', { name: /新建会话/u }).first())
  await expect(page.getByRole('heading', { name: '正在建会话' })).toHaveCount(0, { timeout: 90_000 }); await ctx.sleep(1500); await ctx.shot('00-e-session')
  return page.locator('.omne-session-page').innerText()
}
