import { randomBytes } from 'node:crypto'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, request, type Server } from 'node:http'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sessionDomainOf } from '@omne-harness/sql-contract'
import { connectStorage, leaseKeyOf } from '@omne-harness/sqlite-provider'
import { socketOf } from '../../src/daemon-supervision.ts'
import { resolveLocations } from '../../src/local/locations.ts'
import { LAB_SLOT_HEADER } from '../../src/route-request.ts'
import { TENANT_UNIT_DOMAIN } from '../../src/unit-gate.ts'
import {
  TEST_OPENAI_DEPLOYMENT_KEY,
  distributionPath,
  freePort,
  killTree,
  runOmne,
  savedTenant,
  serverBin,
  type CliRun,
} from '../r9/support.ts'
import {
  clientsOver,
  protocolTransport,
  savedCredentials,
  type ProtocolClients,
} from './protocol-clients.ts'
import { prepareKeychain } from './temp-keychain.ts'

const APP = fileURLToPath(new URL('../..', import.meta.url))
const labBin = join(dirname(serverBin), 'lab', 'bin.js')

const SEED_LIVE_PROVIDER_KEY = `
import { parseSecretText } from '@omne-harness/settings'
import { openSecretVault, platformVaultKeys } from '@omne-harness/settings-local/secrets'
import { providerCredentialKey, releaseProvider } from './src/assets/model-providers.ts'
const opened = openSecretVault({ path: process.env.VAULT_PATH, keys: platformVaultKeys() })
if (opened.kind !== 'open') process.exit(3)
const provider = releaseProvider('openai')
const secret = parseSecretText(process.env.OPENAI_SECRET)
if (!provider || !secret.ok) process.exit(4)
opened.vault.bind(providerCredentialKey(provider, { layer: 'official' }, 'apiKey'), secret.value, null)
opened.vault.close()
`

export const PLACEMENT_WORKERS = 3

/** What a read gives once it shows a write the spec lets lag behind on another worker (a view that follows by notice, a plugin still loading, a release the owner does after the logical end), or its last answer at the deadline. */
export async function eventually<T>(
  read: () => Promise<T>,
  shown: (value: T) => boolean,
  ms = 10_000,
  everyMs = 200,
): Promise<T> {
  const deadline = Date.now() + ms
  let value = await read()
  while (!shown(value) && Date.now() < deadline) {
    await new Promise(done => setTimeout(done, everyMs))
    value = await read()
  }
  return value
}

export async function until(
  holds: () => boolean | Promise<boolean>,
  what: string,
  ms = 60_000,
): Promise<void> {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    if (await holds()) return
    await new Promise(done => setTimeout(done, 100))
  }
  throw new Error(`timed out waiting for ${what}`)
}

type Storage = Awaited<ReturnType<typeof connectStorage>>

/** With OMNE_LAB_KEEP naming a directory, what a lab daemon said is kept there when it stops. */
export function keepLabOutput(root: string, out: string, err: string): void {
  const keep = process.env['OMNE_LAB_KEEP']
  if (keep === undefined || keep === '') return
  mkdirSync(keep, { recursive: true })
  const name = root.split('/').at(-1) ?? 'lab'
  writeFileSync(join(keep, `${name}.out`), out)
  writeFileSync(join(keep, `${name}.err`), err)
}

/** Starts these slots as a request that names a slot does, and returns once each of them answered one. */
export async function startSlots(origin: string, slots: readonly number[]): Promise<void> {
  for (const slot of slots) {
    const answer = await fetch(`${origin}/api/lab/v1/start-slot`, {
      headers: { [LAB_SLOT_HEADER]: String(slot) },
    })
    await answer.text()
    if (answer.status === 503) throw new Error(`slot ${String(slot)} did not start`)
  }
}

/** Why a stop did not end clean: the shutdown record the daemon wrote, and the end of what it said on stderr. */
export const stopped = (lab: Pick<LabDaemon, 'out' | 'err'>): string =>
  `${
    lab
      .out()
      .split('\n')
      .findLast(line => line.includes('"shutdown-result"')) ?? 'no shutdown-result'
  }\n${lab.err().slice(-2000)}`

export type LabDaemon = Readonly<{
  root: string
  stateRoot: string
  origin: string
  /** An origin whose every request names the slot it goes to. */
  at(slot: number): string
  /** The slots of this daemon, from one. */
  slots: readonly number[]
  /** The worker the ledger says holds a tenant's domain now, such as `worker-2`. */
  holderOf(tenant: string, domain: string): Promise<string | undefined>
  out(): string
  err(): string
  /** Stops the daemon and starts it again over the same state; what it wrote before is in `out` no more. */
  restart?(): Promise<void>
  stop(): Promise<number | null>
}>

function slotDoor(port: number, slot: number): Promise<Readonly<{ origin: string; door: Server }>> {
  const door = createServer((incoming, outgoing) => {
    const forwarded = request(
      {
        host: '127.0.0.1',
        port,
        path: incoming.url ?? '/',
        method: incoming.method ?? 'GET',
        headers: { ...incoming.headers, [LAB_SLOT_HEADER]: String(slot) },
      },
      answer => {
        outgoing.writeHead(answer.statusCode ?? 502, answer.headers)
        answer.pipe(outgoing)
      },
    )
    forwarded.once('error', () => {
      if (!outgoing.headersSent) outgoing.writeHead(502)
      outgoing.end()
    })
    outgoing.once('close', () => {
      if (!outgoing.writableFinished) forwarded.destroy()
    })
    incoming.pipe(forwarded)
  })
  return freePort().then(
    own =>
      new Promise(resolve =>
        door.listen(own, '127.0.0.1', () =>
          resolve({ origin: `http://127.0.0.1:${String(own)}`, door }),
        ),
      ),
  )
}

export type LabDaemonOptions = Readonly<{
  prefix: string
  script: unknown
  workers?: number
  distribution?: Readonly<Record<string, unknown>>
  serveArgs?: readonly string[]
  liveUpstreamUrl?: string
  extraCaCertPath?: string
  /** Merged into the local settings once the lab is set up. */
  settings?: Readonly<Record<string, unknown>>
}>

/** One lab daemon with its workers, over a state of its own; `stop` ends it and removes what it made. */
export async function startLabDaemon(options: LabDaemonOptions): Promise<LabDaemon> {
  const workers = options.workers ?? PLACEMENT_WORKERS
  const root = realpathSync(mkdtempSync(join('/tmp', `${options.prefix}-`)))
  prepareKeychain(root)
  const home = join(root, 'home')
  const workspace = join(root, 'workspace')
  mkdirSync(workspace, { recursive: true })
  const started: ChildProcess[] = []
  const env: NodeJS.ProcessEnv = {
    PATH: process.env['PATH'] ?? '',
    HOME: root,
    USERPROFILE: root,
    OMNE_SERVER_HOME: home,
    NO_COLOR: '1',
    ...(process.env['XDG_RUNTIME_DIR'] === undefined
      ? {}
      : { XDG_RUNTIME_DIR: process.env['XDG_RUNTIME_DIR'] }),
    ...(process.env['DBUS_SESSION_BUS_ADDRESS'] === undefined
      ? {}
      : { DBUS_SESSION_BUS_ADDRESS: process.env['DBUS_SESSION_BUS_ADDRESS'] }),
    ...(options.extraCaCertPath === undefined
      ? {}
      : { NODE_EXTRA_CA_CERTS: options.extraCaCertPath }),
  }
  const lab = (args: readonly string[], input?: string) => {
    const child = spawn(process.execPath, [labBin, ...args], {
      cwd: root,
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
    const ended = new Promise<number | null>(resolve => child.on('close', resolve))
    return { child, ended, out: () => stdout, err: () => stderr }
  }
  const script = join(root, 'script.json')
  writeFileSync(script, JSON.stringify(options.script))
  const distribution = join(root, 'placement.distribution.json')
  const bundled = JSON.parse(readFileSync(distributionPath, 'utf8')) as object
  writeFileSync(distribution, JSON.stringify({ ...bundled, workers, ...options.distribution }))
  const port = await freePort()
  const key = ['sk', 'or', 'v1', 'sentinel', randomBytes(12).toString('hex')].join('-')
  const setup = lab(['setup', '--port', String(port), '--workspace', workspace], `${key}\n`)
  if ((await setup.ended) !== 0) throw new Error(`lab setup failed: ${setup.err()}`)
  if (options.settings !== undefined) {
    const located = resolveLocations({ platform: process.platform, env, home: root })
    if (located.kind !== 'located') throw new Error(located.message)
    const file = located.locations.settingsFile
    const saved = JSON.parse(readFileSync(file, 'utf8')) as object
    writeFileSync(file, JSON.stringify({ ...saved, ...options.settings }))
  }
  if (options.liveUpstreamUrl !== undefined) {
    const vaultPath = join(home, 'state', 'model-vault.json')
    const seeded = spawnSync(
      process.execPath,
      ['--experimental-strip-types', '--input-type=module', '-e', SEED_LIVE_PROVIDER_KEY],
      {
        cwd: APP,
        env: { ...env, VAULT_PATH: vaultPath, OPENAI_SECRET: TEST_OPENAI_DEPLOYMENT_KEY },
      },
    )
    if (seeded.status !== 0) {
      throw new Error(`seed live provider key failed: ${seeded.stderr.toString()}`)
    }
  }
  const serve = () =>
    lab([
      'serve',
      '--distribution',
      distribution,
      '--stop-on-stdin-close',
      '--model-script',
      script,
      ...(options.liveUpstreamUrl === undefined
        ? []
        : ['--live-upstream', options.liveUpstreamUrl]),
      ...(options.serveArgs ?? []),
    ])
  let serving = serve()
  const accepting = (): boolean =>
    serving
      .out()
      .split('\n')
      .some(line => line.includes('"startup-result"') && line.includes('"accepting":true'))
  const accepted = () =>
    until(accepting, `the lab daemon to accept: ${serving.err().slice(-2000)}`, 300_000)
  try {
    await accepted()
  } catch (error) {
    for (const child of started) killTree(child)
    rmSync(root, { recursive: true, force: true })
    throw error
  }
  const stateRoot = join(home, 'state')
  const doors = new Map<number, Readonly<{ origin: string; door: Server }>>()
  for (let slot = 1; slot <= workers; slot += 1) doors.set(slot, await slotDoor(port, slot))
  let storage: Storage | undefined
  const ledger = async (): Promise<Storage> =>
    (storage ??= await connectStorage(socketOf(stateRoot, { role: 'storage' })))
  return {
    root,
    stateRoot,
    origin: `http://127.0.0.1:${String(port)}`,
    slots: [...doors.keys()],
    at: slot => {
      const door = doors.get(slot)
      if (door === undefined) throw new Error(`no slot ${String(slot)} in this lab daemon`)
      return door.origin
    },
    holderOf: async (tenant, domain) => {
      const held = await (await ledger()).ownerOf(leaseKeyOf({ kind: 'tenant', tenant }, domain))
      return held?.live === true ? held.owner : undefined
    },
    out: () => serving.out(),
    err: () => serving.err(),
    restart: async () => {
      storage?.close()
      storage = undefined
      serving.child.stdin.end()
      await serving.ended
      serving = serve()
      await accepted()
    },
    stop: async () => {
      storage?.close()
      for (const { door } of doors.values()) door.close()
      serving.child.stdin.end()
      const code = await Promise.race([
        serving.ended,
        new Promise<null>(resolve => setTimeout(() => resolve(null), 30_000)),
      ])
      for (const child of started) killTree(child)
      keepLabOutput(root, serving.out(), serving.err())
      rmSync(root, { recursive: true, force: true })
      return code
    },
  }
}

export type Placement = 'together' | 'apart'

/** Which slot holds what: the tenant's unit, its first session and its second one. */
export const PLACES: Readonly<
  Record<Placement, Readonly<{ tenant: number; first: number; second: number }>>
> = {
  together: { tenant: 1, first: 1, second: 1 },
  apart: { tenant: 2, first: 1, second: 3 },
}

export type Placed = Readonly<{
  placement: Placement
  lab: LabDaemon
  tenant: string
  cli: string
  first: string
  second: string
  /** One `omne` command, through the front door or to the slot named. */
  omne(args: readonly string[], slot?: number): Promise<CliRun>
  clients(slot?: number): ProtocolClients
  holders(): Promise<
    Readonly<{
      tenant: string | undefined
      first: string | undefined
      second: string | undefined
    }>
  >
}>

const sessionOf = (created: CliRun): string => {
  const session = (created.result?.['body'] as { session?: string } | undefined)?.session
  if (typeof session !== 'string' || session === '')
    throw new Error(`no session created: ${created.stdout}${created.stderr}`)
  return session
}

/** One new account in a lab daemon, its tenant's unit and two sessions each put on the slot the placement says. */
export async function place(lab: LabDaemon, placement: Placement, name: string): Promise<Placed> {
  const slots = PLACES[placement]
  const cli = join(lab.root, `omne-${name}-${placement}`)
  const credential = `pw-${randomBytes(8).toString('hex')}`
  const omne = (args: readonly string[], slot?: number) =>
    runOmne({
      args,
      home: cli,
      server: slot === undefined ? lab.origin : lab.at(slot),
      cwd: lab.root,
      credential,
    })
  const login = `${name}-${placement}-${randomBytes(3).toString('hex')}`
  for (const step of ['register', 'login']) {
    const done = await omne([step, '--login-identifier', login], slots.tenant)
    if (done.status !== 0) throw new Error(`${step} failed: ${done.stdout}${done.stderr}`)
  }
  const tenant = savedTenant(cli)
  const worker = (slot: number): string => `worker-${String(slot)}`
  const listed = await omne(['list-sessions'], slots.tenant)
  if (listed.status !== 0) throw new Error(`list-sessions failed: ${listed.stdout}${listed.stderr}`)
  await until(
    async () => (await lab.holderOf(tenant, TENANT_UNIT_DOMAIN)) === worker(slots.tenant),
    `${worker(slots.tenant)} to hold the tenant of ${login}`,
  )
  const create = ['create-session', '--definition', 'general-purpose']
  const first = sessionOf(await omne(create, slots.first))
  const second = sessionOf(await omne(create, slots.second))
  const holders = async () => ({
    tenant: await lab.holderOf(tenant, TENANT_UNIT_DOMAIN),
    first: await lab.holderOf(tenant, sessionDomainOf(tenant, first)),
    second: await lab.holderOf(tenant, sessionDomainOf(tenant, second)),
  })
  const expected = {
    tenant: worker(slots.tenant),
    first: worker(slots.first),
    second: worker(slots.second),
  }
  const held = await holders()
  if (JSON.stringify(held) !== JSON.stringify(expected))
    throw new Error(`placed ${JSON.stringify(held)}, wanted ${JSON.stringify(expected)}`)
  return {
    placement,
    lab,
    tenant,
    cli,
    first,
    second,
    omne,
    clients: slot =>
      clientsOver(
        protocolTransport(slot === undefined ? lab.origin : lab.at(slot), savedCredentials(cli)),
      ),
    holders,
  }
}

const ENDED = /run\.terminal: .* ended: /u

/** One input to a session and its history once the run it started has ended. */
export async function roundOf(world: Placed, session: string, words: string): Promise<string> {
  const before = (await world.omne(['read-history', '--session', session])).stdout
  const runs = (text: string): number => text.split('\n').filter(line => ENDED.test(line)).length
  const sent = await world.omne(['send-input', '--session', session, '--text', words])
  if (sent.status !== 0) throw new Error(`send-input failed: ${sent.stdout}${sent.stderr}`)
  let history = ''
  await until(async () => {
    history = (await world.omne(['read-history', '--session', session])).stdout
    return runs(history) > runs(before)
  }, `the run of ${session} to end`)
  return history
}

const TIME = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/gu
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gu
const PREFIXED = /\b([a-z]{2,12})_[0-9a-z]{20,}\b/gu

/** What a client saw, without what names this one run: its tenant, its sessions, instants and made-up ids. */
export function stableOf(
  world: Pick<Placed, 'tenant' | 'first' | 'second'>,
  seen: unknown,
): unknown {
  const ids = new Map<string, string>()
  const numbered = (text: string, prefix: string): string => {
    const known = ids.get(text)
    if (known !== undefined) return known
    const next = `<${prefix} ${String(ids.size + 1)}>`
    ids.set(text, next)
    return next
  }
  const text = (value: string): string =>
    value
      .replaceAll(world.tenant, '<tenant>')
      .replaceAll(world.first, '<first>')
      .replaceAll(world.second, '<second>')
      .replace(TIME, '<time>')
      .replace(UUID, each => numbered(each, 'uuid'))
      .replace(PREFIXED, (each, prefix: string) => numbered(each, prefix))
  const walk = (value: unknown): unknown => {
    if (typeof value === 'string') return text(value)
    if (Array.isArray(value)) return value.map(walk)
    if (typeof value !== 'object' || value === null) return value
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([name, item]) => [text(name), walk(item)]),
    )
  }
  return walk(seen)
}

export type Scenario = (world: Placed) => Promise<unknown>

/** The same scenario under both placements, each with an account of its own: what each client saw. */
export async function underBoth(
  lab: LabDaemon,
  name: string,
  scenario: Scenario,
): Promise<Readonly<Record<Placement, unknown>>> {
  const seen: Partial<Record<Placement, unknown>> = {}
  for (const placement of ['together', 'apart'] as const) {
    const world = await place(lab, placement, name)
    seen[placement] = stableOf(world, await scenario(world))
  }
  return seen as Record<Placement, unknown>
}
