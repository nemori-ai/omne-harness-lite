// 第 6 步的另一半：没在组字，打到一半停住；agent 分三次改，每次都当场出现
import { disk, end, line, lineSeen, notice, over, pane, say, watchLine } from './mac-1-2-lib.mjs'
export default async ctx => { const { page, sleep } = ctx; const out = { came: [] }
  const text = () => pane(page).locator('.cm-content').innerText(); const wants = ['第一步', '第二步', '第三步']
  await say(ctx, '只改 src/cart.ts，分三次用 Files 的 edit 改，一次一处，改完一处再改下一处：一，在文件第一行之前加「// 第一步」；二，在「金额都以分计」那一行后面加「// 第二步」；三，在文件最后加一行「// 第三步」。别碰别的行，不用跑测试。')
  await end(ctx, '单价乘件数'); await page.keyboard.type('，含', { delay: 90 }); await watchLine(page, '单价乘件数')
  const seen = new Set(), onDisk = new Map(); const t0 = Date.now(); while (seen.size < 3 && Date.now() - t0 < 180_000) { const d = disk('src/cart.ts'), t = await text(); for (const w of wants) { if (d.includes(w) && !onDisk.has(w)) onDisk.set(w, Date.now()); if (t.includes(w) && !seen.has(w)) { seen.add(w); out.came.push({ w, afterDiskMs: Date.now() - (onDisk.get(w) ?? Date.now()), notice: await notice(page) }); if (w === '第二步') { await page.keyboard.type('税', { delay: 60 }); await ctx.shot('02-d-second') } } } await sleep(60) }
  out.places = await lineSeen(page); out.mine = await line(page, '单价乘件数').innerText(); await over(ctx, 5); await ctx.shot('02-e-three'); return out }
