import { flat, side, talk } from './v.mjs'
export default async ctx => { await ctx.shot('p-now2'); return { tabs: await side(ctx.page).getByRole('tab').allInnerTexts(), end: (await talk(ctx.page)).slice(-1200), err: ctx.errors } }
