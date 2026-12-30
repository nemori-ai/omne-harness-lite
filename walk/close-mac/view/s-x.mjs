import { open, paneText, drawn, shownFile } from './v.mjs?2'
export default async ctx => { const { page, sleep } = ctx; const out = {}
  for (const [k, n] of [['bad', '坏的.excalidraw'], ['empty', '空的.excalidraw'], ['mid', '挺大.excalidraw'], ['big', '很大.excalidraw'], ['drawio', '部署.drawio'], ['pipe', 'pipe-fds.excalidraw.md'], ['mine', 'mine.excalidraw.md'], ['tools', 'tools.excalidraw.md']]) {
    await open(ctx, n); const t0 = Date.now(); const ok = await drawn(page).waitFor({ timeout: 12_000 }).then(() => `${Date.now() - t0}ms`, () => 'no svg'); await sleep(900); out[k] = `${ok} :: ${(await paneText(page)).slice(0, 260)}`; if (ok !== 'no svg') out[k] += ` :: 图里 ${(await drawn(page).evaluate(e => e.textContent)).replace(/@font-face[\s\S]*?\}/gu, '').replace(/\s+/gu, ' ').slice(0, 120)}`; await ctx.shot(`x-${k}`) }
  return out }
