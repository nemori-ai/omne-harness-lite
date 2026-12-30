import { inTalk, landings, lanes, told, shopOf } from './crew.mjs'
import { talk, busy } from './m.mjs'
export default async ctx => { const s = shopOf('shop2'); await ctx.shot('peek-' + Date.now()); return { busy: await busy(ctx.page).count(), lanes: await lanes(ctx.page), talk: await inTalk(ctx.page), landings: await landings(ctx.page), told: await told(ctx.page), end: (await talk(ctx.page)).slice(-900), test: s.test(), cart: s.cart().split('\n').slice(4).join('\n'), status: s.git('status', '--short') } }
