// 预测：把一个文件的三份放进私有仓库用 merge-tree 合，与整棵树合时对这个文件的判断逐字相同（同一个引擎）；一次在 100 毫秒以内。
import { execFileSync } from 'node:child_process'; import { mkdtempSync, rmSync } from 'node:fs'; import { join } from 'node:path'
let seed = 11; const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n }
const dir = mkdtempSync('/tmp/m4.'); const env = { ...process.env, GIT_DIR: join(dir, 's.git'), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_AUTHOR_NAME: 'x', GIT_AUTHOR_EMAIL: 'x@x', GIT_COMMITTER_NAME: 'x', GIT_COMMITTER_EMAIL: 'x@x' }
const git = (a, input) => execFileSync('git', a, { env, input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] })
git(['init', '-q', '--bare', env.GIT_DIR]); const point = (f) => git(['commit-tree', '-m', 'p', git(['mktree'], Object.entries(f).map(([n, v]) => `100644 blob ${git(['hash-object', '-w', '--stdin'], v).trim()}\t${n}\n`).join('')).trim()]).trim()
const merge = (b, a, c) => { try { return git(['merge-tree', '--write-tree', `--merge-base=${b}`, a, c]).trim() } catch (e) { if (e.status !== 1) throw e; return null } }
const change = (x, tag) => { const o = x.split('\n').slice(0, -1); for (let k = 0; k < 1 + rnd(3); k++) { const at = rnd(o.length + 1); const h = rnd(3); if (h === 0) o.splice(at, 0, tag + k); else if (h === 1 && at < o.length) o[at] = tag + k; else o.splice(at, 1) } return o.join('\n') + '\n' }
let same = 0, not = 0; const ms = []
for (let i = 0; i < 60; i++) { const b = Array.from({ length: 12 }, (_, i) => rnd(3) ? 'l' + i : '}').join('\n') + '\n'; const a = change(b, 'A'), c = change(b, 'C'); const other = { z: 'z\n', y: 'y\n' }
  const whole = merge(point({ f: b, ...other }), point({ f: a, ...other }), point({ f: c, ...other, z: 'zz\n' }))
  const t = performance.now(); const one = merge(point({ f: b }), point({ f: a }), point({ f: c })); ms.push(performance.now() - t)
  const w = whole && git(['cat-file', '-p', `${whole}:f`]), o = one && git(['cat-file', '-p', `${one}:f`]); if (w === o) same++; else not++ }
rmSync(dir, { recursive: true }); ms.sort((x, y) => x - y); console.log({ same, not, 中位毫秒: Math.round(ms[30]), 最慢: Math.round(ms[59]) })
