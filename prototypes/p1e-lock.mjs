// 预测：node:sqlite 的写事务能当跨进程互斥；持有者被 kill -9 后立刻能取到；没争用时一次不到 1 毫秒。
// 负对照：不取锁时，几个进程「核内容再换上」会丢更新。
import { DatabaseSync } from 'node:sqlite'; import { fork } from 'node:child_process'; import { mkdtempSync, writeFileSync, readFileSync, renameSync, rmSync } from 'node:fs'; import { join } from 'node:path'; import { setTimeout as nap } from 'node:timers/promises'
const open = (f) => { const d = new DatabaseSync(f); return d }
const take = async (d) => { for (;;) { try { d.exec('begin exclusive'); return } catch (e) { if (!/locked|busy/.test(e.message)) throw e; await nap(1) } } }
const [, , role, dir, locked] = process.argv
if (role === 'add') { const d = open(join(dir, 'lock')); const f = join(dir, 'n')
  for (let i = 0; i < 300; i++) { for (;;) { if (locked === '1') await take(d); const seen = readFileSync(f, 'utf8'); const t = `${f}.${process.pid}`; writeFileSync(t, String(Number(seen) + 1)); const same = readFileSync(f, 'utf8') === seen; if (same) renameSync(t, f); if (locked === '1') d.exec('rollback'); if (same) break } }
} else if (role === 'hold') { const d = open(join(dir, 'lock')); await take(d); process.send('held'); await nap(60_000)
} else { const run = async (locked) => { const dir = mkdtempSync('/tmp/ws-lock.'); open(join(dir, 'lock')).close(); writeFileSync(join(dir, 'n'), '0'); await Promise.all([1, 2, 3].map(() => new Promise((r) => fork(import.meta.filename, ['add', dir, locked]).on('exit', r)))); const n = Number(readFileSync(join(dir, 'n'), 'utf8')); return [n, dir] }
  const [a, d1] = await run('1'); const [b, d2] = await run('0'); console.log('取锁：', a, a === 900 ? '一次不丢' : '丢了'); console.log('负对照，不取锁：', b, b < 900 ? '丢了更新' : '没丢（负对照没起作用）')
  const h = fork(import.meta.filename, ['hold', d1]); await new Promise((r) => h.once('message', r)); const d = open(join(d1, 'lock')); let busy = false; try { d.exec('begin exclusive') } catch { busy = true } console.log('别的进程持有时取不到：', busy)
  h.kill('SIGKILL'); await new Promise((r) => h.once('exit', r)); const t = performance.now(); await take(d); console.log('持有者被杀后取到，用了毫秒：', (performance.now() - t).toFixed(1)); d.exec('rollback')
  const s = performance.now(); for (let i = 0; i < 2000; i++) { d.exec('begin exclusive'); d.exec('rollback') } console.log('没争用时一次毫秒：', ((performance.now() - s) / 2000).toFixed(3)); d.close(); rmSync(d1, { recursive: true }); rmSync(d2, { recursive: true }); process.exit(a === 900 && b < 900 && busy ? 0 : 1) }
