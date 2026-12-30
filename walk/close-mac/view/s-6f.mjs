import { paneText, drawn } from './v.mjs?2'
import { side } from './lib3.mjs'
export default async ctx => { const { page, press, sleep } = ctx; const b = page.locator('.omne-session-main').getByRole('button', { name: '预览文件 算总价.excalidraw' }); const out = { n: await b.count(), panes: [] }
  for (let i = 0; i < out.n; i++) { await press(b.nth(i)); await sleep(1500); await drawn(page).waitFor({ timeout: 20_000 }).catch(() => {}); out.panes.push((await paneText(page)).slice(0, 90)); await ctx.shot(`v6-e-${i}`) }
  out.tabs = await side(page).locator('[role=tab]').allInnerTexts(); return out }
