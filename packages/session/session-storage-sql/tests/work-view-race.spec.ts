import { AsyncLocalStorage } from 'node:async_hooks'
import fc from 'fast-check'
import type { WorkSnapshot } from '@omne-harness/session-contract'
import {
  evidence,
  operationId,
  ordinaryInput,
  sessionId,
} from '@omne-harness/session-contract/testing'
import type { SqlStorage } from '@omne-harness/sql-contract'
import { describe, expect, it } from 'vitest'
import { createSessionStorage } from '../src/index.ts'
import { app, TENANT_A, textOf, type App } from './fixtures/app.ts'
import {
  activeRun,
  agentEventOf,
  agentPublisher,
  eventOf,
  registrationOf,
  startRun,
} from './fixtures/real-provider.ts'

type Port = App['port']
type Fault = 'none' | 'reply-lost' | 'dropped-unknown' | 'rejected'
type Act =
  | Readonly<{ kind: 'read'; session: number }>
  | Readonly<{ kind: 'accept'; session: number; fault: Fault }>
  | Readonly<{ kind: 'child' | 'publish' }>

const SESSIONS = ['session-1', 'session-2'] as const

function okOf(answer: Awaited<ReturnType<Port['readWork']>>): WorkSnapshot {
  if ('failure' in answer) throw new Error(`readWork failed: ${JSON.stringify(answer.failure)}`)
  return answer.ok
}

const session = fc.integer({ min: 0, max: 1 })
const act = fc.oneof(
  { weight: 6, arbitrary: session.map((at): Act => ({ kind: 'read', session: at })) },
  {
    weight: 4,
    arbitrary: fc
      .record({
        session,
        fault: fc.constantFrom<Fault>(
          'none',
          'none',
          'none',
          'none',
          'none',
          'rejected',
          'rejected',
          'reply-lost',
          'dropped-unknown',
        ),
      })
      .map((drawn): Act => ({ kind: 'accept', ...drawn })),
  },
  { weight: 1, arbitrary: fc.constant<Act>({ kind: 'child' }) },
  { weight: 2, arbitrary: fc.constant<Act>({ kind: 'publish' }) },
)
const waves = fc.array(fc.array(act, { minLength: 2, maxLength: 5 }), {
  minLength: 1,
  maxLength: 4,
})

// The storage of the port under test takes a turn of the scheduler before and after every read and every commit, so a run decides how they interleave. A commit and the reading of the reference never overlap in the store. An answer of the view is held against the store only when no commit began in the store since the read was asked: one that began later is no fault of the answer.
type Scene = ReturnType<typeof activeRun>

function raced(a: App, scheduler: fc.Scheduler, scene: Scene) {
  const inner = a.provider.storage
  const asked = new AsyncLocalStorage<{ reads: number }>()
  const armed = new AsyncLocalStorage<{ fault: Fault; used: boolean }>()
  let tail: Promise<void> = Promise.resolve()
  let begun = 0
  const alone = async <T>(work: () => Promise<T>): Promise<T> => {
    const before = tail
    const mine = Promise.withResolvers<void>()
    tail = mine.promise
    await before
    try {
      return await work()
    } finally {
      mine.resolve()
    }
  }
  const turn = (label: string): Promise<void> => scheduler.schedule(Promise.resolve(), label)
  const storage: SqlStorage = {
    database: inner.database,
    registerCombination: input => inner.registerCombination(input),
    query: identity => inner.query(identity),
    async read(request, options) {
      const reader = asked.getStore()
      if (reader !== undefined) reader.reads += 1
      await turn(`${request.handler} is asked`)
      const answer = await inner.read(request, options)
      await turn(`${request.handler} is answered`)
      return answer
    },
    async commit(request, options) {
      const arm = armed.getStore()
      const fault = arm === undefined || arm.used ? 'none' : arm.fault
      if (arm !== undefined) arm.used = true
      await turn('a commit is sent')
      const unknown = { kind: 'unknown', identity: request.identity, diagnostic: 'test' } as const
      if (fault === 'dropped-unknown') return unknown
      if (fault === 'rejected')
        return {
          kind: 'rejected_before_accept',
          identity: request.identity,
          reason: 'domain_unavailable',
          diagnostic: 'test fault',
        }
      const result = await alone(() => {
        begun += 1
        return inner.commit(request, options)
      })
      await turn('a commit is answered')
      return fault === 'reply-lost' ? unknown : result
    },
  }
  const port = createSessionStorage<string>({ ...a.storageOptions, storage })
  const fromTheStore = (name: string, since: number): Promise<WorkSnapshot | null> =>
    alone(async () =>
      begun !== since
        ? null
        : okOf(
            await createSessionStorage<string>({
              ...a.storageOptions,
              storage: {
                database: {},
                registerCombination: input => inner.registerCombination(input),
                query: identity => inner.query(identity),
                read: (request, options) => inner.read(request, options),
                commit: (request, options) => inner.commit(request, options),
              },
            }).readWork(a.access(TENANT_A, name)),
          ),
    )
  const agent = agentPublisher({
    storage,
    combination: { combinationVersion: 'c1', manifestDigest: 'a'.repeat(64) },
    domainOf: tenant => (textOf(tenant) === textOf(TENANT_A) ? 'dom_0' : 'dom_1'),
  })
  let publishing: Promise<void> = Promise.resolve()
  let events = 0
  let taken = 0
  let fromTheView = 0
  return {
    taken: () => taken,
    // The writer of the execution records publishes an event of the active Run, then the session takes it into its log. One execution has one writer, so the publications follow one another; everything else runs beside them.
    publish(): Promise<void> {
      events += 1
      const observation = eventOf(
        scene,
        events,
        [registrationOf(scene.attempt, events)],
        `log-${String(events)}`,
      )
      publishing = publishing.then(async () => {
        await agent.publish(agentEventOf(observation))
        const logged = await port.commitLog?.({ observation })
        if (logged !== undefined && 'ok' in logged) taken += 1
      })
      return publishing
    },
    fromTheView: () => fromTheView,
    async read(name: string): Promise<void> {
      const reader = { reads: 0 }
      const since = begun
      const answer = okOf(await asked.run(reader, () => port.readWork(a.access(TENANT_A, name))))
      if (reader.reads > 0) return
      const stored = await fromTheStore(name, since)
      if (stored === null) return
      fromTheView += 1
      expect(answer).toEqual(stored)
    },
    async accept(name: string, serial: string, fault: Fault): Promise<void> {
      await armed.run({ fault, used: false }, () =>
        port.commit({
          access: a.access(TENANT_A, name),
          command: {
            kind: 'accept',
            input: {
              tenant: TENANT_A,
              session: sessionId(name),
              operation: operationId(`accept-${serial}`),
              value: ordinaryInput(serial),
            },
          },
          guards: [],
        }),
      )
    },
    // A child writes its record into the log of its parent in the same commit: a commit of one session that moves another.
    async child(serial: string): Promise<void> {
      await turn('a child is created')
      await alone(() => {
        begun += 1
        return a.create(TENANT_A, `child-${serial}`, {
          relation: { kind: 'child', parent: sessionId('session-1'), basis: evidence('dispatch') },
          attendance: 'unattended',
        })
      })
    },
  }
}

describe('the work of a session read beside commits, whatever the interleaving', () => {
  it(
    'answers from the view only what the store holds at that moment',
    { timeout: 300_000 },
    async () => {
      let fromTheView = 0
      let taken = 0
      await fc.assert(
        fc.asyncProperty(fc.scheduler(), waves, async (scheduler, plan) => {
          const a = await app()
          for (const name of SESSIONS) expect(await a.create(TENANT_A, name)).toHaveProperty('ok')
          expect(await a.accept(TENANT_A, 'session-1', 'input-1')).toHaveProperty('ok')
          expect(await startRun(a, 'start-run-1')).toHaveProperty('ok')
          const scene = activeRun(okOf(await a.port.readWork(a.access(TENANT_A))))
          const world = raced(a, scheduler, scene)
          const every = (): Promise<unknown> =>
            scheduler.waitFor(Promise.all(SESSIONS.map(name => world.read(name))))
          await every()
          await every()
          let serial = 0
          for (const wave of plan) {
            const running = wave.map(async drawn => {
              serial += 1
              const mine = String(serial)
              await scheduler.schedule(Promise.resolve(), `act ${mine} begins`)
              const name =
                'session' in drawn ? (SESSIONS[drawn.session] ?? SESSIONS[0]) : SESSIONS[0]
              if (drawn.kind === 'read') await world.read(name)
              else if (drawn.kind === 'accept') await world.accept(name, mine, drawn.fault)
              else if (drawn.kind === 'publish') await world.publish()
              else await world.child(mine)
            })
            await scheduler.waitFor(Promise.all(running))
            await every()
            await every()
          }
          fromTheView += world.fromTheView()
          taken += world.taken()
        }),
        { numRuns: 60 },
      )
      expect(fromTheView).toBeGreaterThan(120)
      expect(taken).toBeGreaterThan(10)
    },
  )
})
