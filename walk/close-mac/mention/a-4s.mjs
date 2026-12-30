import { join } from 'node:path'
import { P } from './m.mjs'
export default async ctx => { const r = ctx.d.omne(['workspace', 'register', join(P, 'returns-admin')]); return [r.status, r.stdout.slice(0, 200), r.stderr.slice(0, 200)] }
