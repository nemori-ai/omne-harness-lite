// 重开应用之后不再说一次；闲着时存一行，写的是「下一轮」，不叫醒它，说话时才告诉
import { end, open, over, pane, say, status, until } from './w.mjs'
const told = p => p.evaluate(() => (document.querySelector('.omne-session-main')?.innerText.match(/[^\n]*感知到[^\n]*/gu) ?? []))
export default async ctx => { const { sleep } = ctx; const out = {}
  const { page } = ctx; if (!await page.locator('.omne-session-bar').count()) await ctx.press(page.getByText('结算页加一个优惠券').first()); await page.locator('.omne-message').first().waitFor({ timeout: 60_000 }); await sleep(6000); out.reopened = await told(page); await ctx.shot('w8-e-reopened')
  const b = page.locator('.omne-session-bar').getByRole('button', { name: '展开侧边区' }); if (await b.count()) await ctx.press(b); await sleep(800)
  await open(ctx, 'src', 'cart.ts'); await end(ctx, '空车不收钱'); await page.keyboard.type('。', { delay: 40 }); await page.keyboard.press('Meta+s'); out.saved = await until('存上', () => status(page), s => s.includes('存上了'), 20_000); out.remark = await pane(page).locator('.omne-file-remark').allInnerTexts(); await ctx.shot('w8-f-idle')
  await sleep(8000); out.woke = await page.getByRole('button', { name: '停止', exact: true }).count(); out.idleTold = await told(page)
  await say(ctx, '我刚才动了哪个文件的哪一行？'); await over(ctx, 4); out.after = await told(page); out.answer = await page.evaluate(() => [...document.querySelectorAll('.omne-message[data-role=assistant]')].at(-1)?.innerText); await ctx.shot('w8-g-asked'); return out }
