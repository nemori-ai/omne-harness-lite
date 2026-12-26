import { execFileSync } from 'node:child_process'
import { appendFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { start, computer, state, shot } from './drive.mjs'
const { OMNE, LOOK_DIR, MINUTES = '61' } = process.env
const OUT = join(LOOK_DIR, 'hour.jsonl')
writeFileSync(OUT, '')
const { context, page } = await start()
await page.addInitScript(() => {
  window.__drawn = 0
  const real = CanvasRenderingContext2D.prototype.drawImage
  CanvasRenderingContext2D.prototype.drawImage = function (...given) {
    real.apply(this, given)
    if (this.canvas.classList.contains('omne-live-picture')) window.__drawn += 1
  }
})
await page.reload(); await page.waitForSelector('.shell-sidebar'); await page.waitForTimeout(1000)
await computer(page); await page.locator('.computer-window').first().waitFor()
writeFileSync(state.log + '.order', JSON.stringify({ n: 7001, tick: true })); process.kill(state.pid, 'SIGUSR2')
const cdp = await context.newCDPSession(page)
const ps = () => execFileSync('ps', ['-axo', 'pid=,ppid=,time=,command='], { encoding: 'utf8' }).split('\n')
const pid = test => { const l = ps().filter(test); return l.map(x => Number(x.trim().split(/\s+/)[0])) }
// `load` of the testbed: megabytes as the system counts them, without the right to look into another program that `footprint` asks for.
const foot = p => { try { const [one] = JSON.parse(execFileSync(join(OMNE, 'packages/computer/computer-testbed/out/load'), [String(p)], { encoding: 'utf8' })); return one ? +one.memory.toFixed(1) : null } catch { return null } }
const cpu = p => { try { return execFileSync('ps', ['-o', 'time=', '-p', String(p)], { encoding: 'utf8' }).trim() } catch { return null } }
for (let minute = 0; minute <= Number(MINUTES); minute += 1) {
  await cdp.send('HeapProfiler.collectGarbage')
  const helper = pid(l => l.includes(OMNE) && l.includes('/OMNE Trial Helper --socket'))
  const server = pid(l => l.includes(OMNE) && l.includes('harness-server') && l.includes('dist'))
  const page_ = pid(l => l.includes(join(LOOK_DIR, 'profile')) && l.includes('--type=renderer'))
  const gpu = pid(l => l.includes(join(LOOK_DIR, 'profile')) && l.includes('--type=gpu-process'))
  const heap = await page.evaluate(() => performance.memory.usedJSHeapSize)
  const drawn = await page.evaluate(() => { const n = window.__drawn; window.__drawn = 0; return n })
  const row = { minute, drawn, heap: +(heap / 1048576).toFixed(1), helper: helper.map(foot), helperCpu: helper.map(cpu), server: server.map(foot), page: page_.map(foot), gpu: gpu.map(foot) }
  appendFileSync(OUT, JSON.stringify(row) + '\n'); if (minute % 10 === 0) console.log(JSON.stringify(row))
  if (minute < Number(MINUTES)) await page.waitForTimeout(60_000)
}
await shot(page, 'hour'); await context.close(); writeFileSync(join(LOOK_DIR, 'stop'), '')
