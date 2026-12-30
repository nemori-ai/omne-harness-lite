// drive.mjs <run dir> <film.mp4>: one isolated instance and the packaged app on it; runs each step module posted to run/drive.sock.
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, writeFileSync, rmSync, appendFileSync, readFileSync } from 'node:fs'
import { createServer as http } from 'node:http'
import { connect, createServer } from 'node:net'
import { join } from 'node:path'
import { inspect } from 'node:util'
const [runDir, film] = process.argv.slice(2)
const key = process.env.OPENROUTER_API_KEY
for (const k of Object.keys(process.env)) if (/API_KEY|TOKEN|SECRET/u.test(k)) delete process.env[k]
if (!key) throw new Error('no key')
const TREE = process.env.L_TREE
const { deployment, freePort, sleep } = await import(join(TREE, 'apps/harness-server/tests/journeys/lib.mjs'))
const launchKit = await import(join(TREE, 'apps/desktop/scripts/launch.ts'))
const { closeApplication } = await import(join(TREE, 'apps/desktop/e2e/close.ts'))
const playwright = await import(join(TREE, 'apps/desktop/node_modules/@playwright/test/index.mjs'))
const { expect } = playwright
mkdirSync(runDir, { recursive: true })
const d = deployment(runDir)
const say = line => { const text = `${new Date().toISOString()} ${line}`; appendFileSync(join(runDir, 'walk.log'), `${text}\n`); console.log(text) }
writeFileSync(d.file('port'), String(await freePort()))
if (d.read('port').trim() === '8787') throw new Error('that port is not mine')
const setup = spawnSync(process.execPath, [d.serverBin(), 'setup', '--port', d.read('port').trim(), '--workspace', join(d.dir, 'workspace')], { env: d.env(), cwd: d.dir, input: `${key}\n`, encoding: 'utf8' })
writeFileSync(d.file('setup.log'), `${setup.stdout}${setup.stderr}`)
if (setup.status !== 0) throw new Error('setup failed')
const started = await d.serve({ waitMs: 240_000 })
if (!started.accepting) throw new Error(`no server ${JSON.stringify(started)}`)
say(`server ${d.origin()} supervisor ${started.pid} listener ${d.listener()}`)
const wire = await (async () => {
  const ends = new Set()
  const { hostname, port } = new URL(d.origin())
  const l = createServer(near => { const far = connect(Number(port), hostname)
    for (const [a, b] of [[near, far], [far, near]]) { ends.add(a); a.on('error', () => b.destroy()); a.on('close', () => ends.delete(a)); a.pipe(b) } })
  const listen = async at => { l.listen(at, hostname); await once(l, 'listening') }
  await listen(await freePort()); const at = l.address().port
  return { origin: `http://${hostname}:${at}`, async cut() { const c = once(l, 'close'); l.close(); for (const e of ends) e.destroy(); await c; say('网断了') }, async join() { await listen(at); say('网连上了') } }
})()
const userDataDir = join(d.dir, 'user-data'); mkdirSync(userDataDir, { recursive: true })
const spec = launchKit.launchSpec('packaged', 'test', { userDataDir })
await launchKit.checkLaunchInputs(spec)
let app, launcher, main, page, origin; const errors = []; let nth = 0
async function launch() {
  nth += 1
app = await playwright._electron.launch({ executablePath: spec.command, args: spec.args, cwd: spec.cwd, env: launchKit.launchEnvironment(process.env, { OMNE_SERVER: wire.origin, HOME: join(d.dir, 'os-home') }), chromiumSandbox: !spec.args.includes('--no-sandbox'), recordVideo: { dir: join(runDir, 'film'), size: { width: 1440, height: 900 } } })
launcher = app.process(); for (const o of [launcher.stdout, launcher.stderr]) o?.on('data', b => appendFileSync(join(runDir, 'app.out'), b)); main = await app.evaluate(() => ({ pid: process.pid }))
await app.firstWindow(); page = undefined
for (let i = 0; i < 180 && !page; i++) { page = app.windows().find(w => w.url() !== '' && !/\/(widget|desk|shot)\.html|^about:blank$/u.test(w.url())); if (!page) await sleep(500) }
if (!page) { console.log('windows', app.windows().map(w => w.url())); throw new Error('no page') }
page.on('pageerror', e => errors.push(String(e)))
await app.evaluate(({ BrowserWindow }) => { const m = BrowserWindow.getAllWindows().find(w => !/\/(desk|shot|widget)\.html|^about:blank$/u.test(w.webContents.getURL())); m.setBounds({ x: 0, y: 0, width: 1440, height: 900 }); m.focus() })
origin = await app.evaluate(({ BrowserWindow }) => { const m = BrowserWindow.getAllWindows().find(w => !/\/(desk|shot|widget)\.html|^about:blank$/u.test(w.webContents.getURL())); return m.getContentBounds() })
}
await launch()
const filmStart = Date.now()
say(`app ${main.pid} window ${JSON.stringify(origin)} wire ${wire.origin} film from here`)
const relaunch = async () => { const video = page.video(); await closeApplication(app, launcher, main, () => say('app exit unconfirmed')); if (video) await video.saveAs(film.replace('.webm', `-${nth}.webm`)); await launch(); ctx.app = app; ctx.page = page; ctx.main = main; say(`应用重开了 pid ${main.pid}`) }
const point = async at => { const b = await at.boundingBox(); if (!b) throw new Error(`nothing at ${at}`); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 }); await sleep(200) }
const ctx = { d, relaunch, app, page, wire, expect, errors, say, sleep, main, runDir, state: {}, filmAt: () => ((Date.now() - filmStart) / 1000).toFixed(1),
  point, press: async (at, o) => { await at.waitFor({ timeout: 30_000 }); await point(at); await at.click(o) },
  shot: async name => { await page.screenshot({ path: d.file(`shots/${name}.png`) }); say(`shot ${name} film ${ctx.filmAt()}s`) } }
let ending = false
const end = async () => { if (ending) return; ending = true
  const video = page.video()
  await closeApplication(app, launcher, main, () => say('app exit unconfirmed')).catch(e => say(String(e)))
  if (video) await video.saveAs(film).then(() => say(`film ${film}`), e => say(String(e)))
  say(`server down ${JSON.stringify(await d.down())}`); process.exit(0) }
process.on('SIGTERM', end)
process.on('uncaughtException', async e => { console.log(String(e.stack)); await closeApplication(app, launcher, main, () => {}).catch(() => {}); await d.down(); process.exit(1) })
const sock = join(runDir, 'drive.sock'); rmSync(sock, { force: true })
http((req, res) => { let body = ''; req.on('data', c => (body += c)); req.on('end', async () => {
  if (body === 'end') { res.end('ending\n'); return end() }
  try { const step = await import(`${body.trim()}?${Date.now()}`); const got = await step.default(ctx); res.end(`${typeof got === 'string' ? got : inspect(got, { depth: 6, maxArrayLength: 400, breakLength: 180 })}\n`) }
  catch (e) { await page.screenshot({ path: d.file('shots/_failed.png') }).catch(() => {}); res.end(`FAILED ${e.stack}\n`) } }) }).listen(sock)
say('ready')
