import { barText, composer, say, over } from './lib22.mjs'
import { sessionOf } from './lib3.mjs'
import { FLOW, open, paneText } from './v.mjs?2'
export default async ctx => { const { page, press, sleep, expect, state } = ctx; const out = {}; await page.keyboard.press('Meta+n'); await sleep(3000); await expect(composer(page)).toBeFocused({ timeout: 60_000 }); out.bar = await barText(page); await say(ctx, 'design 目录里有几张图？只答数目。'); await over(ctx, 4); state.session = await sessionOf(ctx); const b = page.locator('.omne-session-bar').getByRole('button', { name: '展开侧边区' }); if (await b.count()) await press(b); await open(ctx, FLOW); out.pane = (await paneText(page)).slice(0, 120); return out }
