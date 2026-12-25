import { readFileSync, writeFileSync } from 'node:fs'
// Frames a second, how long from a change in a window to its picture in the side bar, and how long to go to another.
import { join } from 'node:path'
import { start, shot, computer, state } from './drive.mjs'
const { context, page } = await start()
await page.addInitScript(() => {
  const seen = (window.__seen = []), all = (window.__drawn = [])
  const real = CanvasRenderingContext2D.prototype.drawImage
  CanvasRenderingContext2D.prototype.drawImage = function (...given) {
    real.apply(this, given)
    if (!this.canvas.classList.contains('omne-live-picture')) return
    const t = performance.timeOrigin + performance.now()
    all.push([t, this.canvas.width, this.canvas.height])
    const k = window.__scale
    if (!k) return
    const dense = this.canvas.width / k.width
    const y = Math.round((k.y + 5) * dense)
    const { data } = this.getImageData(0, y, this.canvas.width, 1)
    let n = 0
    for (let bit = 0; bit < 12; bit += 1) if (data[Math.round((k.x + (bit + 0.5) * 10) * dense) * 4 + 1] < 128) n |= 1 << bit
    seen.push([t, n])
  }
})
await page.reload(); await page.waitForSelector('.shell-sidebar'); await page.waitForTimeout(1000)
page.setDefaultTimeout(15000)
await computer(page)
await page.locator('.computer-window', { hasText: /Testbed/ }).last().waitFor()
console.log(await page.locator('.computer-strip').innerText(), state.results.map(r => r.slice(0, 120)))
const tab = name => page.getByRole('tab', { name }).first()
const names = await page.locator('.computer-window').allInnerTexts()
const lines = () => readFileSync(state.log, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))
const ready = lines().find(l => l.kind === 'places')
const [tx, ty] = ready.places.ticks
await page.evaluate(k => (window.__scale = k), { x: tx, y: ty, width: 460 })
const subject = names.findIndex(n => /subject|bench/i.test(n)); console.log(names, subject)
const order = o => { writeFileSync(state.log + '.order', JSON.stringify({ n: 900 + Math.floor(performance.now()), ...o })); process.kill(state.pid, 'SIGUSR2') }
await page.locator('.computer-window [role=tab]').nth(subject < 0 ? names.length - 1 : subject).click()
await page.waitForTimeout(1500); order({ tick: true }); await page.waitForTimeout(1000)
await page.evaluate(() => (window.__seen.length = 0)); await page.waitForTimeout(8000)
const seen = await page.evaluate(() => window.__seen.slice())
await shot(page, '40-live'); 
const ticks = lines().filter(l => l.kind === 'tick')
const at = new Map(); for (const l of ticks) at.set(l.n, l.t / 1e6 - state.clock)
const late = []; let last = -1, fresh = 0
for (const [t, n] of seen) { if (n === last) continue; last = n; fresh += 1; const born = at.get(n); if (born !== undefined && t - born > -5 && t - born < 2000) late.push(t - born) }
late.sort((a, b) => a - b)
const span = (seen.at(-1)[0] - seen[0][0]) / 1000
const q = p => Math.round(late[Math.floor(late.length * p)])
console.log(JSON.stringify({ drawn: seen.length, perSecond: +(seen.length / span).toFixed(1), fresh: +(fresh / span).toFixed(1), matched: late.length, ms: { p50: q(0.5), p95: q(0.95), max: Math.round(late.at(-1)) } }))
const switches = []
for (let i = 0; i < 10; i += 1) {
  const to = i % 2 === 0 ? 0 : names.length - 1
  const t0 = await page.evaluate(() => { window.__drawn.length = 0; return performance.timeOrigin + performance.now() })
  await page.evaluate(to => document.querySelectorAll('.computer-window [role=tab]')[to].click(), to)
  await page.waitForFunction(() => window.__drawn.length > 0, null, { polling: 5, timeout: 5000 })
  switches.push(Math.round((await page.evaluate(() => window.__drawn[0][0])) - t0))
  await page.waitForTimeout(900)
}
console.log('switch', switches.join(' '))
await context.close()
writeFileSync(join(process.env.LOOK_DIR, 'stop'), '')
