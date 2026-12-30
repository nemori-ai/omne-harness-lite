import { join } from 'node:path'
import { P, bar, barText, box22, busy, clear, marks, over, quiet, read } from './m.mjs'
export default async ctx => { const { page, expect, sleep, d } = ctx; const out = {}
  if (await busy(page).count()) await over(ctx, 6); await sleep(1500); if (await busy(page).count()) await over(ctx, 6)
  out.was = [await barText(page), read('shop/ran-here.txt'), read('shop/note.txt'), read('api-client/note.txt'), (await marks(page)).slice(-2)]
  const h = d.omne(['--help']).stdout; out.help = h.split('\n').filter(l => /workspace/u.test(l)).slice(0, 8)
  const r = d.omne(['register-workspace', '--address', join(P, 'returns-admin')]); out.reg = [r.status, r.stdout.slice(0, 200), r.stderr.slice(0, 200)]
  await clear(ctx); await page.keyboard.press('Meta+o'); await expect(box22(page)).toBeFocused(); await page.keyboard.type('shop', { delay: 60 }); await sleep(800); await page.keyboard.press('Enter'); await sleep(3000); out.bar = await barText(page); return out }
