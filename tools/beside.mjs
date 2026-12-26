// One who looks on in the side bar for as long as the instance goes on: each minute, what was drawn and what the page takes.
// Ends when $LOOK_DIR/stop is there. Beside `real-own-served`, where agents work and somebody is at the machine meanwhile.
import { execFileSync, spawn } from 'node:child_process'
import { appendFileSync, existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { state } from './drive.mjs'
const { OMNE, LOOK_DIR } = process.env, OUT = join(LOOK_DIR, 'beside.jsonl'); writeFileSync(OUT, '')
// The driver keeps a copy of all that comes over the net, which grows with every picture: looked on with a browser it does not drive.
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${join(LOOK_DIR, 'profile')}`, '--no-first-run', '--window-size=1440,900', '--force-device-scale-factor=2', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
const port = await new Promise(done => { let all = ''; chrome.stderr.on('data', c => { all += c; const m = /ws:\/\/127\.0\.0\.1:(\d+)/.exec(all); if (m) done(m[1]) }) })
const target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(one => one.type === 'page')
const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise(done => { ws.onopen = done })
let nth = 0; const waits = new Map(); ws.onmessage = ({ data }) => { const { id, result, error } = JSON.parse(data); waits.get(id)?.(error ? { error } : result); waits.delete(id) }
const cdp = (method, params = {}) => new Promise(done => { nth += 1; waits.set(nth, done); ws.send(JSON.stringify({ id: nth, method, params })) })
const js = async expression => (await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.value
const sleep = ms => new Promise(done => setTimeout(done, ms))
const until = async (what, expression) => { for (let i = 0; i < 100; i += 1) { if (await js(expression)) return; await sleep(200) } throw new Error('never: ' + what) }
await cdp('Page.navigate', { url: state.page })
const goes = title => js(`[...document.querySelectorAll('.omne-session-item')].find(e => e.textContent.includes(${JSON.stringify(title)}))?.click()`)
await until('login', `!!document.querySelector('input[name=loginIdentifier]')`)
for (const [field, text] of [['loginIdentifier', 'erin'], ['credential', 'erin-pw-release-tree-71f3']]) { await js(`document.querySelector('input[name=${field}]').focus()`); await cdp('Input.insertText', { text }) }
await js(`document.querySelector('button[type=submit]').click()`)
await until('list', `document.querySelectorAll('.omne-session-item').length >= 5`)
await js(`window.__drawn = 0; { const real = CanvasRenderingContext2D.prototype.drawImage; CanvasRenderingContext2D.prototype.drawImage = function (...given) { real.apply(this, given); if (this.canvas.classList.contains('omne-live-picture')) window.__drawn += 1 } }`)
await goes('PLAY still'); await sleep(1500)
if (!await js(`!!document.querySelector('.omne-session-side[data-open=true], .omne-session-side[data-presentation=bubble]')`)) await js(`[...document.querySelectorAll('button')].filter(e => (e.getAttribute('aria-label') ?? e.textContent) === 'Agent').at(-1)?.click()`)
await sleep(800); await js(`[...document.querySelectorAll('.omne-session-side-bar *')].find(e => e.textContent === '电脑')?.click()`)
await until('window', `!!document.querySelector('.computer-window')`)
const pids = kind => execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' }).split('\n').filter(l => l.includes(join(LOOK_DIR, 'profile')) && l.includes(kind)).map(l => l.trim().split(/\s+/)[0])
const load = kind => { const all = pids(kind); if (!all.length) return null; const now = JSON.parse(execFileSync(join(OMNE, 'packages/computer/computer-testbed/out/load'), all, { encoding: 'utf8' })).filter(Boolean); return { memory: +now.reduce((s, x) => s + x.memory, 0).toFixed(1), seconds: +now.reduce((s, x) => s + x.seconds, 0).toFixed(1) } }
const takes = async () => { await cdp('HeapProfiler.collectGarbage'); return { drawn: await js(`{ const n = window.__drawn; window.__drawn = 0; n }`), heap: +((await js('performance.memory.usedJSHeapSize')) / 1048576).toFixed(1), page: load('--type=renderer'), gpu: load('--type=gpu-process') } }
const notes = what => appendFileSync(OUT, JSON.stringify(what) + '\n')
for (let minute = 1; !existsSync(join(LOOK_DIR, 'stop')); minute += 1) {
  for (let i = 0; i < 60 && !existsSync(join(LOOK_DIR, 'stop')); i += 1) await sleep(1000)
  notes({ minute, ...await takes() })
}
// The longest conversation of all, and what of it is left once somebody has gone from it.
for (const [name, title] of [['busiest', 'PLAY shell'], ['left it', 'PLAY still'], ['left it again', 'PLAY sum']]) {
  await goes(title); await sleep(5000)
  notes({ then: name, ...await takes() })
}
const { data } = await cdp('Page.captureScreenshot'); writeFileSync(join(LOOK_DIR, 'shots', 'beside-end.png'), Buffer.from(data, 'base64'))
chrome.kill(); process.exit(0)
