import { bubbles, chips, clear, field, list, options, state, type } from './m.mjs'
import { compose } from './w.mjs'
export default async ctx => { const { page, sleep } = ctx; const out = {}; const n = await bubbles(page).count(); const s = await page.context().newCDPSession(page)
  await clear(ctx); await type(ctx, '看 @'); const commit = await compose(ctx, ['c', 'ca', 'cart'], 'cart'); await sleep(500); out.while = [await list(page).count(), (await options(page).catch(() => [])).slice(0, 2)]
  const at229 = { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 36 }; await s.send('Input.dispatchKeyEvent', at229); await commit(); await s.send('Input.dispatchKeyEvent', { ...at229, type: 'keyUp', windowsVirtualKeyCode: 13 }); await sleep(1200)
  out.after = [await state(page), await bubbles(page).count() - n, (await options(page).catch(() => [])).slice(0, 2)]; await page.keyboard.press('Enter'); await sleep(500); out.taken = await state(page); await clear(ctx); return out }
