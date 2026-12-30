// 拿第二遍走查留下的数据目录（旧版服务端写的），起新版服务端，看迁移过不过、旧会话与附件还读得到
import { cpSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
const H = import.meta.dirname; process.env.L_TREE = join(H, '../../..'); process.env.L_INSTALL = join(H, 'install')
const { deployment } = await import(join(process.env.L_TREE, 'apps/harness-server/tests/journeys/lib.mjs'))
execFileSync('cp', ['-Rc', join(H, 'run-2'), join(H, 'run')]); rmSync(join(H, 'run/install-root'), { force: true })
const d = deployment(join(H, 'run')); const started = await d.serve({ waitMs: 60_000 }); console.log(started); if (!started.accepting) { console.log(d.read('serve.err').slice(-1500)); process.exit(1) }
const list = await d.call('session/v2', 'list-sessions', { cursor: null, limit: 10 }, { revision: 1 }); const sessions = list.json.body.sessions; console.log('会话', sessions.length)
for (const { session } of sessions) { const h = d.omne(['read-history', '--session', session]); console.log(session.slice(0, 8), h.status, h.stdout.split('\n').length) }
console.log(await d.down()); process.exit(0)
