// @module-tag slow
import { randomBytes } from 'node:crypto'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { connect } from 'node:net'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { availableParallelism, totalmem } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, onTestFailed, onTestFinished } from 'vitest'
import { cliBin, freePort, operatorLayer, serverBin } from '../r9/support.ts'
import { defaultWorkers } from '../../src/workers.ts'
import { pollUntil } from '../support/poll.ts'
import { prepareKeychain } from '../support/temp-keychain.ts'

const memberDir = new URL('../..', import.meta.url).pathname
const bundled = JSON.parse(
  readFileSync(join(memberDir, 'config', 'serve.distribution.json'), 'utf8'),
) as {
  profile?: string
  rows: unknown[]
}
const root = realpathSync(mkdtempSync(join('/tmp', 'daemon-profile-')))
prepareKeychain(root)
afterAll(() => rmSync(root, { recursive: true, force: true }))

const sentinel = () => ['sk', 'or', 'v1', 'daemon', randomBytes(10).toString('hex')].join('-')

function envFor(serverHome: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    PATH: process.env['PATH'] ?? '',
    HOME: root,
    USERPROFILE: root,
    OMNE_SERVER_HOME: serverHome,
    NO_COLOR: '1',
  }
  for (const name of ['SystemRoot', 'SystemDrive', 'TEMP', 'TMP', 'LOCALAPPDATA'])
    if (process.env[name] !== undefined) env[name] = process.env[name]
  return env
}

type Outcome = { code: number | null; stdout: string; stderr: string }

/** The test's own timeout is the only bound of a daemon: a test that is over ends it, a failed one prints its records. */
function endsWithTest(child: ChildProcess, stdout: () => string): void {
  onTestFinished(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  })
  onTestFailed(() => void process.stderr.write(stdout()))
}

function run(
  bin: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  input = '',
): Promise<Outcome> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [bin, ...args], { cwd: root, env })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk))
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk))
    child.on('error', reject)
    child.on('close', code => resolve({ code, stdout, stderr }))
    child.stdin.end(input)
  })
}

function records(stdout: string): Record<string, unknown>[] {
  return stdout
    .split('\n')
    .filter(line => line.startsWith('{'))
    .map(line => JSON.parse(line) as Record<string, unknown>)
}

/** Starts serve on the distribution, runs `during` once it accepts, then closes its stdin. */
function serve(
  env: NodeJS.ProcessEnv,
  distribution: string,
  port: number,
  during: () => Promise<void>,
): Promise<Outcome & { duringError?: unknown; closedAt?: number }> {
  return new Promise(resolve => {
    const child = spawn(
      process.execPath,
      [serverBin, 'serve', '--distribution', distribution, '--stop-on-stdin-close'],
      { cwd: root, env, stdio: ['pipe', 'pipe', 'pipe'] },
    )
    let stdout = ''
    let stderr = ''
    let started = false
    let duringError: unknown
    endsWithTest(child, () => stdout)
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk
      if (
        !started &&
        stdout.includes('"kind":"startup-result"') &&
        stdout.includes('"accepting":true')
      ) {
        started = true
        void during()
          .catch((error: unknown) => {
            duringError = error
          })
          .finally(() => child.stdin.end())
      }
    })
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk))
    child.on('close', code => {
      resolve({ code, stdout, stderr, ...(duringError === undefined ? {} : { duringError }) })
    })
  })
}

type Answer = { status: number; body: string }

/** One request of the front door, so the two profiles can be compared byte for byte. */
function probe(port: number): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const request = spawn(
      process.execPath,
      [
        '-e',
        `fetch('http://127.0.0.1:${String(port)}/api/access/v1/protocols',{method:'POST',headers:{'content-type':'application/json'},body:'{}'}).then(async r=>{process.stdout.write(JSON.stringify({status:r.status,body:await r.text()}))}).catch(()=>process.exit(1))`,
      ],
      { cwd: root, env: process.env },
    )
    let out = ''
    request.stdout?.setEncoding('utf8').on('data', (chunk: string) => (out += chunk))
    request.on('error', reject)
    request.on('close', () => resolve(JSON.parse(out) as Answer))
  })
}

/** One request on the control port of a state directory; gives the lines of the reply. */
function askControl(stateRoot: string, request: object): Promise<Record<string, unknown>[]> {
  return new Promise((resolve, reject) => {
    const socket = connect(join(stateRoot, 'control.sock'))
    let got = ''
    socket.setEncoding('utf8')
    socket.on('connect', () => socket.write(`${JSON.stringify(request)}\n`))
    socket.on('data', (chunk: string) => (got += chunk))
    socket.on('error', reject)
    socket.on('close', () => resolve(records(got)))
  })
}

/** The processes one process started, with the role each was started in. */
function childrenOf(parent: number | undefined): { pid: number; role: string }[] {
  const listed = spawnSync('ps', ['-axo', 'pid=,ppid=,command=']).stdout.toString()
  return listed
    .split('\n')
    .map(line => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line))
    .filter(found => found !== null && Number(found[2]) === parent)
    .map(found => ({
      pid: Number(found?.[1]),
      role: / --role (\w+)/.exec(found?.[3] ?? '')?.[1] ?? '',
    }))
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describe('the daemon profile', () => {
  it('ends as a normal stop when the stop is asked on the control port', async () => {
    const home = join(root, 'omne-control')
    const env = envFor(home)
    const port = await freePort()
    const setup = await run(serverBin, ['setup', '--port', String(port)], env, `${sentinel()}\n`)
    expect(setup.code, setup.stderr).toBe(0)
    const distribution = join(root, 'serve.control.json')
    writeFileSync(distribution, JSON.stringify({ ...bundled, workers: 1 }))
    let reply: Record<string, unknown>[] = []
    let passedOn: Record<string, unknown>[] = []
    const child = spawn(process.execPath, [serverBin, 'serve', '--distribution', distribution], {
      cwd: root,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    let asked = false
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk))
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk
      const up = records(stdout).some(
        r => r['kind'] === 'startup-result' && r['profile'] === 'daemon',
      )
      if (asked || !up) return
      asked = true
      // A request that is not a stop is the worker's to answer: its refusal comes back through the daemon.
      void askControl(join(home, 'state'), {
        op: 'swap',
        row: 'usage-access',
        directory: join(root, 'no-such-version'),
      })
        .then(lines => (passedOn = lines))
        .then(() => askControl(join(home, 'state'), { op: 'stop' }))
        .then(lines => (reply = lines))
    })
    endsWithTest(child, () => stdout)
    const code = await new Promise<number | null>(resolve => child.on('close', resolve))
    expect(passedOn.at(-1)).toMatchObject({ kind: 'result', outcome: 'refused' })
    expect(passedOn.at(-1)?.['reason']).not.toBeUndefined()
    expect(reply).toEqual([{ kind: 'result', outcome: 'stopping' }])
    expect(code, stderr).toBe(0)
    const shutdown = records(stdout).find(r => r['kind'] === 'shutdown-result')
    expect(shutdown).toMatchObject({ overall: 'settled' })
    expect(stderr).not.toContain('process ended')
  }, 180_000)

  it('starts the worker again when it went down by itself, and still ends as a normal stop', async () => {
    const home = join(root, 'omne-gone')
    const env = envFor(home)
    const port = await freePort()
    const setup = await run(serverBin, ['setup', '--port', String(port)], env, `${sentinel()}\n`)
    expect(setup.code, setup.stderr).toBe(0)
    const distribution = join(root, 'serve.gone.json')
    writeFileSync(distribution, JSON.stringify({ ...bundled, workers: 1 }))
    const child = spawn(process.execPath, [serverBin, 'serve', '--distribution', distribution], {
      cwd: root,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let step: 'starting' | 'killed' | 'stopping' = 'starting'
    let before: Answer | undefined
    let after: Answer | undefined
    child.stderr.setEncoding('utf8').on('data', () => undefined)
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk
      const seen = records(stdout)
      if (
        step === 'starting' &&
        seen.some(r => r['kind'] === 'startup-result' && r['profile'] === 'daemon')
      ) {
        step = 'killed'
        const worker = childrenOf(child.pid).find(each => each.role === 'worker')?.pid ?? 0
        if (worker <= 0) throw new Error('the daemon has no worker process')
        void probe(port).then(answer => {
          before = answer
          process.kill(worker, 'SIGKILL')
        })
      }
      if (
        step === 'killed' &&
        seen.some(r => r['kind'] === 'child-restarted' && r['accepting'] === true)
      ) {
        step = 'stopping'
        void probe(port)
          .then(answer => (after = answer))
          .then(() => askControl(join(home, 'state'), { op: 'stop' }))
      }
    })
    endsWithTest(child, () => stdout)
    const code = await new Promise<number | null>(resolve => child.on('close', resolve))
    expect(records(stdout).filter(r => r['kind'] === 'child-exited')).toEqual([
      { kind: 'child-exited', role: 'worker', slot: 1, code: null, signal: 'SIGKILL' },
    ])
    expect(after).toEqual(before)
    expect(code).toBe(0)
    expect(records(stdout).find(r => r['kind'] === 'shutdown-result')).toMatchObject({
      overall: 'settled',
    })
  }, 180_000)

  it('ends with 3 and the reason when two rows are configured against each other', async () => {
    const home = join(root, 'omne-against')
    const env = envFor(home)
    const port = await freePort()
    const setup = await run(serverBin, ['setup', '--port', String(port)], env, `${sentinel()}\n`)
    expect(setup.code, setup.stderr).toBe(0)
    const stateRoot = join(root, 'against-state')
    mkdirSync(stateRoot)
    const layer = operatorLayer({ storageRoot: join(stateRoot, 'storage'), port }) as {
      ops: { id: string; config: object }[]
    }
    const operator = join(root, 'operator.against.json')
    const small = { maxCommandBytes: 70_000 }
    const ops = layer.ops.map(op =>
      op.id === 'storage' ? { ...op, config: { ...op.config, ...small } } : op,
    )
    writeFileSync(operator, JSON.stringify({ ops }))
    const distribution = join(root, 'serve.against.json')
    writeFileSync(distribution, JSON.stringify({ ...bundled, workers: 1 }))
    const args = ['serve', '--distribution', distribution, '--operator', operator]
    const ended = await run(serverBin, [...args, '--state-root', stateRoot], env)
    expect(ended.code, ended.stderr).toBe(3)
    expect(ended.stderr).toContain(
      'invalid-config: storage.maxCommandBytes (70000) must be at least',
    )
    expect(ended.stderr).toMatch(/^daemon: .* did not come up$/mu)
  }, 180_000)

  it('takes its children with it when the daemon itself is killed', async () => {
    const home = join(root, 'omne-orphans')
    const env = envFor(home)
    const port = await freePort()
    const setup = await run(serverBin, ['setup', '--port', String(port)], env, `${sentinel()}\n`)
    expect(setup.code, setup.stderr).toBe(0)
    const distribution = join(root, 'serve.orphans.json')
    writeFileSync(distribution, JSON.stringify({ ...bundled, workers: 1 }))
    const child = spawn(process.execPath, [serverBin, 'serve', '--distribution', distribution], {
      cwd: root,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    onTestFinished(() => {
      for (const each of childrenOf(child.pid))
        if (alive(each.pid)) process.kill(each.pid, 'SIGKILL')
    })
    let stdout = ''
    endsWithTest(child, () => stdout)
    child.stderr.setEncoding('utf8').on('data', () => undefined)
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk))
    const up = () =>
      records(stdout).some(r => r['kind'] === 'startup-result' && r['profile'] === 'daemon')
    await pollUntil('the daemon is up', up, Boolean)
    const children = childrenOf(child.pid)
    expect(children.map(each => each.role).sort()).toEqual(['storage', 'worker'])
    onTestFinished(() => {
      for (const each of children) if (alive(each.pid)) process.kill(each.pid, 'SIGKILL')
    })
    child.kill('SIGKILL')
    await pollUntil(
      'the children are gone',
      () => children.filter(each => alive(each.pid)),
      left => left.length === 0,
    )
  }, 180_000)

  it('may run as many workers as the machine holds when the distribution names none, starts the first only, and tells its children that count', async () => {
    const home = join(root, 'omne-default-workers')
    const env = envFor(home)
    const port = await freePort()
    const setup = await run(serverBin, ['setup', '--port', String(port)], env, `${sentinel()}\n`)
    expect(setup.code, setup.stderr).toBe(0)
    const distribution = join(root, 'serve.unsaid.json')
    writeFileSync(distribution, JSON.stringify({ ...bundled }))
    const held = defaultWorkers({ cores: availableParallelism(), memoryBytes: totalmem() })
    let told: unknown
    const served = await serve(env, distribution, port, () => {
      const file = join(String(env['OMNE_SERVER_HOME']), 'state', 'daemon-distribution.json')
      told = (JSON.parse(readFileSync(file, 'utf8')) as { workers?: unknown }).workers
      return Promise.resolve()
    })
    expect(served.duringError).toBeUndefined()
    expect(served.code, served.stderr).toBe(0)
    const started = records(served.stdout).find(r => r['kind'] === 'startup-result')
    expect(started).toMatchObject({ accepting: true, workers: held, running: 1 })
    expect(((started?.['children'] as unknown[]) ?? []).length).toBe(2)
    expect(told).toBe(held)
  })

  it('serves through the daemon, merges the shutdown, and restarts cleanly on the same state directory', async () => {
    const home = join(root, 'omne-daemon')
    const env = envFor(home)
    const port = await freePort()
    const setup = await run(serverBin, ['setup', '--port', String(port)], env, `${sentinel()}\n`)
    expect(setup.code, setup.stderr).toBe(0)

    const daemonDistribution = join(root, 'serve.daemon.json')
    writeFileSync(daemonDistribution, JSON.stringify({ ...bundled, workers: 1 }))
    let throughDaemon: Answer | undefined

    const served = await serve(env, daemonDistribution, port, async () => {
      // A real operation of a protocol, through the daemon's front door to the worker.
      const cliHome = join(root, 'cli-daemon')
      mkdirSync(cliHome)
      const registered = await run(
        cliBin,
        ['register', '--login-identifier', 'daemon-flow'],
        { ...env, OMNE_HOME: cliHome },
        'a-test-password\n',
      )
      expect(registered.code, registered.stderr).toBe(0)
      expect(JSON.parse(registered.stdout || '{}')).toMatchObject({ outcome: 'succeeded' })
      const answer = await new Promise<number>((resolve, reject) => {
        const request = spawn(
          process.execPath,
          [
            '-e',
            `fetch('http://127.0.0.1:${String(port)}/api/access/v1/protocols').then(r=>{console.log(r.status);process.exit(0)}).catch(()=>process.exit(1))`,
          ],
          { cwd: root, env },
        )
        let out = ''
        request.stdout.setEncoding('utf8').on('data', (chunk: string) => (out += chunk))
        request.on('error', reject)
        request.on('close', () => resolve(Number(out.trim())))
      })
      expect(answer).toBeLessThan(500)
      throughDaemon = await probe(port)
      expect(throughDaemon.status).toBeLessThan(500)
    })
    expect(served.duringError).toBeUndefined()
    expect(served.code, served.stderr).toBe(0)
    const all = records(served.stdout)
    expect(all.find(r => r['kind'] === 'startup-result')).toMatchObject({
      accepting: true,
    })
    const shutdown = all.find(r => r['kind'] === 'shutdown-result')
    expect(shutdown).toMatchObject({ overall: 'settled' })
    expect(((shutdown?.['children'] as unknown[]) ?? []).length).toBe(2)

    const again = await serve(env, daemonDistribution, port, async () => {
      const throughAgain = await probe(port)
      expect(throughAgain).toEqual(throughDaemon)
    })
    expect(again.duringError).toBeUndefined()
    expect(again.code, again.stderr).toBe(0)
    expect(records(again.stdout).find(r => r['kind'] === 'startup-result')).toMatchObject({
      accepting: true,
    })
  }, 240_000)
})
