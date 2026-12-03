import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  judgeCount,
  median,
  type CountVerdict,
  type Expectation,
  type Measured,
  type Reading,
  type Suite,
} from '@omne-harness/perf-harness'
import { readTenantText } from '@omne-harness/public-contract'
import { createClient, createHttpProtocolTransport } from '@omne-harness/sdk'
import { sessionProtocol, userTextMessage } from '@omne-harness/session-protocol'
import { clientOf, runEnded, type Client } from '../driver/client.ts'
import { startLab } from '../driver/lab.ts'
import { inputOf, LIST, scriptOf, type RoundShape } from '../script.ts'
import { digestsOf } from '../trajectory.ts'

const GENERATOR = 1
const SHAPE: RoundShape = { steps: [[LIST], [LIST]] }
const ROUND_MS = 600_000
const POLL_MS = 50
const SAFETY_MS = 2000
const STEPS_PER_ROUND = SHAPE.steps.length

export type Arrangement = 'one tenant' | 'spread'

export type Level = Readonly<{
  sessions: number
  arrangement: Arrangement
  tenants: number
  wallMs: number
  roundMs: readonly number[]
  sessionMs: readonly number[]
  calls: number
  refused: number
  processorMs: number | null
}>

export type SwarmRun = Readonly<{ levels: readonly Level[]; digests: readonly string[] }>

type Tier = Readonly<{ levels: readonly number[]; rounds: number; tenants: number }>

const TIERS: Readonly<Record<string, Tier>> = {
  short: { levels: [1, 4, 8], rounds: 3, tenants: 4 },
  full: { levels: [1, 4, 8, 16, 32], rounds: 5, tenants: 4 },
}

const tierOf = (name: string): Tier => {
  const tier = TIERS[name]
  if (tier === undefined) throw new Error(`swarm has no tier ${name}`)
  return tier
}

const middle = (values: readonly number[]): number =>
  values.length === 0 ? Number.NaN : median(values)

const at = (level: Level): string =>
  `${String(level.sessions)} sessions, ${level.arrangement === 'spread' ? `spread over ${String(level.tenants)} tenants` : 'one tenant'}`

function readingsOf(run: SwarmRun): Reading[] {
  const alone = run.levels.find(level => level.sessions === 1)
  const aloneRound = alone === undefined ? Number.NaN : middle(alone.roundMs)
  return run.levels.flatMap((level): Reading[] => {
    const where = at(level)
    const steps = level.roundMs.length * STEPS_PER_ROUND
    const round = middle(level.roundMs)
    const slowest = Math.max(...level.sessionMs)
    const fastest = Math.min(...level.sessionMs)
    return [
      {
        name: `steps a second, ${where}`,
        kind: 'ratio',
        unit: 'steps/s',
        value: steps / (level.wallMs / 1000),
      },
      { name: `round of a session, ${where}`, kind: 'time', unit: 'ms', value: round },
      {
        name: `round of a session, ${where}, over one session alone`,
        kind: 'ratio',
        unit: 'x',
        value: round / aloneRound,
      },
      {
        name: `slowest session over fastest, ${where}`,
        kind: 'ratio',
        unit: 'x',
        value: slowest / fastest,
      },
      { name: `calls refused, ${where}`, kind: 'clocked', unit: 'calls', value: level.refused },
      ...(level.processorMs === null
        ? []
        : [
            {
              name: `processor time of the server over wall time, ${where}`,
              kind: 'ratio' as const,
              unit: 'x',
              value: level.processorMs / level.wallMs,
            },
          ]),
    ]
  })
}

export const NOT_REFUSED: Expectation = {
  value: 0,
  from: 'swarm: one session stepping alone keeps a few reads waiting in its tenant, far under the waiting list of a domain, so none of its calls is refused; with more sessions the lists fill as fast as the server is slow to serve them, a time, so those refusals are read and not held',
  budget: 0,
}

const ALONE = 'calls of a session stepping alone refused'

const detailOf = (verdict: CountVerdict): string =>
  verdict.state === 'pass'
    ? `measured ${String(verdict.measured)}, expected ${String(verdict.expected)}`
    : verdict.reason

function gatesOf(run: SwarmRun): Pick<Measured, 'gates' | 'controls'> {
  const alone = run.levels.find(level => level.sessions === 1)
  const held = judgeCount(alone === undefined ? Number.NaN : alone.refused, NOT_REFUSED)
  const made = judgeCount(alone === undefined ? Number.NaN : alone.calls, NOT_REFUSED)
  const none = judgeCount(0, NOT_REFUSED)
  return {
    gates: [{ name: ALONE, from: NOT_REFUSED.from, state: held.state, detail: detailOf(held) }],
    controls: [
      {
        gate: ALONE,
        expected: 'fail' as const,
        state: made.state,
        detail: `the calls the session made, never none: ${detailOf(made)}`,
      },
      {
        gate: ALONE,
        expected: 'pass' as const,
        state: none.state,
        detail: 'a session that made no call had none refused',
      },
    ],
  }
}

export const measuredOf = (run: SwarmRun): Measured => ({
  readings: readingsOf(run),
  ...gatesOf(run),
  digests: run.digests,
})

type Login = Readonly<{ tenantId: string; loginProof: string }>

const protocolOf = (server: string, proof: string) =>
  createClient(
    sessionProtocol,
    createHttpProtocolTransport({ origin: server, credentials: () => ({ proof }) }),
  )

type Tenant = Readonly<{
  client: Client
  protocol: ReturnType<typeof protocolOf>
  tenant: NonNullable<ReturnType<typeof readTenantText>>
  first: string
}>

async function tenantAt(root: string, directory: string, server: string): Promise<Tenant> {
  mkdirSync(directory, { recursive: true })
  const client = clientOf({ root, directory, server })
  const first = await client.session()
  const login = JSON.parse(readFileSync(join(directory, 'omne', 'login.json'), 'utf8')) as Login
  const tenant = readTenantText(login.tenantId)
  if (tenant === undefined) throw new Error('the login of the client names no tenant')
  return { client, protocol: protocolOf(server, login.loginProof), tenant, first }
}

async function created(of: Tenant): Promise<string> {
  const made = await of.client.omne(['create-session', '--definition', 'coding'])
  const body = (JSON.parse(made.stdout) as { body?: { session?: string } }).body
  if (made.status !== 0 || body?.session === undefined)
    throw new Error(`no session was created: ${made.stderr.trim() || made.stdout}`)
  return body.session
}

type Tally = { calls: number; refused: number }

type Watch = Readonly<{ changed(): Promise<void>; stop(): Promise<void> }>

// The session watched the way the desktop watches it: a fate is read when a state frame says the
// session changed, or after the safety interval, never on a clock of its own.
function watching(of: Tenant, session: string): Watch {
  const leave = new AbortController()
  const state: { dirty: boolean; wake: (() => void) | null } = { dirty: false, wake: null }
  const frames = of.protocol.observe['observe-session']({ tenant: of.tenant, session } as never, {
    signal: leave.signal,
    messageId: randomUUID(),
  })
  const drained = (async () => {
    try {
      for await (const frame of frames) {
        if ((frame as Readonly<{ kind: string }>).kind !== 'state') continue
        state.dirty = true
        state.wake?.()
      }
    } catch {}
  })()
  return {
    changed: () =>
      new Promise<void>(resolve => {
        const done = () => {
          clearTimeout(timer)
          state.wake = null
          state.dirty = false
          resolve()
        }
        const timer = setTimeout(done, SAFETY_MS)
        if (state.dirty) done()
        else state.wake = done
      }),
    stop: async () => {
      leave.abort()
      await drained
    },
  }
}

async function roundOf(
  of: Tenant,
  session: string,
  watch: Watch,
  round: number,
  tally: Tally,
): Promise<number> {
  const inputId = randomUUID()
  const target = { tenant: of.tenant, session }
  const from = performance.now()
  for (;;) {
    tally.calls += 1
    const sent = await of.protocol['send-input']({
      ...target,
      acceptId: randomUUID(),
      inputId,
      message: await userTextMessage(inputOf(round, SHAPE), inputId),
    } as never)
    if (sent.outcome === 'succeeded') break
    tally.refused += 1
    await new Promise(resolve => setTimeout(resolve, POLL_MS))
  }
  const deadline = from + ROUND_MS
  while (performance.now() < deadline) {
    tally.calls += 1
    const read = await of.protocol['read-input-fate']({ ...target, inputId } as never)
    if (read.outcome !== 'succeeded') tally.refused += 1
    else {
      const fate = (read as unknown as Readonly<{ body: { fate: Parameters<typeof runEnded>[0] } }>)
        .body.fate
      if (runEnded(fate)) return performance.now() - from
    }
    await watch.changed()
  }
  throw new Error(`round ${String(round)} of session ${session} did not end`)
}

async function levelOf(
  tenants: readonly Tenant[],
  sessions: number,
  arrangement: Arrangement,
  rounds: number,
  processorMs: () => number | null,
): Promise<Level> {
  const used = arrangement === 'spread' ? tenants : tenants.slice(0, 1)
  const placed: { of: Tenant; session: string; watch: Watch }[] = []
  for (let index = 0; index < sessions; index += 1) {
    const of = used[index % used.length]!
    const session = await created(of)
    placed.push({ of, session, watch: watching(of, session) })
  }
  try {
    return await steppedLevel(placed, sessions, arrangement, used.length, rounds, processorMs)
  } finally {
    await Promise.all(placed.map(({ watch }) => watch.stop()))
  }
}

async function steppedLevel(
  placed: readonly { of: Tenant; session: string; watch: Watch }[],
  sessions: number,
  arrangement: Arrangement,
  tenants: number,
  rounds: number,
  processorMs: () => number | null,
): Promise<Level> {
  const warm: Tally = { calls: 0, refused: 0 }
  await Promise.all(placed.map(({ of, session, watch }) => roundOf(of, session, watch, 1, warm)))
  const tally: Tally = { calls: 0, refused: 0 }
  const roundMs: number[] = []
  const cpuBefore = processorMs()
  const from = performance.now()
  const sessionMs = await Promise.all(
    placed.map(async ({ of, session, watch }) => {
      const began = performance.now()
      for (let round = 2; round <= rounds + 1; round += 1)
        roundMs.push(await roundOf(of, session, watch, round, tally))
      return performance.now() - began
    }),
  )
  const wallMs = performance.now() - from
  const cpuAfter = processorMs()
  return {
    sessions,
    arrangement,
    tenants,
    wallMs,
    roundMs,
    sessionMs,
    calls: tally.calls,
    refused: tally.refused,
    processorMs: cpuBefore === null || cpuAfter === null ? null : cpuAfter - cpuBefore,
  }
}

async function runSwarm(place: Parameters<Suite['measure']>[1], tier: Tier): Promise<SwarmRun> {
  const lab = await startLab({
    root: place.root,
    directory: join(place.dataDirectory, 'lab'),
    script: scriptOf(Array.from({ length: tier.rounds + 1 }, () => SHAPE)).script,
  })
  try {
    const tenants: Tenant[] = []
    for (let index = 0; index < tier.tenants; index += 1)
      tenants.push(
        await tenantAt(
          place.root,
          join(place.dataDirectory, `tenant-${String(index)}`),
          lab.server,
        ),
      )
    const levels: Level[] = []
    for (const sessions of tier.levels)
      for (const arrangement of ['one tenant', 'spread'] as const) {
        if (arrangement === 'spread' && sessions === 1) continue
        levels.push(await levelOf(tenants, sessions, arrangement, tier.rounds, lab.processorMs))
      }
    const first = tenants[0]!
    const history = await first.client.history(first.first)
    return { levels, digests: digestsOf(history).digests }
  } finally {
    await lab.stop()
  }
}

export const SWARM: Suite = {
  id: 'swarm',
  title:
    'many sessions step at once, in one tenant and spread over tenants: how many steps a second the server makes, and how much slower each session steps',
  tiers: Object.keys(TIERS),
  paths: [
    'packages/storage',
    'packages/session',
    'packages/agent',
    'packages/tool',
    'packages/model',
    'packages/access',
    'apps/harness-server/src',
    'benchmarks/src',
  ],
  limits: [
    'Every session steps through the same short rounds: two steps, one listing call each. A swarm whose sessions run long commands or read large files is not here.',
    'Each session waits for its round by reading the fate of its input every 50 milliseconds, which adds reads a desktop client watching the session does not make, and up to 50 milliseconds to a round.',
    'The model is a script on this machine: nothing here says what a provider costs or how it limits a tenant.',
    'Times are those of one run on one machine and gate nothing: a change is judged only by comparing runs.',
  ],
  plan: name => {
    const tier = tierOf(name)
    return {
      workload: {
        suite: 'swarm',
        generator: GENERATOR,
        tier: name,
        levels: [...tier.levels],
        rounds: tier.rounds,
        tenants: tier.tenants,
        arrangements: ['one tenant', 'spread'],
        steps: SHAPE.steps.map(calls => calls.map(call => JSON.stringify(call))),
      },
      assembly: {
        server: 'harness-server-lab',
        definition: 'coding',
        model: 'scripted gateway',
        storage: { backend: 'sqlite', journalMode: 'wal', synchronous: 'before-effects' },
        compactionTrigger: 'release',
      },
      settings: { journalMode: 'wal', synchronous: 'full' },
      release: true,
    }
  },
  measure: async (name, place) => measuredOf(await runSwarm(place, tierOf(name))),
  sample: async (name, place) => {
    const run = await runSwarm(place, tierOf(name))
    const widest = run.levels.at(-1)
    return {
      digests: run.digests,
      measures: {
        'wall ms': run.levels.reduce((sum, level) => sum + level.wallMs, 0),
        ...(widest === undefined
          ? {}
          : { 'round ms of a session at the widest level': middle(widest.roundMs) }),
      },
    }
  },
}
