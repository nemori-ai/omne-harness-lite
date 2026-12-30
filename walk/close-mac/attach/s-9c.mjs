import { bar, barText, chip, marks, side, tab, shown } from './lib22.mjs'
export default async ctx => { const { page, sleep, press, expect, d } = ctx; const out = {}; const s = ctx.state.session
  const l = (await d.call('session/v2', 'list-sessions', { cursor: null, limit: 20 }, { revision: 1 })).json.body.sessions
  await press(chip(page, 'docs-site')); await sleep(400); for (const x of l) if (x.session !== s) await d.call('session/v2', 'read-resource-selection', { session: x.session }, { revision: 1 })
  await press(page.getByRole('menuitem', { name: '拿掉', exact: true })); await sleep(6000); out.bar = await barText(page); out.marks = (await marks(page)).slice(-3); out.side = await side(page).innerText().then(t => t.slice(0, 400)); await ctx.shot('08-b-taken')
  const stop = page.locator('.omne-session-main').getByRole('button', { name: /停/u }); out.stops = await stop.evaluateAll(b => b.map(x => x.getAttribute('aria-label') ?? x.textContent)); return out }
