// 抛弃式原型：副本、检查点、收下、撞上、断电重做。真实 Git，临时目录。
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'land-')), src = path.join(T, 'shop'), W = (d, p, s) => { fs.mkdirSync(path.dirname(path.join(d, p)), { recursive: true }); fs.writeFileSync(path.join(d, p), s) }
const git = (cwd, args, env = {}, input) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'user.name=omne', '-c', 'user.email=omne@localhost', ...args], { cwd, env: { ...process.env, ...env }, encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'] }).trim()
let bad = 0; const ok = (what, v) => { console.log(v ? '  成立' : '  不成立', what); if (!v) bad++ }
fs.mkdirSync(src); git(src, ['init', '-q', '-b', 'main']); W(src, '.gitignore', 'node_modules\n'); W(src, 'a.txt', '1\n2\n3\n4\n5\n6\n7\n'); W(src, 'b.txt', 'b\n'); git(src, ['add', '-A']); git(src, ['commit', '-qm', 'one'])
W(src, 'a.txt', '1 我没提交的\n2\n3\n4\n5\n6\n7\n'); W(src, 'new.txt', '没跟踪\n'); W(src, 'staged.txt', '暂存的\n'); git(src, ['add', 'staged.txt'])
const before = git(src, ['status', '--porcelain']), refs = git(src, ['for-each-ref', 'refs/heads', 'refs/tags', 'refs/stash'])
const line = n => `refs/omne/lines/${n}`, head = n => { try { return git(src, ['rev-parse', '-q', '--verify', line(n)]) } catch { return null } }
/** 一条线上的下一个检查点：整棵树，含没跟踪的，不碰那个目录自己的索引。 */
function point(dir, name, extra = []) { const idx = path.join(T, `idx-${name}`), env = { GIT_INDEX_FILE: idx }; if (!fs.existsSync(idx)) git(dir, ['read-tree', 'HEAD'], env); git(dir, ['add', '-A', '.'], env); const tree = git(dir, ['write-tree'], env), last = head(name); if (last && !extra.length && git(src, ['rev-parse', `${last}^{tree}`]) === tree) return last
  const c = git(dir, ['commit-tree', tree, ...[last, ...extra].filter(Boolean).flatMap(p => ['-p', p]), '-m', 'checkpoint']); git(src, ['update-ref', line(name), c]); return c }
function copy(name) { const s = point(src, 'main'), dir = path.join(T, name, 'shop'); git(src, ['worktree', 'add', '-q', '--detach', '--no-checkout', dir, 'HEAD']); git(dir, ['read-tree', 'HEAD']); git(dir, ['checkout', '-q', s, '--', '.']); git(dir, ['read-tree', 'HEAD']); git(src, ['update-ref', line(name), s]); return dir }
const blob = (t, p) => { const o = git(src, ['ls-tree', t, '--', p]); return o ? o.split(/\s+/)[2] : null }, now = p => { const f = path.join(src, p); return fs.existsSync(f) ? git(src, ['hash-object', '--no-filters', f]) : null }
let stop = Infinity
function apply(from, into) { for (const p of git(src, ['diff-tree', '-r', '--name-only', from, into]).split('\n').filter(Boolean)) { const want = blob(into, p), was = blob(from, p), is = now(p); if (is === want) continue; if (is !== was) return { kind: 'again', path: p }
    if (stop-- <= 0) throw new Error('断电'); if (want === null) fs.rmSync(path.join(src, p)); else W(src, p, execFileSync('git', ['cat-file', 'blob', want], { cwd: src })) } return { kind: 'done' } }
let record = null
function land(dir, name) { const c = point(dir, name); for (let n = 0; n < 3; n++) { const s = record?.s && n === 0 && record.name === name ? record.s : point(src, 'main'); let tree; try { tree = git(src, ['merge-tree', '--write-tree', s, c]) } catch (e) { return { kind: 'conflicts', out: String(e.stdout).split('\n').filter(l => l.includes('CONFLICT')) } }
    record = { name, s, c, tree }; const r = apply(s, tree); if (r.kind === 'again') { record = null; continue }
    const m = git(src, ['commit-tree', tree, '-p', s, '-p', c, '-m', 'landed']); git(src, ['update-ref', line('main'), m]); record = null; return { kind: 'landed', m } } return { kind: 'partly' } }
console.log('一、建副本'); const A = copy('甲'), B = copy('乙')
ok('没提交与没跟踪的都进了副本', fs.readFileSync(path.join(A, 'a.txt'), 'utf8').startsWith('1 我没') && fs.existsSync(path.join(A, 'new.txt')))
ok('主目录的状态、分支与暂存没动', git(src, ['status', '--porcelain']) === before && git(src, ['for-each-ref', 'refs/heads', 'refs/tags', 'refs/stash']) === refs)
ok('副本里看得见历史，状态与主目录一样是没提交', git(A, ['log', '--oneline']).includes('one') && git(A, ['status', '--porcelain']).includes('a.txt'))
console.log('二、各改各的，收下第一份'); W(A, 'a.txt', '1 我没提交的\n2\n3\n4\n5\n6\n7 甲\n'); W(A, 'c.txt', '甲新加\n'); fs.rmSync(path.join(A, 'b.txt')); W(B, 'a.txt', '1 我没提交的\n2\n3\n4 乙\n5\n6\n7 乙\n'); W(src, 'new.txt', '我又改了\n')
stop = 1; try { land(A, '甲'); ok('断在第二个文件', false) } catch (e) { ok('断在第二个文件，源里有一半', e.message === '断电' && record !== null) }
stop = Infinity; ok('重启后接着做完', land(A, '甲').kind === 'landed')
ok('改、增、删都到了，我自己后来的改动还在', fs.readFileSync(path.join(src, 'a.txt'), 'utf8').includes('7 甲') && fs.existsSync(path.join(src, 'c.txt')) && !fs.existsSync(path.join(src, 'b.txt')) && fs.readFileSync(path.join(src, 'new.txt'), 'utf8') === '我又改了\n')
console.log('三、第二份撞上'); const was = fs.readFileSync(path.join(src, 'a.txt'), 'utf8'), r = land(B, '乙'); ok('答撞上，说得出是哪个文件', r.kind === 'conflicts' && r.out[0]?.includes('a.txt')); ok('主目录一个字没动', fs.readFileSync(path.join(src, 'a.txt'), 'utf8') === was)
{ const s = point(src, 'main'); W(B, 'a.txt', '1 我没提交的\n2\n3\n4 乙\n5\n6\n7 甲和乙\n'); W(B, 'c.txt', '甲新加\n'); fs.rmSync(path.join(B, 'b.txt')); W(B, 'new.txt', '我又改了\n'); point(B, '乙', [s]) }
ok('在副本里解完再收，成了', land(B, '乙').kind === 'landed' && fs.readFileSync(path.join(src, 'a.txt'), 'utf8').includes('7 甲和乙'))
console.log('四、收过一次接着改，再收'); W(A, 'c.txt', '甲又改\n'); const again = land(A, '甲'); ok('只收新的那一处，不重提旧的', again.kind === 'landed' && fs.readFileSync(path.join(src, 'c.txt'), 'utf8') === '甲又改\n' && fs.readFileSync(path.join(src, 'a.txt'), 'utf8').includes('7 甲和乙'))
ok('没有未收的改动时答原样', git(src, ['diff-tree', '-r', '--name-only', git(src, ['merge-base', line('main'), line('甲')]), line('甲')]) === '')
ok('分支、标签、暂存仍没动', git(src, ['for-each-ref', 'refs/heads', 'refs/tags', 'refs/stash']) === refs); ok('暂存区里原来那一项还在', git(src, ['diff', '--cached', '--name-only']) === 'staged.txt')
git(src, ['gc', '-q', '--prune=now']); ok('回收垃圾之后检查点还读得出', git(src, ['cat-file', '-t', head('甲')]) === 'commit')
console.log('  另记：git log --all 会不会带出检查点：', git(src, ['log', '--all', '--oneline']).split('\n').length > 1 ? '会' : '不会'); fs.rmSync(T, { recursive: true, force: true }); process.exit(bad)
