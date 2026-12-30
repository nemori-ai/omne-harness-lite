import { paneText } from './v.mjs?2'
export default async ctx => { await ctx.shot('w-now'); const out = { pane: await paneText(ctx.page), errors: ctx.errors.slice(-5) }; out.frames = await ctx.page.evaluate(() => [...document.querySelectorAll('.omne-session-side iframe')].map(f => `${f.getAttribute('src')} ${f.clientWidth}x${f.clientHeight}`)); return out }
