// @module-tag slow
import { randomBytes, randomUUID } from 'node:crypto'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { request, type IncomingMessage } from 'node:http'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { distributionPath, freePort, killTree, runOmne, serverBin } from '../r9/support.ts'
import { prepareKeychain } from '../support/temp-keychain.ts'

const labBin = join(dirname(serverBin), 'lab', 'bin.js')
const root = realpathSync(mkdtempSync(join('/tmp', 'lab-wire-')))
const started: ChildProcess[] = []
afterAll(() => {
  for (const child of started) killTree(child)
  rmSync(root, { recursive: true, force: true })
})

type Profile = 'single' | 'daemon'

async function until(holds: () => boolean | Promise<boolean>, what: string, ms = 90_000) {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    if (await holds()) return
    await new Promise(done => setTimeout(done, 100))
  }
  throw new Error(`timed out waiting for ${what}`)
}

type Raw = Readonly<{ status: number; headers: Record<string, string>; body: string }>

/** One request as its bytes, and the answer as the server wrote it; the date is the only header left out. */
function raw(
  port: number,
  ask: Readonly<{ method: string; path: string; headers?: Record<string, string>; body?: string }>,
): Promise<Raw> {
  return new Promise((resolve, reject) => {
    const sent = request(
      { host: '127.0.0.1', port, method: ask.method, path: ask.path, headers: ask.headers ?? {} },
      answer => {
        let body = ''
        answer.setEncoding('utf8')
        answer.on('data', (chunk: string) => (body += chunk))
        answer.on('end', () => {
          const headers: Record<string, string> = {}
          for (const [name, value] of Object.entries(answer.headers))
            if (name !== 'date') headers[name] = String(value)
          resolve({ status: answer.statusCode ?? 0, headers, body })
        })
      },
    )
    sent.on('error', reject)
    sent.end(ask.body ?? '')
  })
}

const JSON_HEADERS = { 'content-type': 'application/json' }
const FIXED_ID = '00000000-0000-4000-8000-000000000001'

/** Requests whose answers name nothing of the run: both profiles must write the same bytes for them. */
const FRONT_DOOR: readonly Parameters<typeof raw>[1][] = [
  { method: 'POST', path: '/api/access/v1/protocols', headers: JSON_HEADERS, body: '{}' },
  {
    method: 'POST',
    path: '/api/access/v1/protocols',
    headers: { ...JSON_HEADERS, 'omne-message-id': FIXED_ID },
    body: '{}',
  },
  { method: 'GET', path: '/api/access/v1/protocols' },
  { method: 'POST', path: '/api/no-such-protocol/v1/anything', headers: JSON_HEADERS, body: '{}' },
  { method: 'POST', path: '/api/session/v1/no-such-operation', headers: JSON_HEADERS, body: '{}' },
  { method: 'POST', path: '/api/session/v9/create-session', headers: JSON_HEADERS, body: '{}' },
  { method: 'POST', path: '/not-an-address', headers: JSON_HEADERS, body: '{}' },
  { method: 'POST', path: '/api/access/v1/protocols', headers: JSON_HEADERS, body: '{not json' },
  {
    method: 'POST',
    path: '/api/access/v1/protocols',
    headers: { 'content-type': 'text/plain' },
    body: '{}',
  },
  {
    method: 'POST',
    path: '/api/session/v1/create-session',
    headers: { ...JSON_HEADERS, 'omne-message-id': FIXED_ID },
    body: '{"definition":"coding"}',
  },
  {
    method: 'POST',
    path: '/api/session/v1/observe-session',
    headers: { ...JSON_HEADERS, 'omne-message-id': FIXED_ID, authorization: 'Bearer not-a-proof' },
    body: '{"tenant":"t","session":"s"}',
  },
]

type Watching = Readonly<{
  status: () => number | undefined
  type: () => string | undefined
  events: () => string[]
  leave: () => void
}>

/** Opens the observation of one session and keeps what arrives; `leave` drops the connection as a client does. */
function watch(port: number, login: Login, session: string): Watching {
  let answered: IncomingMessage | undefined
  let text = ''
  const sent = request(
    {
      host: '127.0.0.1',
      port,
      method: 'POST',
      path: '/api/session/v1/observe-session',
      headers: {
        ...JSON_HEADERS,
        'omne-message-id': randomUUID(),
        authorization: `Bearer ${login.loginProof}`,
        'omne-acting-tenant': login.tenantId,
      },
    },
    answer => {
      answered = answer
      answer.setEncoding('utf8')
      answer.on('data', (chunk: string) => (text += chunk))
      answer.on('error', () => undefined)
    },
  )
  sent.on('error', () => undefined)
  sent.end(JSON.stringify({ tenant: login.tenantId, session }))
  return {
    status: () => answered?.statusCode,
    type: () => answered?.headers['content-type'],
    events: () =>
      text
        .split('\n\n')
        .map(block =>
          block
            .split('\n')
            .filter(line => line.startsWith('data:'))
            .map(line => line.slice(5).trimStart())
            .join('\n'),
        )
        .filter(data => data !== ''),
    leave: () => sent.destroy(),
  }
}

type Login = Readonly<{ loginProof: string; tenantId: string }>

const KEPT = new Set(['kind', 'outcome', 'state', 'role', 'reason', 'end', 'phase'])
const NUMBERED = new Set(['revision', 'run'])

/** A value without what names this run: every leaf becomes its type, save the words that say what kind of
 *  thing it is; a revision or a run becomes the order it first appeared in, so a repeat stays a repeat. */
function shaper(): (value: unknown) => unknown {
  const seen = new Map<string, string>()
  const shape = (value: unknown, key: string): unknown => {
    if (Array.isArray(value)) return value.map(item => shape(item, ''))
    if (typeof value === 'object' && value !== null)
      return Object.fromEntries(
        Object.entries(value)
          .sort(([a], [b]) => (a < b ? -1 : 1))
          .map(([name, item]) => [name, shape(item, name)]),
      )
    if (KEPT.has(key)) return value
    if (!NUMBERED.has(key) || typeof value !== 'string') return typeof value
    const known = seen.get(`${key}:${value}`)
    if (known !== undefined) return known
    const next = `${key} ${String(seen.size + 1)}`
    seen.set(`${key}:${value}`, next)
    return next
  }
  return value => shape(value, '')
}
const shapeOf = (value: unknown): unknown => shaper()(value)

const WORDS = '把这句话答了 wire-a'
const SCRIPT = { steps: [{ when: { has: [WORDS] }, say: '答了。' }] }
const ABANDONED = 20

type Seen = Readonly<{
  frontDoor: readonly Raw[]
  signedIn: readonly unknown[]
  frames: readonly unknown[]
  afterLeaving: unknown
}>

async function journey(profile: Profile): Promise<Seen> {
  const base = join(root, profile)
  const workspace = join(base, 'workspace')
  mkdirSync(workspace, { recursive: true })
  prepareKeychain(base)
  const env: NodeJS.ProcessEnv = {
    PATH: process.env['PATH'] ?? '',
    HOME: base,
    USERPROFILE: base,
    OMNE_SERVER_HOME: join(base, 'home'),
    NO_COLOR: '1',
  }
  const lab = (args: readonly string[], input?: string) => {
    const child = spawn(process.execPath, [labBin, ...args], {
      cwd: base,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    started.push(child)
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk))
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk))
    child.stdin.on('error', () => {})
    if (input !== undefined) child.stdin.end(input)
    let gone: number | null | undefined
    const ended = new Promise<number | null>(resolve =>
      child.on('close', code => {
        gone = code
        resolve(code)
      }),
    )
    return { child, ended, out: () => stdout, err: () => stderr, gone: () => gone }
  }
  const script = join(base, 'script.json')
  writeFileSync(script, JSON.stringify(SCRIPT))
  const distribution = join(base, 'distribution.json')
  const bundled = JSON.parse(readFileSync(distributionPath, 'utf8')) as object
  // Three workers whatever the machine: a keyless request then lands on another worker than the session's.
  writeFileSync(distribution, JSON.stringify({ ...bundled, profile, workers: 3 }))
  const port = await freePort()
  const key = ['sk', 'or', 'v1', 'sentinel', randomBytes(12).toString('hex')].join('-')
  const setup = lab(['setup', '--port', String(port), '--workspace', workspace], `${key}\n`)
  expect(await setup.ended, setup.err()).toBe(0)
  const serving = lab([
    'serve',
    '--distribution',
    distribution,
    '--stop-on-stdin-close',
    '--model-script',
    script,
  ])
  await until(() => {
    if (serving.gone() !== undefined)
      throw new Error(
        `${profile} ended with ${String(serving.gone())}: ${serving.err().slice(-2000)}`,
      )
    return serving
      .out()
      .split('\n')
      .some(
        line => line.startsWith('{"kind":"startup-result"') && line.includes('"accepting":true'),
      )
  }, `${profile} to accept`)

  const frontDoor: Raw[] = []
  for (const ask of FRONT_DOOR) frontDoor.push(await raw(port, ask))

  const omneHome = join(base, 'omne')
  const omne = (args: readonly string[], credential?: string) =>
    runOmne({
      args,
      home: omneHome,
      server: `http://127.0.0.1:${String(port)}`,
      cwd: base,
      ...(credential === undefined ? {} : { credential }),
    })
  const credential = `pw-${randomBytes(8).toString('hex')}`
  for (const step of ['register', 'login'])
    expect((await omne([step, '--login-identifier', 'lab'], credential)).status).toBe(0)
  const login = JSON.parse(readFileSync(join(omneHome, 'login.json'), 'utf8')) as Login
  const created = await omne(['create-session', '--definition', 'coding'])
  const session = (created.result?.['body'] as { session?: string } | undefined)?.session ?? ''
  expect(session, created.stdout + created.stderr).not.toBe('')

  // Answers that name the run: the status, the headers and the shape of the body are compared.
  const signedIn: unknown[] = []
  const asked = { 'omne-message-id': FIXED_ID, authorization: `Bearer ${login.loginProof}` }
  const acting = { ...asked, 'omne-acting-tenant': login.tenantId }
  const target = JSON.stringify({ tenant: login.tenantId, session })
  for (const [path, headers, body] of [
    ['/api/access/v1/scoped', acting, '{}'],
    ['/api/session/v1/read-model-selection', acting, target],
    ['/api/session/v1/read-pending', acting, target],
    ['/api/session/v1/read-model-selection', asked, target],
  ] as const) {
    const answer = await raw(port, {
      method: 'POST',
      path,
      headers: { ...JSON_HEADERS, ...headers },
      body,
    })
    let parsed: unknown = answer.body
    try {
      parsed = shapeOf(JSON.parse(answer.body))
    } catch {
      // Not JSON: the bytes themselves are compared.
    }
    const { 'content-length': _length, ...headersLeft } = answer.headers
    signedIn.push({ path, status: answer.status, headers: headersLeft, body: parsed })
  }

  const watching = watch(port, login, session)
  await until(() => watching.status() !== undefined, `${profile}: the observation to open`)
  expect(watching.status()).toBe(200)
  expect(watching.type()).toContain('text/event-stream')
  expect((await omne(['send-input', '--session', session, '--text', WORDS])).status).toBe(0)
  await until(async () => {
    const history = (await omne(['read-history', '--session', session])).stdout
    return /run\.terminal: .* ended: completed/u.test(history)
  }, `${profile}: the run to end`)
  let count = -1
  await until(async () => {
    const now = watching.events().length
    const quiet = now === count
    count = now
    if (!quiet) await new Promise(done => setTimeout(done, 1500))
    return quiet
  }, `${profile}: the observation to go quiet`)
  const frames = watching.events().map(data => JSON.parse(data) as unknown)
  watching.leave()

  // A client that leaves gives its place back: far more than a login may hold at once come and go.
  for (let round = 0; round < ABANDONED; round += 1) {
    const passing = watch(port, login, session)
    await until(() => passing.status() !== undefined, `${profile}: observation ${String(round)}`)
    passing.leave()
  }
  await new Promise(done => setTimeout(done, 1000))
  const last = watch(port, login, session)
  await until(() => last.status() !== undefined, `${profile}: the observation after leaving`)
  await until(
    () => last.events().length > 0 || last.type()?.includes('json') === true,
    'its first frame',
    15_000,
  ).catch(() => undefined)
  const afterLeaving = { status: last.status(), stream: last.type()?.includes('text/event-stream') }
  last.leave()

  serving.child.stdin?.end()
  expect(await serving.ended, `${profile}: ${serving.err().slice(-2000)}`).toBe(0)
  return { frontDoor, signedIn, frames, afterLeaving }
}

describe('the wire of the two profiles', () => {
  it(
    'answers the front door with the same bytes, shows an observation the same runs and the same last state, and frees the place of a client that left',
    { tags: ['slow'], timeout: 600_000 },
    async () => {
      const single = await journey('single')
      const daemon = await journey('daemon')
      // An observation looks when a commit wakes it, so which revisions it shows, and whether it
      // catches the model call running, settled or streaming, differ from one run to the next
      // within one profile. What both profiles must send alike: the kinds of frames, the runs in
      // the order they came and went, and the state the session is left in.
      const TIMED = new Set(['refreshing', 'snapshot', 'delta'])
      type State = { kind?: string; run?: unknown; target?: unknown }
      const framesOf = (seen: Seen): State[] =>
        (seen.frames as { frame?: State }[]).map(event => event.frame ?? { kind: 'none' })
      const told = (seen: Seen) => {
        const states = framesOf(seen).filter(frame => !TIMED.has(frame.kind ?? ''))
        const runs: unknown[] = []
        for (const { run } of states) if (runs.at(-1) !== run) runs.push(run)
        const { target: _target, ...last } = states.at(-1) ?? {}
        const inOrder = shaper()
        return {
          kinds: [...new Set(states.map(frame => frame.kind))].sort(),
          runs: runs.map(run => inOrder({ run })),
          last: shapeOf(last),
        }
      }
      expect(told(single).runs).toEqual([{ run: 'object' }, { run: 'run 1' }, { run: 'object' }])
      expect(told(single).last).toMatchObject({ kind: 'state', phase: 'settled' })
      expect(single.afterLeaving).toEqual({ status: 200, stream: true })
      expect(daemon.frontDoor).toEqual(single.frontDoor)
      expect(daemon.signedIn).toEqual(single.signedIn)
      expect(told(daemon)).toEqual(told(single))
      expect(daemon.afterLeaving).toEqual(single.afterLeaving)
    },
  )
})
