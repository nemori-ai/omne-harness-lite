// The real deployment and the steps its journeys share.
// A run lives in one directory: install/ (the deployed apps), os-home/ (HOME of the server), workspace/, record.md.
// The model key reaches `setup` through redirected standard input only; it is never read into this process.
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { request } from 'node:http'
import { createServer } from 'node:net'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { prepareKeychain } from '../support/temp-keychain.ts'

export const TREE = process.env.L_TREE ?? resolve(import.meta.dirname, '../../../..')
const KEY = join(homedir(), '.omne-e2e-key')
export const sleep = ms => new Promise(done => setTimeout(done, ms))

export function freePort() {
  return new Promise((done, fail) => {
    const probe = createServer()
    probe.once('error', fail)
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(() => done(port))
    })
  })
}

function json(text) {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** One run of the deployment in directory `dir`, in a home of its own unless it is given `home`, which it leaves as it is. */
export function deployment(dir, { home } = {}) {
  const D = resolve(dir)
  for (const each of ['workspace', 'os-home', 'shots'])
    mkdirSync(join(D, each), { recursive: true })
  if (home === undefined) prepareKeychain(join(D, 'os-home'))
  const file = name => join(D, name)
  const read = name => (existsSync(file(name)) ? readFileSync(file(name), 'utf8') : '')
  const port = () => read('port').trim()
  const origin = () => `http://127.0.0.1:${port()}`
  // L_INSTALL: an install root that another run of the same head deployed, to share it.
  // A run remembers the install root it shares, so later commands on it need not name it again.
  if (process.env.L_INSTALL !== undefined)
    writeFileSync(join(D, 'install-root'), process.env.L_INSTALL)
  const installRoot = () =>
    existsSync(join(D, 'install-root'))
      ? readFileSync(join(D, 'install-root'), 'utf8').trim()
      : join(D, 'install')
  const serverBin = () => join(installRoot(), 'server', 'dist', 'bin.js')
  const cliBin = () => join(installRoot(), 'cli', 'dist', 'bin.js')
  const env = () => {
    const base = { ...process.env }
    delete base.ELECTRON_RUN_AS_NODE
    return {
      ...base,
      HOME: home ?? join(D, 'os-home'),
      OMNE_SERVER_HOME: join(D, 'os-home', 'server'),
      OMNE_HOME: join(D, 'omne-home'),
      OMNE_SERVER: origin(),
    }
  }
  const record = line => appendFileSync(file('record.md'), `${line}\n`)
  const step = line => {
    record(`- ${new Date().toISOString().slice(11, 19)}Z ${line}`)
    console.log(line)
  }

  function run(bin, argv, stdinFile) {
    const stdin = stdinFile === undefined ? 'ignore' : openSync(stdinFile, 'r')
    const done = spawnSync(process.execPath, [bin, ...argv], {
      env: env(),
      cwd: D,
      stdio: [stdin, 'pipe', 'pipe'],
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
    })
    return { status: done.status, stdout: done.stdout ?? '', stderr: done.stderr ?? '' }
  }
  const omne = argv => run(cliBin(), argv)

  const treeHead = () =>
    spawnSync('git', ['rev-parse', 'HEAD'], { cwd: TREE, encoding: 'utf8' }).stdout.trim()

  /**
   * Deploys the server and the CLI of this tree into install/: production dependencies only, outside the tree.
   * An install root that is there already is used only when it was deployed from this head: a run never says it is of
   * a newer head than what it runs. One made by hand, such as links to the tree, says nothing of its head.
   */
  function install() {
    const head = treeHead()
    for (const [member, target] of [
      ['@omne-harness/harness-server', 'server'],
      ['@omne-harness/cli', 'cli'],
    ]) {
      const stamp = join(installRoot(), `${target}.head`)
      if (existsSync(join(installRoot(), target))) {
        const was = existsSync(stamp) ? readFileSync(stamp, 'utf8').trim() : head
        if (was !== head)
          throw new Error(
            `${join(installRoot(), target)} was deployed from ${was}, this tree is at ${head}: remove it or name another install root`,
          )
        continue
      }
      const done = spawnSync(
        'pnpm',
        ['--filter', member, 'deploy', '--prod', join(installRoot(), target)],
        {
          cwd: TREE,
          encoding: 'utf8',
          env: { ...process.env },
        },
      )
      writeFileSync(file(`install-${target}.log`), `${done.stdout}${done.stderr}`)
      if (done.status !== 0)
        throw new Error(`deploy of ${member} failed: see install-${target}.log`)
      writeFileSync(stamp, head)
    }
    writeFileSync(file('head'), head)
    return head
  }

  /** Whether this build has the supervisor (slice 04 and later). */
  const supervised = () =>
    existsSync(join(installRoot(), 'server', 'dist', 'local', 'supervise-command.js'))

  /** The process that listens on the port of the run: the serving one, whoever started it. */
  function listener() {
    const found = spawnSync('lsof', ['-nP', '-t', `-iTCP:${port()}`, '-sTCP:LISTEN'], {
      encoding: 'utf8',
    })
    const pid = Number(found.stdout.trim().split('\n')[0])
    return pid > 0 ? pid : undefined
  }

  /**
   * Starts the server the way an operator does: under `supervise` when the build has it, else `serve` alone.
   * `serve.pid` is the process to stop (the supervisor when there is one).
   */
  async function serve({ waitMs = 120_000, args = [], alone = false, env: more = {} } = {}) {
    const before = read('serve.out').length
    const command = supervised() && !alone ? ['supervise', '--stable-ms', '3000'] : ['serve']
    const child = spawn(process.execPath, [serverBin(), ...command, ...args], {
      env: { ...env(), ...more },
      cwd: D,
      detached: true,
      stdio: ['ignore', openSync(file('serve.out'), 'a'), openSync(file('serve.err'), 'a')],
    })
    let exit
    child.once('exit', (code, signal) => (exit = { code, signal }))
    child.unref()
    writeFileSync(file('serve.pid'), String(child.pid))
    const until = Date.now() + waitMs
    while (Date.now() < until) {
      const printed = read('serve.out').slice(before)
      if (/"kind":"startup-result"[^\n]*"accepting":true/u.test(printed))
        return { pid: child.pid, accepting: true }
      if (exit !== undefined) return { pid: child.pid, accepting: false, exit }
      await sleep(250)
    }
    return { pid: child.pid, accepting: false, exit, timedOut: true }
  }

  function alive(pid) {
    // No process id yet: `kill(0)` would ask about this process group.
    if (!(pid > 0)) return false
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }
  async function gone(pid, waitMs) {
    const until = Date.now() + waitMs
    while (Date.now() < until) {
      if (!alive(pid)) return true
      await sleep(200)
    }
    return !alive(pid)
  }

  return {
    dir: D,
    file,
    read,
    env,
    origin,
    record,
    step,
    supervised,
    listener,
    omne,
    run,
    serverBin,
    cliBin,
    install,
    serve,
    alive,
    gone,
    /**
     * Sets the server up on a free port with the real model key, starts it, registers and logs the person in.
     * `key` is the key itself for a journey that got it from its environment; absent, it is the key file's.
     * `setup` is more flags for `setup`, as an operator would give them; `waitMs` is how long a loaded machine gets
     * to accept; `serveEnv` is for the serving process alone.
     */
    async up({ args = [], key, setup: more = [], waitMs = 120_000, serveEnv = {} } = {}) {
      const head = install()
      if (port() === '') writeFileSync(file('port'), String(await freePort()))
      const stdin =
        key === undefined ? { stdio: [openSync(KEY, 'r'), 'pipe', 'pipe'] } : { input: `${key}\n` }
      const setup = spawnSync(
        process.execPath,
        [serverBin(), 'setup', '--port', port(), '--workspace', join(D, 'workspace'), ...more],
        { env: env(), cwd: D, ...stdin, encoding: 'utf8' },
      )
      writeFileSync(file('setup.log'), `${setup.stdout}${setup.stderr}`)
      if (setup.status !== 0) throw new Error('setup failed: see setup.log')
      const started = await serve({ args, waitMs, env: serveEnv })
      if (!started.accepting) throw new Error(`serve did not accept: ${JSON.stringify(started)}`)
      // A credential of this run only: the person types it in the desktop app, the CLI reads it from a file.
      if (!existsSync(file('person.credential')))
        writeFileSync(file('person.credential'), `${randomBytes(12).toString('base64url')}\n`, {
          mode: 0o600,
        })
      for (const verb of ['register', 'login']) {
        const done = run(
          cliBin(),
          [verb, '--login-identifier', 'journey'],
          file('person.credential'),
        )
        writeFileSync(file(`${verb}.log`), `exit ${String(done.status)}\n${done.stderr}`)
        if (done.status !== 0)
          throw new Error(`${verb} failed: ${String(done.stderr).trim().slice(0, 300)}`)
      }
      step(`部署起来了：头 ${head.slice(0, 9)}，端口 ${port()}，进程 ${String(started.pid)}`)
      return started
    },
    pid: () => Number(read('serve.pid')),
    /** Stops the server the way an operator does: one SIGTERM, then waits. */
    async down(waitMs = 30_000) {
      const pid = Number(read('serve.pid'))
      if (!alive(pid)) return { pid, wasAlive: false, gone: true }
      process.kill(pid, 'SIGTERM')
      return { pid, wasAlive: true, gone: await gone(pid, waitMs) }
    },
    /** Last resort for a process of this run that does not leave: by its process id only. */
    forceStop(pid) {
      if (alive(pid)) process.kill(pid, 'SIGKILL')
    },
    /** `place` is a registered workspace and its instance: without one the session has no scope for its files. */
    session(name, definition = 'coding', place) {
      const within =
        place === undefined ? [] : ['--workspace', place.workspace, '--instance', place.instance]
      const made = omne(['create-session', '--definition', definition, ...within])
      const id = json(made.stdout)?.body?.session
      if (typeof id !== 'string') throw new Error(`no session: ${made.stdout}${made.stderr}`)
      writeFileSync(file(`${name}.id`), id)
      return id
    },
    say(name, text, attach = []) {
      const files = attach.flatMap(file => ['--attach', file])
      return omne(['send-input', '--session', read(`${name}.id`).trim(), '--text', text, ...files])
    },
    /** The history as the CLI prints it; `json` asks for whole entries, which the text form cuts. */
    history(name, { json = false } = {}) {
      const args = ['read-history', '--session', read(`${name}.id`).trim()]
      return omne(json ? [...args, '--json'] : args).stdout
    },
    /** Waits until the session has `count` ended runs or a pending card. */
    async wait(name, count, minutes = 10) {
      const id = read(`${name}.id`).trim()
      const until = Date.now() + minutes * 60_000
      while (Date.now() < until) {
        const history = omne(['read-history', '--session', id]).stdout
        const ended = (history.match(/^#\d+ run\.terminal:/gmu) ?? []).length
        const pending = json(omne(['list-cards', '--session', id]).stdout)?.body?.items?.length ?? 0
        if (ended >= count || pending > 0) return { ended, pending }
        await sleep(5000)
      }
      return { timeout: true }
    },
    /** One protocol call as the person logged in to `omne`. `plain` sends the body as given, for a plugin's protocol; `revision` is the contract revision the caller says it knows (none is revision 1). */
    call(protocol, operation, body, { plain = false, revision } = {}) {
      const state = JSON.parse(readFileSync(join(D, 'omne-home', 'login.json'), 'utf8'))
      const text = JSON.stringify(plain ? body : { tenant: state.tenantId, ...body })
      return new Promise((done, fail) => {
        const req = request(
          {
            host: '127.0.0.1',
            port: Number(port()),
            method: 'POST',
            path: `/api/${protocol}/${operation}`,
            headers: {
              host: `127.0.0.1:${port()}`,
              authorization: `Bearer ${state.loginProof}`,
              'omne-acting-tenant':
                typeof state.tenantId === 'string'
                  ? state.tenantId
                  : JSON.stringify(state.tenantId),
              'content-type': 'application/json',
              'content-length': String(Buffer.byteLength(text)),
              'omne-message-id': randomUUID(),
              ...(revision === undefined ? {} : { 'omne-contract-revision': String(revision) }),
            },
          },
          res => {
            let reply = ''
            res.setEncoding('utf8')
            res.on('data', chunk => (reply += chunk))
            res.on('end', () => done({ status: res.statusCode, json: json(reply) ?? reply }))
          },
        )
        req.on('error', fail)
        req.end(text)
      })
    },
  }
}

/** Runs one journey: `walk` gets the deployment, returns the verdict; the record gets a heading and the verdict. */
export async function journey(id, title, walk) {
  const dir = process.argv[2]
  if (dir === undefined) {
    console.error(`usage: node ${id}.mjs <run directory>`)
    process.exit(2)
  }
  const d = deployment(dir)
  d.record(`\n## ${id.toUpperCase()} ${title}（${new Date().toISOString().slice(0, 16)}Z）\n`)
  let verdict
  try {
    verdict = await walk(d)
  } catch (failure) {
    verdict = { result: '走不通', where: String(failure?.stack ?? failure).slice(0, 1200) }
  }
  d.record(`\n结论：**${verdict.result}**${verdict.where ? `。${verdict.where}` : ''}\n`)
  console.log(`${id}: ${verdict.result}${verdict.where ? ` — ${verdict.where}` : ''}`)
  writeFileSync(d.file(`${id}.verdict.json`), JSON.stringify(verdict, null, 2))
  // A lab the journey drives is its child and would keep this process alive: the runner stops it by its pid.
  process.exit(verdict.result === '走通' ? 0 : 1)
}
