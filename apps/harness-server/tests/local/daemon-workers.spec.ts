// @module-tag slow
import { randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { sessionDomainOf } from '@omne-harness/sql-contract'
import { connectStorage, leaseKeyOf } from '@omne-harness/sqlite-provider'
import { MALFORMED_CROSSING } from '../../src/call-crossing.ts'
import { socketDirectory } from '../../src/control-path.ts'
import { socketOf } from '../../src/daemon-supervision.ts'
import { TENANT_UNIT_DOMAIN } from '../../src/unit-gate.ts'
import { MALFORMED_MODEL_CROSSING, MALFORMED_MODEL_RESULT } from '../../src/model-crossing.ts'
import { SLOT_SPAWN_AT_BUSY } from '../../src/local/operator-defaults.ts'
import { keptFall } from '../../src/process-fall.ts'
import { MALFORMED_RESULT } from '../../src/result-crossing.ts'
import { onUnit } from '../../src/unit-context.ts'
import {
  bodyOf,
  cliBin,
  freePort,
  runOmne,
  savedLoginProof,
  savedTenant,
  serverBin,
} from '../r9/support.ts'
import { modernPeer } from '../rows/mcp/peer.ts'
import { pollUntil } from '../support/poll.ts'
import { doorTo } from '../support/worker-door.ts'
import { prepareKeychain } from '../support/temp-keychain.ts'

const memberDir = new URL('../..', import.meta.url).pathname
const bundled = JSON.parse(
  readFileSync(join(memberDir, 'config', 'serve.distribution.json'), 'utf8'),
) as { profile?: string; workers?: number; rows: unknown[] }
const root = realpathSync(mkdtempSync(join('/tmp', 'daemon-workers-')))
prepareKeychain(root)
const daemons: ReturnType<typeof spawn>[] = []
afterAll(() => {
  // A daemon a failed test left running takes its children with it when it is killed.
  for (const each of daemons) if (each.exitCode === null) each.kill('SIGKILL')
  rmSync(root, { recursive: true, force: true })
})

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

function run(bin: string, args: readonly string[], env: NodeJS.ProcessEnv, input = '') {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>(resolve => {
    const child = spawn(process.execPath, [bin, ...args], { cwd: root, env })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk))
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk))
    child.on('close', code => resolve({ code, stdout, stderr }))
    child.stdin.end(input)
  })
}

type Record_ = Record<string, unknown>

function records(lines: readonly string[]): Record_[] {
  return lines.filter(line => line.startsWith('{')).map(line => JSON.parse(line) as Record_)
}

type Probe = { status: number; body: string }

function probe(port: number): Promise<Probe> {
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
    request.on('close', () => resolve(JSON.parse(out) as Probe))
  })
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

type Daemon = Readonly<{
  child: ReturnType<typeof spawn>
  lines: string[]
  stderr: string[]
  all: () => Record_[]
  /** The first record that passes, however late it comes; undefined once the daemon closed without one. */
  waitFor: (test: (r: Record_) => boolean, from?: number) => Promise<Record_ | undefined>
  closed: Promise<number | null>
}>

/** Starts `serve` on a daemon distribution and lets the test act on the records as they arrive. */
/** What the daemon said of its stop: which child, and which row of it, had not ended. */
const stopReport = (served: Daemon): string =>
  JSON.stringify(served.all().filter(record => record['kind'] === 'shutdown-result'))

function daemon(env: NodeJS.ProcessEnv, distribution: string): Daemon {
  const child = spawn(
    process.execPath,
    [serverBin, 'serve', '--distribution', distribution, '--stop-on-stdin-close'],
    { cwd: root, env, stdio: ['pipe', 'pipe', 'pipe'] },
  )
  daemons.push(child)
  const lines: string[] = []
  const stderr: string[] = []
  let pending = ''
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    pending += chunk
    const whole = pending.split('\n')
    pending = whole.pop() ?? ''
    for (const line of whole) if (line !== '') lines.push(line)
  })
  child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
    for (const line of chunk.split('\n')) if (line !== '') stderr.push(line)
  })
  const all = () => records(lines)
  let ended = false
  const closed = new Promise<number | null>(resolve =>
    child.on('close', code => {
      ended = true
      resolve(code)
    }),
  )
  const waitFor = async (test: (r: Record_) => boolean, from = 0) => {
    const said = await pollUntil(
      'the awaited record of the daemon',
      () => ({ ended, stderr, records: all().slice(from) }),
      now => now.ended || now.records.some(test),
    )
    return said.records.find(test)
  }
  return { child, lines, stderr, all, waitFor, closed }
}

let homes = 0
async function setUpPort(): Promise<{ env: NodeJS.ProcessEnv; port: number }> {
  homes += 1
  const env = envFor(join(root, `omne-server-${String(homes)}`))
  const port = await freePort()
  const setup = await run(serverBin, ['setup', '--port', String(port)], env, `${sentinel()}\n`)
  expect(setup.code, setup.stderr).toBe(0)
  return { env, port }
}

function daemonDistribution(name: string, workers: number, more: object = {}): string {
  const path = join(root, `serve.${name}.json`)
  writeFileSync(path, JSON.stringify({ ...bundled, workers, ...more }))
  return path
}

/** The pid that runs a slot now: the last child the daemon started for it, at startup or after. */
function pidOf(served: Daemon, slot: number): number {
  const started = served.all().flatMap(r => {
    if (r['kind'] === 'startup-result') return (r['children'] as Record_[] | undefined) ?? []
    return r['kind'] === 'child-started' || r['kind'] === 'child-restarted' ? [r] : []
  })
  return Number(started.filter(child => Number(child['slot']) === slot).at(-1)?.['pid'])
}

/** A daemon starts its first slot only; more work at once than the running slots take starts the others. Sends that
 *  to sessions there are none of, until every slot runs: every one is refused, so no slot is left with work. */
async function loadedUp(port: number, served: Daemon, workers: number): Promise<void> {
  const running = () =>
    served.all().some(r => r['kind'] === 'child-started' && r['slot'] === workers)
  const send = (at: number) =>
    fetch(`http://127.0.0.1:${String(port)}/api/session/v3/send-input`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ session: `ses_load_${String(at)}`, text: 'x' }),
    }).then(answer => answer.arrayBuffer())
  let sent = 0
  const enough = async () => {
    const burst = Array.from({ length: 4 * workers * SLOT_SPAWN_AT_BUSY }, () => send((sent += 1)))
    await Promise.all(burst)
    return running()
  }
  await pollUntil('every slot runs', enough, up => up)
}

/** Asks the storage service of a daemon, as a process that holds nothing, about the domain of a session. */
async function storageProbe(stateRoot: string) {
  const storage = await connectStorage(socketOf(stateRoot, { role: 'storage' }))
  const tenants = (
    JSON.parse(readFileSync(join(stateRoot, 'storage', 'tenant-domains.json'), 'utf8')) as {
      tenants: string[]
    }
  ).tenants
  const domainOf = (session: string) => {
    const tenant = tenants[0] ?? ''
    const transactionDomain = sessionDomainOf(tenant, session)
    const scope = { kind: 'tenant', tenant } as const
    return { scope, transactionDomain, key: leaseKeyOf(scope, transactionDomain) }
  }
  return {
    tenants,
    holderOf: (session: string) => storage.open(domainOf(session).key, 'a-test-probe'),
    writeTo: (session: string) => {
      const { scope, transactionDomain } = domainOf(session)
      return storage.commit({
        identity: {
          scope,
          transactionDomain,
          operation: 'probe',
          protocolVersion: '2',
          operationKey: 'a-probe-write',
        },
        combinationVersion: 'none',
        manifestDigest: 'none',
        commands: [],
      } as never)
    },
    close: () => storage.close(),
  }
}

async function omneWith(
  omne: (...args: string[]) => Promise<Record_>,
  ...args: string[]
): Promise<Record_> {
  return omne(...args)
}

describe('N workers under one daemon', () => {
  it('starts the first slot only, answers through the front door, and reports each started child on shutdown', async () => {
    const { env, port } = await setUpPort()
    const served = daemon(env, daemonDistribution('two', 2))
    const started = await served.waitFor(r => r['kind'] === 'startup-result')
    expect(started, served.stderr.join('\n')).toMatchObject({ accepting: true })
    const children = (started?.['children'] as Record_[]) ?? []
    expect(children.map(c => `${String(c['role'])}:${String(c['slot'] ?? '')}`)).toEqual([
      'storage:',
      'worker:1',
    ])
    expect(started).toMatchObject({ workers: 2, running: 1 })
    const answered = await probe(port)
    expect(answered.status).toBeLessThan(500)
    served.child.stdin?.end()
    expect(await served.closed, stopReport(served)).toBe(0)
    const shutdown = served.all().find(r => r['kind'] === 'shutdown-result')
    expect(shutdown).toMatchObject({ overall: 'settled' })
    const reported = ((shutdown?.['children'] as Record_[]) ?? []).map(
      c => `${String(c['role'])}:${String(c['slot'] ?? '')}:${String(c['overall'])}`,
    )
    expect(reported).toEqual(['storage::settled', 'worker:1:settled'])
  }, 240_000)

  it('stops within its deadline while a client holds an observation open, and ends that stream', async () => {
    const { env, port } = await setUpPort()
    const served = daemon(env, daemonDistribution('held', 1))
    const started = await served.waitFor(r => r['kind'] === 'startup-result')
    expect(started, served.stderr.join('\n')).toMatchObject({ accepting: true })
    // A client that keeps a stream open, as the desktop keeps its observations.
    const response = await fetch(`http://127.0.0.1:${String(port)}/api/access/v1/availability`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'omne-message-id': randomBytes(16).toString('hex'),
      },
      body: '{}',
    })
    expect(response.headers.get('content-type')).toContain('text/event-stream')
    const reader = response.body?.getReader()
    if (reader === undefined) throw new Error('no stream')
    expect((await reader.read()).done).toBe(false)
    const asked = Date.now()
    served.child.stdin?.end()
    expect(await served.closed, stopReport(served)).toBe(0)
    // The door does not wait for the stream to end by itself: the stop is bounded.
    expect(Date.now() - asked).toBeLessThan(30_000)
    const shutdown = served.all().find(r => r['kind'] === 'shutdown-result')
    expect(shutdown).toMatchObject({ overall: 'settled' })
    let ended = false
    while (!ended)
      ended = await reader.read().then(
        chunk => chunk.done,
        () => true,
      )
    expect(ended).toBe(true)
  }, 240_000)

  it('restarts a worker that went down, and keeps answering', async () => {
    const { env, port } = await setUpPort()
    const served = daemon(env, daemonDistribution('restart', 2))
    const started = await served.waitFor(r => r['kind'] === 'startup-result')
    expect(started, served.stderr.join('\n')).toBeDefined()
    const first = ((started?.['children'] as Record_[]) ?? []).find(c => c['slot'] === 1)
    const firstPid = Number(first?.['pid'])
    if (!(firstPid > 0)) throw new Error('no pid of the first worker')
    process.kill(firstPid, 'SIGKILL')
    const again = await served.waitFor(r => r['kind'] === 'child-restarted' && r['slot'] === 1)
    expect(again).toBeDefined()
    expect(Number(again?.['pid'])).not.toBe(firstPid)
    expect((await probe(port)).status).toBeLessThan(500)
    served.child.stdin?.end()
    expect(await served.closed, stopReport(served)).toBe(0)
  }, 240_000)

  it('stops restarting a worker that keeps falling and says why', async () => {
    const { env } = await setUpPort()
    const served = daemon(env, daemonDistribution('loop', 2))
    const started = await served.waitFor(r => r['kind'] === 'startup-result')
    expect(started, served.stderr.join('\n')).toBeDefined()
    const pid = Number(
      ((started?.['children'] as Record_[]) ?? []).find(c => c['slot'] === 1)?.['pid'],
    )
    if (!(pid > 0)) throw new Error('no pid of the first worker')
    // What a worker assembles is no longer readable: every start of it from now on ends at once.
    writeFileSync(join(String(env['OMNE_SERVER_HOME']), 'state', 'daemon-distribution.json'), '{')
    process.kill(pid, 'SIGKILL')
    const loop = await served.waitFor(r => r['kind'] === 'crash-loop')
    expect(loop).toEqual({
      kind: 'crash-loop',
      role: 'worker',
      slot: 1,
      falls: 6,
      stableMs: 10_000,
    })
    expect(served.all().filter(r => r['kind'] === 'child-exited' && r['slot'] === 1).length).toBe(6)
    expect(await served.closed).toBe(3)
    const shutdown = served.all().find(r => r['kind'] === 'shutdown-result')
    expect(shutdown).toMatchObject({ overall: 'incomplete' })
    const ended = ((shutdown?.['children'] as Record_[]) ?? []).map(
      c => `${String(c['role'])}:${String(c['slot'] ?? '')}:${String(c['overall'])}`,
    )
    expect(ended).toEqual(['storage::settled', 'worker:1:incomplete'])
  }, 240_000)

  it('starts the storage service again when it went down, and the workers reach the new one', async () => {
    const { env } = await setUpPort()
    const served = daemon(env, daemonDistribution('storage', 2))
    const started = await served.waitFor(r => r['kind'] === 'startup-result')
    expect(started, served.stderr.join('\n')).toBeDefined()
    const register = (name: string) => {
      const cliHome = join(root, `cli-${name}`)
      mkdirSync(cliHome, { recursive: true })
      return run(
        cliBin,
        ['register', '--login-identifier', name],
        { ...env, OMNE_HOME: cliHome },
        'a-test-password\n',
      )
    }
    const before = await register('before-the-fall')
    expect(JSON.parse(before.stdout || '{}'), before.stderr).toMatchObject({ outcome: 'succeeded' })
    const pid = Number(
      ((started?.['children'] as Record_[]) ?? []).find(c => c['role'] === 'storage')?.['pid'],
    )
    if (!(pid > 0)) throw new Error('no pid of the storage service')
    process.kill(pid, 'SIGKILL')
    const again = await served.waitFor(
      r => r['kind'] === 'child-restarted' && r['role'] === 'storage',
    )
    expect(again).toMatchObject({ role: 'storage', slot: null, accepting: true })
    const after = await register('after-the-fall')
    expect(JSON.parse(after.stdout || '{}'), after.stderr).toMatchObject({ outcome: 'succeeded' })
    served.child.stdin?.end()
    expect(await served.closed, stopReport(served)).toBe(0)
  }, 240_000)

  it('answers on the unit port of each worker what crosses between workers: tool and model calls, and their results', async () => {
    const { env, port } = await setUpPort()
    const served = daemon(env, daemonDistribution('crossing', 2))
    const started = await served.waitFor(r => r['kind'] === 'startup-result')
    expect(started, served.stderr.join('\n')).toMatchObject({ accepting: true })
    await loadedUp(port, served, 2)
    const sockets = socketDirectory(join(String(env['OMNE_SERVER_HOME']), 'state'))
    const topics = ['tool.call', 'tool.result', 'model.call', 'model.result', 'no.such']
    const answers: unknown[] = []
    for (const worker of ['worker-1', 'worker-2']) {
      const port = await connectStorage(join(sockets, `${worker}.unit`))
      for (const topic of topics) answers.push([worker, topic, await port.ask(topic, null)])
      await port.close()
    }
    const thrown = [
      MALFORMED_CROSSING,
      MALFORMED_RESULT,
      MALFORMED_MODEL_CROSSING,
      MALFORMED_MODEL_RESULT,
      'storage_service_serves_no_such_ask',
    ]
    expect(answers).toEqual(
      ['worker-1', 'worker-2'].flatMap(worker =>
        topics.map((topic, at) => [worker, topic, { kind: 'failed', diagnostic: thrown[at] }]),
      ),
    )
    served.child.stdin?.end()
    expect(await served.closed, stopReport(served)).toBe(0)
  }, 240_000)

  it.each([
    ['says nothing of placing', {}, false],
    ['turns placing on', { callPlacement: { enabled: true, queueBound: 8 } }, true],
  ])(
    'has each worker tell how full its slot is, and hear of the other and of the placing rule through the daemon within a few beats: a release that %s',
    async (_name, more, placing) => {
      const { env, port } = await setUpPort()
      const served = daemon(env, daemonDistribution(`standing-${String(placing)}`, 2, more))
      const started = await served.waitFor(r => r['kind'] === 'startup-result')
      expect(started, served.stderr.join('\n')).toMatchObject({
        accepting: true,
      })
      await loadedUp(port, served, 2)
      const sockets = socketDirectory(join(String(env['OMNE_SERVER_HOME']), 'state'))
      const standingOf = async (worker: string) => {
        const port = await connectStorage(join(sockets, `${worker}.unit`))
        try {
          return await port.ask('tool.standing', null)
        } finally {
          await port.close()
        }
      }
      const slots = await connectStorage(join(sockets, 'worker-1.unit'))
      expect(await slots.ask('worker.slots', null)).toEqual({ kind: 'answered', answer: null })
      await slots.close()
      const told = (slot: string) => ({
        slot,
        queued: 0,
        capacity: expect.any(Number),
        resources: [],
        executions: ['pure', 'pty', 'host-files'],
      })
      const heard = await pollUntil(
        'each worker hears of the other',
        async () => ({ one: await standingOf('worker-1'), two: await standingOf('worker-2') }),
        ({ one, two }) =>
          JSON.stringify(one).includes('"others":[{"slot":"worker-2"') &&
          JSON.stringify(two).includes('"others":[{"slot":"worker-1"'),
      )
      expect(heard).toEqual({
        one: {
          kind: 'answered',
          answer: {
            own: told('worker-1'),
            others: [told('worker-2')],
            placing,
            handed: { here: 0, elsewhere: 0, unnamed: 0 },
          },
        },
        two: {
          kind: 'answered',
          answer: {
            own: told('worker-2'),
            others: [told('worker-1')],
            placing,
            handed: { here: 0, elsewhere: 0, unnamed: 0 },
          },
        },
      })
      served.child.stdin?.end()
      expect(await served.closed, stopReport(served)).toBe(0)
    },
    240_000,
  )

  it('serves on a state directory whose path is too long for a socket, and leaves no directory behind', async () => {
    const deep = join(root, 'd'.repeat(110))
    const env = envFor(deep)
    const port = await freePort()
    const setup = await run(serverBin, ['setup', '--port', String(port)], env, `${sentinel()}\n`)
    expect(setup.code, setup.stderr).toBe(0)
    const served = daemon(env, daemonDistribution('deep', 2))
    const started = await served.waitFor(r => r['kind'] === 'startup-result')
    expect(started, served.stderr.join('\n')).toMatchObject({ accepting: true })
    expect((await probe(port)).status).toBeLessThan(500)
    const sockets = socketDirectory(join(deep, 'state'))
    expect(sockets.startsWith(deep)).toBe(false)
    expect(readdirSync(sockets).sort()).toEqual([
      'control.sock',
      'storage.sock',
      'worker-0.sock',
      'worker-1.unit',
    ])
    served.child.stdin?.end()
    expect(await served.closed, stopReport(served)).toBe(0)
    expect(existsSync(sockets)).toBe(false)
  }, 240_000)

  it('takes its children with it when the daemon itself goes down', async () => {
    const { env, port } = await setUpPort()
    const served = daemon(env, daemonDistribution('lifeline', 2))
    const started = await served.waitFor(r => r['kind'] === 'startup-result')
    expect(started, served.stderr.join('\n')).toBeDefined()
    await loadedUp(port, served, 2)
    const later = served.all().filter(r => r['kind'] === 'child-started')
    const pids = [...((started?.['children'] as Record_[]) ?? []), ...later]
      .map(c => Number(c['pid']))
      .filter(pid => pid > 0)
    expect(pids.length).toBe(3)
    served.child.kill('SIGKILL')
    await pollUntil(
      'every child of the daemon is gone',
      () => pids.filter(alive),
      left => left.length === 0,
    )
  }, 240_000)

  it('lets each worker see the tenant the other registered, and keeps both in the directory', async () => {
    const { env, port } = await setUpPort()
    const served = daemon(env, daemonDistribution('directory', 2))
    const started = await served.waitFor(r => r['kind'] === 'startup-result')
    expect(started, served.stderr.join('\n')).toBeDefined()
    await loadedUp(port, served, 2)
    const stateRoot = join(String(env['OMNE_SERVER_HOME']), 'state')
    const first = `http://127.0.0.1:${String(port)}`
    const second = await doorTo(socketOf(stateRoot, { role: 'worker', slot: 2 }))
    const person = (name: string) => {
      const home = join(root, `cli-${name}`)
      mkdirSync(home, { recursive: true })
      return async (server: string, ...args: string[]) => {
        const ran = await runOmne({ args, home, server, cwd: root, credential: 'a-test-password' })
        if (ran.status !== 0) throw new Error(`omne ${args.join(' ')}: ${ran.stdout}${ran.stderr}`)
        return bodyOf(ran)
      }
    }
    const listed = (body: Record_) =>
      (body['sessions'] as { session: string }[]).map(each => each.session)
    // The session view of a tenant follows a commit of another worker on its notice, not in the same instant.
    const lists = (list: () => Promise<Record_>, wanted: string) => {
      return pollUntil(
        `${wanted} is listed`,
        async () => listed(await list()),
        sessions => sessions.includes(wanted),
      )
    }
    try {
      const ada = person('ada')
      await ada(first, 'register', '--login-identifier', 'ada')
      await ada(first, 'login', '--login-identifier', 'ada')
      const hers = String(
        (
          await ada(
            first,
            'create-session',
            '--definition',
            'general-purpose',
            '--model',
            'anthropic/claude-sonnet-5.6',
          )
        )['session'],
      )
      expect(await lists(() => ada(second.origin, 'list-sessions'), hers)).toEqual([hers])
      const bob = person('bob')
      await bob(second.origin, 'register', '--login-identifier', 'bob')
      await bob(second.origin, 'login', '--login-identifier', 'bob')
      const his = String(
        (
          await bob(
            second.origin,
            'create-session',
            '--definition',
            'general-purpose',
            '--model',
            'anthropic/claude-sonnet-5.6',
          )
        )['session'],
      )
      expect(await lists(() => bob(first, 'list-sessions'), his)).toEqual([his])
      expect(await lists(() => ada(first, 'list-sessions'), hers)).toEqual([hers])
      const directory = JSON.parse(
        readFileSync(join(stateRoot, 'storage', 'tenant-domains.json'), 'utf8'),
      ) as { tenants: string[] }
      expect(directory.tenants.length).toBe(2)
    } finally {
      second.close()
      served.child.stdin?.end()
    }
    expect(await served.closed, stopReport(served)).toBe(0)
  }, 240_000)

  it('keeps each session with the worker that created it: the other worker says so, and the front door sends the request on', async () => {
    const { env, port } = await setUpPort()
    const served = daemon(env, daemonDistribution('routes', 2))
    const started = await served.waitFor(r => r['kind'] === 'startup-result')
    expect(started, served.stderr.join('\n')).toBeDefined()
    await loadedUp(port, served, 2)
    const stateRoot = join(String(env['OMNE_SERVER_HOME']), 'state')
    const front = `http://127.0.0.1:${String(port)}`
    const doors = [
      await doorTo(socketOf(stateRoot, { role: 'worker', slot: 1 })),
      await doorTo(socketOf(stateRoot, { role: 'worker', slot: 2 })),
    ]
    const home = join(root, 'cli-routes')
    mkdirSync(home, { recursive: true })
    const omne = async (server: string, ...args: string[]) => {
      const ran = await runOmne({ args, home, server, cwd: root, credential: 'a-test-password' })
      if (ran.status !== 0) throw new Error(`omne ${args.join(' ')}: ${ran.stdout}${ran.stderr}`)
      return bodyOf(ran)
    }
    const routes = () => served.all().filter(r => r['kind'] === 'route')
    const lastOf = (session: string) =>
      routes()
        .filter(r => String(r['unit']).endsWith(`/${session}`))
        .at(-1)
    try {
      await omne(front, 'register', '--login-identifier', 'routes')
      await omne(front, 'login', '--login-identifier', 'routes')
      const made = async (slot: number) =>
        String(
          (
            await omne(
              doors[slot - 1]?.origin ?? '',
              'create-session',
              '--definition',
              'general-purpose',
              '--model',
              'anthropic/claude-sonnet-5.6',
            )
          )['session'],
        )
      const onSecond = [await made(2), await made(2)]
      const onFirst = [await made(1), await made(1)]
      const probe = await storageProbe(stateRoot)
      expect(probe.tenants).toHaveLength(1)
      for (const session of onSecond)
        expect(await probe.holderOf(session)).toEqual({ kind: 'held', epoch: 1, owner: 'worker-2' })
      for (const session of onFirst)
        expect(await probe.holderOf(session)).toEqual({ kind: 'held', epoch: 1, owner: 'worker-1' })
      for (const [n, session] of [...onSecond, ...onFirst].entries())
        await omne(front, 'send-input', '--session', session, '--text', `routed ${String(n)}`)
      const told = JSON.stringify(routes())
      for (const session of onSecond) expect(lastOf(session)?.['slot'], told).toBe(2)
      for (const session of onFirst) expect(lastOf(session)?.['slot'], told).toBe(1)
      // A worker says at once which sessions it came to hold, so the front door does not have to try.
      const first = routes().filter(r => String(r['unit']).endsWith(`/${onSecond[0] ?? ''}`))
      expect(first.map(r => r['slot'])).toEqual([2])
      expect(served.stderr.join('\n')).not.toContain('is not on slot')
      const before = routes().length
      for (const session of [...onSecond, ...onFirst])
        await omne(front, 'send-input', '--session', session, '--text', 'again')
      expect(routes().length).toBe(before)
      const refused = await probe.writeTo(onFirst[0] ?? '')
      expect(refused).toMatchObject({ kind: 'unknown', diagnostic: 'epoch_not_current' })
      const free = await probe.writeTo('a-session-nobody-holds')
      expect(free).not.toMatchObject({ diagnostic: 'epoch_not_current' })
      probe.close()
    } finally {
      for (const door of doors) door.close()
      served.child.stdin?.end()
    }
    expect(await served.closed, stopReport(served)).toBe(0)
  }, 240_000)

  it('creates a session on a worker that does not hold the tenant, the moment another worker came to hold it', async () => {
    const { env } = await setUpPort()
    const served = daemon(env, daemonDistribution('reader', 2))
    const started = await served.waitFor(r => r['kind'] === 'startup-result')
    expect(started, served.stderr.join('\n')).toBeDefined()
    await loadedUp(Number(started?.['port']), served, 2)
    const stateRoot = join(String(env['OMNE_SERVER_HOME']), 'state')
    const doors = [
      await doorTo(socketOf(stateRoot, { role: 'worker', slot: 1 })),
      await doorTo(socketOf(stateRoot, { role: 'worker', slot: 2 })),
    ]
    const home = join(root, 'cli-reader')
    mkdirSync(home, { recursive: true })
    const omne = async (slot: number, ...args: string[]) => {
      const server = doors[slot - 1]?.origin ?? ''
      const ran = await runOmne({ args, home, server, cwd: root, credential: 'a-test-password' })
      if (ran.status !== 0) throw new Error(`omne ${args.join(' ')}: ${ran.stdout}${ran.stderr}`)
      return bodyOf(ran)
    }
    const storage = await connectStorage(socketOf(stateRoot, { role: 'storage' }))
    try {
      await omne(1, 'register', '--login-identifier', 'reader')
      await omne(1, 'login', '--login-identifier', 'reader')
      // A call of the tenant alone: the worker it reaches holds the tenant from then on.
      await omne(1, 'list-sessions')
      const scope = { kind: 'tenant', tenant: savedTenant(home) } as const
      expect(await storage.ownerOf(leaseKeyOf(scope, TENANT_UNIT_DOMAIN))).toEqual({
        owner: 'worker-1',
        live: true,
      })
      const made = ['create-session', '--definition', 'general-purpose']
      expect(
        (await omne(2, ...made, '--model', 'anthropic/claude-sonnet-5.6'))['session'],
      ).toBeTypeOf('string')
    } finally {
      storage.close()
      for (const door of doors) door.close()
      served.child.stdin?.end()
    }
    expect(await served.closed, stopReport(served)).toBe(0)
  }, 240_000)

  it('lets the worker that takes the slot claim the session again, at the next epoch, after its holder fell', async () => {
    const { env, port } = await setUpPort()
    const served = daemon(env, daemonDistribution('adopt', 2))
    const started = await served.waitFor(r => r['kind'] === 'startup-result')
    expect(started, served.stderr.join('\n')).toBeDefined()
    const stateRoot = join(String(env['OMNE_SERVER_HOME']), 'state')
    const front = `http://127.0.0.1:${String(port)}`
    const home = join(root, 'cli-adopt')
    mkdirSync(home, { recursive: true })
    const omne = async (...args: string[]) => {
      const ran = await runOmne({
        args,
        home,
        server: front,
        cwd: root,
        credential: 'a-test-password',
      })
      if (ran.status !== 0) throw new Error(`omne ${args.join(' ')}: ${ran.stdout}${ran.stderr}`)
      return bodyOf(ran)
    }
    await omneWith(omne, 'register', '--login-identifier', 'adopt')
    await omneWith(omne, 'login', '--login-identifier', 'adopt')
    const created = await omne(
      'create-session',
      '--definition',
      'general-purpose',
      '--model',
      'anthropic/claude-sonnet-5.6',
    )
    const session = String(created['session'])
    await omne('send-input', '--session', session, '--text', 'first')
    const routes = () => served.all().filter(r => r['kind'] === 'route')
    await pollUntil('the unit is routed', routes, seen => seen.length > 0)
    const held = routes().at(-1) ?? {}
    const slot = held['slot']
    const probe = await storageProbe(stateRoot)
    expect(await probe.holderOf(session)).toEqual({
      kind: 'held',
      epoch: 1,
      owner: `worker-${String(slot)}`,
    })
    const pid = ((started?.['children'] as Record_[]) ?? []).find(c => c['slot'] === slot)?.['pid']
    expect(pid).toBeTypeOf('number')
    const from = served.all().length
    process.kill(pid as number, 'SIGKILL')
    expect(
      await served.waitFor(r => r['kind'] === 'child-restarted' && r['slot'] === slot, from),
      served.stderr.join(' | '),
    ).toBeDefined()
    await omne('send-input', '--session', session, '--text', 'after the fall')
    const later = () => routes().filter(r => Number(r['epoch']) > Number(held['epoch']))
    await pollUntil('the unit is routed again', later, seen => seen.length > 0)
    // The session is its slot's: the worker that took the slot claims it, no other slot does.
    expect(later().map(r => r['slot'])).toEqual(later().map(() => slot))
    expect(await probe.holderOf(session)).toEqual({
      kind: 'held',
      epoch: 2,
      owner: `worker-${String(slot)}`,
    })
    probe.close()
    served.child.stdin?.end()
    expect(await served.closed, stopReport(served)).toBe(0)
  }, 240_000)

  it('kills a holder that stopped answering, and gives its session to the next worker of the slot only after it exited', async () => {
    const { env, port } = await setUpPort()
    const served = daemon(env, daemonDistribution('stuck', 2))
    const started = await served.waitFor(r => r['kind'] === 'startup-result')
    expect(started, served.stderr.join('\n')).toBeDefined()
    await loadedUp(port, served, 2)
    const stateRoot = join(String(env['OMNE_SERVER_HOME']), 'state')
    const front = `http://127.0.0.1:${String(port)}`
    const home = join(root, 'cli-stuck')
    mkdirSync(home, { recursive: true })
    const omne = async (...args: string[]) => {
      const ran = await runOmne({
        args,
        home,
        server: front,
        cwd: root,
        credential: 'a-test-password',
      })
      if (ran.status !== 0) throw new Error(`omne ${args.join(' ')}: ${ran.stdout}${ran.stderr}`)
      return bodyOf(ran)
    }
    await omne('register', '--login-identifier', 'stuck')
    await omne('login', '--login-identifier', 'stuck')
    const created = await omne(
      'create-session',
      '--definition',
      'general-purpose',
      '--model',
      'anthropic/claude-sonnet-5.6',
    )
    const session = String(created['session'])
    await omne('send-input', '--session', session, '--text', 'first')
    const routes = () => served.all().filter(r => r['kind'] === 'route')
    await pollUntil('the unit is routed', routes, seen => seen.length > 0)
    const held = routes().at(-1) ?? {}
    const slot = Number(held['slot'])
    const pid = pidOf(served, slot)
    if (!(pid > 0)) throw new Error('no pid of the holder')
    process.kill(pid, 'SIGSTOP')
    // The daemon must stop sending work to it, kill it, and only then let the slot's next worker claim the session.
    const exited = await served.waitFor(
      r => r['kind'] === 'child-exited' && Number(r['slot']) === slot,
    )
    expect(exited, served.stderr.join(' | ')).toMatchObject({ signal: 'SIGKILL' })
    await omne('send-input', '--session', session, '--text', 'after the stop')
    const later = () => routes().filter(r => Number(r['epoch']) > Number(held['epoch']))
    await pollUntil('the unit is routed again', later, seen => seen.length > 0)
    const all = served.all()
    const exitedAt = all.findIndex(r => r['kind'] === 'child-exited' && Number(r['slot']) === slot)
    const claimedAt = all.findIndex(
      r => r['kind'] === 'route' && Number(r['epoch']) > Number(held['epoch']),
    )
    expect(claimedAt).toBeGreaterThan(exitedAt)
    const probe = await storageProbe(stateRoot)
    expect(later().map(r => r['slot'])).toEqual(later().map(() => slot))
    expect(await probe.holderOf(session)).toMatchObject({
      kind: 'held',
      owner: `worker-${String(slot)}`,
    })
    probe.close()
    served.child.stdin?.end()
    expect(await served.closed, stopReport(served)).toBe(0)
  }, 240_000)

  it('pauses no session when its holder falls while the session is not at work, however often', async () => {
    const { env, port } = await setUpPort()
    const served = daemon(env, daemonDistribution('idle', 2))
    const started = await served.waitFor(r => r['kind'] === 'startup-result')
    expect(started, served.stderr.join('\n')).toBeDefined()
    const front = `http://127.0.0.1:${String(port)}`
    const home = join(root, 'cli-idle')
    mkdirSync(home, { recursive: true })
    const omne = async (...args: string[]) => {
      const ran = await runOmne({
        args,
        home,
        server: front,
        cwd: root,
        credential: 'a-test-password',
      })
      if (ran.status !== 0) throw new Error(`omne ${args.join(' ')}: ${ran.stdout}${ran.stderr}`)
      return ran
    }
    await omne('register', '--login-identifier', 'idle')
    await omne('login', '--login-identifier', 'idle')
    const session = String(
      bodyOf(
        await omne(
          'create-session',
          '--definition',
          'general-purpose',
          '--model',
          'anthropic/claude-sonnet-5.6',
        ),
      )['session'],
    )
    const routes = () => served.all().filter(r => r['kind'] === 'route')
    await omne('read-history', '--session', session)
    await pollUntil('the unit is routed', routes, seen => seen.length > 0)
    const slot = Number(routes().at(-1)?.['slot'])
    let pid = Number(
      ((started?.['children'] as Record_[]) ?? []).find(c => c['slot'] === slot)?.['pid'],
    )
    for (let round = 0; round < 4; round += 1) {
      if (!(pid > 0)) throw new Error('no pid of the holder')
      // Two beats pass after the last request: the holder says it is at work on nothing.
      await new Promise(resolve => setTimeout(resolve, 3_000))
      const from = served.all().length
      process.kill(pid, 'SIGKILL')
      const again = await served.waitFor(
        r => r['kind'] === 'child-restarted' && Number(r['slot']) === slot,
        from,
      )
      expect(again, served.stderr.join(' | ')).toBeDefined()
      pid = Number(again?.['pid'])
      await omne('read-history', '--session', session)
    }
    expect(served.all().filter(r => r['kind'] === 'unit-paused')).toEqual([])
    served.child.stdin?.end()
    expect(await served.closed, stopReport(served)).toBe(0)
  }, 300_000)

  it('counts a fall on the unit its last words name and on no other: three in a row pause it, one more isolates it', async () => {
    const { env, port } = await setUpPort()
    const served = daemon(env, daemonDistribution('words', 2))
    const started = await served.waitFor(r => r['kind'] === 'startup-result')
    expect(started, served.stderr.join('\n')).toBeDefined()
    const front = `http://127.0.0.1:${String(port)}`
    const home = join(root, 'cli-words')
    mkdirSync(home, { recursive: true })
    const omne = async (...args: string[]) => {
      const ran = await runOmne({
        args,
        home,
        server: front,
        cwd: root,
        credential: 'a-test-password',
      })
      if (ran.status !== 0) throw new Error(`omne ${args.join(' ')}: ${ran.stdout}${ran.stderr}`)
      return bodyOf(ran)
    }
    await omne('register', '--login-identifier', 'words')
    await omne('login', '--login-identifier', 'words')
    const session = String(
      (
        await omne(
          'create-session',
          '--definition',
          'general-purpose',
          '--model',
          'anthropic/claude-sonnet-5.6',
        )
      )['session'],
    )
    await omne('send-input', '--session', session, '--text', 'first')
    const routes = () => served.all().filter(r => r['kind'] === 'route')
    await pollUntil('the unit is routed', routes, seen => seen.length > 0)
    const tenant = String(routes().at(-1)?.['unit']).split('/')[0] ?? ''
    const routeOf = (named: string) =>
      routes().findLast(r => String(r['unit']).endsWith(`/${named}`))
    const ask = async (named: string) =>
      (
        await fetch(`${front}/api/session/v3/send-input`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'omne-acting-tenant': tenant },
          body: JSON.stringify({ session: named, text: 'x' }),
        })
      ).status
    const slot = Number(routeOf(session)?.['slot'])
    let named = ''
    for (let at = 0; at < 4 && named === ''; at += 1) {
      await ask(`ses_named_${String(at)}`)
      if (Number(routeOf(`ses_named_${String(at)}`)?.['slot']) === slot)
        named = `ses_named_${String(at)}`
    }
    expect(named).not.toBe('')
    const unit = String(routeOf(named)?.['unit'])
    const holder = ((started?.['children'] as Record_[]) ?? []).find(c => c['slot'] === slot)
    let pid = Number(holder?.['pid'])
    const stateRoot = join(String(env['OMNE_SERVER_HOME']), 'state')
    /** The holder falls with last words that name the unit, as an uncaught error in its work would leave them. */
    const fallOn = async () => {
      if (!(pid > 0)) throw new Error('no pid of the holder')
      const words = onUnit(unit, () => keptFall({ who: null, error: 'Error: a fall\n    at work' }))
      writeFileSync(
        join(stateRoot, `process-fall-worker-${String(slot)}.json`),
        JSON.stringify({ ...words, pid }),
      )
      const from = served.all().length
      process.kill(pid, 'SIGKILL')
      const again = await served.waitFor(
        r => r['kind'] === 'child-restarted' && Number(r['slot']) === slot,
        from,
      )
      expect(again, served.stderr.join(' | ')).toBeDefined()
      pid = Number(again?.['pid'])
    }
    // The session is at work on the worker: without its last words the fall would be counted on the session.
    await omne('send-input', '--session', session, '--text', 'at work')
    for (let round = 0; round < 3; round += 1) await fallOn()
    expect(
      served
        .all()
        .filter(r => r['kind'] === 'unit-paused')
        .map(r => [r['unit'], r['interruptions']]),
    ).toEqual([[unit, 3]])
    expect(served.all().find(r => r['kind'] === 'unit-paused')?.['falls']).toEqual(
      [0, 1, 2].map(() =>
        expect.objectContaining({ slot, basis: 'traced', error: 'Error: a fall' }),
      ),
    )
    expect(await ask(named)).not.toBe(503)
    expect(await ask(session)).not.toBe(503)
    await fallOn()
    expect(
      served
        .all()
        .filter(r => r['kind'] === 'unit-isolated')
        .map(r => r['unit']),
    ).toEqual([unit])
    expect(await ask(named)).toBe(503)
    expect(await ask(session)).not.toBe(503)
    served.child.stdin?.end()
    expect(await served.closed, stopReport(served)).toBe(0)
  }, 300_000)

  it('answers the calls of a tenant that name no session on the worker that holds the tenant unit: the other worker names it, the front door goes straight there, and when the holder falls the other worker takes the tenant and its work', async () => {
    const { env, port } = await setUpPort()
    const served = daemon(env, daemonDistribution('tenant-calls', 2))
    const started = await served.waitFor(r => r['kind'] === 'startup-result')
    expect(started, served.stderr.join('\n')).toBeDefined()
    await loadedUp(port, served, 2)
    const stateRoot = join(String(env['OMNE_SERVER_HOME']), 'state')
    const front = `http://127.0.0.1:${String(port)}`
    const doors = [
      await doorTo(socketOf(stateRoot, { role: 'worker', slot: 1 })),
      await doorTo(socketOf(stateRoot, { role: 'worker', slot: 2 })),
    ]
    const home = join(root, 'cli-tenant-calls')
    mkdirSync(home, { recursive: true })
    const omne = async (...args: string[]) => {
      const ran = await runOmne({
        args,
        home,
        server: front,
        cwd: root,
        credential: 'a-test-password',
      })
      if (ran.status !== 0) throw new Error(`omne ${args.join(' ')}: ${ran.stdout}${ran.stderr}`)
      return bodyOf(ran)
    }
    const storage = await connectStorage(socketOf(stateRoot, { role: 'storage' }))
    let sent = 0
    const list = async (origin: string) => {
      sent += 1
      const response = await fetch(`${origin}/api/session/v3/list-sessions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${savedLoginProof(home)}`,
          'omne-message-id': `m-tenant-calls-${String(sent)}`,
        },
        body: JSON.stringify({ tenant: savedTenant(home), cursor: null }),
      })
      const owner = response.headers.get('x-omne-unit-owner')
      const unit = response.headers.get('x-omne-unit')
      return { status: response.status, owner, unit, text: await response.text() }
    }
    const followed = () => served.stderr.filter(line => line.includes('the unit is not on')).length
    const holderOf = () => {
      const scope = { kind: 'tenant', tenant: savedTenant(home) } as const
      return storage.ownerOf(leaseKeyOf(scope, TENANT_UNIT_DOMAIN))
    }
    const jobsStartedOn = (slot: number) =>
      served.all().filter(line => {
        const record = line['record'] as { fields?: { text?: unknown } } | undefined
        const text = String(record?.fields?.text ?? '')
        return (
          line['kind'] === 'child-record' &&
          line['slot'] === slot &&
          text.startsWith('tenant job started: job=')
        )
      }).length
    try {
      await omne('register', '--login-identifier', 'calls')
      await omne('login', '--login-identifier', 'calls')
      const session = String(
        (
          await omne(
            'create-session',
            '--definition',
            'general-purpose',
            '--model',
            'anthropic/claude-sonnet-5.6',
          )
        )['session'],
      )
      const first = await list(front)
      expect(first.status, JSON.stringify(first)).toBe(200)
      expect(first.text).toContain(session)
      const held = await holderOf()
      expect(held?.live, JSON.stringify(held)).toBe(true)
      const holder = Number(String(held?.owner).slice(-1))
      const other = 3 - holder
      const before = followed()
      for (let call = 0; call < 20; call += 1) expect((await list(front)).status).toBe(200)
      expect(followed()).toBe(before)
      expect((await list(doors[holder - 1]?.origin ?? '')).status).toBe(200)
      expect(await list(doors[other - 1]?.origin ?? '')).toMatchObject({
        status: 409,
        owner: `worker-${String(holder)}`,
      })

      const pid = pidOf(served, Number(holder))
      if (!(pid > 0)) throw new Error('no pid of the worker that holds the tenant')
      const from = served.all().length
      const jobsBefore = jobsStartedOn(other)
      process.kill(pid, 'SIGKILL')
      const exited = (r: Record_) => r['kind'] === 'child-exited' && r['slot'] === holder
      expect(await served.waitFor(exited, from)).toBeDefined()
      for (let call = 0; call < 5; call += 1) {
        const answer = await list(front)
        expect(answer.status, answer.text).toBe(200)
        expect(answer.text).toContain(session)
      }
      expect(await holderOf()).toEqual({ owner: `worker-${String(other)}`, live: true })
      await pollUntil(
        'the other worker starts a job',
        () => jobsStartedOn(other),
        started => started > jobsBefore,
      )
      const back = (r: Record_) => r['kind'] === 'child-restarted' && r['slot'] === holder
      expect(await served.waitFor(back, from)).toBeDefined()
      expect((await list(front)).status).toBe(200)
      expect(await holderOf()).toEqual({ owner: `worker-${String(other)}`, live: true })
      expect(await list(doors[holder - 1]?.origin ?? '')).toMatchObject({
        status: 409,
        owner: `worker-${String(other)}`,
      })
      expect(served.stderr.join('\n')).not.toContain('paused')
    } finally {
      storage.close()
      for (const door of doors) door.close()
      served.child.stdin?.end()
    }
    expect(await served.closed, stopReport(served)).toBe(0)
  }, 300_000)

  it('answers every call of a tenant on the worker that holds it, whatever the call asks, and tells there of a source of the tenant that went down', async () => {
    const peer = await modernPeer(
      [{ name: 'echo', description: 'Says it back.', answer: 'echo' }],
      {
        events: [
          {
            name: 'incident.created',
            description: 'an incident was opened',
            delivery: ['poll', 'push'],
            inputSchema: { type: 'object', properties: {} },
            payloadSchema: { type: 'object' },
          },
        ],
      },
    )
    const { env, port } = await setUpPort()
    const served = daemon(env, daemonDistribution('tenant-source', 2))
    const started = await served.waitFor(r => r['kind'] === 'startup-result')
    expect(started, served.stderr.join('\n')).toBeDefined()
    await loadedUp(port, served, 2)
    const stateRoot = join(String(env['OMNE_SERVER_HOME']), 'state')
    const front = `http://127.0.0.1:${String(port)}`
    const doors = [
      await doorTo(socketOf(stateRoot, { role: 'worker', slot: 1 })),
      await doorTo(socketOf(stateRoot, { role: 'worker', slot: 2 })),
    ]
    const home = join(root, 'cli-tenant-source')
    mkdirSync(home, { recursive: true })
    const omne = async (...args: string[]) => {
      const ran = await runOmne({
        args,
        home,
        server: front,
        cwd: root,
        credential: 'a-test-password',
      })
      if (ran.status !== 0) throw new Error(`omne ${args.join(' ')}: ${ran.stdout}${ran.stderr}`)
      return ran.stdout
    }
    const storage = await connectStorage(socketOf(stateRoot, { role: 'storage' }))
    let sent = 0
    const ask = async (origin: string, address: string, body: Record<string, unknown>) => {
      sent += 1
      const response = await fetch(`${origin}/api/${address}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${savedLoginProof(home)}`,
          'omne-message-id': `m-tenant-source-${String(sent)}`,
          ...(address.endsWith('/list-standing') ? { 'omne-contract-revision': '2' } : {}),
        },
        body: JSON.stringify({ tenant: savedTenant(home), ...body }),
      })
      const text = await response.text()
      const owner = response.headers.get('x-omne-unit-owner')
      const said = (response.status === 200 ? JSON.parse(text) : {}) as {
        outcome?: string
        body?: Record<string, unknown>
      }
      return { status: response.status, owner, outcome: said.outcome, body: said.body ?? {}, text }
    }
    const person = { kind: 'person' }
    const followed = () => served.stderr.filter(line => line.includes('the unit is not on')).length
    try {
      await omne('register', '--login-identifier', 'source')
      await omne('login', '--login-identifier', 'source')
      await omne(
        'create-session',
        '--definition',
        'general-purpose',
        '--model',
        'anthropic/claude-sonnet-5.6',
      )
      const data = '{"name":"live","transport":"streamable-http","auth":"none"}'
      await omne('asset', 'create', 'mcp:live', '--data', data)
      await omne('setting', 'set', 'mcp:live', 'target', '--value', JSON.stringify(peer.target))
      await omne('mcp', 'refresh', 'live')
      type Source = Readonly<{ name: string; label: string }>
      const sourceOfLive = async () => {
        const listed = await ask(front, 'notification/v2/list-sources', {})
        const sources = (listed.body['sources'] as Source[] | undefined) ?? []
        return sources.find(each => each.label === 'live')
      }
      const live = await pollUntil(
        'the live source is there',
        sourceOfLive,
        found => found !== undefined,
      )
      const source = String(live?.name)
      const subscribed = await ask(front, 'notification/v2/set-subscription', {
        recipient: person,
        source,
        type: 'incident.created',
        scope: { kind: 'all' },
        level: 'weak',
        note: null,
        term: { kind: 'standing' },
      })
      expect(subscribed.outcome, subscribed.text).toBe('succeeded')
      await pollUntil('the peer has one connection', peer.log.open, open => open === 1)
      peer.log.terminate(-32024)
      type Standing = Readonly<{ source: string; type: string; subject: string }>
      const standing = async (origin: string) => {
        const read = await ask(origin, 'notification/v2/list-standing', { recipient: person })
        const items = (read.body['items'] as Standing[] | undefined) ?? []
        return items
          .filter(each => each.source === source)
          .map(({ type, subject }) => ({ type, subject }))
      }
      await pollUntil(
        'the call stands',
        () => standing(front),
        calls => calls.length > 0,
      )
      expect(await standing(front)).toEqual([
        { type: 'omne.source-down', subject: 'incident.created' },
      ])

      const scope = { kind: 'tenant', tenant: savedTenant(home) } as const
      const held = await storage.ownerOf(leaseKeyOf(scope, TENANT_UNIT_DOMAIN))
      expect(held?.live, JSON.stringify(held)).toBe(true)
      const holder = Number(String(held?.owner).slice(-1))
      const other = 3 - holder
      const calls: (readonly [string, Record<string, unknown>])[] = [
        ['session/v3/list-sessions', { cursor: null }],
        ['notification/v2/list-standing', { recipient: person }],
        ['notification/v2/list-sources', {}],
      ]
      const before = followed()
      for (let round = 0; round < 6; round += 1) {
        for (const [address, body] of calls)
          expect((await ask(front, address, body)).status).toBe(200)
        await omne('setting', 'list')
      }
      expect(followed()).toBe(before)
      for (const [address, body] of calls) {
        expect((await ask(doors[holder - 1]?.origin ?? '', address, body)).status).toBe(200)
        expect(await ask(doors[other - 1]?.origin ?? '', address, body)).toMatchObject({
          status: 409,
          owner: `worker-${String(holder)}`,
        })
      }
    } finally {
      storage.close()
      for (const door of doors) door.close()
      served.child.stdin?.end()
      await peer.close()
    }
    expect(await served.closed, stopReport(served)).toBe(0)
  }, 300_000)

  it('refuses a body larger than the cap both profiles share, before any worker sees it', async () => {
    const { env, port } = await setUpPort()
    const served = daemon(env, daemonDistribution('big', 1))
    const started = await served.waitFor(r => r['kind'] === 'startup-result')
    expect(started, served.stderr.join('\n')).toBeDefined()
    let out = ''
    const answer = await new Promise<number>((resolve, reject) => {
      const asking = spawn(
        process.execPath,
        [
          '-e',
          `fetch('http://127.0.0.1:${String(port)}/api/session/v3/send-input',{method:'POST',body:JSON.stringify({session:'${'a'.repeat(64)}',text:'x'.repeat(2*1024*1024)})}).then(r=>{process.stdout.write(String(r.status));r.text().catch(()=>null)}).catch(e=>process.stdout.write('failed:'+String((e&&e.cause&&e.cause.code)||e)))`,
        ],
        { cwd: root, env: process.env },
      )
      asking.stdout?.setEncoding('utf8').on('data', (chunk: string) => (out += chunk))
      asking.on('error', reject)
      asking.on('close', () => resolve(Number(out)))
    })
    expect(answer, `${out} :: port=${String(port)} :: ${served.stderr.join(' | ')}`).toBe(413)
    served.child.stdin?.end()
    expect(await served.closed, stopReport(served)).toBe(0)
  }, 240_000)
})
