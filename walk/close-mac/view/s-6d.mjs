import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { P } from './lib22.mjs'
import { side } from './lib3.mjs'
import { drawn, paneText } from './v.mjs?2'
export default async ctx => { const { page, press, sleep, app } = ctx; const out = {}; const main = page.locator('.omne-session-main')
  await press(main.getByRole('button', { name: '预览文件 算总价.excalidraw' }).first()); await sleep(1500); out.drawn = await drawn(page).waitFor({ timeout: 20_000 }).then(() => true, () => false); out.pane = (await paneText(page)).slice(0, 120); out.tabs = await side(page).locator('[role=tab]').allInnerTexts(); await ctx.shot('v6-b-open')
  const to = join(P, 'desk', '算总价.excalidraw'); await app.evaluate(({ dialog, session }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); session.defaultSession.on('will-download', (_e, item) => item.setSavePath(f)) }, to)
  await press(main.getByRole('button', { name: '取回 算总价.excalidraw' }).first()); await sleep(3500); out.desk = readdirSync(join(P, 'desk')); await ctx.shot('v6-c-taken'); return out }
