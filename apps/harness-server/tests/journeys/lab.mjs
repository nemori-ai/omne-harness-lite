// The experimental assembly of a run: the same rows as the release on a clock the journey moves.
// It is driven over its standard input, so it lives as a child of the journey; `serve.pid` is still the process to stop.
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, openSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { freePort, sleep } from './lib.mjs'

const KEY = join(homedir(), '.omne-e2e-key')

/** Sets the lab up on a free port with the real model key (`key`, or else the one of the key file), starts it, registers and logs the person in; answers the clock. */
export async function labUp(d, { skip, args = [], setupArgs = [], key } = {}) {
  const head = d.install()
  const bin = join(d.serverBin(), '..', 'lab', 'bin.js')
  if (d.read('port') === '') writeFileSync(d.file('port'), String(await freePort()))
  const port = d.read('port').trim()
  const setup = spawnSync(
    process.execPath,
    [bin, 'setup', '--port', port, '--workspace', join(d.dir, 'workspace'), ...setupArgs],
    {
      env: d.env(),
      cwd: d.dir,
      encoding: 'utf8',
      ...(key === undefined
        ? { stdio: [openSync(KEY, 'r'), 'pipe', 'pipe'] }
        : { input: `${key}\n` }),
    },
  )
  writeFileSync(d.file('setup.log'), `${setup.stdout}${setup.stderr}`)
  if (setup.status !== 0) throw new Error('lab setup failed: see setup.log')
  const before = d.read('serve.out').length
  const child = spawn(
    process.execPath,
    [bin, 'serve', ...(skip === undefined ? [] : ['--skip', skip]), ...args],
    {
      env: d.env(),
      cwd: d.dir,
      stdio: ['pipe', openSync(d.file('serve.out'), 'a'), openSync(d.file('serve.err'), 'a')],
    },
  )
  let exit
  child.once('exit', (code, signal) => (exit = { code, signal }))
  writeFileSync(d.file('serve.pid'), String(child.pid))
  const until = Date.now() + 120_000
  for (;;) {
    const printed = d.read('serve.out').slice(before)
    if (/"kind":"startup-result"[^\n]*"accepting":true/u.test(printed)) break
    if (exit !== undefined || Date.now() > until)
      throw new Error(`lab serve did not accept: ${JSON.stringify(exit ?? 'timed out')}`)
    await sleep(250)
  }
  // A state directory that was served before has its person already: only log in.
  const known = existsSync(d.file('person.credential'))
  if (!known)
    writeFileSync(d.file('person.credential'), `${randomBytes(12).toString('base64url')}\n`, {
      mode: 0o600,
    })
  for (const verb of known ? ['login'] : ['register', 'login']) {
    const done = d.run(
      d.cliBin(),
      [verb, '--login-identifier', 'journey'],
      d.file('person.credential'),
    )
    writeFileSync(d.file(`${verb}.log`), `exit ${String(done.status)}\n${done.stderr}`)
    if (done.status !== 0) throw new Error(`${verb} failed: see ${verb}.log`)
  }
  /** One control line; answers the lab-time line it brings. */
  async function control(line) {
    const from = d.read('serve.out').length
    child.stdin.write(`${line}\n`)
    for (let turn = 0; turn < 200; turn += 1) {
      const reply = d
        .read('serve.out')
        .slice(from)
        .split('\n')
        .find(text => text.includes('"kind":"lab-time"'))
      if (reply !== undefined) return JSON.parse(reply)
      await sleep(50)
    }
    throw new Error(`the lab did not answer: ${line}`)
  }
  const clock = {
    read: () => control('read'),
    /** Moves the wall clock on, as if the machine had been off that long, and says so in the record. */
    async skip(duration) {
      const reply = await control(`skip ${duration}`)
      d.step(`拨钟 ${duration}：现在 ${String(reply.wall)}，因此到点 ${String(reply.fired)} 个等待`)
      return reply
    },
    /** Sets the wall clock to a UTC instant, and says so in the record. */
    async set(instant) {
      const reply = await control(`set ${instant}`)
      d.step(
        `拨钟到 ${instant}：现在 ${String(reply.wall)}，因此到点 ${String(reply.fired)} 个等待`,
      )
      return reply
    },
    stop: () => child.stdin.end(),
  }
  d.step(
    `实验装配起来了：头 ${head.slice(0, 9)}，端口 ${port}，进程 ${String(child.pid)}，钟 ${String((await clock.read()).wall)}`,
  )
  return clock
}
