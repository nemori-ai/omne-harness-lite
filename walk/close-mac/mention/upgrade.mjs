// 拿上一段走查留下的数据目录（上一版服务端写的）起这一版：迁移过不过，旧会话读不读得到，接着说一句做不做得成
import { join } from 'node:path'
import { rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
const H = import.meta.dirname; process.env.L_TREE = join(H, '../../..'); process.env.L_INSTALL = join(H, 'install')
const { deployment, sleep } = await import(join(process.env.L_TREE, 'apps/harness-server/tests/journeys/lib.mjs'))
const from = process.argv[2]; rmSync(join(H, 'up'), { recursive: true, force: true }); execFileSync('cp', ['-Rc', from, join(H, 'up')]); rmSync(join(H, 'up/install-root'), { force: true })
const d = deployment(join(H, 'up')); const started = await d.serve({ waitMs: 60_000 }); console.log(started); if (!started.accepting) { console.log(d.read('serve.err').slice(-1500)); process.exit(1) }
const { sessions } = (await d.call('session/v2', 'list-sessions', { cursor: null, limit: 10 }, { revision: 1 })).json.body; console.log('会话', sessions.length)
for (const { session } of sessions) { const h = d.omne(['read-history', '--session', session]); console.log(session.slice(0, 8), h.status, h.stdout.split('\n').length, (h.stdout.match(/^#\d+ run\.terminal:/gmu) ?? []).length) }
if (process.argv[3]) { const { session } = sessions[Number(process.argv[3]) - 1]; const n = () => (d.omne(['read-history', '--session', session]).stdout.match(/^#\d+ run\.terminal:/gmu) ?? []).length; const was = n()
  console.log(d.omne(['send-input', '--session', session, '--text', '看一眼 README.md，再说一句这个项目是什么。']).stdout.slice(0, 300)); for (let i = 0; i < 60 && n() === was; i++) await sleep(2000); console.log('又走完', n() - was); console.log(d.omne(['read-history', '--session', session]).stdout.slice(-900)) }
console.log(await d.down()); process.exit(0)
