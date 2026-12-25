import { describe, expect, it } from 'vitest'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  deriveSessionOperation,
  type HandoffBaton,
  type InputId,
  type RecoveryTask,
  type RoutedInput,
  type SessionFaces,
  type SessionFailure,
  type SessionId,
  type WorkReadAccess,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import {
  evidence,
  inputId,
  memoryAccess,
  operationId,
  ordinaryInput,
  sessionId,
} from '@omne-harness/session-contract/testing'
import {
  createContinuityHandoffDrive,
  type ContinuityHandoffPort,
} from '../src/continuity-handoff.ts'
import type { SessionDiagnostic } from '../src/diagnostics.ts'
import { Lifecycle } from '../src/lifecycle.ts'
import { defaultSchedulingPolicy } from '../src/policy.ts'
import type { Scheduling, SessionRef } from '../src/scheduling.ts'

type Task = Extract<RecoveryTask, { kind: 'continuity-handoff' }>
type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>

const TENANT = memoryAccess('system:maintainer').tenant
const ORIGIN: SessionRef = { tenant: TENANT, session: sessionId('session-1') }
const NEXT = sessionId('session-2')
const BATON: HandoffBaton = {
  text: '[OMNE_CONTINUITY_BATON_V1]\n[OMNE_WZ_SPINE_V3]\nledger',
  archive: 'session-0',
  originChain: ['session-0'],
  diagnostic: 'hot-state-saturation(D=0.244,k=14)',
}
const [A, B, C] = ['a', 'b', 'c'].map(name => inputId(name)) as [InputId, InputId, InputId]
const LATER = { kind: 'later', diagnostic: 'not now' } as const
const DONE = { kind: 'done' } as const
const ARRIVED = { kind: 'arrived' } as const
const AWAY: Outcome<never, SessionFailure> = fail({
  kind: 'unavailable',
  owner: 'session',
  diagnostic: 'not now',
})

const taskOf = (more: Partial<Task> = {}): Task => ({
  kind: 'continuity-handoff',
  successor: NEXT,
  createOperation: operationId('create'),
  baton: BATON,
  carried: { title: 'the work', pinned: true },
  forwarded: [A, B, C],
  held: [],
  outcome: 'completed',
  basis: evidence('basis'),
  state: 'pending',
  ...more,
})

type World = {
  task: Task | null
  lifecycle: WorkSnapshot['lifecycle']
  successor: 'absent' | 'there' | 'of another' | 'of another line' | 'a child'
  create: () => ReturnType<ContinuityHandoffPort['create']>
  forward: (input: InputId) => ReturnType<ContinuityHandoffPort['forward']>
  readInput: (input: InputId) => Outcome<Ordinary, SessionFailure>
  receive: () => Outcome<unknown, SessionFailure>
  read: () => Outcome<null, SessionFailure>
  principal: () => Outcome<null, SessionFailure>
}

/** The drive over a world of one origin; a wait passes at once, but one that is to be held. */
function driven(given: Partial<World> = {}, options: { port?: false; holdAt?: number } = {}) {
  const told: SessionDiagnostic[] = []
  const lifecycle = new Lifecycle(diagnostic => told.push(diagnostic))
  const made: string[] = []
  const waits: number[] = []
  const created: Parameters<ContinuityHandoffPort['create']>[0][] = []
  const forwarded: Parameters<ContinuityHandoffPort['forward']>[0][] = []
  const facts: unknown[] = []
  const world: World = {
    task: taskOf(),
    lifecycle: 'active',
    successor: 'absent',
    create: async () => DONE,
    forward: async () => ARRIVED,
    readInput: input => succeed({ ...ordinaryInput('x'), input }),
    receive: () => succeed({}),
    read: () => succeed(null),
    principal: () => succeed(null),
    ...given,
  }
  const snapshotOf = (session: SessionId): Outcome<WorkSnapshot, SessionFailure> => {
    if (session === ORIGIN.session) {
      const read = world.read()
      if ('failure' in read) return read
      const tasks = world.task === null ? [] : [world.task]
      return succeed({ ...ORIGIN, tasks, lifecycle: world.lifecycle } as unknown as WorkSnapshot)
    }
    if (world.successor === 'absent') return fail({ kind: 'denied', action: 'readWork' })
    const other = sessionId('session-9')
    const relation = {
      kind: world.successor === 'a child' ? 'child' : 'handoff',
      origin: world.successor === 'of another' ? other : ORIGIN.session,
      basis: evidence('relation'),
    }
    const line = world.successor === 'of another line' ? other : ORIGIN.session
    const at = { tenant: TENANT, session, line, relation, tasks: [] }
    return succeed({ ...at, source: evidence('successor') } as unknown as WorkSnapshot)
  }
  const scheduling: Scheduling<string> = {
    principal: async actor => {
      const issued = world.principal()
      return 'failure' in issued ? issued : succeed(`system:${actor}`)
    },
    wait: (milliseconds, stop) => {
      waits.push(milliseconds)
      if (waits.length !== options.holdAt) return Promise.resolve('elapsed')
      return new Promise(resolve =>
        stop?.addEventListener('abort', () => resolve('cancelled'), { once: true }),
      )
    },
    serial: (_key, work) => work(),
    pausing: (_ref, work) => work(),
    paused: () => false,
  }
  const maintainer = {
    work: {
      // No process holds a session whose work ended: only a read that names it for itself opens it.
      readWork: async ({ session, opensAtRest }: WorkReadAccess<string>) =>
        opensAtRest === true ? snapshotOf(session) : AWAY,
      readInput: async ({ input }: { input: InputId }) => world.readInput(input),
    },
    reconciliation: {
      receive: async ({ fact, operation }: { fact: unknown; operation: unknown }) => {
        made.push('settle')
        const answer = world.receive()
        if ('ok' in answer) {
          facts.push({ fact, operation })
          world.task = null
        }
        return answer
      },
    },
  } as unknown as SessionFaces<string>
  const port: ContinuityHandoffPort = {
    async create(input) {
      made.push('create')
      created.push(input)
      const answer = await world.create()
      if (answer.kind === 'done') world.successor = 'there'
      return answer
    },
    async forward(input) {
      made.push(`forward ${input.value.input}`)
      forwarded.push(input)
      return world.forward(input.value.input)
    },
  }
  const drive = createContinuityHandoffDrive({
    lifecycle,
    policy: { ...defaultSchedulingPolicy, continuityHandoff: { initialMs: 10, maxMs: 80 } },
    scheduling,
    maintainer,
    ...(options.port === false ? {} : { port }),
  })
  const drain = async (): Promise<void> => {
    for (let step = 0; step < 4_000; step += 1) await Promise.resolve()
  }
  const go = async (): Promise<void> => {
    drive.trigger(ORIGIN)
    await drain()
  }
  return { world, drive, lifecycle, told, made, waits, created, forwarded, facts, go, drain }
}
const ALL = ['create', `forward ${A}`, `forward ${B}`, `forward ${C}`, 'settle']

/** An answer that comes so many times before the good one. */
const times = <T>(count: number, first: T, then: T) => {
  let left = count
  return () => (left-- > 0 ? first : then)
}

function throwsOnce() {
  const answers = times<() => ReturnType<World['create']>>(
    1,
    async () => {
      throw new Error('gone')
    },
    async () => DONE,
  )
  return async () => answers()()
}
const laterOnce = () => {
  const answer = times<Awaited<ReturnType<World['forward']>>>(1, LATER, ARRIVED)
  return async () => answer()
}

describe('the drive of a handoff', () => {
  it('creates the successor, sends each input on in its order, and settles by the successor it read back', async () => {
    const d = driven()
    await d.go()
    expect(d.made).toEqual(ALL)
    expect(d.created[0]).toMatchObject({
      tenant: TENANT,
      successor: NEXT,
      operation: operationId('create'),
      baton: BATON,
      carried: { title: 'the work', pinned: true },
      rests: false,
      basis: evidence('basis'),
    })
    expect(d.forwarded.map(({ successor, rests }) => [successor, rests])).toEqual(
      [A, B, C].map(() => [NEXT, false]),
    )
    const fact = {
      kind: 'continuity-handoff',
      successor: NEXT,
      createOperation: operationId('create'),
      source: evidence('successor'),
    } as const
    expect(d.facts).toEqual([{ fact, operation: deriveSessionOperation({ kind: 'fact', fact }) }])
    expect(d.waits).toEqual([])
  })

  it('makes nothing while the Run that handed off is going, and goes on as soon as it is told that it ended', async () => {
    const { outcome: _none, ...going } = taskOf()
    const d = driven({ task: going }, { holdAt: 1 })
    await d.go()
    expect([d.made, d.waits, d.told]).toEqual([[], [80], []])
    d.world.task = taskOf()
    d.drive.runEnded(ORIGIN)
    await d.drain()
    expect(d.made).toEqual(ALL)
  })

  it.each([
    ['its Run was stopped', { task: taskOf({ outcome: 'cancelled' }) }, true, false],
    ['its Run failed', { task: taskOf({ outcome: 'failed' }) }, false, false],
    ['it was archived', { lifecycle: 'archived' }, true, true],
  ] as const)('an origin of which %s', async (_name, given, successorRests, inputsRest) => {
    const d = driven(given)
    await d.go()
    expect(d.created[0]?.rests).toBe(successorRests)
    expect(d.forwarded.map(({ rests }) => rests)).toEqual([inputsRest, inputsRest, inputsRest])
  })

  it('an input that no session takes any more is on the record with its reason, and holds back none behind it', async () => {
    const d = driven({
      forward: async input =>
        input === A ? { kind: 'refused', reason: 'archived', detail: 'archived' } : ARRIVED,
      readInput: input =>
        input === B
          ? fail({ kind: 'invalid', field: 'input', reason: 'not of this session' })
          : succeed({ ...ordinaryInput('x'), input }),
    })
    await d.go()
    expect(d.made).toEqual(['create', `forward ${A}`, `forward ${C}`, 'settle'])
    expect(d.facts).toMatchObject([
      {
        fact: {
          undelivered: [
            { input: A, reason: 'archived' },
            { input: B, reason: 'unreadable' },
          ],
        },
      },
    ])
  })

  it('never gives up: it waits longer each time up to a ceiling, and tells what it waits for', async () => {
    const create = times<Awaited<ReturnType<World['create']>>>(40, LATER, DONE)
    const d = driven({ create: async () => create() })
    await d.go()
    expect(d.facts).toHaveLength(1)
    expect(d.waits.slice(0, 6)).toEqual([10, 20, 40, 80, 80, 80])
    expect(d.waits).toHaveLength(40)
    const told = { owner: 'handoff', step: 'hand-on', reason: 'waits', detail: 'not now' }
    expect(d.told).toHaveLength(37)
    for (const each of d.told) expect(each).toMatchObject({ ...ORIGIN, ...told })
  })

  it.each([
    [
      'the origin cannot be read',
      { read: times<Outcome<null, SessionFailure>>(1, AWAY, succeed(null)) },
    ],
    [
      'nobody may read the origin now',
      { principal: times<Outcome<null, SessionFailure>>(1, AWAY, succeed(null)) },
    ],
    ['the port throws', { create: throwsOnce() }],
    [
      'the settlement is refused',
      { receive: times<Outcome<unknown, SessionFailure>>(1, AWAY, succeed({})) },
    ],
    ['an input is not taken yet', { forward: laterOnce() }],
  ] as const)('tries again when %s', async (_name, given) => {
    const d = driven(given as Partial<World>)
    await d.go()
    expect(d.waits).toEqual([10])
    expect(d.facts).toHaveLength(1)
  })

  it('goes on with the successor that is there: what was read of the origin may have changed since', async () => {
    const d = driven({ successor: 'there', create: async () => LATER })
    await d.go()
    expect(d.made).toEqual(ALL)
  })

  it.each(['of another', 'of another line', 'a child'] as const)(
    'does not settle by a session that is %s, which is not the successor of this origin',
    async successor => {
      const d = driven({ successor, create: async () => LATER }, { holdAt: 1 })
      await d.go()
      expect([d.made, d.facts]).toEqual([['create'], []])
    },
  )

  it('sends an input again when whether it arrived is not known, and nothing behind it before that', async () => {
    const answer = times<Awaited<ReturnType<World['forward']>>>(1, { kind: 'unknown' }, ARRIVED)
    const d = driven({ forward: async () => answer() })
    await d.go()
    expect(d.made).toEqual(['create', `forward ${A}`, ...ALL.slice(1)])
    expect(d.waits).toEqual([10])
  })

  it('keeps one loop however often it is asked, and an ask ends its wait', async () => {
    const create = times<Awaited<ReturnType<World['create']>>>(1, LATER, DONE)
    const d = driven({ create: async () => create() }, { holdAt: 1 })
    await d.go()
    expect(d.made).toEqual(['create'])
    await d.go()
    expect(d.made).toEqual(['create', ...ALL])
  })

  it('asked again while a step is under way, it makes that step once; asked after it is over, it takes the next handoff', async () => {
    let created = (): void => undefined
    const d = driven({ create: () => new Promise(done => (created = () => done(DONE))) })
    await d.go()
    await d.go()
    expect(d.made).toEqual(['create'])
    created()
    await d.drain()
    expect(d.made).toEqual(ALL)
    Object.assign(d.world, { task: taskOf({ forwarded: [] }), create: async () => DONE })
    await d.go()
    expect(d.made).toEqual([...ALL, 'create', 'settle'])
  })

  it('makes nothing for a session with no handoff, without a port, or once it is closed', async () => {
    const none = driven({ task: null })
    await none.go()
    const portless = driven({}, { port: false })
    await portless.go()
    const closed = driven()
    await closed.lifecycle.close()
    await closed.go()
    closed.drive.runEnded(ORIGIN)
    expect([none, portless, closed].map(({ made }) => made)).toEqual([[], [], []])
  })
})
