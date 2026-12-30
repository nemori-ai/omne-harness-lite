// 同一句话起几个新会话，数它读改文件走哪个工具
import { cpSync, rmSync } from 'node:fs'
import { join } from 'node:path'
const H = import.meta.dirname; process.env.L_TREE = join(H, '../../..'); process.env.L_INSTALL = process.env.SAMPLE_INSTALL ?? join(H, 'install')
const { deployment, sleep } = await import(join(process.env.L_TREE, 'apps/harness-server/tests/journeys/lib.mjs'))
const n = Number(process.argv[2]), words = process.argv[3] ?? '结算页加一个优惠券，先别动价格的算法。'
const d = deployment(join(H, 'run')); const s = await d.serve({ waitMs: 60_000 }); if (!s.accepting) { console.log(s, d.read('serve.err').slice(-800)); process.exit(1) }
const json = r => { try { return JSON.parse(r.stdout) } catch { return { raw: (r.stdout + r.stderr).slice(0, 600) } } }
const def = (json(d.omne(['list-sessions'])).body?.sessions ?? [])[0]; if (!process.env.QUIET) console.log(JSON.stringify(def)?.slice(0, 500))
const jobs = []
for (let i = 0; i < n; i++) { const dir = join(H, `sample/${Date.now()}-${i}/shop`); cpSync(join(H, 'sample-src/shop'), dir, { recursive: true })
  const reg = json(d.omne(['workspace', 'register', dir])).body ?? {}; const made = json(d.omne(['create-session', '--definition', process.env.DEF ?? 'main', '--workspace', reg.workspace?.workspace ?? reg.workspace, '--instance', reg.workspace?.instance ?? reg.instance])); const session = made.body?.session; if (!session) { console.log('没建成', JSON.stringify(reg).slice(0, 400), JSON.stringify(made).slice(0, 600)); break }
  d.omne(['send-input', '--session', session, '--text', words]); jobs.push(session) }
const hist = x => d.omne(['read-history', '--session', x]).stdout
for (const x of jobs) { let h = hist(x); for (let i = 0; i < 150 && !/^#\d+ run\.terminal:/mu.test(h); i++) { await sleep(2000); h = hist(x) }
  const calls = [...h.matchAll(/^\s*\[?tool[_-]?call\]?.*$/gmu)].length; const names = {}; for (const m of h.matchAll(/"tool":"((?:Files|Shell|Code|Tools)[^"]*)"/gu)) names[m[1]] = (names[m[1]] ?? 0) + 1; console.log(x.slice(0, 8), JSON.stringify(names), calls, /run\.terminal: .*completed/u.test(h) ? '收口' : '没收口') }
console.log(await d.down()); process.exit(0)
