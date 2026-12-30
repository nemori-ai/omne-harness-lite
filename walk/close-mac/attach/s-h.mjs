import { sessionOf } from './lib3.mjs'
import { writeFileSync } from 'node:fs'
export default async ctx => { ctx.state.session = await sessionOf(ctx).catch(e => String(e)); const h = ctx.d.omne(['read-history', '--session', ctx.state.session]); writeFileSync(ctx.d.file('history.txt'), h.stdout); return ctx.state.session + ' ' + h.stdout.length + ' ' + h.stderr.slice(0, 300) }
