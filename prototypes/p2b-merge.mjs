// 预测：node-diff3 的按行合并与 git merge-file 在随机改动上判「撞没撞上」一致，不撞时结果逐字相同；挨着的两处改动两边都算撞上。
import { createRequire } from 'node:module'; import { execFileSync } from 'node:child_process'; import { writeFileSync, mkdtempSync, rmSync } from 'node:fs'; import { join } from 'node:path'
const { diff3Merge } = createRequire(process.argv[2] + '/')('node-diff3'); const N = Number(process.argv[3] ?? 1500)
let seed = 7; const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n }
const dir = mkdtempSync('/tmp/m3.'); const lines = (n) => Array.from({ length: n }, (_, i) => rnd(4) === 0 ? '}' : 'l' + i)
const change = (base, tag) => { const o = [...base]; for (let k = 0; k < 1 + rnd(3); k++) { const at = rnd(o.length + 1); const how = rnd(3); if (how === 0) o.splice(at, 0, tag + k); else if (how === 1 && at < o.length) o[at] = tag + k; else o.splice(at, 1) } return o }
const git = (b, a, c) => { for (const [n, v] of [['a', a], ['b', b], ['c', c]]) writeFileSync(join(dir, n), v.length ? v.join('\n') + '\n' : ''); try { return { text: execFileSync('git', ['merge-file', '-p', '-q', 'a', 'b', 'c'], { cwd: dir, encoding: 'utf8' }) } } catch (e) { return { clash: true } } }
// 我们的判法：两边改动之间没有一行没动过的，就算同一处。
const ours = (b, a, c) => { const r = diff3Merge(a, b, c, { excludeFalseConflicts: true }); return r.some(x => x.conflict) ? { clash: true } : { text: r.flatMap(x => x.ok).map(x => x + '\n').join('') } }
const t = { same: 0, bothClash: 0, onlyGit: 0, onlyOurs: 0, differ: 0 }; const ex = {}
for (let i = 0; i < N; i++) { const b = lines(4 + rnd(12)); const a = change(b, 'A'); const c = change(b, 'C'); const g = git(b, a, c); const o = ours(b, a, c); const k = g.clash ? (o.clash ? 'bothClash' : 'onlyGit') : o.clash ? 'onlyOurs' : g.text === o.text ? 'same' : 'differ'; t[k]++; ex[k] ??= { b: b.join(' '), a: a.join(' '), c: c.join(' '), g: g.text?.replaceAll('\n', ' '), o: o.text?.replaceAll('\n', ' ') } }
rmSync(dir, { recursive: true }); console.log(t); for (const k of ['onlyGit', 'onlyOurs', 'differ']) if (ex[k]) console.log(k, ex[k])
