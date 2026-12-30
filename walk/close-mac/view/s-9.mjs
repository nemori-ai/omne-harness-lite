// 「在看」：× 这次不带；设置里关掉整个不带
import { composer, over, say } from './lib22.mjs'
import { FLOW, open } from './v.mjs?2'
export default async ctx => { const { page, press, sleep, expect, d, state } = ctx; const out = {}; const chip = page.locator('.omne-looking'); const last = () => page.locator('.omne-message[data-role=user]').last().innerText()
  await open(ctx, FLOW); await sleep(500); out.on = await chip.allInnerTexts(); await press(chip.getByRole('button', { name: /这次不带/u })); await sleep(300); out.leftOut = await chip.count()
  await say(ctx, '我现在开着哪个文件？只答文件名；不知道就答「不知道」，不要用工具去找。'); await over(ctx, 4); out.bubble1 = await last(); out.answer1 = await page.locator('.omne-message[data-role=assistant]').last().innerText()
  await sleep(500); out.backAgain = await chip.count(); await say(ctx, '那现在呢？同样只答文件名。'); await over(ctx, 4); out.bubble2 = await last(); out.answer2 = await page.locator('.omne-message[data-role=assistant]').last().innerText(); await ctx.shot('v9-a-looking'); return out }
