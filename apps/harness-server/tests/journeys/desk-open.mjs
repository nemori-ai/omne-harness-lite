// Opens the desktop app of this tree on the server of a run, with its renderer debugging port open, and leaves both
// running: a person (or an agent that drives the window) then walks the app.
// usage: node desk-open.mjs <run directory> <debugging port> [lab]      stop: node desk-open.mjs <run directory> stop | stop-all
import { spawn } from 'node:child_process'
import { mkdirSync, openSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { deployment, sleep, TREE } from './lib.mjs'

const [dir, port, mode] = process.argv.slice(2)
const d = deployment(dir)
// stop: only the desktop; stop-all: the desktop and the server it started (a lab started by a journey is not its own).
if (port === 'stop' || port === 'stop-all') {
  for (const name of port === 'stop' ? ['desk.pid'] : ['desk.pid', 'serve.pid', 'hold.pid']) {
    const pid = Number(d.read(name))
    if (pid > 0 && d.alive(pid)) process.kill(pid, 'SIGTERM')
  }
  process.exit(0)
}
if (d.listener() === undefined) {
  if (mode === 'lab') {
    // The lab reads control lines from its standard input: a pipe nobody writes to keeps it open.
    const hold = spawn('tail', ['-f', '/dev/null'], {
      detached: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    const lab = spawn(process.execPath, [join(d.serverBin(), '..', 'lab', 'bin.js'), 'serve'], {
      env: d.env(),
      cwd: d.dir,
      detached: true,
      stdio: [hold.stdout, openSync(d.file('serve.out'), 'a'), openSync(d.file('serve.err'), 'a')],
    })
    writeFileSync(d.file('serve.pid'), String(lab.pid))
    writeFileSync(d.file('hold.pid'), String(hold.pid))
    lab.unref()
    hold.unref()
    for (let turn = 0; turn < 240 && d.listener() === undefined; turn += 1) await sleep(500)
  } else await d.serve()
}
const launchKit = await import(join(TREE, 'apps/desktop/scripts/launch.ts'))
const userDataDir = join(d.dir, 'user-data-walk')
mkdirSync(userDataDir, { recursive: true })
const made = launchKit.launchSpec('unpackaged', 'test', { userDataDir })
const copy = process.env.L_DESKTOP_APP
const args = [
  `--remote-debugging-port=${port}`,
  ...(copy === undefined ? made.args : [copy, ...made.args.slice(1)]),
]
const app = spawn(made.command, args, {
  cwd: made.cwd,
  env: launchKit.launchEnvironment(process.env, { OMNE_SERVER: d.origin() }),
  detached: true,
  stdio: ['ignore', openSync(d.file('desk.out'), 'a'), openSync(d.file('desk.err'), 'a')],
})
writeFileSync(d.file('desk.pid'), String(app.pid))
app.unref()
console.log(
  JSON.stringify({
    server: d.origin(),
    listening: d.listener(),
    desk: app.pid,
    cdp: port,
    credential: d.file('person.credential'),
  }),
)
