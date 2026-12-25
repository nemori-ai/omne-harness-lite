// 预测（跑之前写）：
// 1 先把源带进副本、再把副本原样写回源：源的结果等于副本里验过的那一棵树，一个字节不差。
// 2 撞上只出现在副本里，源的树不动。
// 3 退回中间某一次合入＝以「那次之后」为基点，把「那次之前」合进此刻的源：只少那一次的。
// 4 后来的改动连着它时，退回答撞上，不会静默拿走后来的。
// 5 退回是源的一次普通改动：还开着的副本（包括当初合入它的那一份）带进来就跟着没有，不必改任何副本的基点。
// 6 再要回来＝把那次退回再退回，内容与原来相同。
// 7 负对照：不先带进来，直接三方合进源，落进源的那棵树没有人验过（与副本的不同）。
import { execFileSync } from 'node:child_process'; import { mkdtempSync, rmSync } from 'node:fs'; import { join } from 'node:path'
const dir = mkdtempSync('/tmp/ws-auto.'); const env = { ...process.env, GIT_DIR: join(dir, 's.git'), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_AUTHOR_NAME: 'x', GIT_AUTHOR_EMAIL: 'x@x', GIT_COMMITTER_NAME: 'x', GIT_COMMITTER_EMAIL: 'x@x' }
const git = (a, input) => execFileSync('git', a, { env, input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] }).trimEnd()
git(['init', '-q', '--bare', env.GIT_DIR])
const wrap = (tree) => git(['commit-tree', '-m', 'p', tree]); const tree = (p) => git(['rev-parse', p + '^{tree}'])
const point = (files) => wrap(git(['mktree'], Object.entries(files).map(([n, v]) => `100644 blob ${git(['hash-object', '-w', '--stdin'], v)}\t${n}\n`).join('')))
const merge = (base, ours, theirs) => { try { return { at: wrap(git(['merge-tree', '--write-tree', `--merge-base=${base}`, ours, theirs])) } } catch (e) { if (e.status !== 1) throw e; return { clash: true } } }
const files = (p) => Object.fromEntries(git(['ls-tree', p]).split('\n').filter(Boolean).map((l) => { const [h, n] = l.split('\t'); return [n, git(['cat-file', '-p', h.split(' ')[2]]) + '\n'] }))
const edit = (p, f) => { const all = files(p); f(all); for (const k of Object.keys(all)) if (all[k] === null) delete all[k]; return point(all) }
let bad = 0; const ok = (n, v) => { if (!v) bad++; console.log(v ? '成立' : '不成立', n) }
const cart = ['import price', '', 'total(lines) {', '  sum = add(lines)', '  a', '  b', '  c', '  return sum', '}', '', '// 税', 'rate = 1', ''].join('\n')
const S0 = point({ cart, tax: 'tax\n' }); let src = S0; const log = []
const land = (who, head) => { log.push({ who, before: src, after: head }); src = head }                    // 源此刻就是副本的基点：原样写回
const coupon = edit(S0, (f) => { f.cart = f.cart.replace('  sum = add(lines)', '  sum = add(lines) - off'); f.coupon = 'c\n' })
const ship = edit(S0, (f) => { f.cart = f.cart.replace('  return sum', '  return sum + ship'); f.ship = 's\n' })
const tax = edit(S0, (f) => { f.cart = f.cart.replace('rate = 1', 'rate = 1.06') })
land('coupon', coupon)
const shipIn = merge(S0, ship, src).at; ok('1 带进来之后写回，源就是副本里验过的那一棵', (() => { const seen = tree(shipIn); land('ship', shipIn); return tree(src) === seen })())
const taxIn = merge(S0, tax, src).at; land('tax', taxIn)
const rival = edit(S0, (f) => { f.cart = f.cart.replace('  return sum', '  return round(sum)') }); const was = src
ok('2 撞上在副本里出现，源不动', merge(S0, rival, src).clash === true && src === was)
const back = (i) => merge(log[i].after, src, log[i].before)
const noShip = back(1); const want = edit(src, (f) => { f.cart = f.cart.replace('  return sum + ship', '  return sum'); f.ship = null })
ok('3 退回中间那一次，只少它的', noShip.at !== undefined && tree(noShip.at) === tree(want))
const later = edit(src, (f) => { f.cart = f.cart.replace('  return sum + ship', '  return tax(sum + ship)') }); const keep = src; src = later
ok('4 后来的改动连着它，退回答撞上', back(1).clash === true); src = keep
const before = src; land('undo ship', noShip.at)
ok('5a 当初合入它的那份副本，带进来就跟着没有，自己新写的还在', (() => { const more = edit(shipIn, (f) => { f.note = 'n\n' }); const got = files(merge(shipIn, more, src).at); return got.ship === undefined && got.note === 'n\n' && !got.cart.includes('ship') && got.cart.includes('off') })())
ok('5b 退回之前就分出去的副本也一样', (() => { const other = edit(shipIn, (f) => { f.tax = 'mine\n' }); const got = files(merge(shipIn, other, src).at); return got.ship === undefined && got.tax === 'mine\n' })())
ok('6 退回那次退回，原样回来', tree(back(log.length - 1).at) === tree(before))
ok('7 负对照：不先带进来，落进源的树与副本验过的不同', tree(merge(S0, coupon, ship).at) !== tree(ship))
rmSync(dir, { recursive: true }); process.exit(bad ? 1 : 0)
