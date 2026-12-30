// crew 9：闲着时退回运费，等 agent 自己收拾；再要回来
import { busy, talk } from './m.mjs'
import { tab } from './lib3.mjs'
import { landing, landings, shopOf, told } from './crew.mjs'
export default async ctx => { const { page, sleep } = ctx; const { cart, readme, test } = shopOf('shop2'); const out = { a: [], b: [] }; await tab(page, '文件').click().catch(() => {})
  const act = async (name, log) => { const t0 = Date.now(), s = () => Math.round((Date.now() - t0) / 1000); await landing(page, /运费|shipping/iu).first().getByRole('button', { name }).click(); let was = ''; await sleep(400); let still = 0
    while (Date.now() - t0 < 12 * 60_000) { const now = JSON.stringify([await landings(page), await told(page), await busy(page).count()]); if (now !== was) { was = now; log.push([s(), JSON.parse(now)]); await ctx.shot(`w9-${log === out.a ? 'a' : 'b'}-${String(s()).padStart(3, '0')}`) } still = (await busy(page).count()) === 0 ? still + 1 : 0; if (still > 40 && s() > 25) break; await sleep(400) }
    log.push({ took: s(), cart: cart(), readme: readme(), test: test(), says: (await talk(page)).slice(-900) }) }
  await act(/^退回「/u, out.a); await act(/^再要回来「/u, out.b); return out }
