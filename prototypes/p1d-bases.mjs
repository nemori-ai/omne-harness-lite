// 预测：git merge-tree 指定基点时，收下、退回收下、退回后再收、删除与可执行位都得到规格写的结果。
import { execFileSync } from 'node:child_process'; import { mkdtempSync, rmSync } from 'node:fs'; import { join } from 'node:path'
const dir = mkdtempSync('/tmp/ws-base.'); const env = { ...process.env, GIT_DIR: join(dir, 's.git'), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_AUTHOR_NAME: 'x', GIT_AUTHOR_EMAIL: 'x@x', GIT_COMMITTER_NAME: 'x', GIT_COMMITTER_EMAIL: 'x@x' }
const git = (a, input) => execFileSync('git', a, { env, input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] }).trimEnd()
git(['init', '-q', '--bare', env.GIT_DIR])
const point = (files) => git(['commit-tree', '-m', 'p', git(['mktree'], Object.entries(files).map(([n, v]) => { const [t, m] = Array.isArray(v) ? v : [v, '100644']; return `${m} blob ${git(['hash-object', '-w', '--stdin'], t)}\t${n}\n` }).join(''))])
const merge = (base, ours, theirs) => { try { return { tree: git(['merge-tree', '--write-tree', `--merge-base=${base}`, ours, theirs]) } } catch (e) { if (e.status !== 1) throw e; return { conflict: e.stdout.split('\n').slice(1).join(' ') } } }
const show = (t) => Object.fromEntries(git(['ls-tree', t]).split('\n').filter(Boolean).map((l) => { const [h, n] = l.split('\t'); const [m, , b] = h.split(' '); return [n, m.slice(3) + ':' + git(['cat-file', '-p', b]).replaceAll('\n', '|')] }))
const L = (...x) => x.join('\n') + '\n'; const five = (a, e) => L(a, 'b', 'c', 'd', e)
let bad = 0; const check = (n, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad++; console.log(ok ? '成立' : '不成立', n, ok ? '' : JSON.stringify(got)) }
const B = point({ f: five('a', 'e'), g: 'g\n', x: 'run\n' })
const C = point({ f: five('A1', 'e'), x: ['run\n', '100755'] })            // 副本：改第一行，删 g，x 改成可执行
const S = point({ f: five('a', 'M1'), g: 'g\n', x: 'run\n' })              // 源：人改最后一行
const landed = merge(B, S, C); check('收下合两边，删除与可执行位都带过去', show(landed.tree), { f: '644:A1|b|c|d|M1', x: '755:run' })
const Ld = git(['commit-tree', '-m', 'l', landed.tree])
const S2 = point({ f: five('A1', 'M2'), x: ['run\n', '100755'], n: 'n\n' })  // 收下之后人又改了
check('退回收下只拿走收下的，人后来的改动都在', show(merge(Ld, S2, S).tree), { f: '644:a|b|c|d|M2', g: '644:g', n: '644:n', x: '644:run' })
const S3 = point({ f: five('a', 'M2'), g: 'g\n', x: 'run\n', n: 'n\n' })
check('退回之后基点回去，再收还收得到', show(merge(B, S3, C).tree), { f: '644:A1|b|c|d|M2', n: '644:n', x: '755:run' })
check('负对照：基点没回去，再收就什么都不来', show(merge(C, S3, C).tree), show(git(['rev-parse', S3 + '^{tree}'])))
const T = point({ f: five('A1', 'M1'), g: 'g\n', x: 'run\n' })                // 引入过源的样子
check('负对照：退到引入之前而基点没回去，会拿走人的 M1', show(merge(S, S, C).tree).f, '644:A1|b|c|d|e')
check('引入解完后以源为基点再收，不再撞', show(merge(S, S, T).tree).f, '644:A1|b|c|d|M1')
const P = point({ f: five('A9', 'e'), g: 'g\n', x: 'run\n' }); check('同一行两边都改就撞上', Boolean(merge(B, P, C).conflict), true)
const D = point({ f: five('a', 'e'), g: 'changed\n', x: 'run\n' }); check('一边删一边改也算撞上', Boolean(merge(B, D, C).conflict), true)
rmSync(dir, { recursive: true }); process.exit(bad ? 1 : 0)
